// Partner trial: 7 days free for a partner tenant before paying
// (build-docs/features/partner-trial.md). Test names carry the acceptance
// criterion. Real app and local DB; Razorpay is faked.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const crypto = require('crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const RZP_SECRET = 'test-razorpay-secret';
Object.assign(process.env, { RAZORPAY_KEY_ID: 'rzp_test_key', RAZORPAY_KEY_SECRET: RZP_SECRET });

const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const partnerTrial = require('../src/services/partnerTrial');
const partnerPlan = require('../src/services/partnerPlan');

const SUITE = '__test_suite__partner_trial_';
const REDIRECT = 'https://zeedra.test/wasi/callback';
const PHONE = `+91 9${String(Date.now()).slice(-9)}`;
const PHONE_DIGITS = PHONE.replace(/\D/g, '');
const realFetch = global.fetch;
let server, base, savedApp;
const c = {};
const DAY = 24 * 60 * 60 * 1000;

async function register(label) {
  const reg = await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}${label}`, email: `test-suite-trial-${label}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  // test/helpers/activateRegisteredClients.js activates every signup; a
  // partner tenant starts unpaid.
  await pool.query("update clients set status = 'pending_setup' where id = $1", [reg.client.id]);
  const key = (await apiKeysRepo.create(pool, reg.client.id, `${SUITE}key`)).rawKey;
  return { id: reg.client.id, token: reg.token, key };
}
const call = (who, method, path, body) => realFetch(`${base}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` },
  body: body ? JSON.stringify(body) : undefined,
});
const hub = (who, path = '/api/v1/account') => realFetch(`${base}${path}`, { headers: { Authorization: `Bearer ${who.key}` } });
const startTrial = (who, extra = {}) => call(who, 'POST', '/api/billing/start-trial', { plan: 'Zeedra', partner: 'zeedra', partnerRedirectUri: REDIRECT, ...extra });
const statusOf = async (who) => (await pool.query('select status, trial_ends_at from clients where id = $1', [who.id])).rows[0];

before(async () => {
  global.fetch = async (url, opts = {}) => {
    if (String(url) === 'https://api.razorpay.com/v1/orders') {
      const body = JSON.parse(opts.body);
      return new Response(JSON.stringify({ id: `order_${SUITE}${crypto.randomUUID()}`, amount: body.amount, currency: body.currency }), { status: 200 });
    }
    return realFetch(url, opts);
  };
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  savedApp = (await pool.query("select secret_hash, redirect_uris from partner_apps where id = 'zeedra'")).rows[0];
  await pool.query("update partner_apps set secret_hash = 'test-hash', redirect_uris = array[$1] where id = 'zeedra'", [REDIRECT]);
  for (const t of ['trial', 'expire', 'early', 'dup', 'paid', 'plain']) c[t] = await register(t);
});

after(async () => {
  global.fetch = realFetch;
  await pool.query('update partner_apps set secret_hash = $1, redirect_uris = $2 where id = $3', [savedApp.secret_hash, savedApp.redirect_uris, 'zeedra']);
  const ids = Object.values(c).map((x) => x.id);
  await pool.query('delete from trial_numbers where client_id = any($1)', [ids]);
  await pool.query('delete from audit_log where actor_id = any($1)', [ids]);
  await pool.query('delete from clients where id = any($1)', [ids]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 a partner signup starts a 7-day trial without paying and is not blocked', async () => {
  assert.equal((await hub(c.trial)).status, 402, 'blocked before the trial');
  const res = await startTrial(c.trial);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'trial');
  const days = (new Date(body.trialEndsAt) - Date.now()) / DAY;
  assert.ok(days > 6.99 && days <= 7, `ends in 7 days (${days})`);
  const st = await statusOf(c.trial);
  assert.equal(st.status, 'trial');
  const { rows: [sub] } = await pool.query('select plan, status from subscriptions where client_id = $1', [c.trial.id]);
  assert.deepEqual(sub, { plan: 'Zeedra', status: 'trial' });
});

test('AC2 a trial account uses the Hub API, is API-only with Lead Ads, and can Allow the partner', async () => {
  assert.equal((await hub(c.trial)).status, 200);
  assert.equal(await partnerPlan.isApiOnly(c.trial.id), true);
  assert.equal(await partnerPlan.leadAdsAllowed(c.trial.id), true);
  const consent = await (await call(c.trial, 'GET', `/api/partner/consent?partner=zeedra&redirect_uri=${encodeURIComponent(REDIRECT)}`)).json();
  assert.equal(consent.blocked, null);
  const app = await (await realFetch(`${base}/api/partner/app?partner=zeedra&redirect_uri=${encodeURIComponent(REDIRECT)}`)).json();
  assert.equal(app.plan.trial_days, 7);
});

test('AC7 GET /api/v1/account returns trial_ends_at on trial', async () => {
  const body = await (await hub(c.trial)).json();
  assert.equal(new Date(body.trial_ends_at).getTime(), new Date((await statusOf(c.trial)).trial_ends_at).getTime());
});

