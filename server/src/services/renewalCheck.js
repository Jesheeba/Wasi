// Renewal check (build-docs/features/renewal-check.md). An account that paid
// through Wasi (a subscription with renews_at) is suspended GRACE_DAYS after
// its paid month ends, with auto_suspended_for_nonpayment so paying lifts it
// (subscriptionPayment.js). Accounts with no dated subscription (offline
// billing) and rows with renewal_checked = false are never touched.
// Privileged pool, scoped by client_id.
const { pool } = require('../db/pool');
const auditLogRepo = require('../repositories/auditLogRepo');

const GRACE_DAYS = 3;

// The latest paid period per client ('cancelled' still paid up to its end). A
// channel paid on its own (addon_channel, fair-plan-changes.md) is not the plan.
// Milliseconds: an upgrade copies the end date through JavaScript, and must win the tie.
const LATEST_PAID = `select distinct on (client_id) client_id, plan, renews_at, renewal_checked
  from subscriptions where status in ('active', 'cancelled') and renews_at is not null and addon_channel is null
  order by client_id, date_trunc('milliseconds', renews_at) desc, created_at desc`;

// { paidUntil, graceEndsAt, lapsed, plan, addOn } for a checked account, else null.
// addOn: only this channel is paid here, and only it stops.
async function status(clientId) {
  let { rows: [row] } = await pool.query(`select *, null as addon_channel from (${LATEST_PAID}) s where client_id = $1`, [clientId]);
  if (!row?.renewal_checked) {
    ({ rows: [row] } = await pool.query(
      `select plan, renews_at, addon_channel from subscriptions
        where client_id = $1 and status in ('active', 'cancelled') and addon_channel is not null order by renews_at desc limit 1`, [clientId]));
  }
  if (!row) return null;
  const graceEndsAt = new Date(new Date(row.renews_at).getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000);
  return { paidUntil: row.renews_at, graceEndsAt, lapsed: new Date(row.renews_at) < new Date(), plan: row.plan, addOn: row.addon_channel };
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

// Same rule for a channel paid on its own: only that channel is switched off.
// 'lapsed' is written so a later switch by an admin is left alone.
async function endLapsedAddons() {
  const { rows } = await pool.query(
    `with ended as (
       update subscriptions s set status = 'lapsed'
        where s.addon_channel is not null and s.status in ('active', 'cancelled') and s.renews_at + make_interval(days => $1) < now()
        returning s.client_id, s.addon_channel, s.renews_at)
     select e.* from ended e
      where not exists (select 1 from subscriptions n where n.client_id = e.client_id and n.addon_channel = e.addon_channel
                          and n.status in ('active', 'cancelled') and n.renews_at + make_interval(days => $1) >= now())
        and not exists (select 1 from subscriptions m join plans p on p.id = m.plan
                         where m.client_id = e.client_id and m.addon_channel is null and m.status in ('active', 'cancelled')
                           and m.renews_at > now() and case e.addon_channel when 'whatsapp' then p.whatsapp else p.instagram end)`, [GRACE_DAYS]);
  for (const r of rows) {
    const column = r.addon_channel === 'whatsapp' ? 'whatsapp_enabled' : 'instagram_enabled';
    await pool.query(`update clients set ${column} = false where id = $1`, [r.client_id]);
    await auditLogRepo.record({ actor_type: 'system', actor_id: r.client_id, action: 'addon_lapsed', target: `${r.client_id}: ${r.addon_channel} paid until ${new Date(r.renews_at).toISOString()}` });
  }
  return rows.length;
}

// An admin reactivating the account by hand moves it to offline billing:
// the check stops until it pays through Wasi again (a new, checked row).
async function stopChecking(db, clientId) {
  await db.query('update subscriptions set renewal_checked = false where client_id = $1 and renewal_checked and addon_channel is null', [clientId]);
}

// Start of a new paid period: the end of the current one if it is still
// running (paying early loses no days), the end of a running trial, or now.
// addonChannel: only that channel's own payments count.
async function nextPeriodStart(clientId, exceptOrderId, addonChannel = null) {
  const { rows: [r] } = await pool.query(
    `select greatest(now(),
       (select trial_ends_at from clients where id = $1 and $3::text is null),
       (select max(renews_at) from subscriptions where client_id = $1 and status in ('active', 'cancelled')
          and ($2::text is null or payment_provider_ref is distinct from $2) and ($3::text is null or addon_channel = $3))) as start`, [clientId, exceptOrderId, addonChannel]);
  return new Date(r.start);
}

module.exports = { GRACE_DAYS, status, suspendLapsed, endLapsedAddons, stopChecking, nextPeriodStart };
