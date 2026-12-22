// Renewal check: an account that paid through Wasi is suspended 3 days after
// its paid month ends (build-docs/features/renewal-check.md). Test names
// carry the acceptance criterion. Real app and local DB; Razorpay is faked.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const crypto = require('crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const RZP_SECRET = 'test-razorpay-secret';
Object.assign(process.env, { RAZORPAY_KEY_ID: 'rzp_test_key', RAZORPAY_KEY_SECRET: RZP_SECRET });

const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const renewalCheck = require('../src/services/renewalCheck');
const { confirmSubscriptionPayment } = require('../src/services/subscriptionPayment');
const { ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const SUITE = '__test_suite__renewal_';
const DAY = 24 * 60 * 60 * 1000;
const realFetch = global.fetch;
let server, base, adminToken;
const c = {};

async function register(label, { status = 'active', renewsInDays, subStatus = 'active', checked = true } = {}) {
  const reg = await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}${label}`, email: `test-suite-renewal-${label}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  const id = reg.client.id;
  await pool.query('update clients set status = $2 where id = $1', [id, status]);
  if (renewsInDays !== undefined) {
    await pool.query(
      `insert into subscriptions (client_id, plan, status, renews_at, renewal_checked, payment_provider_ref)
       values ($1, 'Starter', $2, ${renewsInDays === null ? 'null' : `now() + make_interval(days => ${renewsInDays})`}, $3, $4)`,
      [id, subStatus, checked, `order_${SUITE}${label}_seed`]);
  }
  const key = (await apiKeysRepo.create(pool, id, `${SUITE}key`)).rawKey;
  return { id, token: reg.token, key };
}
const statusOf = async (who) => (await pool.query('select status, auto_suspended_for_nonpayment as auto from clients where id = $1', [who.id])).rows[0];
const hub = (who) => realFetch(`${base}/api/v1/account`, { headers: { Authorization: `Bearer ${who.key}` } });
const call = (token, method, path, body) => realFetch(`${base}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined,
});
async function pay(who) {
  const checkout = await (await call(who.token, 'POST', '/api/billing/checkout', { plan: 'Starter' })).json();
  const orderId = checkout.razorpayOrderId;
  const paymentId = `pay_${SUITE}${crypto.randomUUID()}`;
  const signature = crypto.createHmac('sha256', RZP_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
  const res = await call(who.token, 'POST', '/api/billing/verify-payment', { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature });
  assert.equal(res.status, 200);
  return { orderId, paymentId };
}
const renewsAtOf = async (orderId) => new Date((await pool.query('select renews_at from subscriptions where payment_provider_ref = $1', [orderId])).rows[0].renews_at).getTime();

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
  adminToken = (await realFetch(`${base}/api/admin/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@wasi.local', password: ADMIN_PASSWORD }),
  }).then((r) => r.json())).token;
  c.lapsed = await register('lapsed', { renewsInDays: -4 });
  c.grace = await register('grace', { renewsInDays: -1 });
  c.offline = await register('offline');
  c.nodate = await register('nodate', { renewsInDays: null });
  c.unchecked = await register('unchecked', { renewsInDays: -10, checked: false });
  c.cancelled = await register('cancelled', { renewsInDays: -5, subStatus: 'cancelled', status: 'payment_confirmed' });
  c.early = await register('early', { renewsInDays: 10 });
  c.adminSusp = await register('adminsusp', { renewsInDays: -6, status: 'suspended' });
  c.reactivated = await register('reactivated', { renewsInDays: -7 });
});

