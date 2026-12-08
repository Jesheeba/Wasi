// whatsapp_calls (migration 121, build-docs/features/whatsapp-calling.md).
// Every query is scoped by client_id: the webhook calls these with the
// privileged pool, the routes with the tenant connection (req.db).

// Columns safe to send to the browser for history (no SDP).
const PUBLIC_COLUMNS = `id, chat_id, contact_id, direction, status, caller_phone, caller_name,
  answered_by_type, answered_by_id, answered_by_name, ringing_at, answered_at, ended_at,
  duration_seconds, end_reason`;

// A ringing call nobody answered and Meta never closed (a lost terminate
// webhook): Meta gives about 30-60 s to answer, so 90 s is safely over.
// A call stuck connecting means the browser never reached Meta.
const RINGING_EXPIRES_SECONDS = 90;
const CONNECTING_EXPIRES_SECONDS = 120;

// Webhook "connect". Returns the new row, or null when Meta redelivered a
// call that is already stored.
async function insertRinging(db, { clientId, wabaId, chatId, contactId, metaCallId, callerPhone, callerName, offerSdp, ringingAt }) {
  const { rows } = await db.query(
    `insert into whatsapp_calls (client_id, waba_id, chat_id, contact_id, meta_call_id, caller_phone, caller_name, offer_sdp, ringing_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()))
     on conflict (meta_call_id) do nothing
     returning id`,
    [clientId, wabaId, chatId, contactId, metaCallId, callerPhone, callerName, offerSdp, ringingAt || null]
  );
  return rows[0] || null;
}

// Webhook "terminate". The final status depends on what the call reached:
// picked up (Meta sends a duration) = completed; never answered = missed;
// our own decline stays rejected; answered but never connected = failed.
// A call already completed by our own hang up still takes Meta's duration.
async function applyTerminate(db, clientId, metaCallId, { duration, endedAt, reason }) {
  const { rows } = await db.query(
    `update whatsapp_calls
     set status = case
           when status = 'rejected' then 'rejected'
           when $3::int is not null and $3::int > 0 then 'completed'
           when status in ('in_progress', 'completed') then 'completed'
           when status = 'ringing' then 'missed'
           -- already swept to missed/failed by expireStale: keep it
           when status in ('missed', 'failed') then status
           else 'failed'
         end,
         duration_seconds = coalesce($3::int, duration_seconds),
         ended_at = coalesce(ended_at, $4::timestamptz, now()),
         end_reason = coalesce(end_reason, $5),
         offer_sdp = null,
         answer_sdp = null
     where client_id = $1 and meta_call_id = $2
     returning id, status`,
    [clientId, metaCallId, Number.isFinite(duration) ? Math.round(duration) : null, endedAt || null, reason || null]
  );
  return rows[0] || null;
}

async function expireStale(db, clientId) {
  await db.query(
    `update whatsapp_calls
     set status = case when status = 'ringing' then 'missed' else 'failed' end,
         ended_at = now(),
         end_reason = coalesce(end_reason, case when status = 'ringing' then 'Not answered' else 'Call did not connect' end),
         offer_sdp = null, answer_sdp = null
     where client_id = $1
       and ((status = 'ringing' and ringing_at < now() - make_interval(secs => $2))
         or (status = 'connecting' and connecting_at < now() - make_interval(secs => $3)))`,
    [clientId, RINGING_EXPIRES_SECONDS, CONNECTING_EXPIRES_SECONDS]
  );
}

async function listRinging(db, clientId) {
  const { rows } = await db.query(
    `select id, chat_id, caller_phone, caller_name, ringing_at, offer_sdp
     from whatsapp_calls where client_id = $1 and status = 'ringing' and direction = 'inbound' order by ringing_at`,
    [clientId]
  );
  return rows;
}

async function listByChat(db, clientId, chatId) {
  const { rows } = await db.query(
    `select ${PUBLIC_COLUMNS} from whatsapp_calls where client_id = $1 and chat_id = $2 order by ringing_at`,
    [clientId, chatId]
  );
  return rows;
}

async function findById(db, clientId, id) {
  const { rows } = await db.query('select * from whatsapp_calls where client_id = $1 and id = $2', [clientId, id]);
  return rows[0] || null;
}

// Atomic: only one person can move a ringing call to connecting. The loser
// gets null and the route answers 409.
async function claimForAnswer(db, clientId, id, { sdp, actorType, actorId, actorName }) {
  const { rows } = await db.query(
    `update whatsapp_calls
     set status = 'connecting', connecting_at = now(), answer_sdp = $3,
         answered_by_type = $4, answered_by_id = $5, answered_by_name = $6
     where client_id = $1 and id = $2 and status = 'ringing' and direction = 'inbound'
     returning *`,
    [clientId, id, sdp, actorType, actorId, actorName]
  );
  return rows[0] || null;
}

// Meta refused pre_accept: free the call so someone else can try.
async function releaseClaim(db, clientId, id) {
  await db.query(
    `update whatsapp_calls
     set status = 'ringing', connecting_at = null, answer_sdp = null,
         answered_by_type = null, answered_by_id = null, answered_by_name = null
     where client_id = $1 and id = $2 and status = 'connecting'`,
    [clientId, id]
  );
}

