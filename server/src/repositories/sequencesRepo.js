// MC-5 sequences (build-docs/features/mc-5-sequences.md). Every function takes
// `db` first: req.db (tenant role, RLS) from routes, the privileged pool from
// sequenceRunner / flowEngine, which is why every query also scopes by client_id.
const { BLOCKED_STATUSES } = require('../services/serviceAccess');

async function list(db, clientId) {
  const { rows } = await db.query(
    `select s.*,
       (select count(*)::int from sequence_steps st where st.sequence_id = s.id) as step_count,
       (select count(*)::int from sequence_enrolments e where e.sequence_id = s.id and e.status in ('active', 'paused')) as active_count,
       (select count(*)::int from sequence_enrolments e where e.sequence_id = s.id and e.status = 'completed') as completed_count
     from sequences s where s.client_id = $1 order by s.created_at desc`,
    [clientId]
  );
  return rows;
}

async function findById(db, clientId, id) {
  const { rows } = await db.query('select * from sequences where id = $1 and client_id = $2', [id, clientId]);
  return rows[0] || null;
}

async function create(db, clientId, name) {
  const { rows } = await db.query('insert into sequences (client_id, name) values ($1, $2) returning *', [clientId, name]);
  return rows[0];
}

// Archiving stops every live enrolment (they can never run again).
async function update(db, clientId, id, { name, status }) {
  const { rows } = await db.query(
    `update sequences set name = coalesce($3, name), status = coalesce($4, status), updated_at = now()
     where id = $1 and client_id = $2 returning *`,
    [id, clientId, name || null, status || null]
  );
  if (rows[0] && status === 'archived') {
    await db.query(
      `update sequence_enrolments set status = 'stopped', reason = 'Sequence archived', next_due_at = null, updated_at = now()
       where client_id = $1 and sequence_id = $2 and status in ('active', 'paused')`,
      [clientId, id]
    );
  }
  return rows[0] || null;
}

async function remove(db, clientId, id) {
  const { rowCount } = await db.query('delete from sequences where id = $1 and client_id = $2', [id, clientId]);
  return rowCount > 0;
}

async function listSteps(db, clientId, sequenceId) {
  const { rows } = await db.query(
    'select * from sequence_steps where client_id = $1 and sequence_id = $2 order by position',
    [clientId, sequenceId]
  );
  return rows;
}

async function findStep(db, clientId, sequenceId, position) {
  const { rows } = await db.query(
    'select * from sequence_steps where client_id = $1 and sequence_id = $2 and position = $3',
    [clientId, sequenceId, position]
  );
  return rows[0] || null;
}

// Saves the whole step list, matched by position: an unchanged position keeps
// its id (and its send history), positions past the new end are deleted.
async function saveSteps(db, clientId, sequenceId, steps) {
  for (const [i, s] of steps.entries()) {
    await db.query(
      `insert into sequence_steps (client_id, sequence_id, position, delay_minutes, template_name, param_mappings, window_start_hour, window_end_hour)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (sequence_id, position) do update set delay_minutes = excluded.delay_minutes,
         template_name = excluded.template_name, param_mappings = excluded.param_mappings,
         window_start_hour = excluded.window_start_hour, window_end_hour = excluded.window_end_hour, updated_at = now()`,
      [clientId, sequenceId, i + 1, s.delay_minutes, s.template_name, JSON.stringify(s.param_mappings || {}),
        s.window_start_hour ?? null, s.window_end_hour ?? null]
    );
  }
  await db.query('delete from sequence_steps where client_id = $1 and sequence_id = $2 and position > $3', [clientId, sequenceId, steps.length]);
  await db.query('update sequences set updated_at = now() where id = $1 and client_id = $2', [sequenceId, clientId]);
  return listSteps(db, clientId, sequenceId);
}

// Enrols the client's own contacts (others are ignored); someone already in
// the sequence is left as is. The first step is due after its own delay.
async function enrol(db, clientId, sequenceId, contactIds, source = 'manual') {
  const { rowCount } = await db.query(
    `insert into sequence_enrolments (client_id, sequence_id, contact_id, next_due_at, source)
     select $1, $2, c.id,
            now() + make_interval(mins => coalesce((select delay_minutes from sequence_steps where sequence_id = $2 and position = 1), 0)),
            $4
     from contacts c where c.client_id = $1 and c.id = any($3::uuid[])
     on conflict (sequence_id, contact_id) where status in ('active', 'paused') do nothing`,
    [clientId, sequenceId, contactIds, source]
  );
  return rowCount;
}

