// What a confirmed subscription payment does, shared by the Razorpay webhook
// and POST /api/billing/verify-payment (the browser's instant confirmation
// after checkout), so the two can never disagree. Idempotent: whichever
// arrives second repeats the same writes. See
// build-docs/features/unpaid-signup-block.md.
const crypto = require('crypto');
const { pool } = require('../db/pool');
const subscriptionsRepo = require('../repositories/subscriptionsRepo');
const invoicesRepo = require('../repositories/invoicesRepo');
const clientsRepo = require('../repositories/clientsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const renewalCheck = require('./renewalCheck');
const partnerPlan = require('./partnerPlan');

const RENEWAL_PERIOD_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

// An upgrade keeps the end date. If the same upgrade was paid twice (two tabs),
// the second payment becomes extra days, so no money is lost.
async function upgradeEnd(orderId, order) {
  const { rows: [twice] } = await pool.query(
    `select greatest(s.renews_at, now()) as ends, i.amount_inr, p.price_inr + p.gst_inr as total
       from subscriptions s join plans p on p.id = s.plan, invoices i
      where s.client_id = $1 and s.plan = $2 and s.addon_channel is null and s.status = 'active' and s.renews_at >= $3
        and s.payment_provider_ref is distinct from $4 and i.razorpay_order_id = $4 limit 1`,
    [order.client_id, order.plan, order.renews_at, orderId]);
  if (!twice) return new Date(order.renews_at);
  return new Date(new Date(twice.ends).getTime() + (Number(twice.amount_inr) / Number(twice.total)) * RENEWAL_PERIOD_DAYS * DAY);
}

// Returns the subscription row, or null when the order is not a
// subscription checkout (e.g. a wallet recharge).
async function confirmSubscriptionPayment(orderId, paymentId, { actorType, action }) {
  const { rows: [order] } = await pool.query('select client_id, plan, status, renews_at, addon_channel from subscriptions where payment_provider_ref = $1', [orderId]);
  // Paying early loses no days: the period starts at the end of a running
  // paid month or trial (renewal-check.md, partner-trial.md). Computed without
  // this order's own row, so the browser's and the webhook's confirmation of
  // the same payment agree.
  const start = order ? (await renewalCheck.nextPeriodStart(order.client_id, orderId, order.addon_channel)).getTime() : Date.now();
  let renewsAt = new Date(start + RENEWAL_PERIOD_DAYS * DAY).toISOString();
  // Already confirmed, or an upgrade in the middle of a paid month
  // (planQuote.js), which is opened with the date that month ends.
  if (order?.renews_at) renewsAt = (order.status === 'pending_payment' ? await upgradeEnd(orderId, order) : new Date(order.renews_at)).toISOString();
  const before = order?.status === 'pending_payment' ? await partnerPlan.activePlan(order.client_id) : null;
  const subscription = await subscriptionsRepo.updateByProviderRef(pool, orderId, { status: 'active', renews_at: renewsAt });
  await invoicesRepo.markStatusByOrderId(pool, orderId, 'paid', paymentId);
  if (!subscription) return null;

  // Instagram is off unless paid for or switched on by an admin: paying for a
  // plan with it switches it on, moving from such a plan to one without it
  // switches it off, and any other payment leaves an admin's choice alone.
  // First confirmation only: a repeated webhook must not undo a later switch.
  if (order.status === 'pending_payment' && subscription.addon_channel) {
    // One channel paid on its own never touches the other (fair-plan-changes.md).
    await pool.query(`update clients set ${subscription.addon_channel === 'whatsapp' ? 'whatsapp_enabled' : 'instagram_enabled'} = true where id = $1`, [subscription.client_id]);
  } else if (order.status === 'pending_payment') {
    await pool.query('update clients set instagram_enabled = p.instagram from plans p where clients.id = $1 and p.id = $2 and (p.instagram or $3)',
      [subscription.client_id, subscription.plan, Boolean(before?.instagram)]);
    // WhatsApp follows the plan when the plan changes it (or is the first one);
    // a renewal leaves an admin's switch alone (whatsapp-admin-switch.md).
    await pool.query('update clients set whatsapp_enabled = p.whatsapp from plans p where clients.id = $1 and p.id = $2 and p.whatsapp is distinct from $3::boolean',
      [subscription.client_id, subscription.plan, before ? before.whatsapp : null]);
  }

  const client = await clientsRepo.findById(pool, subscription.client_id);
  if (client && (client.status === 'pending_setup' || client.status === 'trial')) {
    // First payment: unblocks the account (services/serviceAccess.js). A
    // trial account may already have WhatsApp connected, which is 'active'.
    await pool.query("update subscriptions set status = 'trial_ended' where client_id = $1 and status = 'trial'", [client.id]);
    // An Instagram-only plan has no number to wait for.
    const { rows: [ready] } = await pool.query(
      `select 1 where exists (select 1 from wabas where client_id = $1 and status = 'connected')
                   or exists (select 1 from plans where id = $2 and not whatsapp)`, [client.id, subscription.plan]);
    await clientsRepo.update(pool, client.id, { status: ready ? 'active' : 'payment_confirmed' });
  } else if (client && client.status === 'suspended' && client.auto_suspended_for_nonpayment) {
    // Paying lifts a suspension only when non-payment caused it - same rule
    // as admin's "mark paid" (routes/clients.js); an admin's own suspension stays.
    await clientsRepo.update(pool, client.id, {
      status: 'active', auto_suspended_for_nonpayment: false,
      payment_status: 'paid', payment_marked_unpaid_at: null, payment_warning_sent_at: null,
    });
  }
  await auditLogRepo.record({ actor_type: actorType, actor_id: subscription.client_id, action, target: orderId });
  return subscription;
}

// Razorpay's documented check after Checkout succeeds in the browser:
// HMAC-SHA256 of "order_id|payment_id" with the key secret.
function validPaymentSignature(orderId, paymentId, signature) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex'));
  const actual = Buffer.from(String(signature));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

module.exports = { confirmSubscriptionPayment, validPaymentSignature, RENEWAL_PERIOD_DAYS };
