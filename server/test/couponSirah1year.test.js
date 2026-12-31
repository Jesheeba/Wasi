// SIRAH1YEAR coupon (build-docs/features/coupon-sirah1year.md): Zeedra plan
// only, Rs 1 for the first month, once per account, until the end of 31 Dec
// 2026 India time.
// Runs against a throwaway embedded Postgres. Razorpay is faked; nothing is charged.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const realFetch = global.fetch;
let pgServer; let server; let pool; let base; let coupons; let endsAt;
const who = {};

const post = (c, path, body) => realFetch(`${base}${path}`, {
  method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const register = async (tag) => {
  const r = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `Coupon ${tag}`, email: `coupon-${tag}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  // On the Zeedra plan already, so checkout passes the partner-plan guard as a renewal.
  await pool.query("insert into subscriptions (client_id, plan, status) values ($1, 'Zeedra', 'pending_payment')", [r.client.id]);
  return { id: r.client.id, token: r.token };
};

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'test-secret',
  });
  let order = 0;
  global.fetch = async (url, opts) => (String(url).startsWith('https://api.razorpay.com/')
    ? { ok: true, status: 200, json: async () => ({ id: `order_test_${STAMP}_${order += 1}`, amount: JSON.parse(opts.body).amount, currency: 'INR' }) }
    : realFetch(url, opts));
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  coupons = require('../src/services/coupons');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  // The real end date is checked in AC4; the other tests must also pass after it.
  ({ rows: [{ ends_at: endsAt }] } = await pool.query("select ends_at from coupons where code = 'SIRAH1YEAR'"));
  await pool.query("update coupons set ends_at = now() + interval '1 day' where code = 'SIRAH1YEAR'");
  who.a = await register('a');
  who.b = await register('b');
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('AC1: Sirah1year (any case) makes the Zeedra plan Rs 1 and the invoice records the coupon', async () => {
  let res = await post(who.a, '/api/billing/coupon', { plan: 'Zeedra', couponCode: ' sirah1year ' });
  const preview = await res.json();
  assert.equal(res.status, 200, JSON.stringify(preview));
  assert.equal(preview.couponApplied, 'SIRAH1YEAR');
  assert.equal(preview.amountInr, 1);

  assert.equal(preview.originalAmountInr, 2500);
  res = await post(who.a, '/api/billing/checkout', { plan: 'Zeedra', couponCode: 'Sirah1year' });
  const checkout = await res.json();
  assert.equal(res.status, 200, JSON.stringify(checkout));
  assert.equal(checkout.amount, 100, 'charged 100 paise');
  const inv = (await pool.query('select amount_inr, coupon_code, status from invoices where razorpay_order_id = $1', [checkout.razorpayOrderId])).rows[0];
  assert.deepEqual(inv, { amount_inr: 1, coupon_code: 'SIRAH1YEAR', status: 'created' });
});

test('AC2: any other plan is refused, on preview and checkout', async () => {
  for (const path of ['/api/billing/coupon', '/api/billing/checkout']) {
    const res = await post(who.b, path, { plan: 'Growth', couponCode: 'SIRAH1YEAR' });
    assert.equal(res.status, 400, path);
    assert.equal((await res.json()).error, 'This coupon is only for the Zeedra plan.');
  }
});

test('AC3: an unpaid checkout does not use it up; once paid, the same account is refused and another is not', async () => {
  let res = await post(who.a, '/api/billing/checkout', { plan: 'Zeedra', couponCode: 'SIRAH1YEAR' });
  assert.equal(res.status, 200, 'abandoned checkout lets the client retry');

  await pool.query("update invoices set status = 'paid' where client_id = $1 and coupon_code = 'SIRAH1YEAR'", [who.a.id]);
  for (const path of ['/api/billing/coupon', '/api/billing/checkout']) {
    res = await post(who.a, path, { plan: 'Zeedra', couponCode: 'SIRAH1YEAR' });
    assert.equal(res.status, 400, path);
    assert.equal((await res.json()).error, 'This coupon has already been used on your account.');
  }
  res = await post(who.b, '/api/billing/coupon', { plan: 'Zeedra', couponCode: 'SIRAH1YEAR' });
  assert.equal(res.status, 200, 'another account can still use it');
});

test('AC4: it works until the end of 31 Dec 2026 India time and is refused from 1 Jan 2027 00:00 IST', async () => {
  await pool.query("update coupons set ends_at = $1 where code = 'SIRAH1YEAR'", [endsAt]);
  const { rows: [plan] } = await pool.query("select * from plans where id = 'Zeedra'");
  const quote = await require('../src/services/planQuote').fullMonth(who.b.id, plan);
  const at = async (iso) => (await coupons.preview(who.b.id, plan, 'SIRAH1YEAR', quote, new Date(iso))).refusal;
  assert.equal(await at('2026-12-31T23:59:59+05:30'), undefined);
  assert.equal(await at('2027-01-01T00:00:00+05:30'), 'This coupon has expired.');
});

test('AC5: WASIMR10 keeps working with no limits, unknown codes are refused', async () => {
  await pool.query("update invoices set status = 'paid', coupon_code = 'WASIMR10' where client_id = $1", [who.b.id]);
  let res = await post(who.a, '/api/billing/coupon', { plan: 'Growth', couponCode: 'WASIMR10' });
  assert.equal(res.status, 200);
  const { rows: [growth] } = await pool.query("select * from plans where id = 'Growth'");
  const quote = await require('../src/services/planQuote').quote(who.a.id, growth);
  assert.equal((await coupons.preview(who.a.id, growth, 'WASIMR10', quote, new Date('2030-01-01'))).amountInr, 1);
  res = await post(who.a, '/api/billing/coupon', { plan: 'Growth', couponCode: 'NOPE' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'Invalid coupon code.');
});