test('AC3 after the end the runner blocks the account; the Hub API answers 402 and a pay link still works', async () => {
  await startTrial(c.expire);
  await pool.query("update clients set trial_ends_at = now() - interval '1 minute' where id = $1", [c.expire.id]);
  assert.ok(await partnerTrial.expireTrials() >= 1);
  assert.equal((await statusOf(c.expire)).status, 'pending_setup');
  const res = await hub(c.expire);
  assert.equal(res.status, 402);
  assert.equal((await res.json()).error.code, 'payment_required');
  const link = await realFetch(`${base}/api/v1/account/links`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.expire.key}` }, body: '{"purpose":"pay"}',
  });
  assert.equal(link.status, 201);
  const again = await startTrial(c.expire);
  assert.equal(again.status, 409, 'an ended trial cannot start again');
  assert.equal((await again.json()).code, 'trial_used');
});

test('AC4 paying during the trial unblocks for good; the paid month starts when the trial ends', async () => {
  await startTrial(c.early);
  const { trial_ends_at: ends } = await statusOf(c.early);
  const checkout = await (await call(c.early, 'POST', '/api/billing/checkout', { plan: 'Zeedra', partner: 'zeedra', partnerRedirectUri: REDIRECT })).json();
  const orderId = checkout.razorpayOrderId;
  const paymentId = `pay_${SUITE}1`;
  const sig = crypto.createHmac('sha256', RZP_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
  const verify = await call(c.early, 'POST', '/api/billing/verify-payment', { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig });
  assert.equal(verify.status, 200);
  assert.equal((await statusOf(c.early)).status, 'payment_confirmed');
  const { rows: [paid] } = await pool.query('select renews_at from subscriptions where payment_provider_ref = $1', [orderId]);
  assert.equal(new Date(paid.renews_at).getTime(), new Date(ends).getTime() + 30 * DAY);
  // Razorpay's webhook confirms the same payment again: the free days stay.
  await require('../src/services/subscriptionPayment').confirmSubscriptionPayment(orderId, paymentId, { actorType: 'system', action: 'test_webhook_repeat' });
  const { rows: [again] } = await pool.query('select renews_at from subscriptions where payment_provider_ref = $1', [orderId]);
  assert.equal(new Date(again.renews_at).getTime(), new Date(ends).getTime() + 30 * DAY);
  const { rows: trials } = await pool.query("select 1 from subscriptions where client_id = $1 and status = 'trial'", [c.early.id]);
  assert.equal(trials.length, 0);
  await pool.query("update clients set trial_ends_at = now() - interval '1 minute' where id = $1", [c.early.id]);
  await partnerTrial.expireTrials();
  assert.equal((await statusOf(c.early)).status, 'payment_confirmed', 'the runner never blocks a paid account');
  assert.equal(await partnerPlan.isApiOnly(c.early.id), true);
});

test('AC5 one trial per account; a paid account and a non-partner request get none', async () => {
  assert.equal((await startTrial(c.dup)).status, 200);
  const second = await startTrial(c.dup);
  assert.equal(second.status, 409);
  assert.equal((await second.json()).code, 'trial_used');

  await pool.query("update clients set status = 'active' where id = $1", [c.paid.id]);
  const paid = await startTrial(c.paid);
  assert.equal(paid.status, 409);
  assert.equal((await paid.json()).code, 'trial_not_available');

  for (const extra of [{ plan: 'Growth' }, { partnerRedirectUri: 'https://evil.example/cb' }, { partner: undefined }]) {
    const res = await startTrial(c.plain, extra);
    assert.equal(res.status, 400, JSON.stringify(extra));
  }
  assert.equal((await statusOf(c.plain)).status, 'pending_setup');
});

test('AC6 one trial per WhatsApp number: a number that had a trial ends a new trial at once', async () => {
  assert.equal(await partnerTrial.claimNumber(c.trial.id, PHONE), true);
  assert.equal(await partnerTrial.claimNumber(c.trial.id, PHONE_DIGITS), true, 'the same account may reconnect it');
  assert.equal(await partnerTrial.claimNumber(c.dup.id, PHONE), false);
  assert.equal((await statusOf(c.dup)).status, 'pending_setup');
  assert.equal((await hub(c.dup)).status, 402);
  assert.equal((await statusOf(c.trial)).status, 'trial', 'the first account keeps its trial');
  const { rows } = await pool.query('select client_id from trial_numbers where phone = $1', [PHONE_DIGITS]);
  assert.deepEqual(rows, [{ client_id: c.trial.id }]);
});

test('AC6 the number check runs when a trial account connects WhatsApp', () => {
  const src = require('fs').readFileSync(require.resolve('../src/services/wabaConnectionService'), 'utf8');
  assert.match(src, /client\.status === 'trial'\)\s*\{[\s\S]*?partnerTrial\.claimNumber\(clientId, details\.display_phone_number\)/);
});
