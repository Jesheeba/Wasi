// A run belongs to a WhatsApp contact OR an Instagram conversation (mc-6,
// migration 137). Every keyed query picks its column from the caller's fields.
//
// `context` is the run's journal (automation-fix-plan.md B2). While a pass
// works, context.at = { nodeId, flowId, started, eventId? } names the step it is
// at; `started` is true from just before something goes out, so a pass that is
// cut off never repeats that step. Saving a rest clears it. A step held back by
// an Instagram limit rests with { at, held: true } and is tried again when due.
// An Instagram automation at rest may carry { first } (its first message waits for an
// answer), { confused } (an answer it did not understand, dealt with when due) and { asked }
// (it asked again already).
const { BLOCKED_STATUSES } = require('../services/serviceAccess');

function subject({ contactId, igConversationId }) {
  return igConversationId ? ['ig_conversation_id', igConversationId] : ['contact_id', contactId];
}

async function findActiveForIg(db, clientId, igConversationId) {
  const { rows } = await db.query(
    `select * from contact_flow_state
     where client_id = $1 and ig_conversation_id = $2 and status in ('active', 'processing')`,
    [clientId, igConversationId]
  );
  return rows[0] || null;
}

async function findActive(db, clientId, contactId) {
  const { rows } = await db.query(
    `select * from contact_flow_state
     where client_id = $1 and contact_id = $2 and status in ('active', 'processing')`,
    [clientId, contactId]
  );
  return rows[0] || null;
}

// Starts a new flow for a contact. The partial unique index
// (contact_flow_state_one_active_per_contact, migration 023) is the real
// concurrency guard: if two inbound events for the same contact both try to
// start a flow at nearly the same moment, the second INSERT throws a
// unique_violation (Postgres code 23505) - flowEngine.js treats that as
// "someone else already won," not an error.
async function create(db, { clientId, contactId, igConversationId = null, flowId, currentNodeId, status = 'active', context = {}, startEventId = null }) {
  const { rows } = await db.query(
    `insert into contact_flow_state (client_id, contact_id, ig_conversation_id, flow_id, current_node_id, status, context, start_event_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning *`,
    [clientId, igConversationId ? null : contactId, igConversationId, flowId, currentNodeId, status, JSON.stringify(context), startEventId]
  );
  return rows[0];
}

// Compare-and-swap advance - an atomic UPDATE...RETURNING, not a held row
// lock (see migration 023's module comment for why: holding a Postgres lock
// across the Meta API call flowEngine.js makes between reading and writing
// state would repeat the exact anti-pattern forwardRunner.js exists to
// avoid). Returns null, not a throw, if expectedNodeId/expectedVersion no
// longer match current - a concurrent webhook delivery or flowRunner
// (Stage 4) already moved this contact past the state this call was
// computed against. The caller logs that as 'superseded' and does nothing
// further; it must never retry blindly, since re-running the node's send
// would double-message the contact.
// flowId is set only when a go_to_flow step moved the contact into another
// flow (flowEngine.runToRest); otherwise the row keeps its flow.
// Used twice per pass: to claim the run ('active' -> 'processing', before
// anything is sent) and to save where it rests (expectedStatus 'processing').
async function advance(db, { clientId, contactId, igConversationId, expectedNodeId, expectedVersion, nodeId, status, dueAt, waitingSince, flowId, expectedStatus = 'active', context = {} }) {
  const [col, subjectId] = subject({ contactId, igConversationId });
  const { rows } = await db.query(
    `update contact_flow_state
     set current_node_id = $5, status = $6, due_at = $7, waiting_since = $8, flow_id = coalesce($9, flow_id), context = $11,
         version = version + 1, updated_at = now()
     where client_id = $1 and ${col} = $2 and status = $10
       and current_node_id = $3 and ($4::int is null or version = $4)
     returning *`,
    [clientId, subjectId, expectedNodeId, expectedVersion ?? null, nodeId, status, dueAt || null, waitingSince || null, flowId || null, expectedStatus, JSON.stringify(context)]
  );
  return rows[0] || null;
}

