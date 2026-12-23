// "Connect with Wasi" for partner apps (build-docs/features/partner-connect.md).
// publicRouter: what the connect page and the partner's server call without a
//   Wasi session (look up a connect request, exchange a code for a key).
// router: what the logged-in client calls (consent, allow/deny, connected
//   apps, disconnect).
// Every table here is platform-internal, so this file uses the privileged pool
// and scopes every query by client_id itself. Nothing returned or logged here
// may contain a partner secret, a Meta token or an App Secret.
const { Router } = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db/pool');
const apiKeysRepo = require('../repositories/apiKeysRepo');
const clientWebhooksRepo = require('../repositories/clientWebhooksRepo');
const wabasRepo = require('../repositories/wabasRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const { WEBHOOK_EVENT_TYPES } = require('../utils/webhookEvents');
const { serviceBlockReason } = require('../services/serviceAccess');
const partnerTrial = require('../services/partnerTrial');
const { requireRole } = require('../middleware/requireRole');
const { asyncHandler } = require('../utils/asyncHandler');
const partnerActionLinks = require('../services/partnerActionLinks');
const partnerPlan = require('../services/partnerPlan');
const plansRepo = require('../repositories/plansRepo');
const subscriptionsRepo = require('../repositories/subscriptionsRepo');
const invoicesRepo = require('../repositories/invoicesRepo');
const razorpayClient = require('../utils/razorpayClient');
const { confirmSubscriptionPayment, validPaymentSignature } = require('../services/subscriptionPayment');
const { resolveCouponAmount, couponRefusal, planTotal } = require('../services/coupons');

const CODE_LIFETIME_MS = 10 * 60 * 1000;
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

// A connect request is valid only for a partner whose connect is switched on
// (secret set) and an exactly registered redirect URI: never redirect anywhere else.
async function findConnectApp(partner, redirectUri) {
  if (!partner || !redirectUri) return null;
  const { rows } = await pool.query(
    `select pa.id, pa.name, pa.webhook_hosts, p.id as plan_id, p.price_inr
       from partner_apps pa left join plans p on p.partner_app_id = pa.id
      where pa.id = $1 and pa.secret_hash is not null and $2 = any(pa.redirect_uris)
      limit 1`,
    [String(partner), String(redirectUri)]
  );
  return rows[0] || null;
}

function withParams(uri, params) {
  const url = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, v);
  return url.toString();
}

function hostOf(value) {
  try { return new URL(value).hostname; } catch { return null; }
}

const INVALID_LINK = 'This connect link is not valid. Start again from the partner app.';

// The partner app, if `secret` is its secret (constant-time compare of sha256).
async function checkPartnerSecret(partner, secret) {
  const { rows: [app] } = await pool.query('select id, name, secret_hash, webhook_hosts from partner_apps where id = $1', [partner]);
  const given = Buffer.from(sha256(secret), 'hex');
  const stored = Buffer.from(app?.secret_hash || '', 'hex');
  return app && stored.length === given.length && crypto.timingSafeEqual(stored, given) ? app : null;
}

// One path for every disconnect (the client in Wasi, or the partner's own
// revoke): the connection is marked revoked, its key stops working (401) and
// the partner's webhook is removed. A webhook the client has since pointed
// elsewhere is left alone. `column` is 'client_id' or 'api_key_id'.
async function disconnect(partnerId, column, value) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const { rows: [conn] } = await db.query(
      `update partner_connections set revoked_at = now()
        where partner_app_id = $1 and ${column === 'api_key_id' ? 'api_key_id' : 'client_id'} = $2 and revoked_at is null
        returning *`,
      [partnerId, value]);
    if (conn) {
      if (conn.api_key_id) await db.query('update api_keys set revoked_at = coalesce(revoked_at, now()) where id = $1 and client_id = $2', [conn.api_key_id, conn.client_id]);
      await db.query('delete from client_webhooks where client_id = $1 and callback_url = $2', [conn.client_id, conn.webhook_url]);
    }
    await db.query('commit');
    return conn || null;
  } catch (err) {
    await db.query('rollback').catch(() => {});
    throw err;
  } finally {
    db.release();
  }
}

