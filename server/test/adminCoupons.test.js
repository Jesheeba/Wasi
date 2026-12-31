// Coupons made in admin and everything about taking the money
// (build-docs/features/admin-billing-spec.md). Test names carry the rule or
// bug number. Real app and local DB; Razorpay is faked. The admin router is
// mounted here without its parent (login and role are the parent's job).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const crypto = require('crypto');
const express = require('express');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

Object.assign(process.env, {
  RAZORPAY_KEY_ID: 'rzp_test_key', RAZORPAY_KEY_SECRET: 'rzp-secret', RAZORPAY_WEBHOOK_SECRET: 'rzp-hook', SIRAHOS_SECRET: '',
});

const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { errorHandler } = require('../src/middleware/errorHandler');
const { signClientToken } = require('../src/utils/auth');
const featureGrants = require('../src/services/featureGrants');
const renewalCheck = require('../src/services/renewalCheck');
const planQuote = require('../src/services/planQuote');
const { discountedPrice } = require('../src/services/coupons');

const realFetch = global.fetch;
const STAMP = Date.now();
const ADMIN = crypto.randomUUID();
let server; let admin; let base; let adminBase; let orders = []; let razorpay; let n = 0;
const clients = []; const codes = [];

before(async () => {
  global.fetch = async (url, opts = {}) => {
    if (!String(url).includes('api.razorpay.com')) return realFetch(url, opts);
    return razorpay(JSON.parse(opts.body));
  };
  server = createApp().listen(0);
  const app = express();
  app.use(express.json(), (req, res, next) => { req.adminId = ADMIN; next(); }, require('../src/routes/adminCoupons'), errorHandler);
  admin = app.listen(0);
  await Promise.all([server, admin].map((s) => new Promise((r) => { if (s.listening) r(); else s.once('listening', r); })));
  base = `http://localhost:${server.address().port}`;
  adminBase = `http://localhost:${admin.address().port}`;
});

beforeEach(() => {
  orders = [];
  razorpay = async (body) => {
    const order = { id: `order_cp_${STAMP}_${n += 1}`, amount: body.amount, currency: 'INR' };
    orders.push({ ...body, id: order.id });
    return { ok: true, status: 200, json: async () => order };
  };
});

after(async () => {
  global.fetch = realFetch;
  await pool.query('delete from audit_log where actor_id = any($1::uuid[])', [[ADMIN, ...clients]]);
  await pool.query('delete from clients where id = any($1::uuid[])', [clients]);
  await pool.query('delete from coupons where code = any($1)', [codes]);
  await Promise.all([server, admin].map((s) => new Promise((r) => s.close(r))));
  await pool.end();
});

