// Messages Wasi sent to its own sales leads, and the one row of settings
// (build-docs/features/sales-leads.md). Privileged pool: platform-internal.
const { pool } = require('../db/pool');

// A message about a booked call: still that same booking, and the call is ahead.
// These go on after STOP, by email only: the person did book the call.
const CALL_STANDS = (n) => `(l.call_no = ${n} and l.call_link is not null and l.call_at > now() and l.stage in ('new', 'contacted'))`;

// Takes the right to send this message. Null when it was already taken, or when
// it no longer applies (card moved, paused, opted out or call changed meanwhile).
async function claim(leadId, m, { stage = null, callNo = null, adminId = null } = {}) {
  const { rows } = await pool.query(
    `insert into sales_lead_messages (lead_id, key, channel, subject, body, admin_id)
     select l.id, $2, $3, $4, $5, $6 from sales_leads l
      where l.id = $1 and (l.opted_out_at is null or ($8::int is not null and $3 = 'email'))
        and ($7::text is null or (l.stage = $7 and l.paused_at is null))
        and ($8::int is null or ${CALL_STANDS('$8')})
     on conflict (lead_id, key, channel) do nothing returning *`,
    [leadId, m.key, m.channel, m.subject || null, m.body, adminId, stage, callNo]
  );
  return rows[0] || null;
}

// A step that cannot be sent to this lead at all: kept so the card says why.
const skip = (leadId, m, reason) => pool.query(
  `insert into sales_lead_messages (lead_id, key, channel, subject, body, status, error)
   values ($1, $2, $3, $4, $5, 'skipped', $6) on conflict (lead_id, key, channel) do nothing`,
  [leadId, m.key, m.channel, m.subject || null, m.body, reason]
);

const markSent = (id, metaMessageId) => pool.query(
  "update sales_lead_messages set status = 'sent', sent_at = now(), meta_message_id = $2, error = null, next_try_at = null where id = $1",
  [id, metaMessageId || null]);
const markFailed = (id, error, { retryAt = null, status = 'failed' } = {}) => pool.query(
  'update sales_lead_messages set status = $2, error = $3, next_try_at = $4 where id = $1',
  [id, retryAt ? 'retry' : status, String(error).slice(0, 500), retryAt]);

// Takes the messages whose next try is due. stageOf: message key -> the stage it
// belongs to, for follow-ups; a follow-up that no longer applies is dropped.
// calls: only messages about booked calls, which do not wait for the morning.
async function claimRetries(stageOf, now, calls) {
  const { rows } = await pool.query(
    `update sales_lead_messages m set status = 'sending', tries = m.tries + 1, next_try_at = null
       from sales_leads l
      where l.id = m.lead_id and m.status = 'retry' and m.next_try_at <= $2 and (m.key like 'call\\_%') = $3
        and (l.opted_out_at is null or ($3 and m.channel = 'email'))
        and (not $3 or ${CALL_STANDS("split_part(m.key, '#', 2)::int")})
        and ($1::jsonb ->> m.key is null or ($1::jsonb ->> m.key = l.stage and l.paused_at is null))
      returning m.*`, [JSON.stringify(stageOf), now, calls]);
  return rows;
}

// Leads that may be due a follow-up, with the keys they already had.
async function followUpCandidates(stage, since, now) {
  const { rows } = await pool.query(
    `select l.id, l.name, l.phone, l.email, l.stage, l.stage_since, l.whatsapp_consent_at, l.opted_out_at,
            array(select m.key from sales_lead_messages m where m.lead_id = l.id) as done
       from sales_leads l
      where l.stage = $1 and l.stage_since >= $2 and l.stage_since > $3::timestamptz - interval '17 days'
        and l.paused_at is null and l.opted_out_at is null
      order by l.stage_since limit 1000`, [stage, since, now]);
  return rows;
}

// Leads with a booked call in the next day, and which call messages they had.
async function upcomingCalls(now) {
  const { rows } = await pool.query(
    `select l.id, l.name, l.phone, l.email, l.whatsapp_consent_at, l.opted_out_at, l.call_at, l.call_booked_at, l.call_no, l.call_link,
            array(select m.key || ':' || m.channel from sales_lead_messages m where m.lead_id = l.id) as done
       from sales_leads l
      where l.call_link is not null and l.call_at > $1 and l.call_at <= $1::timestamptz + interval '1 day' and l.stage in ('new', 'contacted')
      order by l.call_at`, [now]);
  return rows;
}

async function listByLead(leadId) {
  const { rows } = await pool.query(
    `select m.id, m.key, m.channel, m.status, m.subject, m.body, m.error, m.created_at, m.sent_at, a.name as admin_name
       from sales_lead_messages m left join admin_users a on a.id = m.admin_id
      where m.lead_id = $1 order by m.created_at desc`, [leadId]);
  return rows;
}

const RANK = "array_position(array['sending', 'retry', 'sent', 'delivered', 'read'], ";
// Meta reports out of order; a message never goes back to an earlier state.
const updateStatusByMetaId = (metaMessageId, status, error) => pool.query(
  `update sales_lead_messages set status = $2, error = $3
    where meta_message_id = $1 and (($2 = 'failed' and status in ('sending', 'sent')) or ${RANK}$2) > ${RANK}status))`,
  [metaMessageId, status, error || null]);

async function getSettings() {
  const { rows: [s] } = await pool.query('select sequences, webinar, survey from sales_settings');
  return s;
}
async function saveSettings(s) {
  await pool.query('update sales_settings set sequences = $1, webinar = $2, survey = $3, updated_at = now()',
    [JSON.stringify(s.sequences), JSON.stringify(s.webinar), JSON.stringify(s.survey)]);
}

module.exports = { claim, skip, markSent, markFailed, claimRetries, followUpCandidates, upcomingCalls, listByLead, updateStatusByMetaId, getSettings, saveSettings };
