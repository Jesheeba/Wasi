// Fair plan changes (build-docs/features/fair-plan-changes.md), AC1-AC11.
// Real throwaway Postgres; Razorpay and Meta faked in this process.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const PW = 'test-suite-password-12345';
const realFetch = global.fetch;
const orders = [];
let pgServer; let server; let pool; let base; let renewalCheck; let confirm;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url, JWT_SECRET: 'test-jwt-secret', SERVER_SECRET: 'test-server-secret',
    SOCIAL_CLIENTS: '', SOCIAL_META_APP_ID: '1', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
    RAZORPAY_KEY_ID: 'rzp_test', RAZORPAY_KEY_SECRET: 'rzp_secret',
  });
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('api.razorpay.com')) {
      const body = JSON.parse(opts.body);
      const order = { id: `order_${orders.length + 1}`, amount: body.amount, currency: 'INR' };
      orders.push({ ...order, receipt: body.receipt, notes: body.notes });
      return { ok: true, status: 200, json: async () => order };
    }
    if (u.includes('graph.facebook.com')) return { ok: true, status: 200, json: async () => ({}) };
    return realFetch(url, opts);
  };
  ({ pool } = require('../src/db/pool'));
  renewalCheck = require('../src/services/renewalCheck');
  confirm = require('../src/services/subscriptionPayment').confirmSubscriptionPayment;
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  global.fetch = realFetch;
  server?.closeAllConnections(); // an answer nobody read to the end keeps its connection open
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end();
  if (pgServer) await pgServer.stop();
});

