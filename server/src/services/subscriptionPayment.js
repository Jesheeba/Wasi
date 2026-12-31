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
const planQuote = require('./planQuote');
const featureGrants = require('./featureGrants');
const { istDate } = require('../utils/istDate');
const { UNPAID_CLEARED } = require('./unpaidCountdown');

const RENEWAL_PERIOD_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

const lockClient = (db, clientId) => db.query('select 1 from clients where id = $1 for no key update', [clientId]);

// Why this plan cannot be bought now, or null.
async function conflictFor(db, clientId, planRow, quote) {
  // The Instagram-only plan would cut off a connected WhatsApp number, unless
  // WhatsApp is not part of what is paid here.
  if (!planRow.whatsapp && quote.kind !== 'add_on') {
    const { rowCount } = await db.query("select 1 from wabas where client_id = $1 and status = 'connected' limit 1", [clientId]);
    if (rowCount) return { error: 'This account has a WhatsApp number connected. Choose Growth + Instagram to keep it working.', code: 'whatsapp_connected' };
  }
  return quote.kind === 'blocked' ? { error: quote.message, code: quote.code } : null;
}

// Opens the order for one payment. The price is planQuote's, read under the
// client row, so it is right for what the account has at this moment.
// fullMonth: a partner pay link, always the plan's full price.
// Returns { conflict: { error, code } }, { refusal } (a coupon problem, in
// plain words), { busy: true }, { failed: message } when Razorpay refused, or
// { subscription, orderId, amountPaise, currency, couponApplied }.
// The rows are written before Razorpay is called: they hold the coupon use
// under the lock without keeping a connection during the call.
async function openCheckout({ clientId, planRow, couponCode, notes = {}, fullMonth = false }) {
  const code = couponsRepo.normalize(couponCode);
  const held = await inTransaction(async (db) => {
    await lockClient(db, clientId);
    const quote = await planQuote[fullMonth ? 'fullMonth' : 'quote'](clientId, planRow, db);
    const conflict = fullMonth ? null : await conflictFor(db, clientId, planRow, quote);
    if (conflict) return { conflict };
    let price = quote;
    if (code) {
      const coupon = await couponsRepo.findByCode(db, code, { lock: true });
      const refusal = await coupons.refusalFor(db, coupon, { clientId, planId: planRow.id, quote });
      if (refusal) return { refusal };
      price = coupons.couponPrice(quote, coupon);
    }
    const payment = { client_id: clientId, plan: planRow.id, amount_inr: price.amountInr, coupon_code: code || null };
    // renews_at on an unpaid order = an upgrade: the end date does not move.
    const buys = { addon_channel: quote.addonChannel, renews_at: quote.kind === 'upgrade' ? quote.until : null };
    const open = await invoicesRepo.findOpen(db, { ...payment, ...buys, minutes: couponsRepo.HOLD_MINUTES });
    if (open?.opening) return { busy: true };
    if (open) {
      const { rows: [subscription] } = await db.query('select * from subscriptions where id = $1', [open.subscription_id]);
      return { subscription, orderId: open.razorpay_order_id, amountPaise: open.amount_inr * 100, currency: 'INR', couponApplied: payment.coupon_code };
    }
    const subscription = await subscriptionsRepo.create(db, { client_id: clientId, plan: planRow.id, status: 'pending_payment', ...buys });
    const invoice = await invoicesRepo.create(db, {
      ...payment, subscription_id: subscription.id, gst_inr: price.gstInr, list_price_inr: quote.amountInr,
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

// How long this payment pays for, read under the client row before the order is
// marked paid. Paying early loses no days: a month starts at the end of a
// running paid month or trial (renewal-check.md, partner-trial.md).
// Returns { end, coupon, overLimit }.
async function paidPeriod(db, order, orderId) {
  const start = await renewalCheck.nextPeriodStart(order.client_id, orderId, order.addon_channel, db);
  const { rows: [invoice] } = await db.query('select amount_inr, list_price_inr, coupon_code from invoices where razorpay_order_id = $1', [orderId]);
  const { rows: [plan] } = await db.query('select * from plans where id = $1', [order.plan]);
  const after = (days, from = start) => new Date(from.getTime() + days * DAY);
  // Days in proportion to what was paid of the normal price.
  const share = (list) => (invoice && list ? (invoice.amount_inr / list) * RENEWAL_PERIOD_DAYS : RENEWAL_PERIOD_DAYS);

  if (order.renews_at) {
    // An upgrade keeps the end date. If the same upgrade was paid twice, or is
    // paid only after that date, it becomes extra days, so no money is lost.
    const { rows: [twice] } = await db.query(
      `select max(renews_at) as ends from subscriptions
        where client_id = $1 and plan = $2 and addon_channel is null and status in ('active', 'cancelled') and renews_at >= $3 and id <> $4`,
      [order.client_id, order.plan, order.renews_at, order.id]);
    const ends = twice.ends || order.renews_at;
    if (!twice.ends && ends > new Date()) return { end: ends };
    return { end: after(share(plan && coupons.planTotal(plan)), new Date(Math.max(ends, Date.now()))) };
  }

  const coupon = invoice?.coupon_code ? await couponsRepo.findByCode(db, invoice.coupon_code, { lock: true }) : null;
  const overLimit = coupon && await coupons.overLimit(db, coupon, { clientId: order.client_id, orderId, start });
  if (!overLimit) return { end: after(RENEWAL_PERIOD_DAYS), coupon };
  return { end: after(Math.max(1, share(invoice.list_price_inr ?? (plan && coupons.planTotal(plan))))), coupon, overLimit };
}

// Returns the subscription row, or null when the order is not a
// subscription checkout (e.g. a wallet recharge). Everything happens once, on
// the first confirmation, in one transaction holding the client row; a repeat
// changes nothing, so it cannot undo an admin's later switch, bring back a
// cancelled plan or move the renewal date.
async function confirmSubscriptionPayment(orderId, paymentId, { actorType, action }) {
  const { rows: [found] } = await pool.query('select id, client_id from subscriptions where payment_provider_ref = $1', [orderId]);
  if (!found) return null;
  let overLimit;
  const subscription = await inTransaction(async (db) => {
    await lockClient(db, found.client_id);
    const { rows: [order] } = await db.query('select * from subscriptions where id = $1', [found.id]);
    const first = ['pending_payment', 'payment_failed'].includes(order.status);
    const period = first ? await paidPeriod(db, order, orderId) : null;
    await invoicesRepo.markPaid(db, orderId, paymentId);
    if (!first) return order;
    const before = await subscriptionsRepo.currentPlan(db, order.client_id);
    const activated = await subscriptionsRepo.activate(db, order.id, period.end);
    ({ overLimit } = period);
    await applyFirstPayment(db, activated, before, overLimit ? null : period.coupon);
    return activated;
  });
  if (overLimit) {
    await auditLogRepo.record({
      actor_type: actorType, actor_id: subscription.client_id, action: 'coupon_over_limit',
      target: `${subscription.client_id}: ${orderId}, coupon ${overLimit}, paid until ${subscription.renews_at.toISOString()}`,
    });
  }
  await auditLogRepo.record({ actor_type: actorType, actor_id: subscription.client_id, action, target: orderId });
  return subscription;
}

// coupon: the one paid with, for its free extra.
async function applyFirstPayment(db, subscription, before, coupon) {
  const clientId = subscription.client_id;
  if (subscription.addon_channel) {
    // One channel paid on its own never touches the other, and says nothing
    // about how the rest of the account is billed (fair-plan-changes.md).
    await db.query(`update clients set ${subscription.addon_channel === 'whatsapp' ? 'whatsapp_enabled' : 'instagram_enabled'} = true where id = $1`, [clientId]);
    return;
  }
  const { rows: [plan] } = await db.query('select * from plans where id = $1', [subscription.plan]);
  // Instagram is off unless paid for or switched on by an admin: paying for a
  // plan with it switches it on, moving from such a plan to one without it
  // switches it off, unless it is also paid on its own or free days from a
  // coupon are still running. Any other payment leaves an admin's choice alone.
  if (plan && (plan.instagram || before?.instagram)) {
    await db.query(
      `update clients set instagram_enabled = $2 or $3 or exists (
         select 1 from feature_grants where client_id = $1 and closed_at is null and turned_on and ends_at > now()) where id = $1`,
      [clientId, plan.instagram, await subscriptionsRepo.isPaidAlone(db, clientId, 'instagram')]);
  }
  // WhatsApp follows the plan when the plan changes it (or is the first one);
  // a renewal leaves an admin's switch alone (whatsapp-admin-switch.md).
  if (plan && plan.whatsapp !== before?.whatsapp) {
    await db.query('update clients set whatsapp_enabled = $2 where id = $1', [clientId, plan.whatsapp || await subscriptionsRepo.isPaidAlone(db, clientId, 'whatsapp')]);
  }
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
