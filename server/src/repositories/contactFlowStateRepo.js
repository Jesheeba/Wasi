// A run belongs to a WhatsApp contact OR an Instagram conversation (mc-6,
// migration 137). Every keyed query picks its column from the caller's fields.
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
async function create(db, { clientId, contactId, igConversationId = null, flowId, currentNodeId }) {
  const { rows } = await db.query(
    `insert into contact_flow_state (client_id, contact_id, ig_conversation_id, flow_id, current_node_id)
     values ($1, $2, $3, $4, $5)
     returning *`,
    [clientId, igConversationId ? null : contactId, igConversationId, flowId, currentNodeId]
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
async function advance(db, { clientId, contactId, igConversationId, expectedNodeId, expectedVersion, nodeId, status, dueAt, waitingSince, flowId }) {
  const [col, subjectId] = subject({ contactId, igConversationId });
  const { rows } = await db.query(
    `update contact_flow_state
     set current_node_id = $5, status = $6, due_at = $7, waiting_since = $8, flow_id = coalesce($9, flow_id),
         version = version + 1, updated_at = now()
     where client_id = $1 and ${col} = $2 and status = 'active'
       and current_node_id = $3 and version = $4
     returning *`,
    [clientId, subjectId, expectedNodeId, expectedVersion, nodeId, status, dueAt || null, waitingSince || null, flowId || null]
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
// pattern broadcastRecipientsRepo.claimBatch uses for 'sending'.
async function claimDueBatch(db, limit) {
  const { rows } = await db.query(
    `update contact_flow_state
     set status = 'processing', updated_at = now()
     where id in (
       select id from contact_flow_state
       where ((status = 'active' and due_at is not null and due_at <= now())
          or (status = 'processing' and updated_at < now() - interval '5 minutes'))
         -- A blocked account's runs are held, not run (automation-fix-plan.md
         -- A2): they stay due and continue once the account is active again.
         and client_id not in (select id from clients where status = any($2::text[]))
       order by due_at asc nulls last, updated_at asc
       limit $1
       for update skip locked
     )
     returning *`,
    [limit, BLOCKED_STATUSES]
  );
  return rows;
}

// flowRunner.js's finalize - unlike advance(), this doesn't need a version
// check: a 'processing' row was exclusively claimed by exactly one
// claimDueBatch call (SKIP LOCKED), so nothing else can be concurrently
// finalizing the same row. status = 'processing' in the WHERE clause is
// still required, though - it's what stops this from ever finalizing a row
// the webhook path has since raced ahead of (impossible while 'processing',
// but this must never silently overwrite an unrelated state).
async function finalizeProcessing(db, { clientId, contactId, igConversationId, expectedNodeId, nodeId, status, dueAt, waitingSince, flowId }) {
  const [col, subjectId] = subject({ contactId, igConversationId });
  const { rows } = await db.query(
    `update contact_flow_state
     set current_node_id = $4, status = $5, due_at = $6, waiting_since = $7, flow_id = coalesce($8, flow_id),
         version = version + 1, updated_at = now()
     where client_id = $1 and ${col} = $2 and status = 'processing' and current_node_id = $3
     returning *`,
    [clientId, subjectId, expectedNodeId, nodeId, status, dueAt || null, waitingSince || null, flowId || null]
  );
  return rows[0] || null;
}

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
       returning client_id, contact_id, ig_conversation_id, flow_id, current_node_id
     )
     insert into flow_events (client_id, contact_id, ig_conversation_id, flow_id, node_id, event_type, detail)
     select client_id, contact_id, ig_conversation_id, flow_id, current_node_id, 'run_ended', jsonb_build_object('reason', $3::text)
     from ended
     returning flow_id`,
    [clientId, subjectId, reason]
  );
  return rows.length;
}

// Is the subject's run still going? Checked before each step is executed, so
// a run ended mid-pass (endActive) sends nothing more.
async function isRunning(db, clientId, { contactId, igConversationId }) {
  const [col, subjectId] = subject({ contactId, igConversationId });
  const { rows } = await db.query(
    `select 1 from contact_flow_state where client_id = $1 and ${col} = $2 and status in ('active', 'processing')`,
    [clientId, subjectId]
  );
  return rows.length > 0;
}

// A person took over this WhatsApp chat (replied, assigned, resolved, or wrote
// from their own phone): its customer's run ends (decision D1, fix plan A3).
async function endForChat(db, clientId, chatId, reason) {
  const { rows: [chat] } = await db.query('select contact_id from chats where client_id = $1 and id = $2', [clientId, chatId]);
  return chat?.contact_id ? endActive(db, clientId, { contactId: chat.contact_id }, reason) : 0;
}

module.exports = { findActive, findActiveForIg, create, advance, claimDueBatch, finalizeProcessing, endActive, isRunning, endForChat };