async function unenrol(db, clientId, sequenceId, contactIds, reason = 'Removed from the sequence') {
  const { rowCount } = await db.query(
    `update sequence_enrolments set status = 'stopped', reason = $4, next_due_at = null, updated_at = now()
     where client_id = $1 and sequence_id = $2 and contact_id = any($3::uuid[]) and status in ('active', 'paused')`,
    [clientId, sequenceId, contactIds, reason]
  );
  return rowCount;
}

// STOP / opt-out: the contact leaves every sequence at once.
async function stopForContact(db, clientId, contactId, reason) {
  await db.query(
    `update sequence_enrolments set status = 'stopped', reason = $3, next_due_at = null, updated_at = now()
     where client_id = $1 and contact_id = $2 and status in ('active', 'paused')`,
    [clientId, contactId, reason]
  );
}

async function listEnrolments(db, clientId, { sequenceId, contactId } = {}) {
  const { rows } = await db.query(
    `select e.*, c.name as contact_name, c.phone as contact_phone, s.name as sequence_name,
       (select count(*)::int from sequence_steps st where st.sequence_id = e.sequence_id) as step_count,
       (select count(*)::int from sequence_sends ss where ss.enrolment_id = e.id and ss.status = 'sent') as sent_count
     from sequence_enrolments e
     join contacts c on c.id = e.contact_id and c.client_id = e.client_id
     join sequences s on s.id = e.sequence_id and s.client_id = e.client_id
     where e.client_id = $1 and ($2::uuid is null or e.sequence_id = $2) and ($3::uuid is null or e.contact_id = $3)
     order by e.updated_at desc limit 500`,
    [clientId, sequenceId || null, contactId || null]
  );
  return rows;
}

async function resume(db, clientId, enrolmentId) {
  const { rows } = await db.query(
    `update sequence_enrolments set status = 'active', reason = null, attempts = 0, next_due_at = now(), updated_at = now()
     where id = $1 and client_id = $2 and status = 'paused' returning *`,
    [enrolmentId, clientId]
  );
  return rows[0] || null;
}

// ---- runner (privileged pool) ----

const LEASE = "interval '5 minutes'";

// Due active enrolments, leased by pushing next_due_at ahead so a second tick
// (or a crashed one) can't take the same row. due_at is the original due time.
async function claimDue(db, limit) {
  const { rows } = await db.query(
    `with due as (
       select id, next_due_at from sequence_enrolments
       where status = 'active' and next_due_at <= now()
         -- held while the account is blocked (automation-fix-plan.md A2) or has WhatsApp off
         and client_id not in (select id from clients where status = any($2::text[]) or not whatsapp_enabled)
       order by next_due_at limit $1 for update skip locked
     )
     update sequence_enrolments e set next_due_at = now() + ${LEASE}
     from due where e.id = due.id
     returning e.*, due.next_due_at as due_at`,
    [limit, BLOCKED_STATUSES]
  );
  return rows;
}

// Claims the right to send this step to this enrolment. True when claimed:
// a new row, or a row whose earlier try failed. A 'sending', 'sent' or
// 'skipped' row is never claimed again, so a step can't go out twice.
async function claimSend(db, clientId, enrolmentId, stepId) {
  const { rowCount } = await db.query(
    `insert into sequence_sends (client_id, enrolment_id, step_id, status) values ($1, $2, $3, 'sending')
     on conflict (enrolment_id, step_id) do update set status = 'sending', error = null, updated_at = now()
     where sequence_sends.status = 'failed'`,
    [clientId, enrolmentId, stepId]
  );
  return rowCount === 1;
}

async function markSend(db, clientId, enrolmentId, stepId, { status, messageId = null, error = null }) {
  await db.query(
    `insert into sequence_sends (client_id, enrolment_id, step_id, status, message_id, error) values ($1, $2, $3, $4, $5, $6)
     on conflict (enrolment_id, step_id) do update set status = excluded.status, message_id = excluded.message_id,
       error = excluded.error, updated_at = now()`,
    [clientId, enrolmentId, stepId, status, messageId, error]
  );
}

async function setEnrolment(db, clientId, id, fields) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 3}`).join(', ');
  await db.query(
    `update sequence_enrolments set ${sets}, updated_at = now() where id = $1 and client_id = $2`,
    [id, clientId, ...keys.map((k) => fields[k])]
  );
}

module.exports = {
  list, findById, create, update, remove, listSteps, findStep, saveSteps,
  enrol, unenrol, stopForContact, listEnrolments, resume,
  claimDue, claimSend, markSend, setEnrolment,
};
