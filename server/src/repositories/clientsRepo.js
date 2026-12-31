const { pool } = require('../db/pool');

// Every function takes `db` first - see tagsRepo.js's module comment for the
// convention. findById/update explicitly select a column list that excludes
// password_hash (no caller anywhere needs it back from these two - auth.js's
// login/register paths use findByEmail instead, which does need it and stays
// unrestricted) so they're safe to run under the restricted role even though
// nothing routes them there today beyond onboarding.js's own-client-row read
// and update.
const SAFE_COLUMNS = `id, name, email, status, tenant_slug, created_at, email_verified,
  contact_person_name, contact_phone, company_details,
  developer_name, developer_phone, developer_email,
  integration_requirements, additional_notes,
  activated_at, payment_status, payment_marked_unpaid_at,
  payment_warning_sent_at, auto_suspended_for_nonpayment, last_reminder_sent_on,
  last_login_at, trial_ends_at, instagram_enabled, whatsapp_enabled,
  payment_hold_until::text as payment_hold_until, billing_reminders,
  payment_last_step_day, payment_told_at, paid_confirmed_on::text as paid_confirmed_on`;

async function list(db) {
  const { rows } = await db.query(`select ${SAFE_COLUMNS} from clients order by created_at desc`);
  return rows;
}

async function findById(db, id) {
  const { rows } = await db.query(`select ${SAFE_COLUMNS} from clients where id = $1`, [id]);
  return rows[0] || null;
}

// Inside a transaction on the privileged pool: no payment, hourly check or
// other admin changes this client until it ends. Lock order: client, coupon, invoice.
async function lockById(db, id) {
  await db.query('select 1 from clients where id = $1 for no key update', [id]);
  return findById(db, id);
}

// Pre-auth (login/register/forgot-password) - needs password_hash, so this
// intentionally is NOT column-restricted. Only ever called with the
// privileged pool, before req.clientId (and therefore req.db) exist.
async function findByEmail(db, email) {
  const { rows } = await db.query('select * from clients where email = $1', [email]);
  return rows[0] || null;
}

async function slugExists(db, tenant_slug) {
  const { rowCount } = await db.query('select 1 from clients where tenant_slug = $1', [tenant_slug]);
  return rowCount > 0;
}

async function create(db, {
  name, email, tenant_slug, status, password_hash,
  contact_person_name, contact_phone, company_details,
  developer_name, developer_phone, developer_email,
  integration_requirements, additional_notes,
}) {
  const { rows } = await db.query(
    `insert into clients (
       name, email, tenant_slug, status, password_hash,
       contact_person_name, contact_phone, company_details,
       developer_name, developer_phone, developer_email,
       integration_requirements, additional_notes
     )
     values ($1, $2, $3, coalesce($4, 'pending_setup'), $5, $6, $7, $8, $9, $10, $11, $12, $13)
     returning ${SAFE_COLUMNS}`,
    [
      name, email, tenant_slug, status, password_hash || null,
      contact_person_name || null, contact_phone || null, company_details || null,
      developer_name || null, developer_phone || null, developer_email || null,
      integration_requirements || null, additional_notes || null,
    ]
  );
  return rows[0];
}

async function update(db, id, fields) {
  const columns = Object.keys(fields);
  if (columns.length === 0) return findById(db, id);

  const setClause = columns.map((col, i) => `${col} = $${i + 2}`).join(', ');
  const values = columns.map((col) => fields[col]);
  const { rows } = await db.query(
    `update clients set ${setClause} where id = $1 returning ${SAFE_COLUMNS}`,
    [id, ...values]
  );
  return rows[0] || null;
}

async function remove(db, id) {
  const { rowCount } = await db.query('delete from clients where id = $1', [id]);
  return rowCount > 0;
}

// ---- Admin billing (admin-billing-spec.md). Privileged pool: these read and
// write admin-only tables. ----

