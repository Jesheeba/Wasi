// Wasi's own sales leads (build-docs/features/sales-leads.md). Platform-internal:
// always the privileged pool. Every change writes its timeline event in the same
// transaction, so a card and its history cannot disagree.
const { pool } = require('../db/pool');

const LIST_LIMIT = 5000;

async function inTransaction(fn) {
  const db = await pool.connect();
  const onError = (err) => console.error('salesLeadsRepo: connection error:', err.message);
  db.on('error', onError);
  try {
    await db.query('begin');
    const result = await fn(db);
    await db.query('commit');
    return result;
  } catch (err) {
    await db.query('rollback').catch(() => {});
    throw err;
  } finally {
    db.removeListener('error', onError);
    db.release();
  }
}

const addEvent = (db, leadId, type, detail = {}, adminId = null) => db.query(
  'insert into sales_lead_events (lead_id, type, detail, admin_id) values ($1, $2, $3, $4)',
  [leadId, type, JSON.stringify(detail), adminId]
);

// follow_up_on as text: a JS Date would shift the day by the server's time zone.
const COLUMNS = `l.id, l.name, l.business_name, l.phone, l.email, l.city, l.business_type, l.team_size, l.source,
  l.stage, l.stage_since, l.lost_reason, l.follow_up_on::text as follow_up_on, l.whatsapp_consent_at, l.client_id,
  l.requested_call_at, l.call_at, l.call_booked_at, l.call_no, l.call_link, l.paused_at, l.pause_reason, l.opted_out_at, l.created_at, l.updated_at`;

async function list() {
  const { rows } = await pool.query(`select ${COLUMNS} from sales_leads l order by l.created_at desc limit ${LIST_LIMIT}`);
  return rows;
}

async function findById(id) {
  const { rows } = await pool.query(`select ${COLUMNS} from sales_leads l where l.id = $1`, [id]);
  return rows[0] || null;
}

async function listEvents(leadId) {
  const { rows } = await pool.query(
    `select e.id, e.type, e.detail, e.created_at, a.name as admin_name
       from sales_lead_events e left join admin_users a on a.id = e.admin_id
      where e.lead_id = $1 order by e.created_at desc, e.id desc limit 200`,
    [leadId]
  );
  return rows;
}

// The card that already holds this phone or email, if any.
async function findMatch({ phone, email }, exceptId = null) {
  const { rows } = await pool.query(
    `select id, name, stage from sales_leads
      where ((phone = $1) or (lower(email) = lower($2))) and ($3::uuid is null or id <> $3)
      order by (phone = $1) desc nulls last limit 1`,
    [phone || null, email || null, exceptId]
  );
  return rows[0] || null;
}

const EDITABLE = ['name', 'business_name', 'phone', 'email', 'city', 'business_type', 'team_size', 'source', 'follow_up_on'];

async function create(fields, { stage, note, whatsappConsent, adminId }) {
  return inTransaction(async (db) => {
    const { rows: [lead] } = await db.query(
      `insert into sales_leads (name, business_name, phone, email, city, business_type, team_size, source, follow_up_on, stage, whatsapp_consent_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, case when $11 then now() end) returning id`,
      [...EDITABLE.map((f) => fields[f] ?? null), stage, Boolean(whatsappConsent)]
    );
    await addEvent(db, lead.id, 'created', { stage, source: fields.source }, adminId);
    if (note) await addEvent(db, lead.id, 'note', { text: note }, adminId);
    return lead.id;
  });
}

// fields: only the ones to change. Returns false when the lead is gone.
async function update(id, fields, { whatsappConsent, adminId }) {
  const names = EDITABLE.filter((f) => f in fields);
  return inTransaction(async (db) => {
    const { rows: [before] } = await db.query(`select ${COLUMNS} from sales_leads l where id = $1 for update`, [id]);
    if (!before) return false;
    const changed = names.filter((f) => (before[f] ?? null) !== (fields[f] ?? null));
    if (whatsappConsent !== undefined && whatsappConsent !== Boolean(before.whatsapp_consent_at)) changed.push('whatsapp_consent');
    if (!changed.length) return true;
    const cols = changed.filter((f) => f !== 'whatsapp_consent');
    const sets = cols.map((f, i) => `${f} = $${i + 2}`);
    if (changed.includes('whatsapp_consent')) sets.push(`whatsapp_consent_at = ${whatsappConsent ? 'now()' : 'null'}`);
    await db.query(`update sales_leads set ${sets.join(', ')}, updated_at = now() where id = $1`, [id, ...cols.map((f) => fields[f] ?? null)]);
    const detail = { fields: changed };
    if (changed.includes('follow_up_on')) detail.follow_up_on = fields.follow_up_on ?? null;
    if (changed.includes('whatsapp_consent')) detail.whatsapp_consent = whatsappConsent;
    await addEvent(db, id, 'edited', detail, adminId);
    return true;
  });
}

