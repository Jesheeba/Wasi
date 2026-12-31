// Subscription payments: opening the Razorpay order (one function for signup,
// the CRM and the partner pay link) and what a confirmed payment does, shared
// by the Razorpay webhook and the browser's instant confirmation, which can
// arrive at the same moment. See build-docs/features/admin-billing-spec.md.
const crypto = require('crypto');
const { pool } = require('../db/pool');
const { inTransaction } = require('../utils/transaction');
const razorpayClient = require('../utils/razorpayClient');
const subscriptionsRepo = require('../repositories/subscriptionsRepo');
const invoicesRepo = require('../repositories/invoicesRepo');
const couponsRepo = require('../repositories/couponsRepo');
const clientsRepo = require('../repositories/clientsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const renewalCheck = require('./renewalCheck');
const coupons = require('./coupons');
const featureGrants = require('./featureGrants');
const { istDate } = require('../utils/istDate');
const { UNPAID_CLEARED } = require('./unpaidCountdown');

const RENEWAL_PERIOD_DAYS = 30;

const lockClient = (db, clientId) => db.query('select 1 from clients where id = $1 for no key update', [clientId]);

// Opens the order for one payment. Returns { refusal } (a coupon problem, in
// plain words), { busy: true }, { failed: message } when Razorpay refused, or
// { subscription, orderId, amountPaise, currency, couponApplied }.
// The rows are written before Razorpay is called: they hold the coupon use
// under the lock without keeping a connection during the call.
async function openCheckout({ clientId, planRow, couponCode, notes = {} }) {
  const code = couponsRepo.normalize(couponCode);
  const paidAhead = code ? await coupons.paidAheadUntil(clientId) : null;
  const held = await inTransaction(async (db) => {
    await lockClient(db, clientId);
    let price = { amountInr: coupons.planTotal(planRow), gstInr: planRow.gst_inr || 0 };
    if (code) {
      const coupon = await couponsRepo.findByCode(db, code, { lock: true });
      const refusal = await coupons.refusalFor(db, coupon, { clientId, planId: planRow.id, paidAhead });
      if (refusal) return { refusal };
      price = coupons.discountedPrice(planRow, coupon);
    }
    const payment = { client_id: clientId, plan: planRow.id, amount_inr: price.amountInr, coupon_code: code || null };
    const open = await invoicesRepo.findOpen(db, { ...payment, minutes: couponsRepo.HOLD_MINUTES });
    if (open?.opening) return { busy: true };
    if (open) {
      const { rows: [subscription] } = await db.query('select * from subscriptions where id = $1', [open.subscription_id]);
      return { subscription, orderId: open.razorpay_order_id, amountPaise: open.amount_inr * 100, currency: 'INR', couponApplied: payment.coupon_code };
    }
    const subscription = await subscriptionsRepo.create(db, { client_id: clientId, plan: planRow.id, status: 'pending_payment' });
    const invoice = await invoicesRepo.create(db, {
      ...payment, subscription_id: subscription.id, gst_inr: price.gstInr, list_price_inr: coupons.planTotal(planRow),
    });
    return { subscription, invoice };
  });
  if (!held.invoice) return held;

  const { invoice } = held;
  let order;
  try {
    order = await razorpayClient.createOrder({
      amountInPaise: invoice.amount_inr * 100,
      receipt: `client_${clientId}_${planRow.id}`.slice(0, 50), // Razorpay limits the length; notes carry the full plan
      notes: { client_id: clientId, plan: planRow.id, ...notes, ...(code ? { coupon: code } : {}) },
    });
  } catch (err) {
    // Nobody can pay this one: remove it so it does not hold the coupon.
    await inTransaction(async (db) => {
      await db.query('delete from invoices where id = $1', [invoice.id]);
      await db.query('delete from subscriptions where id = $1', [held.subscription.id]);
    });
    return { failed: err.message };
  }
  const subscription = await inTransaction(async (db) => {
    await invoicesRepo.attachOrder(db, invoice.id, order.id);
    const { rows } = await db.query('update subscriptions set payment_provider_ref = $2 where id = $1 returning *', [held.subscription.id, order.id]);
    return rows[0];
  });
  return { subscription, orderId: order.id, amountPaise: order.amount, currency: order.currency, couponApplied: invoice.coupon_code };
}

// Returns the subscription row, or null when the order is not a
// subscription checkout (e.g. a wallet recharge). Everything happens once, on
// the first confirmation, in one transaction holding the client row; a repeat
// changes nothing, so it cannot undo an admin's later switch, bring back a
// cancelled plan or move the renewal date.
async function confirmSubscriptionPayment(orderId, paymentId, { actorType, action }) {
  const { rows: [order] } = await pool.query('select id, client_id from subscriptions where payment_provider_ref = $1', [orderId]);
  if (!order) return null;
  const subscription = await inTransaction(async (db) => {
    await lockClient(db, order.client_id);
    await invoicesRepo.markPaid(db, orderId, paymentId);
    const before = await subscriptionsRepo.currentPlan(db, order.client_id);
    // Paying early loses no days: the period starts at the end of a running
    // paid month or trial (renewal-check.md, partner-trial.md). Read under the
    // lock, so two orders paid at once are added up.
    const start = await renewalCheck.nextPeriodStart(order.client_id, orderId, db);
    const renewsAt = new Date(start.getTime() + RENEWAL_PERIOD_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const activated = await subscriptionsRepo.activate(db, order.id, renewsAt);
    if (!activated) return (await db.query('select * from subscriptions where id = $1', [order.id])).rows[0];
    await applyFirstPayment(db, activated, before);
    return activated;
  });
  await auditLogRepo.record({ actor_type: actorType, actor_id: subscription.client_id, action, target: orderId });
  return subscription;
}

async function applyFirstPayment(db, subscription, before) {
  const clientId = subscription.client_id;
  const { rows: [plan] } = await db.query('select * from plans where id = $1', [subscription.plan]);
  // Instagram is off unless paid for or switched on by an admin: paying for a
  // plan with it switches it on, moving from such a plan to one without it
  // switches it off, unless free days from a coupon are still running. Any
  // other payment leaves an admin's choice alone.
  if (plan && (plan.instagram || before?.instagram)) {
    await db.query(
      `update clients set instagram_enabled = $2 or exists (
         select 1 from feature_grants where client_id = $1 and closed_at is null and turned_on and ends_at > now()) where id = $1`,
      [clientId, plan.instagram]);
  }
  // WhatsApp follows the plan when the plan changes it (or is the first one);
  // a renewal leaves an admin's switch alone (whatsapp-admin-switch.md).
  if (plan && plan.whatsapp !== before?.whatsapp) {
    await db.query('update clients set whatsapp_enabled = $2 where id = $1', [clientId, plan.whatsapp]);
  }
  const { rows: [coupon] } = await db.query(
    'select c.* from invoices i join coupons c on c.code = i.coupon_code where i.razorpay_order_id = $1', [subscription.payment_provider_ref]);
  await featureGrants.startFromCoupon(db, clientId, coupon, plan);

  const client = await clientsRepo.findById(db, clientId);
  // Any confirmed payment ends the Unpaid countdown (spec B1).
  const fields = { ...UNPAID_CLEARED, paid_confirmed_on: istDate() };
  if (client.status === 'pending_setup' || client.status === 'trial') {
    // First payment: unblocks the account (services/serviceAccess.js). A
    // trial account may already have WhatsApp connected, which is 'active'.
    await db.query("update subscriptions set status = 'trial_ended' where client_id = $1 and status = 'trial'", [clientId]);
    // An Instagram-only plan has no number to wait for.
    const { rowCount: connected } = await db.query("select 1 from wabas where client_id = $1 and status = 'connected' limit 1", [clientId]);
    fields.status = connected || (plan && !plan.whatsapp) ? 'active' : 'payment_confirmed';
  } else if (client.status === 'suspended' && client.auto_suspended_for_nonpayment) {
    // Paying lifts a suspension only when non-payment caused it - same rule
    // as admin's "mark paid" (routes/clients.js); an admin's own suspension stays.
    Object.assign(fields, { status: 'active', auto_suspended_for_nonpayment: false });
  }
  await clientsRepo.update(db, clientId, fields);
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

module.exports = { openCheckout, confirmSubscriptionPayment, validPaymentSignature, RENEWAL_PERIOD_DAYS };