async function client({ status = 'pending_setup', plan, days = 0, fields = {} } = {}) {
  const { rows: [c] } = await pool.query(
    `insert into clients (name, email, password_hash, tenant_slug, status) values ($1, $2, 'x', $3, $4) returning *`,
    [`__test_suite__coupon ${n += 1}`, `test-coupon-${STAMP}-${n}@wasi.local`, `test-coupon-${STAMP}-${n}`, status]);
  clients.push(c.id);
  if (plan) await pool.query("insert into subscriptions (client_id, plan, status, renews_at) values ($1, $2, 'active', now() + make_interval(days => $3))", [c.id, plan, days]);
  for (const [k, v] of Object.entries(fields)) await pool.query(`update clients set ${k} = $2 where id = $1`, [c.id, v]);
  return { id: c.id, token: signClientToken(c) };
}
const send = async (url, method, body, headers = {}) => {
  const res = await realFetch(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const adm = (method, path, body) => send(`${adminBase}${path}`, method, body);
const call = (c, path, body) => send(`${base}/api/billing${path}`, 'POST', body, { Authorization: `Bearer ${c.token}` });
const checkout = (c, plan, couponCode) => call(c, '/checkout', { plan, ...(couponCode ? { couponCode } : {}) });
const verify = (c, orderId, paymentId = `pay_${orderId}`) => call(c, '/verify-payment', {
  razorpay_order_id: orderId, razorpay_payment_id: paymentId,
  razorpay_signature: crypto.createHmac('sha256', 'rzp-secret').update(`${orderId}|${paymentId}`).digest('hex'),
});
const hook = (event, payload) => {
  const raw = JSON.stringify({ event, payload });
  return realFetch(`${base}/webhooks/razorpay`, {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': crypto.createHmac('sha256', 'rzp-hook').update(raw).digest('hex') },
  }).then((r) => assert.equal(r.status, 200));
};
const captured = (orderId, id = `pay_${orderId}`) => hook('payment.captured', { payment: { entity: { id, order_id: orderId, amount: 100 } } });
const failed = (orderId) => hook('payment.failed', { payment: { entity: { id: 'pay_failed', order_id: orderId } } });
const refunded = (orderId, total, amount = total) => hook('refund.processed', {
  refund: { entity: { id: 'rfnd', payment_id: `pay_${orderId}`, amount } }, payment: { entity: { id: `pay_${orderId}`, order_id: orderId, amount_refunded: total } },
});
const one = async (sql, ...args) => (await pool.query(sql, args)).rows[0];
const invoiceOf = (orderId) => one('select * from invoices where razorpay_order_id = $1', orderId);
const subOf = (orderId) => one('select * from subscriptions where payment_provider_ref = $1', orderId);
const row = (c) => one('select * from clients where id = $1', c.id);
const daysLeft = (date) => Math.round((new Date(date) - Date.now()) / 864e5);
const paidAudits = async (orderId) => (await pool.query('select 1 from audit_log where target = $1', [orderId])).rowCount;

let codeNo = 0;
async function coupon(fields = {}) {
  const code = `T${STAMP.toString(36).toUpperCase()}${codeNo += 1}`;
  codes.push(code);
  const r = await adm('POST', '/coupons', { code, offer_type: 'amount_off', offer_value: 1000, plans: ['Growth'], ...fields });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
async function pay(c, plan, code) {
  const r = await checkout(c, plan, code);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await verify(c, r.body.razorpayOrderId)).status, 200);
  return r.body.razorpayOrderId;
}

// ------------------------------------------------------------------- price

test('price: one rule for every offer, at least Rs 1, never above the plan price, GST in proportion', () => {
  const plan = { price_inr: 800, gst_inr: 144 };
  const price = (offer_type, offer_value, p = plan) => { const r = discountedPrice(p, { offer_type, offer_value }); return [r.amountInr, r.gstInr]; };
  assert.deepEqual(price('amount_off', 472), [472, 72]);
  assert.deepEqual(price('percent_off', 50), [472, 72]);
  assert.deepEqual(price('fixed_price', 500), [500, 76]);
  assert.deepEqual(price('amount_off', 5000), [1, 0]);
  assert.deepEqual(price('percent_off', 100), [1, 0]);
  assert.deepEqual(price('fixed_price', 5000), [944, 144]);
  assert.deepEqual(price('amount_off', 1000, { price_inr: 2999, gst_inr: 0 }), [1999, 0]);
});

test('price: admin preview, the coupon check, the order and the invoice agree', async () => {
  const offer = { offer_type: 'percent_off', offer_value: 33, plans: ['Growth', 'Growth + Instagram'] };
  const shown = await adm('POST', '/coupons/preview', offer);
  assert.deepEqual(shown.body, [{ plan: 'Growth', price_inr: 2999, you_pay_inr: 2009 }, { plan: 'Growth + Instagram', price_inr: 3943, you_pay_inr: 2642 }]);
  const cp = await coupon(offer);
  const c = await client();
  for (const line of shown.body) {
    const check = await call(c, '/coupon', { plan: line.plan, couponCode: cp.code.toLowerCase() });
    assert.deepEqual(check.body, { couponApplied: cp.code, amountInr: line.you_pay_inr, originalAmountInr: line.price_inr });
    const order = await checkout(c, line.plan, cp.code);
    assert.equal(order.body.amount, line.you_pay_inr * 100);
    assert.equal(orders.at(-1).amount, line.you_pay_inr * 100);
    const inv = await invoiceOf(order.body.razorpayOrderId);
    assert.deepEqual([inv.amount_inr, inv.list_price_inr, inv.coupon_code], [line.you_pay_inr, line.price_inr, cp.code]);
  }
});

test('list_price_inr is stored on an order without a coupon too', async () => {
  const r = await checkout(await client(), 'Growth');
  assert.deepEqual([(await invoiceOf(r.body.razorpayOrderId)).list_price_inr, r.body.couponApplied], [2999, null]);
});

// ---------------------------------------------------------------- refusals

test('refusals: every reason has its own message, on the check and at checkout', async () => {
  const c = await client();
  const base1 = { once_per_client: false };
  const off = await coupon({ ...base1, enabled: false });
  const later = await coupon({ ...base1, starts_on: '2099-01-01' });
  const ended = await coupon({ ...base1, starts_on: '2026-01-01', ends_on: '2026-01-31' });
  const wrong = await coupon({ ...base1, plans: ['Starter', 'Scale'] });
  const cases = [
    ['NOSUCHCODE', 'Invalid coupon code.'], [off.code, 'This coupon is switched off.'], [later.code, 'This coupon has not started yet.'],
    [ended.code, 'This coupon has expired.'], [wrong.code, 'This coupon is only for the Starter / Scale plans.'],
  ];
  for (const [code, message] of cases) {
    for (const path of ['/coupon', '/checkout']) {
      const r = await call(c, path, { plan: 'Growth', couponCode: code });
      assert.deepEqual([r.status, r.body.error], [400, message], `${path} ${code}`);
    }
  }
  assert.equal(orders.length, 0, 'a refused coupon makes no order');
});

test('refusals: dates are India days, both included', async () => {
  const cp = await coupon({ starts_on: '2027-03-10', ends_on: '2027-03-12' });
  const { preview } = require('../src/services/coupons');
  const plan = await one("select * from plans where id = 'Growth'");
  const c = await client();
  const quote = await planQuote.quote(c.id, plan);
  const at = async (iso) => (await preview(c.id, plan, cp.code, quote, new Date(iso))).refusal;
  assert.equal(await at('2027-03-09T23:59:59+05:30'), 'This coupon has not started yet.');
  assert.equal(await at('2027-03-10T00:00:00+05:30'), undefined);
  assert.equal(await at('2027-03-12T23:59:59+05:30'), undefined);
  assert.equal(await at('2027-03-13T00:00:00+05:30'), 'This coupon has expired.');
  assert.deepEqual([cp.starts_on, cp.ends_on, cp.status], ['2027-03-10', '2027-03-12', 'scheduled']);
});

test('refusals: once per account, also after a refund', async () => {
  const cp = await coupon();
  const c = await client();
  const orderId = await pay(c, 'Growth', cp.code);
  const used = 'This coupon has already been used on your account.';
  assert.equal((await checkout(c, 'Growth', cp.code)).body.error, used);
  await refunded(orderId, 199900);
  assert.equal((await checkout(c, 'Growth', cp.code)).body.error, used);
  assert.equal((await checkout(await client(), 'Growth', cp.code)).status, 200, 'another account can use it');
});

test('refusals: not when already paid more than 35 days ahead; without a coupon paying ahead still works', async () => {
  const cp = await coupon({ once_per_client: false });
  const far = await client({ status: 'active', plan: 'Growth', days: 36 });
  assert.match((await checkout(far, 'Growth', cp.code)).body.error, /more than 35 days ahead/);
  assert.equal((await checkout(far, 'Growth')).status, 200);
  assert.equal((await checkout(await client({ status: 'active', plan: 'Growth', days: 34 }), 'Growth', cp.code)).status, 200);
});

// ------------------------------------------------------- uses and open orders

test('order reuse: the same payment opened again gives the same order; after 30 minutes or for another amount a new one', async () => {
  const cp = await coupon({ plans: ['Growth', 'Scale'] });
  const c = await client();
  const first = (await checkout(c, 'Growth', cp.code)).body;
  const again = (await checkout(c, 'Growth', cp.code)).body;
  assert.deepEqual([again.razorpayOrderId, again.amount, again.currency, again.couponApplied, again.subscription.id],
    [first.razorpayOrderId, first.amount, 'INR', cp.code, first.subscription.id]);
  assert.equal(orders.length, 1);
  await failed(first.razorpayOrderId);
  assert.equal((await checkout(c, 'Growth', cp.code)).body.razorpayOrderId, first.razorpayOrderId, 'a failed order can be paid again');
  assert.notEqual((await checkout(c, 'Growth')).body.razorpayOrderId, first.razorpayOrderId);
  assert.notEqual((await checkout(c, 'Scale', cp.code)).body.razorpayOrderId, first.razorpayOrderId);
  await pool.query("update invoices set created_at = now() - interval '31 minutes' where razorpay_order_id = $1", [first.razorpayOrderId]);
  assert.notEqual((await checkout(c, 'Growth', cp.code)).body.razorpayOrderId, first.razorpayOrderId);
});

test('order reuse: a paid order is never given back', async () => {
  const c = await client();
  const first = await pay(c, 'Growth');
  assert.notEqual((await checkout(c, 'Growth')).body.razorpayOrderId, first);
});

test('race: one account pressing Pay several times at once gets one order', async () => {
  const c = await client();
  const cp = await coupon();
  const make = razorpay;
  razorpay = async (b) => { await new Promise((r) => setTimeout(r, 300)); return make(b); };
  const rs = await Promise.all([1, 2, 3].map(() => checkout(c, 'Growth', cp.code)));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(rs.find((r) => r.status === 409).body.code, 'checkout_busy');
  assert.equal(orders.length, 1);
});

test('race max_uses: several accounts wanting the last use at once: exactly one order', async () => {
  const cp = await coupon({ max_uses: 1 });
  const all = await Promise.all([1, 2, 3, 4, 5].map(() => client()));
  const rs = await Promise.all(all.map((c) => checkout(c, 'Growth', cp.code)));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 400, 400, 400, 400]);
  assert.equal(rs.find((r) => r.status === 400).body.error, 'This coupon has been used the most times it allows.');
  assert.equal(orders.length, 1);
  const winner = all[rs.findIndex((r) => r.status === 200)];
  assert.equal((await call(winner, '/coupon', { plan: 'Growth', couponCode: cp.code })).status, 200, 'the holder can still pay');
});