async function setStage(db, id, from, to, { adminId = null, lostReason = null } = {}) {
  await db.query(
    // Moving a card is the team (or a booking) acting on it, so a pause ends here.
    `update sales_leads set stage = $2, stage_since = now(), lost_reason = $3, paused_at = null, pause_reason = null,
            updated_at = now() where id = $1`,
    [id, to, to === 'lost' ? lostReason : null]
  );
  await addEvent(db, id, 'stage', { from, to, ...(to === 'lost' && lostReason ? { reason: lostReason } : {}) }, adminId);
}

// Returns null when the lead is gone, else { moved }.
async function moveTo(id, stage, opts) {
  return inTransaction(async (db) => {
    const { rows: [lead] } = await db.query('select stage from sales_leads where id = $1 for update', [id]);
    if (!lead) return null;
    if (lead.stage === stage) return { moved: false };
    await setStage(db, id, lead.stage, stage, opts);
    return { moved: true };
  });
}

async function addNote(id, text, adminId) {
  const { rowCount } = await pool.query(
    `insert into sales_lead_events (lead_id, type, detail, admin_id)
     select id, 'note', $2, $3 from sales_leads where id = $1`,
    [id, JSON.stringify({ text }), adminId]
  );
  return rowCount > 0;
}

const remove = async (id) => (await pool.query('delete from sales_leads where id = $1', [id])).rowCount > 0;

// A stage a fresh signup may replace. Someone the team is already working stays put.
const SIGNUP_MOVES = ['didnt_book', 'webinar', 'survey', 'lost'];
const PAID = "('payment_confirmed', 'active')";

// Brings accounts and cards into step: an account unpaid for an hour becomes a
// card (or is linked to the card with the same email), and an account that has
// paid moves its card to Won, once. Partner tenants are left out.
async function syncAccounts() {
  return inTransaction(async (db) => {
    // One at a time: two open Leads pages must not both add the same account.
    await db.query("select pg_advisory_xact_lock(hashtext('sales_leads_sync'))");
    const { rows: accounts } = await db.query(
      `select c.id, c.name, c.email, c.contact_person_name, c.contact_phone, c.status, c.created_at,
              l.id as lead_id, l.stage as lead_stage
         from clients c
         left join lateral (
           select id, stage from sales_leads
            where client_id is null and lower(email) = lower(c.email)
            order by created_at desc limit 1) l on true
        where not exists (select 1 from sales_leads s where s.client_id = c.id)
          and c.signup_partner_app_id is null
          and not exists (select 1 from subscriptions s join plans p on p.id = s.plan
                           where s.client_id = c.id and p.partner_app_id is not null)
          and ((c.status = 'pending_setup' and c.created_at < now() - interval '1 hour')
            or (l.id is not null and c.status in ${PAID}))
        order by c.created_at limit 200`
    );
    for (const c of accounts) {
      if (c.lead_id) {
        await db.query('update sales_leads set client_id = $2, updated_at = now() where id = $1', [c.lead_id, c.id]);
        await addEvent(db, c.lead_id, 'signed_up', { account: c.name });
        if (c.status === 'pending_setup' && SIGNUP_MOVES.includes(c.lead_stage)) await setStage(db, c.lead_id, c.lead_stage, 'signed_up');
        continue;
      }
      const phone = (c.contact_phone || '').replace(/\D/g, '');
      // A number another card already holds is left off, not a reason to lose this one.
      const { rows: [lead] } = await db.query(
        `insert into sales_leads (name, business_name, phone, email, source, stage, stage_since, client_id, created_at)
         select $1, $2, case when length($3) between 10 and 15 and not exists (select 1 from sales_leads where phone = $3) then $3 end,
                $4, 'signup', 'signed_up', $5, $6, $5 returning id`,
        [c.contact_person_name || c.name, c.name, phone, c.email, c.created_at, c.id]
      );
      await addEvent(db, lead.id, 'created', { stage: 'signed_up', source: 'signup' });
    }
    // The account_paid event marks it done, so a card the team later moves out of
    // Won is not dragged back.
    const { rows: paid } = await db.query(
      `select l.id, l.stage from sales_leads l join clients c on c.id = l.client_id
        where c.status in ${PAID}
          and not exists (select 1 from sales_lead_events e where e.lead_id = l.id and e.type = 'account_paid')`
    );
    for (const l of paid) {
      await addEvent(db, l.id, 'account_paid');
      if (l.stage !== 'won') await setStage(db, l.id, l.stage, 'won');
    }
  });
}

