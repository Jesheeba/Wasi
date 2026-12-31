// Renewal check (build-docs/features/renewal-check.md). An account that paid
// through Wasi (a subscription with renews_at) is suspended some days after
// its paid month ends (billing_settings.online_grace_days), with
// auto_suspended_for_nonpayment so paying lifts it (subscriptionPayment.js).
// Accounts with no dated subscription (offline billing) and rows with
// renewal_checked = false are never touched. Extra time given in admin
// (payment_hold_until, last day included) comes first. A channel paid on its
// own (addon_channel, fair-plan-changes.md) is not the plan: it follows the
// same dates, but only that channel stops.
// Privileged pool, scoped by client_id.
const { pool } = require('../db/pool');
const { inTransaction } = require('../utils/transaction');
const clientsRepo = require('../repositories/clientsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const { UNPAID_CLEARED } = require('./unpaidCountdown');
const { istDate } = require('../utils/istDate');

// The latest paid period per client ('cancelled' still paid up to its end).
// Milliseconds: an upgrade copies the end date through JavaScript, and must win the tie.
const LATEST_PAID = `select distinct on (client_id) client_id, plan, renews_at, renewal_checked
  from subscriptions where status in ('active', 'cancelled') and renews_at is not null and addon_channel is null
  order by client_id, date_trunc('milliseconds', renews_at) desc, created_at desc`;

// When service is switched off. billingRules.onlineOffAt is the same rule for the admin forecast.
const offAt = (s) => `greatest(${s}.renews_at + make_interval(hours => 24 * b.online_grace_days),
  (c.payment_hold_until + 1)::timestamp at time zone 'Asia/Kolkata')`;
const OFF_AT = offAt('s');

// { paidUntil, graceEndsAt, lapsed, plan, addOn } for a checked account, else
// null. addOn: only this channel is paid here, and only it stops.
async function status(clientId) {
  const { rows: [row] } = await pool.query(
    `select s.*, ${OFF_AT} as off_at
       from (select client_id, plan, renews_at, null as addon_channel
               from (${LATEST_PAID.replace('order by', 'and client_id = $1 order by')}) m where renewal_checked
             union all
             select client_id, plan, renews_at, addon_channel from subscriptions
              where client_id = $1 and addon_channel is not null and status in ('active', 'cancelled') and renews_at is not null) s
       join clients c on c.id = s.client_id cross join billing_settings b
      order by (s.addon_channel is null) desc, s.renews_at desc limit 1`, [clientId]);
  if (!row) return null;
  return {
    paidUntil: row.renews_at, graceEndsAt: row.off_at, lapsed: new Date(row.renews_at) < new Date(), plan: row.plan, addOn: row.addon_channel,
  };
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

// Hourly. The same dates for a channel paid on its own: only that channel is
// switched off, unless it is paid for in another way. 'lapsed' is written so a
// later switch by an admin is left alone. Under the client row, so a payment
// confirmed at the same moment is not undone. Returns how many ended.
async function endLapsedAddons(now = new Date()) {
  const due = `from subscriptions s join clients c on c.id = s.client_id cross join billing_settings b
    where s.addon_channel is not null and s.status in ('active', 'cancelled') and ${OFF_AT} <= $1::timestamptz`;
  const { rows: clients } = await pool.query(`select distinct s.client_id ${due}`, [now]);
  let count = 0;
  for (const { client_id: clientId } of clients) {
    try {
      const ended = await inTransaction(async (db) => {
        await db.query('select 1 from clients where id = $1 for no key update', [clientId]);
        const { rows } = await db.query(
          `update subscriptions set status = 'lapsed' where id in (select s.id ${due} and s.client_id = $2)
           returning addon_channel, renews_at`, [now, clientId]);
        for (const channel of new Set(rows.map((r) => r.addon_channel))) {
          await db.query(
            `update clients c set ${channel}_enabled = false from billing_settings b
              where c.id = $1 and not exists (
                select 1 from subscriptions m join plans p on p.id = m.plan
                 where m.client_id = c.id and m.status in ('active', 'cancelled') and ${offAt('m')} > $2::timestamptz
                   and (m.addon_channel = $3 or (m.addon_channel is null and p.${channel})))
                and not ($3 = 'instagram' and exists (
                  select 1 from feature_grants g where g.client_id = c.id and g.closed_at is null and g.turned_on and g.ends_at > $2::timestamptz))`,
            [clientId, now, channel]);
        }
        return rows;
      });
      count += ended.length;
      for (const r of ended) {
        await auditLogRepo.record({ actor_type: 'system', actor_id: clientId, action: 'addon_lapsed', target: `${clientId}: ${r.addon_channel} paid until ${new Date(r.renews_at).toISOString()}` });
      }
    } catch (err) {
      console.error(`renewalCheck: the separately paid channel of ${clientId} could not be ended:`, err.message);
    }
  }
  return count;
}

// An admin reactivating the account by hand moves it to offline billing:
// the check stops until it pays through Wasi again (a new, checked row).
async function stopChecking(db, clientId) {
  await db.query('update subscriptions set renewal_checked = false where client_id = $1 and renewal_checked and addon_channel is null', [clientId]);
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
// cover, the end of a running trial, or now. exceptOrderId: the order being
// confirmed, or null. addonChannel: only what is paid here for that channel counts.
async function nextPeriodStart(clientId, exceptOrderId = null, addonChannel = null, db = pool) {
  const { rows: [r] } = await db.query(
    `select greatest(now(),
       (select trial_ends_at from clients where id = $1 and $3::text is null),
       (select max(s.renews_at) from subscriptions s join plans p on p.id = s.plan
         where s.client_id = $1 and s.status in ('active', 'cancelled')
           and ($2::text is null or s.payment_provider_ref is distinct from $2)
           and ($3::text is null or s.addon_channel = $3
                or (s.addon_channel is null and case $3 when 'whatsapp' then p.whatsapp else p.instagram end))),
       (select (max(covers_until) + 1)::timestamp at time zone 'Asia/Kolkata' from offline_payments
         where client_id = $1 and voided_at is null and $3::text is null)) as start`, [clientId, exceptOrderId, addonChannel]);
  return new Date(r.start);
}

module.exports = { status, suspendLapsed, endLapsedAddons, stopChecking, markPaidOffline, nextPeriodStart };
