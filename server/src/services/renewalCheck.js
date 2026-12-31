// Renewal check (build-docs/features/renewal-check.md). An account that paid
// through Wasi (a subscription with renews_at) is suspended some days after
// its paid month ends (billing_settings.online_grace_days), with
// auto_suspended_for_nonpayment so paying lifts it (subscriptionPayment.js).
// Accounts with no dated subscription (offline billing) and rows with
// renewal_checked = false are never touched. Extra time given in admin
// (payment_hold_until, last day included) comes first.
// Privileged pool, scoped by client_id.
const { pool } = require('../db/pool');
const clientsRepo = require('../repositories/clientsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const { UNPAID_CLEARED } = require('./unpaidCountdown');
const { istDate } = require('../utils/istDate');

// The latest paid period per client ('cancelled' still paid up to its end).
const LATEST_PAID = `select distinct on (client_id) client_id, renews_at, renewal_checked
  from subscriptions where status in ('active', 'cancelled') and renews_at is not null
  order by client_id, renews_at desc`;

// When service is switched off. billingRules.onlineOffAt is the same rule for the admin forecast.
const OFF_AT = `greatest(s.renews_at + make_interval(hours => 24 * b.online_grace_days),
  (c.payment_hold_until + 1)::timestamp at time zone 'Asia/Kolkata')`;

// { paidUntil, graceEndsAt, lapsed } for a checked account, else null.
async function status(clientId) {
  const { rows: [row] } = await pool.query(
    `select s.renews_at, ${OFF_AT} as off_at
       from (${LATEST_PAID.replace('order by', 'and client_id = $1 order by')}) s
       join clients c on c.id = s.client_id cross join billing_settings b
      where s.renewal_checked`, [clientId]);
  if (!row) return null;
  return { paidUntil: row.renews_at, graceEndsAt: row.off_at, lapsed: new Date(row.renews_at) < new Date() };
}

// Hourly (paymentReminderRunner). Returns how many accounts were suspended.
async function suspendLapsed(now = new Date()) {
  const { rows } = await pool.query(
    `update clients c set status = 'suspended', auto_suspended_for_nonpayment = true
       from (${LATEST_PAID}) s cross join billing_settings b
      where s.client_id = c.id and s.renewal_checked
        and ${OFF_AT} <= $1::timestamptz
        and c.status in ('active', 'payment_confirmed')
      returning c.id, s.renews_at`, [now]);
  for (const r of rows) {
    try {
      await auditLogRepo.record({ actor_type: 'system', actor_id: r.id, action: 'renewal_lapsed', target: `${r.id}: paid until ${new Date(r.renews_at).toISOString()}` });
    } catch (err) {
      console.error(`renewalCheck: ${r.id} was switched off but not written to the audit log:`, err.message);
    }
  }
  return rows.length;
}

// An admin reactivating the account by hand moves it to offline billing:
// the check stops until it pays through Wasi again (a new, checked row).
async function stopChecking(db, clientId) {
  await db.query('update subscriptions set renewal_checked = false where client_id = $1 and renewal_checked', [clientId]);
}

// The client paid outside Wasi: admin pressed Paid, or saved an offline
// payment. Ends the Unpaid countdown and any extra time. Service comes back
// only if non-payment switched it off, never after an admin's own suspension.
async function markPaidOffline(db, client) {
  await stopChecking(db, client.id);
  return clientsRepo.update(db, client.id, {
    ...UNPAID_CLEARED,
    paid_confirmed_on: istDate(),
    ...(client.auto_suspended_for_nonpayment ? { status: 'active', auto_suspended_for_nonpayment: false } : {}),
  });
}

// Start of a new paid period: the end of the current one if it is still
// running (paying early loses no days), the day after an offline payment's
// cover, the end of a running trial, or now.
async function nextPeriodStart(clientId, exceptOrderId, db = pool) {
  const { rows: [r] } = await db.query(
    `select greatest(now(),
       (select trial_ends_at from clients where id = $1),
       (select max(renews_at) from subscriptions where client_id = $1 and status in ('active', 'cancelled')
          and payment_provider_ref is distinct from $2),
       (select (max(covers_until) + 1)::timestamp at time zone 'Asia/Kolkata' from offline_payments
         where client_id = $1 and voided_at is null)) as start`, [clientId, exceptOrderId]);
  return new Date(r.start);
}

module.exports = { status, suspendLapsed, stopChecking, markPaidOffline, nextPeriodStart };