test('race max_uses: a checkout waits for another one still being written and then counts it', async () => {
  const cp = await coupon({ max_uses: 1 });
  const [a, b] = [await client(), await client()];
  const db = await pool.connect();
  let waiting;
  try {
    await db.query('begin');
    await db.query('select 1 from coupons where id = $1 for update', [cp.id]);
    await db.query("insert into invoices (client_id, plan, amount_inr, coupon_code) values ($1, 'Growth', 1999, $2)", [a.id, cp.code]);
    waiting = checkout(b, 'Growth', cp.code);
    await new Promise((r) => setTimeout(r, 400));
    await db.query('commit');
  } finally {
    db.release();
  }
  assert.equal((await waiting).status, 400);
});

test('max_uses: an open order holds a use for 30 minutes; money paid later is still honoured', async () => {
  const cp = await coupon({ max_uses: 1 });
  const [a, b] = [await client(), await client()];
  const late = (await checkout(a, 'Growth', cp.code)).body.razorpayOrderId;
  assert.equal((await checkout(b, 'Growth', cp.code)).status, 400);
  await pool.query("update invoices set created_at = now() - interval '31 minutes' where razorpay_order_id = $1", [late]);
  await pay(b, 'Growth', cp.code);
  await captured(late);
  assert.equal((await invoiceOf(late)).status, 'paid');
  assert.equal((await row(a)).status, 'payment_confirmed');
  const listed = (await adm('GET', '/coupons')).body.find((x) => x.code === cp.code);
  assert.deepEqual([listed.uses, listed.status, listed.revenue_inr, listed.discount_inr], [2, 'used_up', 3998, 2000]);
});

// Old orders paid later (the coupon is checked when an order is opened, and
// again when it is paid). The money always counts, the discount only as often
// as the coupon allows.
const makeOld = (orderId) => pool.query("update invoices set created_at = now() - interval '31 minutes' where razorpay_order_id = $1", [orderId]);
const oldOrder = async (c, plan, code) => {
  const id = (await checkout(c, plan, code)).body.razorpayOrderId;
  assert.ok(id);
  await makeOld(id);
  return id;
};
const overLimits = async (c) => (await pool.query("select target from audit_log where actor_id = $1 and action = 'coupon_over_limit'", [c.id])).rows;
const daysOf = async (orderId) => (new Date((await subOf(orderId)).renews_at) - Date.now()) / 864e5;
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.02, `${what || 'days'}: ${a}, expected ${b}`);

test('over the limit: once per account, two old orders paid: the second gives days for its money and no free extra', async () => {
  const cp = await coupon({ offer_type: 'percent_off', offer_value: 50, extra_instagram_days: 10 });
  const c = await client();
  const [a, b] = [await oldOrder(c, 'Growth', cp.code), await oldOrder(c, 'Growth', cp.code)];
  assert.notEqual(a, b);
  await verify(c, a);
  near(await daysOf(a), 30);
  assert.deepEqual(await overLimits(c), []);
  const extraEnds = (await one('select ends_at from feature_grants where client_id = $1', c.id)).ends_at;
  await captured(b);
  near(await daysOf(b), 30 + (30 * 1500) / 2999);
  assert.equal((await pool.query('select 1 from feature_grants where client_id = $1', [c.id])).rowCount, 1, 'no second extra');
  assert.deepEqual((await one('select ends_at from feature_grants where client_id = $1', c.id)).ends_at, extraEnds);
  assert.equal((await invoiceOf(b)).status, 'paid');
  await captured(b);
  await verify(c, b);
  const log = await overLimits(c);
  assert.equal(log.length, 1, 'once, also when confirmed again');
  assert.match(log[0].target, new RegExp(`${b}.*already used on this account`));
});