// Everything services/billingRules.js and reminderAudience.js decide on, for
// each account that is on, on trial, or switched off for not paying. One query,
// so the runner and the admin screens see the same facts. Plan and online_until
// are the account's plan: a channel paid on its own (addon_channel) is left out,
// so a client billed offline who pays one channel here stays offline.
async function listBilling(id = null) {
  const { rows } = await pool.query(
    `select c.*, c.last_reminder_sent_on::text as last_reminder_sent_on,
            coalesce(nullif(c.contact_phone, ''), nullif(regexp_replace(w.display_phone_number, '\\D', '', 'g'), '')) as phone,
            p.plan, p.api_only,
            s.renews_at as online_until, s.renewal_checked,
            o.covers_until::text as offline_until,
            least(i.first_paid, o.first_paid) as first_paid_at,
            i.refund_inr, i.refund_of_inr,
            n.last_ok_warning_at, n.last_auto_reminder_at,
            lw.created_at as last_warning_at, lw.status as last_warning_status,
            lm.message as last_message
       from (select ${SAFE_COLUMNS} from clients
              where ($1::uuid is null or id = $1)
                and (status in ('active', 'payment_confirmed', 'trial') or (status = 'suspended' and auto_suspended_for_nonpayment))) c
       left join lateral (select display_phone_number from wabas where client_id = c.id order by created_at desc limit 1) w on true
       left join lateral (
         select x.plan, pl.api_only from subscriptions x join plans pl on pl.id = x.plan
          where x.client_id = c.id and x.addon_channel is null and (x.status in ('active', 'trial') or (x.status = 'cancelled' and x.renews_at is not null))
          order by x.created_at desc limit 1) p on true
       left join lateral (
         select renews_at, renewal_checked from subscriptions
          where client_id = c.id and status in ('active', 'cancelled') and renews_at is not null and addon_channel is null
          order by date_trunc('milliseconds', renews_at) desc, created_at desc limit 1) s on true
       left join lateral (
         select max(covers_until) as covers_until, min(paid_on)::timestamp at time zone 'Asia/Kolkata' as first_paid
           from offline_payments where client_id = c.id and voided_at is null) o on true
       left join lateral (
         select min(created_at) filter (where not exists (
                  select 1 from subscriptions a where a.id = invoices.subscription_id and a.addon_channel is not null)) as first_paid,
                (array_agg(refunded_inr order by created_at desc))[1] as refund_inr,
                (array_agg(amount_inr order by created_at desc))[1] as refund_of_inr
           from invoices where client_id = c.id and status in ('paid', 'refunded')) i on true
       left join lateral (
         select max(created_at) filter (where kind = 'suspension_warning' and status <> 'failed') as last_ok_warning_at,
                max(created_at) filter (where kind = 'payment_reminder' and trigger <> 'manual_bulk') as last_auto_reminder_at
           from payment_notifications where client_id = c.id) n on true
       left join lateral (
         select created_at, status from payment_notifications
          where client_id = c.id and kind = 'suspension_warning' order by created_at desc limit 1) lw on true
       left join lateral (
         select json_build_object('kind', kind, 'status', status, 'at', created_at, 'error', error_message) as message
           from payment_notifications where client_id = c.id order by created_at desc limit 1) lm on true
      order by lower(c.name), c.id`, [id]);
  return rows;
}

// The claims below are single conditional updates made BEFORE a message is
// sent: of two checks running at once, only one gets the row.

// One reminder a day per client; refused too if the account changed since the
// list was made. followUp: a step after "Unpaid", which "no reminders" does not
// stop. auto: tried once a day even when it fails; only an admin tries again.
async function claimReminder(id, day, { followUp = false, auto = false } = {}) {
  const { rowCount } = await pool.query(
    `update clients set last_reminder_sent_on = $2::date
      where id = $1 and status = 'active' and (billing_reminders or $3)
        and (payment_hold_until is null or payment_hold_until < $2::date)
        and last_reminder_sent_on is distinct from $2::date
        and not ($4 and exists (
          select 1 from payment_notifications n where n.client_id = $1 and n.kind = 'payment_reminder' and n.trigger <> 'manual_bulk'
            and (n.created_at at time zone 'Asia/Kolkata')::date = $2::date))`, [id, day, followUp, auto]);
  return rowCount > 0;
}

// The send failed, so the client was not reminded today.
async function releaseReminder(id, day) {
  await pool.query('update clients set last_reminder_sent_on = null where id = $1 and last_reminder_sent_on = $2::date', [id, day]);
}

// JS dates hold milliseconds, the column microseconds.
const sameTime = (col, n) => `date_trunc('milliseconds', ${col}) is not distinct from $${n}::timestamptz`;

// One follow-up message. c is the row the decision was made on; any change
// since (Paid pressed, another check, extra time) makes the claim fail.
async function claimFollowUp(c, { step, warning, now }) {
  const { rowCount } = await pool.query(
    `update clients set payment_last_step_day = $2,
            payment_warning_sent_at = case when $3::boolean then $4::timestamptz else payment_warning_sent_at end
      where id = $1 and status = $5 and payment_status = $6 and payment_last_step_day = $7
        and ${sameTime('payment_marked_unpaid_at', 8)} and ${sameTime('payment_warning_sent_at', 9)}
        and payment_hold_until is not distinct from $10::date`,
    [c.id, step, warning, now, c.status, c.payment_status, c.payment_last_step_day, c.payment_marked_unpaid_at, c.payment_warning_sent_at, c.payment_hold_until]);
  return rowCount > 0;
}

async function claimSuspension(c) {
  const { rowCount } = await pool.query(
    `update clients set status = 'suspended', auto_suspended_for_nonpayment = true
      where id = $1 and status = 'active' and payment_status = 'unpaid'
        and ${sameTime('payment_marked_unpaid_at', 2)} and payment_hold_until is not distinct from $3::date`,
    [c.id, c.payment_marked_unpaid_at, c.payment_hold_until]);
  return rowCount > 0;
}

// Session invalidation (password reset item 3) - same reasoning as
// adminUsersRepo.bumpTokenVersion: a separate call, not folded into
// update(), so a caller changing password_hash is the one deciding to also
// kill every live session, not an implicit side effect of update() itself.
async function bumpTokenVersion(db, id) {
  await db.query('update clients set token_version = token_version + 1 where id = $1', [id]);
}

// Dormant-client visibility - set on every successful owner login
// (routes/auth.js's POST /login), same naming/shape as
// teamMembersRepo.touchLastLogin. Always called with the privileged pool
// (login runs before req.clientId/req.db exist), same as findByEmail above.
async function touchLastLogin(db, id) {
  await db.query('update clients set last_login_at = now() where id = $1', [id]);
}

module.exports = {
  list, findById, lockById, findByEmail, slugExists, create, update, remove,
  listBilling, claimReminder, releaseReminder, claimFollowUp, claimSuspension,
  bumpTokenVersion, touchLastLogin,
};