/* ---------------------------------------------------- the public demo form */

// Saves someone whose number was just proved with a code. The same person again
// (same number, or the same email on a card with no number) keeps their card.
async function saveDemoForm(fields, { whatsappConsent }) {
  return inTransaction(async (db) => {
    await db.query('select pg_advisory_xact_lock(hashtext($1))', [`sales_lead:${fields.phone}`]);
    const { rows: [found] } = await db.query(
      `select id, stage from sales_leads
        where phone = $1 or (phone is null and lower(email) = lower($2))
        order by (phone = $1) desc nulls last, created_at desc limit 1 for update`,
      [fields.phone, fields.email || null]
    );
    if (!found) {
      const { rows: [lead] } = await db.query(
        `insert into sales_leads (name, business_name, phone, email, city, business_type, team_size, source, stage, whatsapp_consent_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'demo_form', 'didnt_book', case when $8 then now() end) returning id`,
        [fields.name, fields.business_name, fields.phone, fields.email, fields.city, fields.business_type, fields.team_size, Boolean(whatsappConsent)]
      );
      await addEvent(db, lead.id, 'created', { stage: 'didnt_book', source: 'demo_form' });
      return lead.id;
    }
    // Ticking the box again is a new permission, so it also lifts an earlier STOP.
    await db.query(
      `update sales_leads set name = $2, phone = $3, business_name = coalesce($4, business_name), email = coalesce($5, email),
              city = coalesce($6, city), business_type = coalesce($7, business_type), team_size = coalesce($8, team_size),
              whatsapp_consent_at = case when $9 then now() else whatsapp_consent_at end,
              opted_out_at = case when $9 then null else opted_out_at end, updated_at = now()
        where id = $1`,
      [found.id, fields.name, fields.phone, fields.business_name, fields.email, fields.city, fields.business_type, fields.team_size, Boolean(whatsappConsent)]
    );
    await addEvent(db, found.id, 'demo_form');
    if (['webinar', 'survey', 'lost'].includes(found.stage)) await setStage(db, found.id, found.stage, 'didnt_book');
    return found.id;
  });
}

// The time they asked for. Returns null when the lead is gone.
async function requestCall(id, at) {
  return inTransaction(async (db) => {
    const { rows: [lead] } = await db.query('select stage from sales_leads where id = $1 for update', [id]);
    if (!lead) return null;
    await db.query(
      `update sales_leads set requested_call_at = $2, updated_at = now(),
              source = case when source in ('webinar', 'survey') then 'demo_form' else source end where id = $1`, [id, at]);
    await addEvent(db, id, 'call_requested', { at });
    if (lead.stage !== 'new') await setStage(db, id, lead.stage, 'new');
    return id;
  });
}

/* ------------------------------------------------------- booked demo calls */

const CALL_MINUTES = 45;

// Other leads' calls near this time, as [start, end] in ms.
async function callsBetween(from, to, exceptId, db = pool) {
  const { rows } = await db.query(
    `select call_at from sales_leads where call_at > $1::timestamptz - interval '${CALL_MINUTES} minutes' and call_at < $2 and id is distinct from $3`,
    [new Date(from), new Date(to), exceptId]);
  return rows.map((r) => [r.call_at.getTime(), r.call_at.getTime() + CALL_MINUTES * 60_000]);
}