test('over the limit: more than 35 days ahead: a Rs 1 order gives one day, not a month', async () => {
  const cp = await coupon({ offer_type: 'fixed_price', offer_value: 1, once_per_client: false });
  const c = await client();
  const ids = [];
  for (let i = 0; i < 4; i += 1) ids.push(await oldOrder(c, 'Growth', cp.code));
  for (const id of ids) await captured(id);
  near(await daysOf(ids[1]), 60, 'the second is within the 35 days');
  near(await daysOf(ids[2]), 61);
  near(await daysOf(ids[3]), 62);
  assert.equal((await overLimits(c)).length, 2);
});

test('over the limit: the last use paid by two accounts at the same moment: one full month, one in proportion', async () => {
  const cp = await coupon({ max_uses: 1 });
  const all = [await client(), await client()];
  const ids = [await oldOrder(all[0], 'Growth', cp.code), await oldOrder(all[1], 'Growth', cp.code)];
  await Promise.all(ids.map((id) => captured(id)));
  const days = (await Promise.all(ids.map(daysOf))).sort((x, y) => x - y);
  near(days[0], (30 * 1999) / 2999);
  near(days[1], 30);
  for (const c of all) assert.equal((await row(c)).status, 'payment_confirmed', 'the money is never refused');
});

test('within the limit: a coupon that ended or was switched off since still gives the full month and the extra', async () => {
  const cp = await coupon({ extra_instagram_days: 10, max_uses: 1 });
  const c = await client();
  const id = await oldOrder(c, 'Growth', cp.code);
  await pool.query("update coupons set enabled = false, starts_at = now() - interval '2 days', ends_at = now() - interval '1 day' where id = $1", [cp.id]);
  await captured(id);
  near(await daysOf(id), 30);
  assert.equal((await row(c)).instagram_enabled, true);
  assert.deepEqual(await overLimits(c), []);
});

test('coupon tries are limited per account: check and checkout share 20 in 15 minutes, paying without a code is free', async () => {
  const [c, other] = [await client(), await client()];
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await call(c, '/coupon', { plan: 'Growth', couponCode: `NO${i}` })).status, 400);
    assert.equal((await checkout(c, 'Growth', `NO${i}`)).status, 400);
  }
  for (const r of [await call(c, '/coupon', { plan: 'Growth', couponCode: 'NOPE' }), await checkout(c, 'Growth', 'NOPE')]) {
    assert.deepEqual([r.status, r.body.error], [429, 'Too many coupon tries. Please wait 15 minutes, or continue without a coupon.']);
  }
  assert.equal((await checkout(c, 'Growth')).status, 200);
  assert.equal((await call(other, '/coupon', { plan: 'Growth', couponCode: 'NOPE' })).status, 400, 'another account is not affected');
});

test('coupon check, checkout and quotes need only one database connection at a time', async () => {
  const cp = await coupon();
  const c = await client();
  const held = [];
  for (let i = 0; i < pool.options.max - 1; i += 1) held.push(await pool.connect());
  try {
    assert.equal((await call(c, '/coupon', { plan: 'Growth', couponCode: cp.code })).status, 200);
    assert.equal((await checkout(c, 'Growth', cp.code)).status, 200);
    assert.equal((await send(`${base}/api/billing/quotes`, 'GET', undefined, { Authorization: `Bearer ${c.token}` })).status, 200);
  } finally {
    held.forEach((db) => db.release());
  }
});

test('the browser never gets what admin noted about billing: sign up, log in, me', async () => {
  const email = `test-coupon-${STAMP}-browser@wasi.local`;
  const signup = await send(`${base}/api/auth/register`, 'POST', { businessName: '__test_suite__coupon browser', email, password: 'long-password-1' });
  clients.push(signup.body.client.id);
  const login = await send(`${base}/api/auth/login`, 'POST', { email, password: 'long-password-1' });
  const me = await send(`${base}/api/auth/me`, 'GET', undefined, { Authorization: `Bearer ${login.body.token}` });
  for (const seen of [signup.body.client, login.body.client, me.body]) {
    assert.equal(seen.email, email);
    for (const key of ['password_hash', 'payment_hold_until', 'billing_reminders', 'payment_last_step_day', 'payment_told_at', 'paid_confirmed_on']) {
      assert.equal(key in seen, false, key);
    }
  }
});

test('Razorpay refusing the order leaves nothing behind and frees the coupon use', async () => {
  const cp = await coupon({ max_uses: 1 });
  const c = await client();
  const ok = razorpay;
  razorpay = async () => ({ ok: false, status: 400, json: async () => ({ error: { description: 'bad key' } }) });
  const r = await checkout(c, 'Growth', cp.code);
  assert.deepEqual([r.status, r.body.error, r.body.detail], [502, 'Checkout failed', 'bad key']);
  assert.equal((await pool.query('select 1 from subscriptions where client_id = $1 union all select 1 from invoices where client_id = $1', [c.id])).rowCount, 0);
  razorpay = ok;
  assert.equal((await checkout(await client(), 'Growth', cp.code)).status, 200);
});

// ---------------------------------------------------------------- payments