// ---------------------------------------------------------------- public
const publicRouter = Router();

publicRouter.get('/app', asyncHandler(async (req, res) => {
  const app = await findConnectApp(req.query.partner, req.query.redirect_uri);
  if (!app) return res.status(404).json({ error: INVALID_LINK });
  res.json({ id: app.id, name: app.name, plan: app.plan_id ? { id: app.plan_id, price_inr: app.price_inr, trial_days: partnerTrial.TRIAL_DAYS } : null });
}));

const tokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests' },
});

const tokenSchema = z.object({
  partner: z.string().min(1).max(40),
  secret: z.string().min(1).max(200),
  code: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(2000),
  webhook_url: z.string().min(1).max(2000),
});

publicRouter.post('/token', tokenLimiter, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const parsed = tokenSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' });
  const { partner, secret, code, redirect_uri: redirectUri, webhook_url: webhookUrl } = parsed.data;

  const app = await checkPartnerSecret(partner, secret);
  if (!app) {
    console.warn(`[partner] token exchange refused: bad client credentials for partner "${partner}"`);
    return res.status(401).json({ error: 'invalid_client' });
  }
  let hook;
  try { hook = new URL(webhookUrl); } catch { hook = null; }
  if (!hook || hook.protocol !== 'https:' || !app.webhook_hosts.includes(hook.hostname)) {
    return res.status(400).json({ error: 'invalid_request', message: 'webhook_url must be https on a host registered for this partner.' });
  }

  const db = await pool.connect();
  try {
    await db.query('begin');
    const { rows: [grant] } = await db.query(
      `select * from partner_auth_codes where code_hash = $1 for update`, [sha256(code)]);
    if (!grant || grant.partner_app_id !== app.id || grant.redirect_uri !== redirectUri || grant.expires_at < new Date()) {
      await db.query('rollback');
      return res.status(400).json({ error: 'invalid_grant' });
    }
    if (grant.used_at) {
      // A code used twice may have been stolen: revoke what it issued.
      if (grant.api_key_id) await db.query('update api_keys set revoked_at = coalesce(revoked_at, now()) where id = $1', [grant.api_key_id]);
      await db.query('update partner_connections set revoked_at = now() where api_key_id = $1 and revoked_at is null', [grant.api_key_id]);
      await db.query('commit');
      console.warn(`[partner] code reused for client ${grant.client_id}, partner ${app.id}: its key was revoked`);
      return res.status(400).json({ error: 'invalid_grant' });
    }

    const { rows: [old] } = await db.query(
      'select api_key_id from partner_connections where partner_app_id = $1 and client_id = $2', [app.id, grant.client_id]);
    if (old?.api_key_id) await db.query('update api_keys set revoked_at = coalesce(revoked_at, now()) where id = $1', [old.api_key_id]);

    const { record: key, rawKey } = await apiKeysRepo.create(db, grant.client_id, app.name);
    const webhookSecret = crypto.randomBytes(24).toString('hex');
    await clientWebhooksRepo.upsert(db, grant.client_id, webhookUrl, webhookSecret, WEBHOOK_EVENT_TYPES);
    await db.query('update partner_auth_codes set used_at = now(), api_key_id = $2 where id = $1', [grant.id, key.id]);
    await db.query(
      `insert into partner_connections (partner_app_id, client_id, api_key_id, webhook_url)
       values ($1, $2, $3, $4)
       on conflict (partner_app_id, client_id)
       do update set api_key_id = $3, webhook_url = $4, connected_at = now(), revoked_at = null`,
      [app.id, grant.client_id, key.id, webhookUrl]);
    await db.query('commit');

    await auditLogRepo.record({ actor_type: 'partner', actor_id: null, action: 'partner_connected', target: `${grant.client_id}: ${app.id}` })
      .catch((err) => console.error('[partner] audit write failed:', err.message));
    const waba = await wabasRepo.findByClientId(grant.client_id);
    res.json({
      clientId: grant.client_id,
      apiKey: rawKey,
      webhookSecret,
      phoneNumber: waba?.display_phone_number || null,
      displayName: waba?.display_name || null,
      qualityRating: waba?.quality_rating || null,
    });
  } catch (err) {
    await db.query('rollback').catch(() => {});
    throw err;
  } finally {
    db.release();
  }
}));