// Holds the time before Google is asked, one booking at a time, so two people
// cannot get the same one. Answers { gone } | { wait } | { clash } | the call as
// it was ({ before }) with the event to make or move. The link stays empty until
// Google has answered.
async function holdCall(id, at, { allowOverlap, newEventId }) {
  return inTransaction(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext('sales_lead_calls'))");
    const { rows: [lead] } = await db.query('select id, call_at, call_link, call_event_id from sales_leads where id = $1 for update', [id]);
    if (!lead) return { gone: true };
    if (lead.call_at && !lead.call_link) return { wait: true };
    const start = new Date(at).getTime();
    const near = await callsBetween(start, start + CALL_MINUTES * 60_000, id, db);
    if (near.some(([s]) => s === start) || (near.length && !allowOverlap)) return { clash: near.some(([s]) => s === start) ? 'same' : 'overlap' };
    const moving = Boolean(lead.call_event_id) && lead.call_at > new Date();
    const eventId = moving ? lead.call_event_id : newEventId;
    await db.query('update sales_leads set call_at = $2, call_link = null, call_event_id = $3, updated_at = now() where id = $1', [id, at, eventId]);
    return { before: lead, moving, eventId };
  });
}
// Google refused: the call is again what it was.
const releaseCall = (before) => pool.query(
  'update sales_leads set call_at = $2, call_link = $3, call_event_id = $4, updated_at = now() where id = $1',
  [before.id, before.call_at, before.call_link, before.call_event_id]);

// False when the card was deleted meanwhile.
async function confirmCall(id, { at, link, eventId, movedFrom, adminId }) {
  return inTransaction(async (db) => {
    const { rows: [lead] } = await db.query('select stage from sales_leads where id = $1 for update', [id]);
    if (!lead) return false;
    await db.query(
      `update sales_leads set call_link = $2, call_event_id = $3, call_booked_at = now(), call_no = call_no + 1, requested_call_at = null,
              paused_at = null, pause_reason = null, updated_at = now(),
              source = case when source in ('webinar', 'survey') then 'demo_form' else source end where id = $1`, [id, link, eventId]);
    await addEvent(db, id, movedFrom ? 'call_moved' : 'call_booked', { at, ...(movedFrom ? { from: movedFrom } : {}) }, adminId);
    if (!['new', 'contacted'].includes(lead.stage)) await setStage(db, id, lead.stage, 'new', { adminId });
    return true;
  });
}

// Takes a coming call off the card. Null when there is none.
async function dropCall(id, adminId) {
  return inTransaction(async (db) => {
    const { rows: [lead] } = await db.query(
      'select call_at, call_event_id from sales_leads where id = $1 and call_at > now() and call_link is not null for update', [id]);
    if (!lead) return null;
    await db.query('update sales_leads set call_at = null, call_link = null, call_event_id = null, call_booked_at = null, updated_at = now() where id = $1', [id]);
    await addEvent(db, id, 'call_cancelled', { at: lead.call_at }, adminId);
    return lead;
  });
}

// Bookings cut off by a restart: they become a request again, for the team.
async function takeUnfinishedCalls() {
  return inTransaction(async (db) => {
    const { rows } = await db.query(
      `select id, call_at, call_event_id from sales_leads
        where call_at is not null and call_link is null and updated_at < now() - interval '10 minutes' for update skip locked`);
    for (const l of rows) {
      await db.query('update sales_leads set requested_call_at = call_at, call_at = null, call_event_id = null, call_booked_at = null, updated_at = now() where id = $1', [l.id]);
      await addEvent(db, l.id, 'call_requested', { at: l.call_at });
    }
    return rows;
  });
}

const CODE_LIFE = "interval '10 minutes'";
const CODE_LIMITS = { phone: 3, ip: 5, day: 100 };