test('B1 a confirmed payment clears the whole Unpaid countdown and marks the account paid today', async () => {
  const c = await client({
    status: 'active', plan: 'Growth', days: 1,
    fields: { payment_status: 'unpaid', payment_marked_unpaid_at: new Date(), payment_warning_sent_at: new Date(), payment_last_step_day: 3, payment_told_at: new Date(), payment_hold_until: '2027-01-05' },
  });
  await pay(c, 'Growth');
  const after1 = await one(`select status, payment_status, payment_marked_unpaid_at, payment_warning_sent_at, payment_last_step_day, payment_told_at, payment_hold_until,
    paid_confirmed_on = (now() at time zone 'Asia/Kolkata')::date as today from clients where id = $1`, c.id);
  assert.deepEqual(after1, {
    status: 'active', payment_status: 'paid', payment_marked_unpaid_at: null, payment_warning_sent_at: null,
    payment_last_step_day: 0, payment_told_at: null, payment_hold_until: null, today: true,
  });
});

test('B1 paying lifts a non-payment suspension, never an admin one', async () => {
  const auto = await client({ status: 'suspended', plan: 'Growth', days: -5, fields: { auto_suspended_for_nonpayment: true } });
  const byAdmin = await client({ status: 'suspended', plan: 'Growth', days: -5 });
  await pay(auto, 'Growth');
  await pay(byAdmin, 'Growth');
  assert.deepEqual([(await row(auto)).status, (await row(auto)).auto_suspended_for_nonpayment, (await row(byAdmin)).status], ['active', false, 'suspended']);
});

test('B3 a failed event after the payment changes nothing', async () => {
  const c = await client();
  const id = await pay(c, 'Growth');
  await failed(id);
  assert.deepEqual([(await subOf(id)).status, (await invoiceOf(id)).status, (await invoiceOf(id)).razorpay_payment_id], ['active', 'paid', `pay_${id}`]);
});

test('B3 a success after a failure gives the plan switches and the coupon extra', async () => {
  const c = await client();
  const plan = (await checkout(c, 'Instagram')).body.razorpayOrderId;
  await failed(plan);
  assert.equal((await subOf(plan)).status, 'payment_failed');
  await captured(plan);
  let now = await row(c);
  assert.deepEqual([now.instagram_enabled, now.whatsapp_enabled, now.status, (await invoiceOf(plan)).status], [true, false, 'active', 'paid']);

  const cp = await coupon({ extra_instagram_days: 30 });
  const d = await client();
  const id = (await checkout(d, 'Growth', cp.code)).body.razorpayOrderId;
  await failed(id);
  await captured(id);
  now = await row(d);
  assert.equal(now.instagram_enabled, true);
});

test('B3 a late failure does not undo a completed wallet recharge', async () => {
  const c = await client({ status: 'active' });
  await pool.query("insert into wallet_transactions (client_id, amount_inr, razorpay_order_id) values ($1, 500, $2)", [c.id, `order_w_${STAMP}`]);
  await captured(`order_w_${STAMP}`);
  await failed(`order_w_${STAMP}`);
  assert.equal((await one('select status from wallet_transactions where razorpay_order_id = $1', `order_w_${STAMP}`)).status, 'completed');
});

test('race: browser and webhook confirming at the same moment apply the payment once', async () => {
  const cp = await coupon({ extra_instagram_days: 10 });
  const c = await client({ status: 'active', plan: 'Growth', days: 10 });
  const id = (await checkout(c, 'Growth', cp.code)).body.razorpayOrderId;
  await Promise.all([verify(c, id), captured(id), hook('order.paid', { payment: { entity: { id: `pay_${id}`, order_id: id } }, order: { entity: { id } } }), captured(id)]);
  assert.equal(daysLeft((await subOf(id)).renews_at), 40);
  assert.equal((await pool.query('select 1 from feature_grants where client_id = $1', [c.id])).rowCount, 1);
  assert.equal(await paidAudits(id), 4, 'each event stays in the audit log');
});

test('race: two orders paid at the same moment add up to two months', async () => {
  const c = await client();
  const a = (await checkout(c, 'Growth')).body.razorpayOrderId;
  const b = (await checkout(c, 'Scale')).body.razorpayOrderId;
  await Promise.all([captured(a), captured(b)]);
  const ends = [await subOf(a), await subOf(b)].map((s) => daysLeft(s.renews_at)).sort((x, y) => x - y);
  assert.deepEqual(ends, [30, 60]);
});

test('a repeated webhook does not move the renewal date, bring back a cancelled plan or undo an admin switch', async () => {
  const c = await client();
  const id = await pay(c, 'Instagram');
  await pool.query("update subscriptions set renews_at = now() + interval '3 days' where payment_provider_ref = $1", [id]);
  await call(c, '/cancel', {});
  await pool.query('update clients set instagram_enabled = false where id = $1', [c.id]);
  await captured(id);
  const sub = await subOf(id);
  assert.deepEqual([sub.status, daysLeft(sub.renews_at), (await row(c)).instagram_enabled], ['cancelled', 3, false]);
});

test('the plan paid last is the current plan, whichever order was opened first', async () => {
  const c = await client();
  const growth = (await checkout(c, 'Growth')).body.razorpayOrderId;
  await pay(c, 'Scale');
  await verify(c, growth);
  assert.equal((await require('../src/services/partnerPlan').activePlan(c.id)).id, 'Growth');
});

// ----------------------------------------------------------------- refunds

test('B6 part refunds are stored and the invoice stays paid until all of it went back; service is not changed', async () => {
  const c = await client();
  const id = await pay(c, 'Growth');
  const state = async () => { const i = await invoiceOf(id); return [i.status, i.refunded_inr]; };
  await refunded(id, 50000);
  assert.deepEqual(await state(), ['paid', 500]);
  await refunded(id, 50000);
  assert.deepEqual(await state(), ['paid', 500], 'the same event twice counts once');
  await refunded(id, 299900, 249900);
  assert.deepEqual(await state(), ['refunded', 2999]);
  await refunded(id, 50000);
  await captured(id);
  assert.deepEqual(await state(), ['refunded', 2999], 'late events do not undo it');
  assert.deepEqual([(await row(c)).status, (await subOf(id)).status], ['payment_confirmed', 'active']);
});