after(async () => {
  global.fetch = realFetch;
  const ids = Object.values(c).map((x) => x.id);
  await pool.query('delete from audit_log where actor_id = any($1) or target like any($2)', [ids, ids.map((i) => `${i}%`)]);
  await pool.query('delete from clients where id = any($1)', [ids]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 an account past its paid month + 3 days is suspended (auto) and the Hub API answers 402', async () => {
  await renewalCheck.suspendLapsed();
  assert.deepEqual(await statusOf(c.lapsed), { status: 'suspended', auto: true });
  const res = await hub(c.lapsed);
  assert.equal(res.status, 402);
  assert.equal((await res.json()).error.code, 'subscription_suspended');
  const { rows } = await pool.query("select 1 from audit_log where actor_id = $1 and action = 'renewal_lapsed'", [c.lapsed.id]);
  assert.equal(rows.length, 1);
  assert.deepEqual(await statusOf(c.cancelled), { status: 'suspended', auto: true }, 'a cancelled plan ends at its paid date too');
});

test('AC2 within the 3 days it still works; paid_until and the session say when', async () => {
  await renewalCheck.suspendLapsed();
  assert.equal((await statusOf(c.grace)).status, 'active');
  const body = await (await hub(c.grace)).json();
  const { rows: [sub] } = await pool.query('select renews_at from subscriptions where client_id = $1', [c.grace.id]);
  assert.equal(new Date(body.paid_until).getTime(), new Date(sub.renews_at).getTime());
  const me = await (await call(c.grace.token, 'GET', '/api/auth/me')).json();
  assert.equal(me.renewal.lapsed, true);
  assert.equal(new Date(me.renewal.graceEndsAt).getTime(), new Date(sub.renews_at).getTime() + 3 * DAY);
});

test('AC3 offline billing, no end date, renewal_checked=false and trials are never touched', async () => {
  await renewalCheck.suspendLapsed();
  for (const k of ['offline', 'nodate', 'unchecked']) assert.equal((await statusOf(c[k])).status, 'active', k);
  assert.equal((await (await hub(c.offline)).json()).paid_until, null);
  assert.equal((await (await hub(c.unchecked)).json()).paid_until, null);
  const me = await (await call(c.offline.token, 'GET', '/api/auth/me')).json();
  assert.equal(me.renewal, null);
  const trial = await pool.query("select count(*)::int n from clients c join subscriptions s on s.client_id = c.id where s.status = 'trial' and c.status = 'suspended' and c.name like $1", [`${SUITE}%`]);
  assert.equal(trial.rows[0].n, 0);
});

test('AC4 paying lifts the suspension; paying early extends from the current end; both confirmations agree', async () => {
  const { orderId } = await pay(c.lapsed);
  assert.deepEqual(await statusOf(c.lapsed), { status: 'active', auto: false });
  const lapsedEnds = await renewsAtOf(orderId);
  assert.ok(Math.abs(lapsedEnds - (Date.now() + 30 * DAY)) < 60 * 1000, 'a lapsed account starts a new month today');

  const { rows: [old] } = await pool.query('select renews_at from subscriptions where client_id = $1 and payment_provider_ref like $2', [c.early.id, '%_seed']);
  const early = await pay(c.early);
  const ends = await renewsAtOf(early.orderId);
  assert.equal(ends, new Date(old.renews_at).getTime() + 30 * DAY);
  await confirmSubscriptionPayment(early.orderId, early.paymentId, { actorType: 'system', action: 'test_webhook_repeat' });
  assert.equal(await renewsAtOf(early.orderId), ends, 'the webhook repeat does not move the date');
});

test('AC5 an admin suspension is not lifted by paying', async () => {
  await pay(c.adminSusp);
  assert.deepEqual(await statusOf(c.adminSusp), { status: 'suspended', auto: false });
});

test('AC6 an admin turning the account back on stops the check (offline billing)', async () => {
  await renewalCheck.suspendLapsed();
  assert.equal((await statusOf(c.reactivated)).status, 'suspended');
  const res = await call(adminToken, 'PATCH', `/api/clients/${c.reactivated.id}`, { status: 'active' });
  assert.equal(res.status, 200);
  await renewalCheck.suspendLapsed();
  assert.equal((await statusOf(c.reactivated)).status, 'active');
  const { rows } = await pool.query('select renewal_checked from subscriptions where client_id = $1', [c.reactivated.id]);
  assert.deepEqual(rows, [{ renewal_checked: false }]);
});

test('AC6 marking paid in admin also stops the check', async () => {
  const who = await register('markpaid', { renewsInDays: -9 });
  c.markpaid = who;
  await renewalCheck.suspendLapsed();
  const res = await call(adminToken, 'POST', `/api/clients/${who.id}/payment-status`, { paid: true });
  assert.equal(res.status, 200);
  await renewalCheck.suspendLapsed();
  assert.equal((await statusOf(who)).status, 'active');
});

test('migration 149 put every already-lapsed paid row on offline billing (TNPSC rule)', () => {
  const src = require('fs').readFileSync(require.resolve('../src/db/migrations/149_subscriptions_renewal_checked.js'), 'utf8');
  assert.match(src, /update subscriptions set renewal_checked = false\s+where status in \('active', 'cancelled'\) and renews_at is not null and renews_at < now\(\)/);
});