// Counts and adds in one step, so requests at the same moment cannot pass the
// limits together. Returns null when a limit is reached.
async function addCode({ phone, codeHash, ip }) {
  return inTransaction(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext('sales_lead_codes'))");
    const { rows: [n] } = await db.query(
      `select count(*) filter (where phone = $1 and created_at > now() - interval '1 hour')::int as phone,
              count(*) filter (where ip = $2 and created_at > now() - interval '1 hour')::int as ip,
              count(*)::int as day
         from sales_lead_codes where created_at > now() - interval '1 day'`, [phone, ip || null]);
    if (n.phone >= CODE_LIMITS.phone || n.ip >= CODE_LIMITS.ip || n.day >= CODE_LIMITS.day) return null;
    const { rows: [row] } = await db.query(
      'insert into sales_lead_codes (phone, code_hash, ip) values ($1, $2, $3) returning id', [phone, codeHash, ip || null]);
    return row.id;
  });
}

// Every try is counted before the answer, so five is the most anyone gets.
async function useCode(phone, codeHash) {
  const { rows: [row] } = await pool.query(
    `update sales_lead_codes set tries = tries + 1, used_at = case when code_hash = $2 then now() end
      where id = (select id from sales_lead_codes where phone = $1 order by created_at desc limit 1)
        and used_at is null and tries < 5 and created_at > now() - ${CODE_LIFE}
      returning used_at`, [phone, codeHash]);
  return Boolean(row?.used_at);
}

const purgeCodes = () => pool.query("delete from sales_lead_codes where created_at < now() - interval '2 days'");

/* ------------------------------------------------ webinar and survey forms */

// These numbers are not proved, so an existing card only gets a line in its
// history: a stranger must not be able to change someone else's details.
async function saveOpenForm(kind, fields, detail) {
  return inTransaction(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext('sales_lead_forms'))");
    const { rows: [found] } = await db.query(
      `select id from sales_leads where phone = $1 or lower(email) = lower($2) order by (phone = $1) desc nulls last limit 1`,
      [fields.phone, fields.email]);
    let id = found?.id;
    if (!id) {
      ({ rows: [{ id }] } = await db.query(
        `insert into sales_leads (name, business_name, phone, email, source, stage) values ($1, $2, $3, $4, $5, $5) returning id`,
        [fields.name, fields.business_name, fields.phone, fields.email, kind]));
      await addEvent(db, id, 'created', { stage: kind, source: kind });
    }
    await addEvent(db, id, kind, detail);
    return id;
  });
}

/* --------------------------------------------------- replies and follow-ups */

// Someone wrote to Wasi's own number. A pause and its event happen once, not
// for every message; customers (won) are left alone unless they say STOP.
async function noteReply(phone, text) {
  return inTransaction(async (db) => {
    const { rows: [lead] } = await db.query(
      `update sales_leads set paused_at = now(), pause_reason = 'reply', updated_at = now()
        where phone = $1 and stage <> 'won' and pause_reason is distinct from 'reply' returning id`, [phone]);
    if (lead) await addEvent(db, lead.id, 'replied', { text: String(text || '').slice(0, 300) });
    return Boolean(lead);
  });
}

async function optOut(match, via) {
  return inTransaction(async (db) => {
    const { rows: [lead] } = await db.query(
      `update sales_leads set opted_out_at = now(), updated_at = now()
        where ${match.id ? 'id' : 'phone'} = $1 and opted_out_at is null returning id`, [match.id || match.phone]);
    if (lead) await addEvent(db, lead.id, 'opted_out', { via });
    return Boolean(lead);
  });
}

// Returns false when the lead is gone.
async function setPaused(id, paused, adminId) {
  return inTransaction(async (db) => {
    const { rows: [lead] } = await db.query('select paused_at from sales_leads where id = $1 for update', [id]);
    if (!lead) return false;
    if (Boolean(lead.paused_at) === paused) return true;
    await db.query(`update sales_leads set paused_at = case when $2 then now() end, pause_reason = case when $2 then 'team' end,
                           updated_at = now() where id = $1`, [id, paused]);
    await addEvent(db, id, paused ? 'paused' : 'resumed', {}, adminId);
    return true;
  });
}

module.exports = {
  list, findById, listEvents, findMatch, create, update, moveTo, addNote, remove, syncAccounts,
  callsBetween, holdCall, releaseCall, confirmCall, dropCall, takeUnfinishedCalls, CALL_MINUTES,
  saveDemoForm, requestCall, addCode, useCode, purgeCodes, saveOpenForm, noteReply, optOut, setPaused,
};
