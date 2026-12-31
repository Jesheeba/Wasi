// Delay/timeout poller for the flow engine - same shape as
// broadcastRunner.js/forwardRunner.js: setInterval tick, atomic
// claim-batch-then-release, execute unlocked (may call out to Meta),
// finalize with its own atomic write. Without this, a contact sitting at a
// delay node or an un-replied send_interactive_buttons node with a timeout
// edge would stay 'active' forever - nothing else in the codebase ever
// looks at contact_flow_state.due_at.
const { pool } = require('../db/pool');
const contactFlowStateRepo = require('../repositories/contactFlowStateRepo');
const contactsRepo = require('../repositories/contactsRepo');
const chatsRepo = require('../repositories/chatsRepo');
const flowEngine = require('./flowEngine');
const partnerPlan = require('./partnerPlan');

const TICK_MS = 5000;
const BATCH_SIZE = 25;
const ADVANCE_CONCURRENCY = 5;
// A tick keeps claiming batches for this long, so a burst (a campaign starting
// thousands of runs) drains in minutes, not hours; a lag over LAG_WARN_MS is
// logged with how far behind it is (fix plan B8, TC-0315).
const DRAIN_MS = 4000;
const LAG_WARN_MS = 60_000;
// Ticks may overlap: claimDueBatch takes each run once (skip locked), and a
// guard would let one stuck pass stop the runner for good.
// Old runs nobody will answer any more, once a minute in batches (contactFlowStateRepo.expireOld).
const SWEEP = { ms: 60_000, lastAt: 0 };

async function runWithConcurrency(items, limit, worker) {
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const item = items[cursor++];
      await worker(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
}

// An Instagram run (mc-6): reload the conversation (its 24 h window) and the
// account, then advance like a WhatsApp one. The run is cancelled if either is gone
// or an admin switched Instagram off (instagram-admin-switch.md).
async function advanceInstagram(row, base) {
  const igFlowSteps = require('./igFlowSteps');
  const { rows: [conversation] } = await pool.query('select * from ig_conversations where id = $1 and client_id = $2', [row.ig_conversation_id, row.client_id]);
  const { rows: [account] } = conversation
    ? await pool.query('select * from ig_accounts where id = $1', [conversation.account_id]) : { rows: [] };
  if (!conversation || !account || !(await partnerPlan.instagramAllowed(row.client_id))) {
    await contactFlowStateRepo.finalizeProcessing(pool, { ...base, nodeId: row.current_node_id, status: 'cancelled' });
    return;
  }
  const contact = await igFlowSteps.contactFor(row.client_id, conversation);
  const chat = Object.assign(igFlowSteps.igChat(account, conversation, await commentOf(row)), { inRunner: true });
  const rest = await flowEngine.advanceDueNode(pool, row.client_id, contact, chat, row);
  await contactFlowStateRepo.finalizeProcessing(pool, { ...base, ...rest });
}

// The comment whose one private reply is still owed: the first message was held
// back by a limit, or the pass stopped before sending it. A cut-off step that sends the
// person nothing (NO_MESSAGE) has not used it up.
const NO_MESSAGE = ['notify_team', 'http_request'];
async function commentOf(row) {
  const at = row.context?.at;
  if (!at?.eventId) return null;
  if (at.started) {
    const { rows: [node] } = await pool.query('select type from flow_nodes where client_id = $1 and id = $2', [row.client_id, at.nodeId]);
    if (!NO_MESSAGE.includes(node?.type)) return null;
  }
  return (await pool.query('select * from ig_events where id = $1 and client_id = $2', [at.eventId, row.client_id])).rows[0] || null;
}

const advanceOne = (row) => contactFlowStateRepo.withHeartbeat(pool, row, () => advanceClaimed(row));
async function advanceClaimed(row) {
  const base = { clientId: row.client_id, contactId: row.contact_id, igConversationId: row.ig_conversation_id || null, expectedNodeId: row.current_node_id, expectedVersion: row.version };
  if (row.ig_conversation_id) {
    try { await advanceInstagram(row, base); } catch (err) {
      console.error('flowRunner: advanceOne failed for Instagram conversation', row.ig_conversation_id, err.message);
      await contactFlowStateRepo.finalizeProcessing(pool, { ...base, nodeId: row.current_node_id, status: 'stalled' }).catch(() => {});
    }
    return;
  }
  try {
    const contact = await contactsRepo.findById(pool, row.client_id, row.contact_id);
    if (!contact) {
      // Contact deleted mid-flight (flow_nodes/edges/contact_flow_state all
      // cascade-delete with the client, but a single contact row can be
      // removed independently) - nothing left to message, end the flow.
      await contactFlowStateRepo.finalizeProcessing(pool, { ...base, nodeId: row.current_node_id, status: 'cancelled' });
      return;
    }
    // An API-only partner tenant's old runs end (A2, TC-0747); a blocked
    // account's runs are never claimed (claimDueBatch), so they are held.
    if (await partnerPlan.isApiOnly(row.client_id)) {
      await contactFlowStateRepo.endActive(pool, row.client_id, { contactId: row.contact_id }, 'api_only_plan');
      return;
    }
    // inRunner: steps kept off the webhook path run here (flowEngine).
    const chat = { ...(await chatsRepo.findOrCreateByContact(pool, row.client_id, contact)), inRunner: true };
    const rest = await flowEngine.advanceDueNode(pool, row.client_id, contact, chat, row);
    await contactFlowStateRepo.finalizeProcessing(pool, { ...base, ...rest });
  } catch (err) {
    console.error('flowRunner: advanceOne failed for contact', row.contact_id, err.message);
    // Resolve the claim one way or another - leaving it 'processing'
    // forever (or worse, throwing back to a caller that never retries)
    // would mean this contact never gets reclaimed by the 5-minute stuck-row
    // sweep in claimDueBatch either, since that sweep only fires for rows
    // still sitting in 'processing', which this already is. 'stalled' here
    // is the same "visible failure, not silent" outcome runToRest uses for
    // an execution error mid-flow.
    await contactFlowStateRepo.finalizeProcessing(pool, { ...base, nodeId: row.current_node_id, status: 'stalled' }).catch(() => {});
  }
}

async function tick() {
  try {
    if (Date.now() - SWEEP.lastAt >= SWEEP.ms) {
      SWEEP.lastAt = Date.now();
      await contactFlowStateRepo.expireOld(pool);
    }
    const started = Date.now();
    let batch;
    do {
      batch = await contactFlowStateRepo.claimDueBatch(pool, BATCH_SIZE);
      const oldest = Math.min(...batch.map((r) => new Date(r.due_at || Date.now()).getTime()));
      if (batch.length && Date.now() - oldest > LAG_WARN_MS) {
        console.warn(`flowRunner: behind by ${Math.round((Date.now() - oldest) / 1000)} s (batch of ${batch.length})`);
      }
      if (batch.length > 0) await runWithConcurrency(batch, ADVANCE_CONCURRENCY, advanceOne);
    } while (batch.length === BATCH_SIZE && Date.now() - started < DRAIN_MS);
  } catch (err) {
    console.error('flowRunner tick failed:', err.message);
  }
}

let timer = null;
function start() {
  if (timer) return;
  timer = setInterval(tick, TICK_MS);
}
// Someone is waiting for a run due in ms: look then, not at the next tick (up to 5 s
// later). Two looks at once are safe (claimDueBatch skips locked rows).
function wakeIn(ms) {
  if (timer) setTimeout(tick, ms + 100).unref();
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, wakeIn, tick, advanceOne, SWEEP };