// flowRunner.js's claim - same atomic UPDATE...WHERE...SKIP LOCKED...RETURNING
// shape as broadcastRecipientsRepo.claimBatch, flipping 'active' -> 'processing'
// in the same statement so the claim and the visibility change are atomic.
// This is also what makes the webhook path's CAS advance() race-safe for
// free (advance() requires status = 'active'; once a row is 'processing'
// here, that WHERE clause simply won't match, 0 rows, safe no-op) - see
// flowEngine.js's module comment. Also reclaims rows stuck in 'processing'
// for >5 minutes (a crash between claim and finalizeProcessing), same
// pattern broadcastRecipientsRepo.claimBatch uses for 'sending'. The version
// moves with every claim, so a slow pass that lost its run can neither go on
// (isRunning) nor save over the new owner.
async function claimDueBatch(db, limit) {
  const { rows } = await db.query(
    `with due as (
       select id from contact_flow_state
       where ((status = 'active' and due_at is not null and due_at <= now())
          or (status = 'processing' and updated_at < now() - interval '5 minutes'))
         -- A blocked account's runs are held, not run (automation-fix-plan.md
         -- A2): they stay due and continue once the account is active again.
         and client_id not in (select id from clients where status = any($2::text[]))
         -- WhatsApp switched off holds WhatsApp runs only, not Instagram ones.
         and (ig_conversation_id is not null or client_id not in (select id from clients where not whatsapp_enabled))
       order by due_at asc nulls last, updated_at asc
       limit $1
       for update skip locked
     )
     update contact_flow_state s
     set status = 'processing', version = version + 1, updated_at = now()
     from due where s.id = due.id
     returning s.*`,
    [limit, BLOCKED_STATUSES]
  );
  return rows;
}

// flowRunner.js's save: advance() for a run it has claimed.
const finalizeProcessing = (db, args) => advance(db, { ...args, expectedStatus: 'processing' });

// Stops the subject's run from outside the flow (automation-fix-plan.md,
// Release A): the contact opted out, a person took over. Ends an 'active' or
// 'processing' row and logs run_ended with the reason, in one statement. A
// flowRunner pass that already claimed the row stops sending (runSteps checks
// isRunning before each step) and its finalize then matches nothing.
async function endActive(db, clientId, { contactId, igConversationId }, reason) {
  const [col, subjectId] = subject({ contactId, igConversationId });
  const { rows } = await db.query(
    `with ended as (
       update contact_flow_state set status = 'cancelled', due_at = null, version = version + 1, updated_at = now()
       where client_id = $1 and ${col} = $2 and status in ('active', 'processing')
       returning id, client_id, contact_id, ig_conversation_id, flow_id, current_node_id
     )
     insert into flow_events (run_id, client_id, contact_id, ig_conversation_id, flow_id, node_id, event_type, detail)
     select id, client_id, contact_id, ig_conversation_id, flow_id, current_node_id, 'run_ended', jsonb_build_object('reason', $3::text)
     from ended
     returning flow_id`,
    [clientId, subjectId, reason]
  );
  return rows.length;
}

// A new automation takes a person over from the run they are in: that run steps aside, and
// is over only when the first message of the new one was accepted (leftBehind). When the new
// start was refused it goes on where it was (putBack); a pass that was cut off by stepping
// aside is picked up by flowRunner. Only one run per person is ever active (unique index).
const setAside = async (db, clientId, id) => (await db.query(
  `update contact_flow_state set status = 'cancelled', version = version + 1, updated_at = now()
   where client_id = $1 and id = $2 and status in ('active', 'processing')`, [clientId, id]
)).rowCount > 0;
async function putBack(db, clientId, id) {
  try {
    return (await db.query(
      `update contact_flow_state set status = 'active', version = version + 1, updated_at = now(),
         due_at = case when context ? 'at' then now() else due_at end,
         context = case when context ? 'at' then context || '{"held": true}' else context end
       where client_id = $1 and id = $2 and status = 'cancelled'
         and exists (select 1 from automation_flows f where f.id = flow_id and f.status = 'active')`, [clientId, id] // paused meanwhile: it stays over
    )).rowCount > 0;
  } catch (err) {
    if (err.code === '23505') return false; // they are in another run by now
    throw err;
  }
}
const leftBehind = (db, clientId, id) => db.query(
  `insert into flow_events (run_id, client_id, contact_id, ig_conversation_id, flow_id, node_id, event_type, detail)
   select id, client_id, contact_id, ig_conversation_id, flow_id, current_node_id, 'run_ended', '{"reason": "superseded"}'
   from contact_flow_state where client_id = $1 and id = $2`, [clientId, id]
);