test('B6 a refunded coupon payment still counts as a use, and money received goes down', async () => {
  const cp = await coupon();
  const id = await pay(await client(), 'Growth', cp.code);
  await refunded(id, 100000);
  const listed = (await adm('GET', '/coupons')).body.find((x) => x.code === cp.code);
  assert.deepEqual([listed.uses, listed.revenue_inr, listed.discount_inr], [1, 999, 1000]);
});

// ------------------------------------------------------------ coupon extra

const openGrant = (c) => one('select * from feature_grants where client_id = $1 and closed_at is null', c.id);
const expire = (c) => pool.query("update feature_grants set ends_at = now() - interval '1 minute' where client_id = $1 and closed_at is null", [c.id]);

test('extra: Instagram goes on when paid and off after the days, and "Who used it" shows it', async () => {
  const cp = await coupon({ extra_instagram_days: 30 });
  const c = await client();
  assert.equal((await call(c, '/coupon', { plan: 'Growth', couponCode: cp.code })).body.extraInstagramDays, 30);
  const id = (await checkout(c, 'Growth', cp.code)).body.razorpayOrderId;
  assert.equal((await row(c)).instagram_enabled, false, 'not before the payment');
  await verify(c, id);
  assert.equal((await row(c)).instagram_enabled, true);
  assert.deepEqual([(await openGrant(c)).turned_on, daysLeft((await openGrant(c)).ends_at)], [true, 30]);
  let uses = (await adm('GET', `/coupons/${cp.id}/uses`)).body;
  assert.equal(uses.length, 1);
  assert.deepEqual(Object.keys(uses[0]).sort(), ['client_id', 'client_name', 'extra_ends_at', 'extra_open', 'paid_at', 'paid_inr', 'plan']);
  assert.deepEqual([uses[0].client_id, uses[0].plan, uses[0].paid_inr, uses[0].extra_open], [c.id, 'Growth', 1999, true]);
  await featureGrants.endDue();
  assert.equal((await row(c)).instagram_enabled, true, 'not before its end');
  await expire(c);
  await Promise.all([featureGrants.endDue(), featureGrants.endDue()]);
  assert.equal((await row(c)).instagram_enabled, false);
  uses = (await adm('GET', `/coupons/${cp.id}/uses`)).body;
  assert.equal(uses[0].extra_open, false);
  assert.equal((await pool.query("select 1 from audit_log where actor_id = $1 and action = 'instagram_extra_ended'", [c.id])).rowCount, 1);
});

test('extra: Instagram an admin gave before stays on afterwards', async () => {
  const cp = await coupon({ extra_instagram_days: 5 });
  const c = await client({ status: 'active', plan: 'Growth', days: 2, fields: { instagram_enabled: true } });
  await pay(c, 'Growth', cp.code);
  assert.equal((await openGrant(c)).turned_on, false);
  await expire(c);
  await featureGrants.endDue();
  assert.equal((await row(c)).instagram_enabled, true);
});

test('extra: an admin using the switch ends the extra and keeps their choice', async () => {
  const cp = await coupon({ extra_instagram_days: 5 });
  const c = await client();
  await pay(c, 'Growth', cp.code);
  await featureGrants.closeForClient(c.id);
  assert.equal(await openGrant(c), undefined);
  await expire(c);
  await featureGrants.endDue();
  assert.equal((await row(c)).instagram_enabled, true);
});

test('extra: moving to a plan with Instagram during the free days keeps it on after them', async () => {
  const cp = await coupon({ extra_instagram_days: 5 });
  const c = await client();
  await pay(c, 'Growth', cp.code);
  await pay(c, 'Growth + Instagram');
  await expire(c);
  await featureGrants.endDue();
  assert.equal((await row(c)).instagram_enabled, true);
});

test('extra: leaving a plan with Instagram: the free days keep it on, then it goes off', async () => {
  const cp = await coupon({ extra_instagram_days: 5 });
  const c = await client();
  await pay(c, 'Growth + Instagram');
  // Such a change is only possible in the last 3 days (fair-plan-changes.md AC6).
  await pool.query("update subscriptions set renews_at = now() + interval '2 days' where client_id = $1", [c.id]);
  await pay(c, 'Growth', cp.code);
  assert.deepEqual([(await row(c)).instagram_enabled, (await openGrant(c)).turned_on], [true, true]);
  await expire(c);
  await featureGrants.endDue();
  assert.equal((await row(c)).instagram_enabled, false);
});

test('extra: a second coupon during the free days still ends, and never shortens them', async () => {
  const [long, short] = [await coupon({ extra_instagram_days: 20 }), await coupon({ extra_instagram_days: 5, plans: ['Growth', 'Scale'] })];
  const c = await client();
  await pay(c, 'Growth', long.code);
  await pay(c, 'Growth', short.code);
  const g = await openGrant(c);
  assert.deepEqual([g.turned_on, daysLeft(g.ends_at)], [true, 20]);
});

// ------------------------------------------------ one channel on its own, upgrades

// WhatsApp on and billed outside Wasi: Instagram alone is an add-on.
const offline = (fields = {}) => client({ status: 'active', fields: { whatsapp_enabled: true, instagram_enabled: false, ...fields } });

test('add-on: a coupon works on its full month; check, order and invoice agree; no free extra is promised or given', async () => {
  const cp = await coupon({ offer_type: 'percent_off', offer_value: 50, plans: ['Instagram'] });
  const c = await offline();
  assert.deepEqual((await call(c, '/coupon', { plan: 'Instagram', couponCode: cp.code })).body, { couponApplied: cp.code, amountInr: 472, originalAmountInr: 944 });
  const id = await pay(c, 'Instagram', cp.code);
  const inv = await invoiceOf(id);
  assert.deepEqual([orders.at(-1).amount, inv.amount_inr, inv.gst_inr, inv.list_price_inr], [47200, 472, 72, 944]);
  assert.equal((await subOf(id)).addon_channel, 'instagram');
  const extra = await coupon({ extra_instagram_days: 5 });
  const d = await offline({ whatsapp_enabled: false, instagram_enabled: true });
  assert.equal('extraInstagramDays' in (await call(d, '/coupon', { plan: 'Growth', couponCode: extra.code })).body, false);
  await pay(d, 'Growth', extra.code);
  assert.equal((await one('select count(*)::int as n from feature_grants where client_id = $1', d.id)).n, 0);
});