async function markInProgress(db, clientId, id) {
  const { rows } = await db.query(
    `update whatsapp_calls set status = 'in_progress', answered_at = now(), offer_sdp = null
     where client_id = $1 and id = $2 and status = 'connecting' returning id`,
    [clientId, id]
  );
  return rows[0] || null;
}

// Local end (decline, hang up, failed connection). Only moves a call that is
// still live, so a terminate webhook that already closed it wins.
async function markEnded(db, clientId, id, { status, reason, declinedBy }) {
  const { rows } = await db.query(
    `update whatsapp_calls
     set status = $3, ended_at = now(), end_reason = $4, offer_sdp = null, answer_sdp = null,
         duration_seconds = case when answered_at is not null
           then greatest(0, extract(epoch from now() - answered_at))::int else duration_seconds end,
         answered_by_type = coalesce(answered_by_type, $5),
         answered_by_id = coalesce(answered_by_id, $6),
         answered_by_name = coalesce(answered_by_name, $7)
     where client_id = $1 and id = $2 and status in ('ringing', 'connecting', 'in_progress')
     returning id, status`,
    [clientId, id, status, reason || null, declinedBy?.type || null, declinedBy?.id || null, declinedBy?.name || null]
  );
  return rows[0] || null;
}

// ---------- phase 2: calls the business places (whatsapp-calling-phase2.md) ----------
// direction 'outbound': offer_sdp is the browser's offer, answer_sdp Meta's
// answer, answered_by_* is the person who placed the call.

// Claims the chat before Meta is asked, so two people pressing Call on the
// same customer cannot both ring them (migration 123's partial unique index).
// meta_call_id is a placeholder until Meta returns the real call id.
async function insertOutbound(db, { clientId, wabaId, chatId, contactId, phone, name, offerSdp, actor }) {
  const { rows } = await db.query(
    `insert into whatsapp_calls (client_id, waba_id, chat_id, contact_id, meta_call_id, direction, status,
       caller_phone, caller_name, offer_sdp, answered_by_type, answered_by_id, answered_by_name)
     values ($1, $2, $3, $4, 'pending:' || gen_random_uuid(), 'outbound', 'ringing', $5, $6, $7, $8, $9, $10)
     on conflict do nothing
     returning *`,
    [clientId, wabaId, chatId, contactId, phone, name, offerSdp, actor.type, actor.id, actor.name]
  );
  return rows[0] || null;
}

async function setOutboundCallId(db, clientId, id, metaCallId) {
  await db.query(
    `update whatsapp_calls set meta_call_id = $3 where client_id = $1 and id = $2 and direction = 'outbound'`,
    [clientId, id, metaCallId]
  );
}

// Webhook "connect" for a call we placed: Meta's SDP answer. Only the
// caller's browser reads it (routes/calls.js GET /:id).
async function setOutboundAnswer(db, clientId, metaCallId, sdp) {
  const { rows } = await db.query(
    `update whatsapp_calls
     set answer_sdp = $3, status = 'connecting', connecting_at = now()
     where client_id = $1 and meta_call_id = $2 and direction = 'outbound' and status = 'ringing'
     returning id`,
    [clientId, metaCallId, sdp]
  );
  return rows[0] || null;
}

// The customer picked up: Meta's ACCEPTED status, or the caller's browser
// reporting the audio connected, whichever comes first.
async function markOutboundAnswered(db, clientId, { id, metaCallId }) {
  const { rows } = await db.query(
    `update whatsapp_calls
     set status = 'in_progress', answered_at = coalesce(answered_at, now()), offer_sdp = null
     where client_id = $1 and direction = 'outbound' and status in ('ringing', 'connecting')
       and (id = $2 or meta_call_id = $3)
     returning id`,
    [clientId, id || null, metaCallId || null]
  );
  return rows[0] || null;
}

// Meta's REJECTED status: the customer declined.
async function markOutboundRejected(db, clientId, metaCallId) {
  const { rows } = await db.query(
    `update whatsapp_calls
     set status = 'rejected', ended_at = now(), end_reason = 'Declined by the customer', offer_sdp = null, answer_sdp = null
     where client_id = $1 and meta_call_id = $2 and direction = 'outbound' and status in ('ringing', 'connecting')
     returning id`,
    [clientId, metaCallId]
  );
  return rows[0] || null;
}

// This person already has a live call (in either direction).
async function findLiveCallForActor(db, clientId, actor) {
  const { rows } = await db.query(
    `select id from whatsapp_calls
     where client_id = $1 and status in ('ringing', 'connecting', 'in_progress')
       and answered_by_type = $2 and answered_by_id is not distinct from $3
       and (direction = 'outbound' or status <> 'ringing')
     limit 1`,
    [clientId, actor.type, actor.id]
  );
  return rows[0] || null;
}

module.exports = {
  insertOutbound,
  setOutboundCallId,
  setOutboundAnswer,
  markOutboundAnswered,
  markOutboundRejected,
  findLiveCallForActor,
  insertRinging,
  applyTerminate,
  expireStale,
  listRinging,
  listByChat,
  findById,
  claimForAnswer,
  releaseClaim,
  markInProgress,
  markEnded,
  RINGING_EXPIRES_SECONDS,
};