// The partner disconnects a tenant from its side (partner-api-fixes.md #3).
// Always {ok: true} for a valid partner secret, whether or not the key was
// one of its active connections, so probing teaches nothing. A plain client
// key or another partner's key is never touched.
const revokeSchema = z.object({
  partner: z.string().min(1).max(40),
  secret: z.string().min(1).max(200),
  api_key: z.string().min(1).max(200),
});

publicRouter.post('/revoke', tokenLimiter, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const parsed = revokeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' });
  const app = await checkPartnerSecret(parsed.data.partner, parsed.data.secret);
  if (!app) {
    console.warn(`[partner] revoke refused: bad client credentials for partner "${parsed.data.partner}"`);
    return res.status(401).json({ error: 'invalid_client' });
  }
  const key = await apiKeysRepo.findActiveByHash(pool, parsed.data.api_key);
  const conn = key ? await disconnect(app.id, 'api_key_id', key.id) : null;
  if (conn) {
    await auditLogRepo.record({ actor_type: 'partner', actor_id: null, action: 'partner_disconnected', target: `${conn.client_id}: ${app.id} (by partner)` })
      .catch((err) => console.error('[partner] audit write failed:', err.message));
  }
  res.json({ ok: true });
}));

// ------------------------------------------------- one-time links (public)
// partner-action-links.md: a tenant pays or connects Facebook Pages from a
// link the partner created with its API key. The token is the only
// credential; it arrives in POST bodies, never in a URL Wasi logs.
const linkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests' },
});
const LINK_INVALID = 'This link has expired or was already used. Ask for a new one in the app you came from.';

async function liveLink(req, res, purpose) {
  const link = await partnerActionLinks.findLive(req.body?.token);
  if (!link || (purpose && link.purpose !== purpose)) {
    res.status(404).json({ error: 'link_invalid', message: LINK_INVALID });
    return null;
  }
  return link;
}

async function planFor(clientId) {
  const subscription = await subscriptionsRepo.findByClientId(pool, clientId);
  return subscription ? plansRepo.findById(subscription.plan) : null;
}

publicRouter.post('/link', linkLimiter, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const link = await liveLink(req, res);
  if (!link) return;
  const plan = link.purpose === 'pay' ? await planFor(link.client_id) : null;
  res.json({
    purpose: link.purpose,
    business_name: link.client_name,
    plan: plan ? { id: plan.id, price_inr: planTotal(plan) } : null,
    expires_at: link.expires_at,
  });
}));

// The price for this link's plan with an optional coupon (services/coupons.js,
// same rules as signup and CRM renewal), or a readable refusal.
async function linkPrice(link, plan, couponCode) {
  if (couponCode !== undefined && (typeof couponCode !== 'string' || couponCode.length > 40)) {
    return { refusal: 'Invalid coupon code.' };
  }
  const { amountInr, gstInr, couponApplied } = resolveCouponAmount(plan, couponCode);
  if (couponCode && couponCode.trim() && !couponApplied) return { refusal: 'Invalid coupon code.' };
  const refusal = couponApplied && await couponRefusal(pool, link.client_id, couponApplied, plan.id);
  return refusal ? { refusal } : { amountInr, gstInr, couponApplied };
}

publicRouter.post('/link/coupon', linkLimiter, asyncHandler(async (req, res) => {
  const link = await liveLink(req, res, 'pay');
  if (!link) return;
  const plan = await planFor(link.client_id);
  if (!plan) return res.status(409).json({ error: 'no_plan', message: 'This account has no plan to pay for.' });
  const price = await linkPrice(link, plan, req.body.couponCode || '');
  if (price.refusal || !price.couponApplied) return res.status(400).json({ error: 'coupon_refused', message: price.refusal || 'Enter a coupon code.' });
  res.json({ couponApplied: price.couponApplied, amountInr: price.amountInr, originalAmountInr: planTotal(plan) });
}));

