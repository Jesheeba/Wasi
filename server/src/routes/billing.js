const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const clientsRepo = require('../repositories/clientsRepo');
const { confirmSubscriptionPayment, validPaymentSignature } = require('../services/subscriptionPayment');
const subscriptionsRepo = require('../repositories/subscriptionsRepo');
const invoicesRepo = require('../repositories/invoicesRepo');
const plansRepo = require('../repositories/plansRepo');
const razorpayClient = require('../utils/razorpayClient');
const { asyncHandler } = require('../utils/asyncHandler');
const { checkoutSchema, couponCheckSchema } = require('../utils/validate');
const { findConnectApp } = require('./partner');
const { resolveCouponAmount, couponRefusal, planTotal } = require('../services/coupons');
const partnerTrial = require('../services/partnerTrial');
const planQuote = require('../services/planQuote');

const router = Router();

// Instant confirmation after Razorpay Checkout succeeds in the browser, so a
// new customer isn't held at the paywall until the webhook lands. Razorpay's
// documented check: HMAC-SHA256 of "order_id|payment_id" with the key secret.
// The order must be this client's own subscription checkout.
const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
}).passthrough();

router.post('/verify-payment', asyncHandler(async (req, res) => {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = verifyPaymentSchema.parse(req.body);
  if (!validPaymentSignature(orderId, paymentId, signature)) {
    return res.status(400).json({ error: 'Payment could not be verified.' });
  }
  const { rows } = await req.db.query(
    'select id from subscriptions where client_id = $1 and payment_provider_ref = $2', [req.clientId, orderId]
  );
  if (!rows[0]) return res.status(404).json({ error: 'No checkout found for this payment.' });
  // Commit this request's transaction first: confirmSubscriptionPayment
  // writes on the privileged pool (the webhook's path), outside req.db.
  await req.commitAndRelease();
  await confirmSubscriptionPayment(orderId, paymentId, { actorType: 'client', action: 'payment_verified' });
  const client = await clientsRepo.findById(pool, req.clientId);
  res.json({ ok: true, status: client.status });
}));

router.post('/coupon', asyncHandler(async (req, res) => {
  const { plan, couponCode } = couponCheckSchema.parse(req.body);
  const planRow = await plansRepo.findById(plan);
  if (!planRow) return res.status(400).json({ error: `Unknown plan: ${plan}` });

  const { amountInr, couponApplied } = resolveCouponAmount(planRow, couponCode);
  if (!couponApplied) return res.status(400).json({ error: 'Invalid coupon code.' });
  const refusal = await couponRefusal(req.db, req.clientId, couponApplied, plan);
  if (refusal) return res.status(400).json({ error: refusal });
  if ((await planQuote.quote(req.clientId, planRow)).kind === 'upgrade') return res.status(400).json({ error: UPGRADE_COUPON });
  res.json({ couponApplied, amountInr, originalAmountInr: planTotal(planRow) });
}));

const UPGRADE_COUPON = 'Coupons cannot be used here, because you pay only for what you add.';

// Public plans, plus the partner plan this client is on (so it can renew it).
async function offeredPlans(req) {
  const [plans, latest] = await Promise.all([plansRepo.listPublic(), subscriptionsRepo.findByClientId(req.db, req.clientId)]);
  const own = latest && !plans.some((p) => p.id === latest.plan) ? await plansRepo.findById(latest.plan) : null;
  return own?.partner_app_id ? [own, ...plans] : plans;
}
router.get('/plans', asyncHandler(async (req, res) => res.json(await offeredPlans(req))));

// What this client would pay for each plan now, and why (fair-plan-changes.md).
router.get('/quotes', asyncHandler(async (req, res) => res.json(await planQuote.quotesFor(req.clientId, await offeredPlans(req)))));

// A partner plan is sold only through its partner's connect page (which sends
// the connect request's partner + registered redirect URI) or as a renewal by
// a client already on it.
async function partnerPlanAllowed(req, planRow, partner, redirectUri) {
  if (!planRow.partner_app_id) return true;
  if (partner === planRow.partner_app_id && await findConnectApp(partner, redirectUri)) return true;
  const latest = await subscriptionsRepo.findByClientId(req.db, req.clientId);
  return latest?.plan === planRow.id;
}

