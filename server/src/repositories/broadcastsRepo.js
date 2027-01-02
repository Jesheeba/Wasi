const { BLOCKED_STATUSES } = require('../services/serviceAccess');

// delivered_count/read_rate are computed live from the underlying messages'
// real Cloud API delivery status (joined via broadcast_recipients.message_id)
// rather than trusted as stored columns - one source of truth, no staleness
// between what the webhook knows and what this list shows.
async function list(db, clientId) {
  const { rows } = await db.query(
    `select b.id, b.client_id, b.title, b.tag_id, b.contact_list_id, b.segment_id, b.pacing_config, b.status, b.template_name, b.scheduled_date, b.scheduled_at, b.status_reason, b.created_at,
            coalesce(rc.total, 0)::int as recipient_count,
            coalesce(rc.sent, 0)::int as delivered_count,
            coalesce(rc.consent_skipped, 0)::int as skipped_consent_count,
            coalesce(rc.smart_sending_skipped, 0)::int as skipped_smart_sending_count,
            case when coalesce(rc.sent, 0) = 0 then 0
                 else round((coalesce(rc.delivered, 0)::numeric / rc.sent) * 100, 2)
            end as delivered_rate,
            case when coalesce(rc.sent, 0) = 0 then 0
                 else round((coalesce(rc.read, 0)::numeric / rc.sent) * 100, 2)
            end as read_rate
     from broadcasts b
     left join lateral (
       select count(*) as total,
              count(*) filter (where br.status = 'sent') as sent,
              -- Real bug, fixed: a plain status = 'skipped' count lumped
              -- every skip reason into one bucket literally named
              -- skipped_consent_count, which the UI then labeled
              -- unconditionally as "not opted in for marketing" -- wrong
              -- and actively misleading for item 12's smart_sending_window
              -- skips (a different reason, unrelated to consent). Split by
              -- the exact reason string broadcastRunner.js's Smart Sending
              -- check writes (markSkipped with 'smart_sending_window') so
              -- each gets its own accurate count/label downstream.
              count(*) filter (where br.status = 'skipped' and br.error_reason = 'smart_sending_window') as smart_sending_skipped,
              count(*) filter (where br.status = 'skipped' and (br.error_reason is null or br.error_reason <> 'smart_sending_window')) as consent_skipped,
              count(*) filter (where m.status in ('delivered', 'read')) as delivered,
              count(*) filter (where m.status = 'read') as read
       from broadcast_recipients br
       left join messages m on m.id = br.message_id
       where br.broadcast_id = b.id
     ) rc on true
     where b.client_id = $1
     order by b.created_at desc`,
    [clientId]
  );
  return rows;
}

async function findById(db, clientId, id) {
  const { rows } = await db.query('select * from broadcasts where client_id = $1 and id = $2', [clientId, id]);
  return rows[0] || null;
}

// PLAN.md item 28 - the per-broadcast detail view's header strip. Same
// bucket definitions list()'s own lateral join already established
// (delivered = messages.status in ('delivered','read'), i.e. "at least
// delivered," read = messages.status = 'read' - a subset of delivered, not
// a separate bucket, matching WhatsApp's own sent->delivered->read
// progression), extended here with failed/pending so the 5 buckets the
// detail view needs (sent/delivered/read/failed/skipped) plus pending sum
// to recipient_count. "Failed" covers both a pre-send failure
// (broadcast_recipients.status = 'failed' - e.g. contact deleted, retries
// exhausted before ever reaching Meta) and a post-send delivery failure
// (status = 'sent' but the linked message later failed via the status
// webhook) - the two failure moments this app tracks, unified into one
// count since a client viewing this page doesn't care which stage it
// failed at, only that it did.
async function findByIdWithStats(db, clientId, id) {
  const { rows } = await db.query(
    `select b.*,
            coalesce(rc.total, 0)::int as recipient_count,
            coalesce(rc.pending, 0)::int as pending_count,
            coalesce(rc.sent, 0)::int as sent_count,
            coalesce(rc.delivered, 0)::int as delivered_count,
            coalesce(rc.read, 0)::int as read_count,
            coalesce(rc.failed, 0)::int as failed_count,
            coalesce(rc.skipped, 0)::int as skipped_count
     from broadcasts b
     left join lateral (
       select count(*) as total,
              count(*) filter (where br.status in ('pending', 'sending')) as pending,
              count(*) filter (where br.status = 'sent') as sent,
              count(*) filter (where br.status = 'sent' and m.status in ('delivered', 'read')) as delivered,
              count(*) filter (where br.status = 'sent' and m.status = 'read') as read,
              count(*) filter (where br.status = 'failed' or (br.status = 'sent' and m.status = 'failed')) as failed,
              count(*) filter (where br.status = 'skipped') as skipped
       from broadcast_recipients br
       left join messages m on m.id = br.message_id
       where br.broadcast_id = b.id
     ) rc on true
     where b.client_id = $1 and b.id = $2`,
    [clientId, id]
  );
  return rows[0] || null;
}