// Is the run still this pass's? Checked before each step, so a run ended
// mid-pass (endActive) or taken over by another pass sends nothing more. The
// same statement writes the journal (`at`) and renews the claim.
async function isRunning(db, clientId, { contactId, igConversationId }, { version = null, at = null } = {}) {
  const [col, subjectId] = subject({ contactId, igConversationId });
  const { rows } = await db.query(
    `update contact_flow_state set updated_at = now(), context = coalesce($4::jsonb, context)
     where client_id = $1 and ${col} = $2 and status in ('active', 'processing') and ($3::int is null or version = $3)
     returning id`,
    [clientId, subjectId, version, at ? JSON.stringify({ at }) : null]
  );
  return rows.length > 0;
}

// Keeps a claim alive while a step takes longer than claimDueBatch's 5 minutes.
// Gives up after half an hour, so a step that never returns can't hold a run forever.
const HEARTBEAT = { ms: 60_000, max: 30 };
async function withHeartbeat(db, run, fn) {
  let beats = 0;
  const timer = setInterval(() => {
    if ((beats += 1) >= HEARTBEAT.max) clearInterval(timer);
    db.query("update contact_flow_state set updated_at = now() where id = $1 and version = $2 and status = 'processing'", [run.id, run.version])
      .catch((err) => console.error('contactFlowStateRepo: heartbeat failed:', err.message));
  }, HEARTBEAT.ms);
  timer.unref();
  try { return await fn(); } finally { clearInterval(timer); }
}

// Runs nothing will ever move again (fix plan B1, decision D2): waiting over 7
// days for an answer with no timeout, or left on an automatic step with no due
// time (a restart in the middle of the older startFlow). They end silently:
// nothing is sent and nobody is called, the next message is an ordinary one.
const WAIT_DAYS = 7;
async function expireOld(db, { limit = 500, id = null } = {}) {
  const { rows } = await db.query(
    `with old as (
       select id from contact_flow_state
       where status = 'active' and due_at is null and ($2::uuid is null or id = $2)
         and (waiting_since < now() - $3 * interval '1 day' or (waiting_since is null and updated_at < now() - interval '1 hour'))
       order by updated_at limit $1 for update skip locked
     ), ended as (
       update contact_flow_state s set status = 'cancelled', version = version + 1, updated_at = now()
       from old where s.id = old.id
       returning s.id, s.client_id, s.contact_id, s.ig_conversation_id, s.flow_id, s.current_node_id, s.waiting_since
     )
     insert into flow_events (run_id, client_id, contact_id, ig_conversation_id, flow_id, node_id, event_type, detail)
     select id, client_id, contact_id, ig_conversation_id, flow_id, current_node_id, 'run_ended',
            jsonb_build_object('reason', 'expired', 'why', case when waiting_since is null then 'no_next_time' else 'no_answer' end)
     from ended
     returning id`,
    [limit, id, WAIT_DAYS]
  );
  return rows.length;
}
// The same rule for one run in hand, so a late answer needs no sweep first.
function isOld(run) {
  if (!run || run.status !== 'active' || run.due_at) return false;
  return run.waiting_since
    ? Date.now() - new Date(run.waiting_since) > WAIT_DAYS * 86400_000
    : Boolean(run.updated_at) && Date.now() - new Date(run.updated_at) > 3600_000;
}

// The flow step whose message a customer tapped (WhatsApp names it in
// context.id), or null when it isn't one we logged.
async function stepOfMessage(db, clientId, contactId, metaMessageId) {
  const { rows: [row] } = await db.query(
    `select e.node_id from messages m
     join flow_events e on e.client_id = $1 and e.contact_id = $2 and e.event_type = 'entered' and e.detail->>'messageId' = m.id::text
     where m.meta_message_id = $3 limit 1`,
    [clientId, contactId, metaMessageId]
  );
  return row?.node_id || null;
}

// A person took over this WhatsApp chat (replied, assigned, resolved, or wrote
// from their own phone): its customer's run ends (decision D1, fix plan A3).
async function endForChat(db, clientId, chatId, reason) {
  const { rows: [chat] } = await db.query('select contact_id from chats where client_id = $1 and id = $2', [clientId, chatId]);
  return chat?.contact_id ? endActive(db, clientId, { contactId: chat.contact_id }, reason) : 0;
}

module.exports = { findActive, findActiveForIg, create, advance, claimDueBatch, finalizeProcessing, endActive, setAside, putBack, leftBehind, isRunning, endForChat, withHeartbeat, HEARTBEAT, expireOld, isOld, stepOfMessage };