test('add-on: paying it leaves the Unpaid follow-up of the rest, its suspension and the other channel alone', async () => {
  const since = new Date(Date.now() - 2 * 864e5);
  const c = await offline({ payment_status: 'unpaid', payment_marked_unpaid_at: since });
  const id = (await checkout(c, 'Instagram')).body.razorpayOrderId;
  await pool.query("update clients set status = 'suspended', auto_suspended_for_nonpayment = true, whatsapp_enabled = false where id = $1", [c.id]);
  await captured(id);
  const now = await row(c);
  assert.deepEqual([now.instagram_enabled, now.whatsapp_enabled, now.status, now.payment_status, now.paid_confirmed_on], [true, false, 'suspended', 'unpaid', null]);
  assert.deepEqual(now.payment_marked_unpaid_at, since);
});

test('add-on: starts now, not after what an offline payment covers; the plan does start after it', async () => {
  const c = await offline();
  await pool.query(
    "insert into offline_payments (client_id, client_name, amount_inr, paid_on, method, covers_until) values ($1, 'x', 100, current_date, 'upi', current_date + 20)", [c.id]);
  near(await daysOf(await pay(c, 'Instagram')), 30);
  assert.ok(await renewalCheck.nextPeriodStart(c.id) - Date.now() > 19 * 864e5);
  await pool.query('delete from offline_payments where client_id = $1', [c.id]);
});

test('add-on: free days ending do not switch off Instagram that is paid on its own', async () => {
  const c = await offline();
  await pay(c, 'Instagram');
  await pool.query("insert into feature_grants (client_id, ends_at, turned_on) values ($1, now() - interval '1 hour', true)", [c.id]);
  await featureGrants.endDue();
  assert.equal((await row(c)).instagram_enabled, true);
});

test('add-on: paying for a plan never switches off a channel paid on its own', async () => {
  const c = await offline({ whatsapp_enabled: false, instagram_enabled: true });
  await pay(c, 'Growth'); // WhatsApp alone
  await pay(c, 'Instagram'); // Instagram moves to paying here
  assert.deepEqual([(await row(c)).whatsapp_enabled, (await row(c)).instagram_enabled], [true, true]);
});

test('add-on ordered, then the bigger plan paid first: its month starts after the plan, no days lost', async () => {
  const c = await offline();
  const alone = await oldOrder(c, 'Instagram');
  await pay(c, 'Growth + Instagram');
  await captured(alone);
  near(await daysOf(alone), 60);
});

test('order reuse: a full month and an add-on for the same price are different orders', async () => {
  const c = await offline();
  const alone = (await checkout(c, 'Instagram')).body;
  await pool.query('update clients set instagram_enabled = true where id = $1', [c.id]); // now it would be the plan
  const plan = (await checkout(c, 'Instagram')).body;
  assert.deepEqual([alone.amount, plan.amount], [94400, 94400]);
  assert.notEqual(alone.razorpayOrderId, plan.razorpayOrderId);
  assert.equal(plan.subscription.addon_channel, null);
});

test('upgrade: a coupon is refused in both places with the same words, and the order stores the part price as list price', async () => {
  const cp = await coupon({ plans: ['Growth + Instagram'] });
  const c = await client({ status: 'active', plan: 'Instagram', days: 9, fields: { instagram_enabled: true } });
  for (const path of ['/coupon', '/checkout']) {
    const r = await call(c, path, { plan: 'Growth + Instagram', couponCode: cp.code });
    assert.deepEqual([r.status, r.body.error], [400, 'Coupons cannot be used here, because you pay only for what you add.'], path);
  }
  const r = await checkout(c, 'Growth + Instagram');
  const inv = await invoiceOf(r.body.razorpayOrderId);
  assert.deepEqual([inv.amount_inr, inv.list_price_inr, inv.gst_inr], [900, 900, 0]);
});

test('upgrade paid after its end date: the money becomes days', async () => {
  const c = await client({ status: 'active', plan: 'Instagram', days: 9, fields: { instagram_enabled: true } });
  const id = (await checkout(c, 'Growth + Instagram')).body.razorpayOrderId;
  await pool.query("update subscriptions set renews_at = renews_at - interval '10 days' where client_id = $1", [c.id]);
  await captured(id);
  near(await daysOf(id), (30 * 900) / 3943);
});

test('race: an upgrade opened while another payment is being confirmed is priced on the plan after it', async () => {
  const c = await client({ status: 'active', plan: 'Instagram', days: 9, fields: { instagram_enabled: true } });
  const db = await pool.connect();
  let waiting;
  try {
    await db.query('begin');
    await db.query('select 1 from clients where id = $1 for no key update', [c.id]);
    await db.query("update subscriptions set renews_at = renews_at + interval '6 days' where client_id = $1", [c.id]);
    waiting = checkout(c, 'Growth + Instagram');
    await new Promise((r) => setTimeout(r, 400));
    await db.query('commit');
  } finally {
    db.release();
  }
  assert.ok([149900, 150000].includes((await waiting).body.amount), 'about 2,999 x 15/30');
});

// ------------------------------------------------------------------- admin

