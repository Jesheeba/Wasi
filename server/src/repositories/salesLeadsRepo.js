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
  l.created_at, l.updated_at`;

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
    'update sales_leads set stage = $2, stage_since = now(), lost_reason = $3, updated_at = now() where id = $1',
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

module.exports = { list, findById, listEvents, findMatch, create, update, moveTo, addNote, remove, syncAccounts };
