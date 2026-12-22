// Renewal check (build-docs/features/renewal-check.md). An account that paid
// through Wasi (a subscription with renews_at) is suspended GRACE_DAYS after
// its paid month ends, with auto_suspended_for_nonpayment so paying lifts it
// (subscriptionPayment.js). Accounts with no dated subscription (offline
// billing) and rows with renewal_checked = false are never touched.
// Privileged pool, scoped by client_id.
const { pool } = require('../db/pool');
const auditLogRepo = require('../repositories/auditLogRepo');

const GRACE_DAYS = 3;

// The latest paid period per client ('cancelled' still paid up to its end).
const LATEST_PAID = `select distinct on (client_id) client_id, renews_at, renewal_checked
  from subscriptions where status in ('active', 'cancelled') and renews_at is not null
  order by client_id, renews_at desc`;

// { paidUntil, graceEndsAt } for a checked account, else null.
async function status(clientId) {
  const { rows: [row] } = await pool.query(`select * from (${LATEST_PAID}) s where client_id = $1`, [clientId]);
  if (!row?.renewal_checked) return null;
  const graceEndsAt = new Date(new Date(row.renews_at).getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000);
  return { paidUntil: row.renews_at, graceEndsAt, lapsed: new Date(row.renews_at) < new Date() };
}

// Hourly (paymentReminderRunner). Returns how many accounts were suspended.
async function suspendLapsed() {
  const { rows } = await pool.query(
    `update clients c set status = 'suspended', auto_suspended_for_nonpayment = true
       from (${LATEST_PAID}) s
      where s.client_id = c.id and s.renewal_checked
        and s.renews_at + make_interval(days => $1) < now()
        and c.status in ('active', 'payment_confirmed')
      returning c.id, s.renews_at`, [GRACE_DAYS]);
  for (const r of rows) {
    await auditLogRepo.record({ actor_type: 'system', actor_id: r.id, action: 'renewal_lapsed', target: `${r.id}: paid until ${new Date(r.renews_at).toISOString()}` });
  }
  return rows.length;
}

// An admin reactivating the account by hand moves it to offline billing:
// the check stops until it pays through Wasi again (a new, checked row).
async function stopChecking(db, clientId) {
  await db.query('update subscriptions set renewal_checked = false where client_id = $1 and renewal_checked', [clientId]);
}

// Start of a new paid period: the end of the current one if it is still
// running (paying early loses no days), the end of a running trial, or now.
async function nextPeriodStart(clientId, exceptOrderId) {
  const { rows: [r] } = await pool.query(
    `select greatest(now(),
       (select trial_ends_at from clients where id = $1),
       (select max(renews_at) from subscriptions where client_id = $1 and status in ('active', 'cancelled')
          and payment_provider_ref is distinct from $2)) as start`, [clientId, exceptOrderId]);
  return new Date(r.start);
}

module.exports = { GRACE_DAYS, status, suspendLapsed, stopChecking, nextPeriodStart };