test('admin: input errors name the field in plain words', async () => {
  const good = { code: 'OKCODE1', offer_type: 'amount_off', offer_value: 10, plans: ['Growth'], starts_on: '2027-01-10' };
  const cases = [
    [{ code: 'A B' }, 'code', 'Enter a code with 3 to 20 letters and numbers.'], [{ offer_value: 0 }, 'offer_value', /above 0/],
    [{ offer_value: 1.5 }, 'offer_value', /whole/], [{ offer_type: 'percent_off', offer_value: 101 }, 'offer_value', 'Enter a percent from 1 to 100.'],
    [{ offer_type: 'free' }, 'offer_type', /./], [{ plans: [] }, 'plans', 'Tick at least one plan.'], [{ plans: ['Nope'] }, 'plans', /no plan/],
    [{ ends_on: '2027-01-09' }, 'ends_on', 'The last day must be on or after the first day.'], [{ starts_on: '2027-02-30' }, 'starts_on', /real date/],
    [{ extra_instagram_days: 366 }, 'extra_instagram_days', 'Enter 1 to 365 days.'], [{ max_uses: 0 }, 'max_uses', /./],
    [{ extra_instagram_days: 5, plans: ['Growth + Instagram'] }, 'extra_instagram_days', /already includes Instagram/],
    [{ extra_instagram_days: 5, plans: ['Zeedra'] }, 'extra_instagram_days', /cannot use Instagram/],
  ];
  for (const [bad, field, message] of cases) {
    const r = await adm('POST', '/coupons', { ...good, ...bad });
    assert.deepEqual([r.status, r.body.field], [400, field], JSON.stringify([bad, r.body]));
    if (typeof message === 'string') assert.equal(r.body.error, message); else assert.match(r.body.error, message);
  }
  const cp = await coupon();
  const dup = await adm('POST', '/coupons', { ...good, code: cp.code.toLowerCase() });
  assert.deepEqual([dup.status, dup.body], [400, { error: `${cp.code} already exists.`, field: 'code' }]);
});

test('admin: an unused coupon can be changed and deleted; every write is in the audit log', async () => {
  const cp = await coupon({ note: 'first' });
  const r = await adm('PATCH', `/coupons/${cp.id}`, { offer_type: 'percent_off', offer_value: 20, plans: ['Scale'], ends_on: '2099-12-31' });
  assert.deepEqual([r.status, r.body.offer_type, r.body.offer_value, r.body.plans, r.body.ends_on, r.body.note, r.body.locked], [200, 'percent_off', 20, ['Scale'], '2099-12-31', 'first', false]);
  assert.equal((await adm('DELETE', `/coupons/${cp.id}`)).status, 200);
  assert.equal((await adm('PATCH', `/coupons/${cp.id}`, { note: 'x' })).status, 404);
  assert.equal((await adm('GET', '/coupons/not-an-id/uses')).status, 404);
  const { rows } = await pool.query("select action from audit_log where actor_id = $1 and target like $2 || ':%' order by created_at", [ADMIN, cp.id]);
  assert.deepEqual(rows.map((x) => x.action), ['coupon_created', 'coupon_updated', 'coupon_deleted']);
});

test('admin: once on a payment the offer is fixed, the limits are not, and it cannot be deleted', async () => {
  const cp = await coupon({ max_uses: 10 });
  await pay(await client(), 'Growth', cp.code);
  await pay(await client(), 'Growth', cp.code);
  for (const change of [{ code: 'NEWCODE9' }, { offer_value: 5 }, { offer_type: 'fixed_price' }, { plans: ['Growth', 'Scale'] }, { extra_instagram_days: 3 }]) {
    const r = await adm('PATCH', `/coupons/${cp.id}`, change);
    assert.deepEqual([r.status, r.body.field], [400, Object.keys(change)[0]]);
  }
  assert.equal((await adm('DELETE', `/coupons/${cp.id}`)).status, 400);
  const low = await adm('PATCH', `/coupons/${cp.id}`, { max_uses: 1 });
  assert.deepEqual([low.body.error, low.body.field], ['It was already used 2 times. Enter 2 or more.', 'max_uses']);
  const { body: whole } = await adm('PATCH', `/coupons/${cp.id}`, { max_uses: 2 });
  assert.deepEqual([whole.status, whole.locked], ['used_up', true]);
  const again = await adm('PATCH', `/coupons/${cp.id}`, { ...whole, note: 'whole form sent back', max_uses: null, enabled: false });
  assert.deepEqual([again.status, again.body.status, again.body.note], [200, 'off', 'whole form sent back']);
});

test('admin: an ended coupon cannot be switched on until its last day is changed', async () => {
  const cp = await coupon({ starts_on: '2026-01-01', ends_on: '2026-01-02', enabled: false });
  const r = await adm('PATCH', `/coupons/${cp.id}`, { enabled: true });
  assert.deepEqual([r.status, r.body.field], [400, 'ends_on']);
  assert.equal((await adm('PATCH', `/coupons/${cp.id}`, { enabled: true, ends_on: '2099-01-01' })).body.status, 'live');
});

test('admin: the two old codes are listed unchanged, and plans carry what the form needs', async () => {
  const list = (await adm('GET', '/coupons')).body;
  const by = Object.fromEntries(list.map((x) => [x.code, x]));
  assert.deepEqual([by.SIRAH1YEAR.ends_on, by.SIRAH1YEAR.plans, by.SIRAH1YEAR.offer_value, by.SIRAH1YEAR.once_per_client], ['2026-12-31', ['Zeedra'], 1, true]);
  assert.deepEqual([by.WASIMR10.ends_on, by.WASIMR10.max_uses, by.WASIMR10.once_per_client], [null, null, false]);
  const plans = (await adm('GET', '/plans')).body;
  assert.deepEqual(plans.find((p) => p.id === 'Instagram'), { id: 'Instagram', price_inr: 800, gst_inr: 144, whatsapp: false, instagram: true, partner_app_id: null, api_only: false });
});

test('coupons cannot be read by the client database role', async () => {
  const db = await pool.connect();
  try {
    await db.query('begin; set local role wasi_app');
    await assert.rejects(db.query('select * from coupons'), /permission denied/);
  } finally {
    await db.query('rollback');
    db.release();
  }
});