publicRouter.post('/link/checkout', linkLimiter, asyncHandler(async (req, res) => {
  const link = await liveLink(req, res, 'pay');
  if (!link) return;
  const plan = await planFor(link.client_id);
  if (!plan) return res.status(409).json({ error: 'no_plan', message: 'This account has no plan to pay for.' });
  const price = await linkPrice(link, plan, req.body.couponCode);
  if (price.refusal) return res.status(400).json({ error: 'coupon_refused', message: price.refusal });
  const { amountInr, gstInr, couponApplied } = price;
  let order;
  try {
    order = await razorpayClient.createOrder({
      amountInPaise: amountInr * 100,
      receipt: `client_${link.client_id}_${plan.id}`.slice(0, 50),
      notes: { client_id: link.client_id, plan: plan.id, partner_link: link.id, ...(couponApplied ? { coupon: couponApplied } : {}) },
    });
  } catch (err) {
    console.error('[partner] link checkout failed:', err.message);
    return res.status(502).json({ error: 'checkout_failed', message: 'Payment is not available right now. Please try again later.' });
  }
  const subscription = await subscriptionsRepo.create(pool, { client_id: link.client_id, plan: plan.id, status: 'pending_payment', payment_provider_ref: order.id });
  await invoicesRepo.create(pool, { client_id: link.client_id, subscription_id: subscription.id, plan: plan.id, amount_inr: amountInr, gst_inr: gstInr, razorpay_order_id: order.id, coupon_code: couponApplied });
  res.json({ razorpayOrderId: order.id, amount: order.amount, currency: order.currency, keyId: process.env.RAZORPAY_KEY_ID || null, businessName: link.client_name, plan: plan.id, couponApplied });
}));

const linkPaymentSchema = z.object({
  token: z.string().min(1).max(200),
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});

publicRouter.post('/link/verify-payment', linkLimiter, asyncHandler(async (req, res) => {
  const parsed = linkPaymentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' });
  const link = await liveLink(req, res, 'pay');
  if (!link) return;
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = parsed.data;
  if (!validPaymentSignature(orderId, paymentId, signature)) return res.status(400).json({ error: 'payment_not_verified', message: 'Payment could not be verified.' });
  const { rows } = await pool.query('select id from subscriptions where client_id = $1 and payment_provider_ref = $2', [link.client_id, orderId]);
  if (!rows[0]) return res.status(404).json({ error: 'order_not_found', message: 'No checkout found for this payment.' });
  await confirmSubscriptionPayment(orderId, paymentId, { actorType: 'client', action: 'payment_verified_partner_link' });
  await partnerActionLinks.markUsed(link.id);
  const { rows: [client] } = await pool.query('select status from clients where id = $1', [link.client_id]);
  res.json({ ok: true, status: client.status });
}));

publicRouter.post('/link/facebook-pages', linkLimiter, asyncHandler(async (req, res) => {
  const link = await liveLink(req, res, 'facebook_pages');
  if (!link) return;
  // Lazy require: leadAds.js loads the social Meta app config.
  // eslint-disable-next-line global-require
  const leadAds = require('./leadAds');
  if (!(await partnerPlan.leadAdsAllowed(link.client_id)) || !leadAds.isConfigured()) {
    return res.status(409).json({ error: 'lead_ads_unavailable', message: 'Connecting Facebook Pages is not available for this account right now.' });
  }
  res.json({ url: leadAds.oauthUrl(link.client_id, link.id) });
}));

// ---------------------------------------------------------------- client
const router = Router();

