// Instagram plans (build-docs/features/instagram-plans.md), AC1-AC8 and AC11.
// Real throwaway Postgres; Razorpay and Meta faked in this process.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const PW = 'test-suite-password-12345';
const realFetch = global.fetch;
const orders = [];
let pgServer; let server; let pool; let base; let instagram; let encrypt; let subscriptionsRepo; let partnerPlan;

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
  ({ encrypt } = require('../src/utils/encryption'));
  instagram = require('../src/services/instagramService');
  subscriptionsRepo = require('../src/repositories/subscriptionsRepo');
  partnerPlan = require('../src/services/partnerPlan');
  server = require('../src/app').createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end();
  if (pgServer) await pgServer.stop();
});

let n = 0;
async function client({ status = 'pending_setup', plan } = {}) {
  n += 1;
  const r = await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG plan ${n}`, email: `igplan-${n}@wasi.local`, password: PW }),
  }).then((x) => x.json());
  await pool.query('update clients set status = $2 where id = $1', [r.client.id, status]);
  if (plan) await pool.query("insert into subscriptions (client_id, plan, status, renews_at) values ($1, $2, 'active', now() + interval '20 days')", [r.client.id, plan]);
  await pool.query('update clients set instagram_enabled = exists (select 1 from plans where id = $2 and instagram), whatsapp_enabled = not exists (select 1 from plans where id = $2 and not whatsapp) where id = $1', [r.client.id, plan || null]); // what paying does
  return { id: r.client.id, token: r.token, email: `igplan-${n}@wasi.local` };
}
async function call(c, method, url, body) {
  const res = await realFetch(`${base}${url}`, {
    method, headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const checkout = (c, plan, extra) => call(c, 'POST', '/api/billing/checkout', { plan, ...extra });
async function pay(c, plan) {
  const { body } = await checkout(c, plan);
  const id = body.razorpayOrderId;
  const signature = crypto.createHmac('sha256', 'rzp_secret').update(`${id}|pay_1`).digest('hex');
  return call(c, 'POST', '/api/billing/verify-payment', { razorpay_order_id: id, razorpay_payment_id: 'pay_1', razorpay_signature: signature });
}
const invoice = async (c) => (await pool.query('select * from invoices where client_id = $1 order by created_at desc limit 1', [c.id])).rows[0];
const connectWaba = (c) => pool.query(
  "insert into wabas (client_id, waba_id, phone_number_id, status) values ($1, $2, $3, 'connected')", [c.id, `w${c.id}`, `p${c.id}`]);

test('AC1 both plans are listed with GST; Growth has none', async () => {
  const c = await client();
  const { body } = await call(c, 'GET', '/api/billing/plans');
  const by = Object.fromEntries(body.map((p) => [p.id, p]));
  assert.deepEqual([by.Instagram.price_inr, by.Instagram.gst_inr, by.Instagram.whatsapp, by.Instagram.instagram], [800, 144, false, true]);
  assert.deepEqual([by['Growth + Instagram'].price_inr, by['Growth + Instagram'].gst_inr, by['Growth + Instagram'].conversation_limit], [3799, 144, 3000]);
  assert.deepEqual([by.Growth.price_inr, by.Growth.gst_inr, by.Growth.instagram], [2999, 0, false]);
});

test('AC2 checkout charges price plus GST, and the invoice stores both', async () => {
  const c = await client();
  for (const [plan, total, gst] of [['Instagram', 944, 144], ['Growth + Instagram', 3943, 144], ['Growth', 2999, 0]]) {
    const r = await checkout(c, plan);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.amount, total * 100);
    const inv = await invoice(c);
    assert.deepEqual([inv.plan, inv.amount_inr, inv.gst_inr], [plan, total, gst]);
    const order = orders.at(-1);
    assert.equal(order.notes.plan, plan);
    assert.ok(order.receipt.length <= 50, 'receipt is no longer than the ones Razorpay already accepts');
  }
  const coupon = await checkout(c, 'Instagram', { couponCode: 'WASIMR10' });
  assert.equal(coupon.body.amount, 100);
  assert.equal((await invoice(c)).gst_inr, 0);
  const preview = await call(c, 'POST', '/api/billing/coupon', { plan: 'Instagram', couponCode: 'WASIMR10' });
  assert.equal(preview.body.originalAmountInr, 944);
});

test('AC3 paying for Instagram switches it on and makes the account active', async () => {
  const c = await client();
  assert.equal((await call(c, 'GET', '/api/instagram/status')).status, 402);
  const paid = await pay(c, 'Instagram');
  assert.equal(paid.body.status, 'active');
  const status = await call(c, 'GET', '/api/instagram/status');
  assert.equal(status.body.enabled, true);
  assert.equal((await call(c, 'POST', '/api/instagram/connect')).status, 200);
  assert.equal((await call(c, 'GET', '/api/auth/me')).body.whatsapp, false);
  const both = await client();
  assert.equal((await pay(both, 'Growth + Instagram')).body.status, 'payment_confirmed', 'still waits for a WhatsApp number');
  assert.equal((await call(both, 'GET', '/api/instagram/status')).body.enabled, true);
  assert.equal((await call(both, 'GET', '/api/auth/me')).body.whatsapp, true);
});

test('AC4 Growth has no Instagram', async () => {
  const c = await client({ status: 'active', plan: 'Growth' });
  assert.deepEqual((await call(c, 'GET', '/api/instagram/status')).body, { enabled: false, inPlan: false });
  assert.equal((await call(c, 'POST', '/api/instagram/connect')).body.code, 'social_not_enabled');
});

test('switch AC10: paying for a plan without Instagram ends paid Instagram, but not one an admin gave', async () => {
  const c = await client();
  const on = async () => (await call(c, 'GET', '/api/instagram/status')).body.enabled;
  await pay(c, 'Growth + Instagram');
  assert.equal(await on(), true);
  await pool.query("update subscriptions set renews_at = now() + interval '1 day' where client_id = $1", [c.id]); // a paid channel is dropped only at the end (fair-plan-changes.md)
  await pay(c, 'Growth');
  assert.equal(await on(), false);
  await pool.query('update clients set instagram_enabled = true where id = $1', [c.id]);
  await pay(c, 'Growth');
  assert.equal(await on(), true, 'a renewal leaves the admin switch alone');
});

test('AC5 an unpaid checkout changes nothing', async () => {
  const growth = await client({ status: 'active', plan: 'Growth' });
  assert.equal((await checkout(growth, 'Growth + Instagram')).status, 200);
  assert.equal((await call(growth, 'GET', '/api/instagram/status')).body.enabled, false);
  assert.equal((await call(growth, 'GET', '/api/billing/subscription')).body.plan, 'Growth');
  assert.equal((await subscriptionsRepo.findByClientId(pool, growth.id)).status, 'active', 'the message limit still applies');
  const zeedra = await client({ status: 'active', plan: 'Zeedra' });
  await checkout(zeedra, 'Growth');
  assert.equal((await call(zeedra, 'GET', '/api/contacts')).body.code, 'plan_api_only');
  const ig = await client({ status: 'active', plan: 'Instagram' });
  await checkout(ig, 'Growth + Instagram');
  assert.equal((await call(ig, 'GET', '/api/instagram/status')).body.enabled, true);
  assert.equal((await call(ig, 'POST', '/api/templates', {})).body.code, 'plan_no_whatsapp');
  // Paying it upgrades, and the end date stays (fair-plan-changes.md).
  await pay(ig, 'Growth + Instagram');
  assert.equal((await partnerPlan.activePlan(ig.id)).id, 'Growth + Instagram');
  const days = (new Date((await subscriptionsRepo.findByClientId(pool, ig.id)).renews_at) - Date.now()) / 864e5;
  assert.ok(days > 19 && days < 21, `renews in ${days} days`);
  // Cancelling keeps the plan until it runs out.
  await call(ig, 'POST', '/api/billing/cancel');
  assert.equal((await partnerPlan.activePlan(ig.id)).id, 'Growth + Instagram');
});

test('AC6 Instagram only: WhatsApp changes are refused, reads and Instagram work', async () => {
  const c = await client({ status: 'active', plan: 'Instagram' });
  for (const url of ['/api/broadcasts', '/api/templates', '/api/automation-rules', '/api/sequences', '/api/onboarding/whatsapp/connect', '/api/whatsapp-flows', '/api/ads/connect']) {
    const r = await call(c, 'POST', url, {});
    assert.deepEqual([r.status, r.body.code], [403, 'plan_no_whatsapp'], url);
  }
  // Everything the app loads at login, plus the setup steps.
  for (const url of ['/api/tags', '/api/contacts', '/api/chats', '/api/broadcasts', '/api/automation-rules', '/api/automation-flows', '/api/templates', '/api/team-members', '/api/analytics/setup']) {
    assert.equal((await call(c, 'GET', url)).status, 200, url);
  }
  assert.equal((await call(c, 'POST', '/api/automation-flows', { name: 'DM flow', channel: 'instagram' })).status, 201);
  const growth = await client({ status: 'active', plan: 'Growth' });
  assert.notEqual((await call(growth, 'POST', '/api/templates', {})).body.code, 'plan_no_whatsapp');
});

test('AC7 Instagram only is refused while a WhatsApp number is connected', async () => {
  const c = await client({ status: 'active', plan: 'Growth' });
  await connectWaba(c);
  const before = orders.length;
  const r = await checkout(c, 'Instagram');
  assert.deepEqual([r.status, r.body.code, orders.length], [409, 'whatsapp_connected', before]);
  assert.equal((await checkout(c, 'Growth + Instagram')).status, 200);
});

test('AC8 Instagram events stop while suspended and resume after paying', async () => {
  const c = await client({ status: 'active', plan: 'Instagram' });
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, 'IG8', 'shop', $2)", [c.id, encrypt('t')]);
  const comment = (id) => instagram.handleInstagramEntry({ id: 'IG8', changes: [{ field: 'comments', value: { id, text: 'price?', from: { id: 'U1', username: 'asha' }, media: { id: 'M1' } } }] });
  const count = async () => (await pool.query('select count(*)::int as n from ig_events where client_id = $1', [c.id])).rows[0].n;
  await comment('c1');
  assert.equal(await count(), 1);
  await pool.query("update clients set status = 'suspended', auto_suspended_for_nonpayment = true where id = $1", [c.id]);
  await comment('c2');
  assert.equal(await count(), 1, 'ignored while suspended');
  await pay(c, 'Instagram');
  await comment('c3');
  assert.equal(await count(), 2);
});

test('AC11 the migration refuses to go down while a plan is in use, then goes down and up', async () => {
  const { runner } = require('node-pg-migrate');
  const run = (direction) => runner({
    databaseUrl: pgServer.url, dir: path.join(__dirname, '..', 'src', 'db', 'migrations'), direction,
    migrationsTable: 'pgmigrations', file: '152_instagram_plans', count: 1, log: () => {},
  });
  await assert.rejects(run('down'), /subscriptions exist/);
  await pool.query("delete from subscriptions where plan in ('Instagram', 'Growth + Instagram')");
  await run('down');
  assert.equal((await pool.query("select 1 from plans where id = 'Instagram'")).rowCount, 0);
  await run('up');
  assert.equal((await pool.query("select 1 from plans where id = 'Instagram'")).rowCount, 1);
});