// 7 days free on a partner plan, only from the partner's connect page
// (build-docs/features/partner-trial.md). Once per account and per WhatsApp
// number (checked when the number connects, wabaConnectionService.js).
router.post('/start-trial', asyncHandler(async (req, res) => {
  const { plan, partner, partnerRedirectUri } = checkoutSchema.parse(req.body);
  const planRow = await plansRepo.findById(plan);
  if (!planRow?.partner_app_id || partner !== planRow.partner_app_id || !(await findConnectApp(partner, partnerRedirectUri))) {
    return res.status(400).json({ error: 'A free trial is only available through a partner app.', code: 'trial_not_available' });
  }
  await req.commitAndRelease();
  const result = await partnerTrial.start(req.clientId, planRow.id);
  if (result.refused) {
    const error = result.refused === 'trial_used' ? 'This account has already had its free trial.' : 'A free trial is only for a new account that has not paid yet.';
    return res.status(409).json({ error, code: result.refused });
  }
  res.json({ ok: true, status: 'trial', trialEndsAt: result.trialEndsAt, trialDays: partnerTrial.TRIAL_DAYS });
}));

router.get('/subscription', asyncHandler(async (req, res) => {
  const subscription = await subscriptionsRepo.findByClientId(req.db, req.clientId);
  res.json(subscription);
}));

router.get('/invoices', asyncHandler(async (req, res) => {
  res.json(await invoicesRepo.listByClientId(req.db, req.clientId));
}));

router.post('/checkout', asyncHandler(async (req, res) => {
  const { plan, couponCode, partner, partnerRedirectUri } = checkoutSchema.parse(req.body);
  const planRow = await plansRepo.findById(plan);
  if (!planRow) return res.status(400).json({ error: `Unknown plan: ${plan}` });
  if (!(await partnerPlanAllowed(req, planRow, partner, partnerRedirectUri))) {
    return res.status(400).json({ error: `The ${plan} plan is only available through its partner app.` });
  }

  // The price comes from here, never from the browser.
  const quote = await planQuote.quote(req.clientId, planRow);

  // The Instagram-only plan would cut off a connected WhatsApp number, unless
  // WhatsApp is not part of what is paid here.
  if (!planRow.whatsapp && quote.kind !== 'add_on') {
    const { rows } = await req.db.query("select 1 from wabas where client_id = $1 and status = 'connected' limit 1", [req.clientId]);
    if (rows[0]) {
      return res.status(409).json({ error: 'This account has a WhatsApp number connected. Choose Growth + Instagram to keep it working.', code: 'whatsapp_connected' });
    }
  }

  if (quote.kind === 'blocked') return res.status(409).json({ error: quote.message, code: quote.code });
  if (couponCode && quote.kind === 'upgrade') return res.status(400).json({ error: UPGRADE_COUPON });
  const { couponApplied, ...price } = resolveCouponAmount(planRow, couponCode);
  const { amountInr, gstInr } = couponApplied ? price : quote;
  if (couponCode && !couponApplied) {
    return res.status(400).json({ error: 'Invalid coupon code.' });
  }
  const refusal = couponApplied && await couponRefusal(req.db, req.clientId, couponApplied, plan);
  if (refusal) return res.status(400).json({ error: refusal });
  const amountInPaise = amountInr * 100;

  try {
    const order = await razorpayClient.createOrder({
      amountInPaise,
      receipt: `client_${req.clientId}_${plan}`.slice(0, 50), // Razorpay limits the length; notes carry the full plan
      notes: { client_id: req.clientId, plan, ...(couponApplied ? { coupon: couponApplied } : {}) },
    });

    const subscription = await subscriptionsRepo.create(req.db, {
      client_id: req.clientId,
      plan,
      status: 'pending_payment',
      payment_provider_ref: order.id,
      renews_at: quote.kind === 'upgrade' ? quote.until : null, // the end date does not move
      addon_channel: quote.addonChannel,
    });

    await invoicesRepo.create(req.db, {
      client_id: req.clientId,
      subscription_id: subscription.id,
      plan,
      amount_inr: amountInr,
      gst_inr: gstInr,
      razorpay_order_id: order.id,
      coupon_code: couponApplied,
    });

    res.json({
      subscription,
      razorpayOrderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID || null,
      couponApplied,
    });
  } catch (err) {
    res.status(502).json({
      error: 'Checkout failed',
      detail: err.message,
      hint: 'This usually means RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET are not configured yet.',
    });
  }
}));

// Client-initiated cancellation. We use Razorpay's one-off Orders API (not
// the Subscriptions product), so there's no recurring mandate to cancel on
// Razorpay's side - this just stops the client from being billed again at
// renewal. See DEPLOY.md / platform spec §7 if upgrading to real recurring
// billing later.
router.post('/cancel', asyncHandler(async (req, res) => {
  const subscription = await subscriptionsRepo.findByClientId(req.db, req.clientId);
  if (!subscription || subscription.status !== 'active') {
    return res.status(400).json({ error: 'No active subscription to cancel.' });
  }
  const updated = await subscriptionsRepo.updateByProviderRef(req.db, subscription.payment_provider_ref, { status: 'cancelled' });
  res.json(updated);
}));

router.couponRefusal = couponRefusal; // exposed for tests (expiry needs a fixed clock)

module.exports = router;