async function connectState(clientId, app) {
  const [{ rows: [client] }, waba, webhook] = await Promise.all([
    pool.query('select status from clients where id = $1', [clientId]),
    wabasRepo.findByClientId(clientId),
    clientWebhooksRepo.findByClientId(pool, clientId),
  ]);
  const webhookHost = webhook ? hostOf(webhook.callback_url) : null;
  return {
    blocked: serviceBlockReason(client?.status),
    wabaConnected: waba?.status === 'connected',
    wabaStatus: waba?.status || null,
    phoneNumber: waba?.display_phone_number || null,
    displayName: waba?.display_name || null,
    // Only a webhook of the client's own (not this partner's) is shown: the
    // client must agree before Connect replaces it (client_webhooks is one per client).
    otherWebhookUrl: webhook && !app.webhook_hosts.includes(webhookHost) ? webhook.callback_url : null,
  };
}

router.get('/consent', asyncHandler(async (req, res) => {
  const app = await findConnectApp(req.query.partner, req.query.redirect_uri);
  if (!app) return res.status(404).json({ error: INVALID_LINK });
  res.json({ partnerName: app.name, ...(await connectState(req.clientId, app)) });
}));

const authorizeSchema = z.object({
  partner: z.string().min(1).max(40),
  redirect_uri: z.string().min(1).max(2000),
  state: z.string().max(500).optional(),
  allow: z.boolean(),
  replaceWebhook: z.boolean().optional(),
});

router.post('/authorize', requireRole('Admin'), asyncHandler(async (req, res) => {
  const body = authorizeSchema.parse(req.body);
  const app = await findConnectApp(body.partner, body.redirect_uri);
  if (!app) return res.status(400).json({ error: INVALID_LINK });
  if (!body.allow) {
    return res.json({ redirect: withParams(body.redirect_uri, { error: 'access_denied', state: body.state }) });
  }
  const st = await connectState(req.clientId, app);
  if (st.blocked) return res.status(402).json({ error: 'Pay for your plan first.', code: st.blocked });
  if (!st.wabaConnected) return res.status(409).json({ error: 'Connect your WhatsApp number first.', code: 'whatsapp_not_connected' });
  if (st.otherWebhookUrl && !body.replaceWebhook) {
    return res.status(409).json({ error: `Your webhook ${st.otherWebhookUrl} will be replaced by ${app.name}. Tick the box to agree.`, code: 'webhook_replace_needed' });
  }
  const code = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    `insert into partner_auth_codes (code_hash, partner_app_id, client_id, redirect_uri, expires_at)
     values ($1, $2, $3, $4, $5)`,
    [sha256(code), app.id, req.clientId, body.redirect_uri, new Date(Date.now() + CODE_LIFETIME_MS)]);
  await auditLogRepo.record({
    actor_type: req.actorType === 'owner' ? 'client' : 'team_member', actor_id: req.actorId || req.clientId,
    action: 'partner_authorized', target: `${req.clientId}: ${app.id}`, actor_ip: req.ip,
  });
  res.json({ redirect: withParams(body.redirect_uri, { code, state: body.state }) });
}));

router.get('/connections', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `select pc.partner_app_id as partner, pa.name, pc.connected_at, pc.webhook_url
       from partner_connections pc join partner_apps pa on pa.id = pc.partner_app_id
      where pc.client_id = $1 and pc.revoked_at is null order by pc.connected_at desc`,
    [req.clientId]);
  res.json(rows);
}));

// Disconnect: the partner's key stops working (401) and forwarding to it stops.
// A webhook the client has since pointed elsewhere is left alone.
router.delete('/connections/:partner', requireRole('Admin'), asyncHandler(async (req, res) => {
  const conn = await disconnect(req.params.partner, 'client_id', req.clientId);
  if (!conn) return res.status(404).json({ error: 'Not connected' });
  await auditLogRepo.record({
    actor_type: req.actorType === 'owner' ? 'client' : 'team_member', actor_id: req.actorId || req.clientId,
    action: 'partner_disconnected', target: `${req.clientId}: ${req.params.partner}`, actor_ip: req.ip,
  });
  res.json({ ok: true });
}));

module.exports = { publicRouter, router, findConnectApp };