async function create(db, clientId, {
  title, tag_id, contact_list_id, segment_id, template_name, scheduled_date, param_mappings, header_media_asset_id, pacing_config,
  smart_sending_hours, limited_time_offer_expiration_ms, scheduledAt,
}) {
  // No scheduledAt/scheduled_date (or one that's today/past) -> ready to send now.
  const isFuture = scheduledAt || (scheduled_date && new Date(scheduled_date) > new Date(new Date().toDateString()));
  const status = isFuture ? 'Scheduled' : 'Sending';
  const { rows } = await db.query(
    `insert into broadcasts (
       client_id, title, tag_id, contact_list_id, segment_id, template_name, scheduled_date, status,
       param_mappings, header_media_asset_id, pacing_config, smart_sending_hours, limited_time_offer_expiration_ms, scheduled_at
     )
     values ($1, $2, $3, $4, $5, $6, coalesce(($14::timestamptz at time zone 'Asia/Kolkata')::date, $7::date), $8, $9, $10, $11, $12, $13, $14::timestamptz)
     returning *`,
    [
      clientId, title, tag_id || null, contact_list_id || null, segment_id || null, template_name, scheduled_date || null, status,
      JSON.stringify(param_mappings || {}), header_media_asset_id || null,
      pacing_config ? JSON.stringify(pacing_config) : null,
      smart_sending_hours || null,
      limited_time_offer_expiration_ms || null,
      scheduledAt || null,
    ]
  );
  return rows[0];
}

// Used both by routes/broadcasts.js (req.db, on creation with a
// zero-recipient audience) and broadcastRunner (pool, once sending
// completes) - no client_id in the WHERE clause, but RLS's policy still
// restricts it to the caller's own tenant when run via req.db.
async function markStatus(db, id, status) {
  await db.query('update broadcasts set status = $2, status_reason = null where id = $1', [id, status]);
}

// Nobody left to send to. A campaign paused during its last batch stays paused.
async function complete(db, id) {
  await db.query("update broadcasts set status = 'Completed' where id = $1 and status <> 'Paused'", [id]);
}

// Moves a waiting (or missed) campaign to a new time, or starts it now. Null
// when it already started or was cancelled. A Limited-Time Offer's expiry
// moves by the same amount, so the offer keeps its length.
async function reschedule(db, clientId, id, { at = null, status = 'Scheduled' }) {
  const { rows } = await db.query(
    `update broadcasts b
     set status = $4, status_reason = null, scheduled_at = t.at,
         scheduled_date = (t.at at time zone 'Asia/Kolkata')::date,
         limited_time_offer_expiration_ms = b.limited_time_offer_expiration_ms
           + round(extract(epoch from (t.at - coalesce(b.scheduled_at, t.at))) * 1000)::bigint
     from (select coalesce($3::timestamptz, now()) as at) t
     where b.client_id = $1 and b.id = $2 and b.status in ('Scheduled', 'Missed')
     returning b.*`,
    [clientId, id, at, status]
  );
  return rows[0] || null;
}

async function cancel(db, clientId, id) {
  const { rows } = await db.query(
    "update broadcasts set status = 'Cancelled' where client_id = $1 and id = $2 and status = 'Scheduled' returning *",
    [clientId, id]
  );
  return rows[0] || null;
}

// The runner's own move out of 'Scheduled'. Re-checks status and time in the
// same statement, so a Cancel or Change time made meanwhile always wins.
async function leaveScheduled(db, id, status, reason = null) {
  const { rowCount } = await db.query(
    `update broadcasts set status = $2, status_reason = $3
     where id = $1 and status = 'Scheduled' and (scheduled_at is null or scheduled_at <= now())`,
    [id, status, reason]
  );
  return rowCount > 0;
}

// Every broadcast whose scheduled time has arrived - the runner starts these
// each tick (or marks them 'Missed'). scheduled_date alone is the older,
// day-only form.
async function listDueScheduled(db) {
  const { rows } = await db.query(
    `select * from broadcasts where status = 'Scheduled'
       and case when scheduled_at is not null then scheduled_at <= now() else scheduled_date is null or scheduled_date <= current_date end
       and client_id not in (select id from clients where status = any($1::text[]) or not whatsapp_enabled)`,
    [BLOCKED_STATUSES]
  );
  return rows;
}

async function listActive(db) {
  // A blocked account's campaigns (or one with WhatsApp off) are held where they are (automation-fix-plan.md A2).
  const { rows } = await db.query(
    "select * from broadcasts where status = 'Sending' and client_id not in (select id from clients where status = any($1::text[]) or not whatsapp_enabled)",
    [BLOCKED_STATUSES]
  );
  return rows;
}

module.exports = { list, findById, findByIdWithStats, create, markStatus, complete, reschedule, cancel, leaveScheduled, listDueScheduled, listActive };