let n = 0;
// whatsapp / instagram: what is on. plan + days: what was paid through Wasi.
async function client({ status = 'active', plan, days = 9, whatsapp = false, instagram = false, checked = true } = {}) {
  n += 1;
  const r = await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `Fair ${n}`, email: `fair-${n}@wasi.local`, password: PW }),
  }).then((x) => x.json());
  const id = r.client.id;
  await pool.query('update clients set status = $2, whatsapp_enabled = $3, instagram_enabled = $4 where id = $1', [id, status, whatsapp, instagram]);
  if (plan) await pool.query("insert into subscriptions (client_id, plan, status, renews_at, renewal_checked) values ($1, $2, 'active', now() + make_interval(days => $3), $4)", [id, plan, days, checked]);
  return { id, token: r.token };
}
async function call(c, method, url, body) {
  const res = await realFetch(`${base}${url}`, {
    method, headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const quotes = async (c) => (await call(c, 'GET', '/api/billing/quotes')).body;
const checkout = (c, plan, extra) => call(c, 'POST', '/api/billing/checkout', { plan, ...extra });
async function settle(c, id) {
  const signature = crypto.createHmac('sha256', 'rzp_secret').update(`${id}|pay_1`).digest('hex');
  const r = await call(c, 'POST', '/api/billing/verify-payment', { razorpay_order_id: id, razorpay_payment_id: 'pay_1', razorpay_signature: signature });
  assert.equal(r.status, 200);
}
// Pays what the screen offers for adding a channel; returns rupees charged.
async function add(c, channel) {
  const q = await quotes(c);
  const plan = q.add[channel];
  const r = await checkout(c, plan);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.amount, q.quotes[plan].amountInr * 100, 'charged exactly what was shown');
  await settle(c, r.body.razorpayOrderId);
  return { plan, paid: r.body.amount / 100, kind: q.quotes[plan].kind, message: q.quotes[plan].message, order: r.body.razorpayOrderId };
}
const state = async (c) => (await pool.query('select status, whatsapp_enabled as wa, instagram_enabled as ig from clients where id = $1', [c.id])).rows[0];
const daysOf = async (order) => (new Date((await pool.query('select renews_at from subscriptions where payment_provider_ref = $1', [order])).rows[0].renews_at) - Date.now()) / 864e5;
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 0.02, `${label || 'days'}: ${a}, expected ${b}`);
const age = (c, days) => pool.query('update subscriptions set renews_at = renews_at - make_interval(days => $2) where client_id = $1', [c.id, days]);

test('AC1 paid Instagram, adds WhatsApp: pays only for WhatsApp, only for the days left, same end date', async () => {
  const c = await client({ plan: 'Instagram', days: 9, instagram: true });
  const r = await add(c, 'whatsapp');
  assert.deepEqual([r.plan, r.kind, r.paid], ['Growth + Instagram', 'upgrade', 900]); // 2,999 x 9/30
  assert.match(r.message, /already paid for Instagram until .* so now you pay only for WhatsApp: ₹2,999 a month, for the 9 days left/);
  near(await daysOf(r.order), 9);
  assert.deepEqual(await state(c), { status: 'active', wa: true, ig: true });
  const { rows: [inv] } = await pool.query('select amount_inr, gst_inr from invoices where razorpay_order_id = $1', [r.order]);
  assert.deepEqual([Number(inv.amount_inr), Number(inv.gst_inr)], [900, 0], 'Instagram GST is not charged again');
  // Next month is the normal price of both.
  const q = (await quotes(c)).quotes['Growth + Instagram'];
  assert.deepEqual([q.kind, q.amountInr], ['renew', 3943]);
});

test('AC1 paid WhatsApp, adds Instagram: pays only for Instagram, GST included', async () => {
  const c = await client({ plan: 'Growth', days: 15, whatsapp: true });
  const r = await add(c, 'instagram');
  assert.deepEqual([r.plan, r.kind, r.paid], ['Growth + Instagram', 'upgrade', 472]); // 944 x 15/30
  const { rows: [inv] } = await pool.query('select gst_inr from invoices where razorpay_order_id = $1', [r.order]);
  assert.equal(Number(inv.gst_inr), 72);
  assert.deepEqual(await state(c), { status: 'active', wa: true, ig: true });
});

test('AC2 bought Instagram today, adds WhatsApp today: 944 then 2,999, together the price of both', async () => {
  const c = await client({ status: 'pending_setup', whatsapp: true });
  const first = await checkout(c, 'Instagram');
  assert.equal(first.body.amount, 94400);
  await settle(c, first.body.razorpayOrderId);
  assert.deepEqual(await state(c), { status: 'active', wa: false, ig: true });
  assert.equal((await add(c, 'whatsapp')).paid, 2999);
});

test('AC3 Instagram on without a Wasi payment: WhatsApp alone, Instagram never charged or touched', async () => {
  const c = await client({ instagram: true });
  const r = await add(c, 'whatsapp');
  assert.deepEqual([r.plan, r.kind, r.paid], ['Growth', 'add_on', 2999]);
  assert.match(r.message, /pay only for WhatsApp.*Instagram stays on and is not charged/);
  assert.deepEqual(await state(c), { status: 'active', wa: true, ig: true });
  near(await daysOf(r.order), 30);
  assert.equal((await call(c, 'GET', '/api/billing/subscription')).body.plan, 'Growth');
  // Renewing it is WhatsApp alone again, after the running month.
  await age(c, 28);
  const renew = await checkout(c, 'Growth');
  assert.equal(renew.body.amount, 299900);
  await settle(c, renew.body.razorpayOrderId);
  near(await daysOf(renew.body.razorpayOrderId), 32);
  assert.deepEqual(await state(c), { status: 'active', wa: true, ig: true });
});

test('AC3 WhatsApp billed outside Wasi (number connected): Instagram alone, WhatsApp untouched', async () => {
  const c = await client({ whatsapp: true });
  await pool.query("insert into wabas (client_id, waba_id, phone_number_id, status) values ($1, 'wf', 'pf', 'connected')", [c.id]);
  const r = await add(c, 'instagram');
  assert.deepEqual([r.plan, r.kind, r.paid], ['Instagram', 'add_on', 944]);
  assert.deepEqual(await state(c), { status: 'active', wa: true, ig: true });
});

test('AC4 a channel paid on its own runs out: only it stops, after 3 days; an admin switch later is left alone', async () => {
  const c = await client({ whatsapp: true });
  await add(c, 'instagram');
  await age(c, 31);
  await renewalCheck.suspendLapsed();
  await renewalCheck.endLapsedAddons();
  assert.deepEqual(await state(c), { status: 'active', wa: true, ig: true }, 'within the 3 days');
  const me = (await call(c, 'GET', '/api/auth/me')).body.renewal;
  assert.deepEqual([me.lapsed, me.addOn, me.plan], [true, 'instagram', 'Instagram']);
  await age(c, 3);
  await renewalCheck.suspendLapsed();
  await renewalCheck.endLapsedAddons();
  assert.deepEqual(await state(c), { status: 'active', wa: true, ig: false }, 'WhatsApp goes on');
  await pool.query('update clients set instagram_enabled = true where id = $1', [c.id]);
  await renewalCheck.endLapsedAddons();
  assert.equal((await state(c)).ig, true);
});

test('AC5 near the end of the month: the next month of both, starting when this one ends', async () => {
  const c = await client({ plan: 'Instagram', days: 2, instagram: true });
  const r = await add(c, 'whatsapp');
  assert.deepEqual([r.kind, r.paid], ['new', 3943]);
  assert.match(r.message, /no paid days are lost/);
  near(await daysOf(r.order), 32);
  assert.equal((await state(c)).wa, true, 'WhatsApp works from today');
});

test('AC6 a plan that would drop a paid channel is refused until 3 days before the end', async () => {
  const both = await client({ plan: 'Growth + Instagram', days: 12, whatsapp: true, instagram: true });
  const ig = await client({ plan: 'Instagram', days: 12, instagram: true });
  for (const [c, plan, lost] of [[both, 'Instagram', 'WhatsApp'], [both, 'Growth', 'Instagram'], [ig, 'Growth', 'Instagram']]) {
    const before = orders.length;
    const r = await checkout(c, plan);
    assert.deepEqual([r.status, r.body.code], [409, 'plan_running'], plan);
    assert.match(r.body.error, new RegExp(`paid for ${lost} until`));
    assert.equal(orders.length, before, 'no payment was opened');
  }
  await age(both, 10);
  assert.equal((await checkout(both, 'Growth')).body.amount, 299900);
});

test('AC7 the same upgrade paid in two tabs: the second payment becomes extra days', async () => {
  const c = await client({ plan: 'Instagram', days: 15, instagram: true });
  const a = (await checkout(c, 'Growth + Instagram')).body;
  // Within 30 minutes the second tab gets the same order, which Razorpay takes
  // money for only once. Only an older order can still be paid as well.
  assert.equal((await checkout(c, 'Growth + Instagram')).body.razorpayOrderId, a.razorpayOrderId);
  await pool.query("update invoices set created_at = created_at - interval '31 minutes' where razorpay_order_id = $1", [a.razorpayOrderId]);
  const b = (await checkout(c, 'Growth + Instagram')).body;
  assert.notEqual(b.razorpayOrderId, a.razorpayOrderId);
  await settle(c, a.razorpayOrderId);
  near(await daysOf(a.razorpayOrderId), 15);
  await settle(c, b.razorpayOrderId);
  near(await daysOf(b.razorpayOrderId), 15 + (1500 / 3943) * 30);
});

test('AC8 the webhook confirming again changes no date and no switch', async () => {
  const c = await client({ plan: 'Instagram', days: 9, instagram: true });
  const up = await add(c, 'whatsapp');
  const d = await client({ instagram: true });
  const alone = await add(d, 'whatsapp');
  await pool.query('update clients set whatsapp_enabled = false where id = $1', [d.id]);
  for (const o of [up.order, alone.order]) await confirm(o, 'pay_1', { actorType: 'razorpay', action: 'x' });
  near(await daysOf(up.order), 9);
  near(await daysOf(alone.order), 30);
  assert.equal((await state(d)).wa, false);
});

test('AC9 already paid but switched off by an admin: never offered to pay again', async () => {
  const c = await client({ whatsapp: true });
  await add(c, 'instagram');
  await pool.query('update clients set instagram_enabled = false where id = $1', [c.id]);
  assert.deepEqual((await call(c, 'GET', '/api/instagram/status')).body, { enabled: false, inPlan: true });
  const d = await client({ instagram: true });
  await add(d, 'whatsapp');
  await pool.query('update clients set whatsapp_enabled = false where id = $1', [d.id]);
  assert.equal((await call(d, 'GET', '/api/auth/me')).body.whatsappInPlan, true);
});

test('AC10 coupons: refused on a part payment, still work on a full month; an unpaid checkout changes nothing', async () => {
  const c = await client({ plan: 'Instagram', days: 9, instagram: true });
  assert.equal((await checkout(c, 'Growth + Instagram', { couponCode: 'WASIMR10' })).status, 400);
  assert.equal((await call(c, 'POST', '/api/billing/coupon', { plan: 'Growth + Instagram', couponCode: 'WASIMR10' })).status, 400);
  assert.equal((await checkout(c, 'Instagram', { couponCode: 'WASIMR10' })).body.amount, 100);
  await checkout(c, 'Growth + Instagram');
  assert.deepEqual(await state(c), { status: 'active', wa: false, ig: true });
  assert.equal((await quotes(c)).quotes['Growth + Instagram'].amountInr, 900);
});

test('AC11 a separately paid channel is not charged again inside a bigger plan, and its days are kept', async () => {
  const c = await client({ whatsapp: true });
  await add(c, 'instagram'); // 30 days of Instagram on its own
  const growth = await checkout(c, 'Growth'); // moves WhatsApp to paying here
  await settle(c, growth.body.razorpayOrderId);
  assert.deepEqual(await state(c), { status: 'active', wa: true, ig: true });
  const q = (await quotes(c)).quotes;
  assert.equal(q['Growth + Instagram'].kind, 'new', 'starts after the paid days, never on top of them');
  assert.match(q['Growth + Instagram'].message, /no paid days are lost/);
  assert.deepEqual([q.Instagram.kind, q.Instagram.amountInr], ['add_on', 944]);
});
test('Razorpay window: its site may load our logo, only images are opened up', async () => {
  const cors = async (p) => (await realFetch(base + p)).headers.get('cross-origin-resource-policy');
  assert.equal(await cors('/img/wasi-mark-512.png'), 'cross-origin');
  assert.equal(await cors('/app.js'), 'same-origin');
});
