// One-time partner links: pay or connect Facebook Pages without a Wasi login
// (build-docs/features/partner-action-links.md). Test names carry the
// acceptance criterion. Real app and local DB; Razorpay and Meta are faked.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const crypto = require('crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const RZP_SECRET = 'test-razorpay-secret';
Object.assign(process.env, {
  APP_URL: 'https://wasi.test',
  RAZORPAY_KEY_ID: 'rzp_test_key', RAZORPAY_KEY_SECRET: RZP_SECRET,
  SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 'test-social-secret', SOCIAL_CLIENTS: '',
});

const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const { readStateData } = require('../src/routes/ads');

const SUITE = '__test_suite__partner_links_';
const realFetch = global.fetch;
const rzpOrders = [];
let server, base, couponEnd;
const c = {}; // unpaid (Zeedra, pending payment), fb (Zeedra, active), plain (no plan)

function fakeGraph(u) {
  const p = new URL(u).pathname.replace(/^\/v[\d.]+/, '');
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
  if (p === '/oauth/access_token') return json(200, { access_token: 'user-token' });
  if (p === '/me') return json(200, { id: 'FBUSER_LINKS' });
  if (p === '/me/accounts') return json(200, { data: [{ id: `${SUITE}PAGE`, name: 'Solar Page', access_token: 'page-token' }] });
  if (p === `/${SUITE}PAGE/subscribed_apps`) return json(200, { success: true });
  return json(404, { error: { message: `unknown ${p}` } });
}

async function makeClient(label, { status, plan, subStatus }) {
  const reg = await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}${label}`, email: `test-suite-links-${label}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  const id = reg.client.id;
  await pool.query('update clients set status = $2 where id = $1', [id, status]);
  if (plan) await pool.query('insert into subscriptions (client_id, plan, status) values ($1, $2, $3)', [id, plan, subStatus]);
  const key = (await apiKeysRepo.create(pool, id, `${SUITE}key`)).rawKey;
  return { id, key };
}

before(async () => {
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u === 'https://api.razorpay.com/v1/orders') {
      const body = JSON.parse(opts.body);
      const order = { id: `order_${SUITE}${rzpOrders.length}_${Date.now()}`, amount: body.amount, currency: body.currency };
      rzpOrders.push({ ...body, id: order.id });
      return new Response(JSON.stringify(order), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('graph.facebook.com')) return fakeGraph(u);
    return realFetch(url, opts);
  };
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  // The coupon really ends on 31 Dec 2026 (couponSirah1year.test.js); these tests must pass later too.
  ({ rows: [{ ends_at: couponEnd }] } = await pool.query("select ends_at from coupons where code = 'SIRAH1YEAR'"));
  await pool.query("update coupons set ends_at = now() + interval '1 day' where code = 'SIRAH1YEAR'");
  c.unpaid = await makeClient('unpaid', { status: 'pending_setup', plan: 'Zeedra', subStatus: 'pending_payment' });
  c.fb = await makeClient('fb', { status: 'active', plan: 'Zeedra', subStatus: 'active' });
  c.plain = await makeClient('plain', { status: 'active' });
});

after(async () => {
  global.fetch = realFetch;
  await pool.query("update coupons set ends_at = $1 where code = 'SIRAH1YEAR'", [couponEnd]);
  const ids = Object.values(c).map((x) => x.id);
  await pool.query('delete from meta_lead_pages where client_id = any($1)', [ids]);
  await pool.query('delete from clients where id = any($1)', [ids]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

const makeLink = (client, purpose) => realFetch(`${base}/api/v1/account/links`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.key}` },
  body: JSON.stringify({ purpose }),
});
const tokenOf = (url) => new URL(url).hash.slice('#t='.length);
const pub = (path, body) => realFetch(`${base}/api/partner${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const sig = (orderId, paymentId) => crypto.createHmac('sha256', RZP_SECRET).update(`${orderId}|${paymentId}`).digest('hex');

test('AC1 an unpaid account can create a pay link with its API key; only the token hash is stored', async () => {
  const res = await makeLink(c.unpaid, 'pay');
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.match(body.url, /^https:\/\/wasi\.test\/marketing\/partner-action\.html#t=[\w-]{40,}$/);
  assert.equal(body.purpose, 'pay');
  const minutes = (new Date(body.expires_at) - Date.now()) / 60000;
  assert.ok(minutes > 28 && minutes <= 30, `expires in about 30 minutes (${minutes})`);
  const token = tokenOf(body.url);
  const { rows } = await pool.query('select token_hash from partner_action_links where client_id = $1', [c.unpaid.id]);
  assert.ok(rows.every((r) => r.token_hash !== token));
  assert.ok(rows.some((r) => r.token_hash === crypto.createHash('sha256').update(token).digest('hex')));
});

test('AC2 the unpaid account is still blocked everywhere else in the Hub API', async () => {
  const res = await realFetch(`${base}/api/v1/account`, { headers: { Authorization: `Bearer ${c.unpaid.key}` } });
  assert.equal(res.status, 402);
});

test('AC3 bad requests: unknown purpose 400, pay without a plan 409 no_plan, no key 401', async () => {
  assert.equal((await makeLink(c.unpaid, 'refund')).status, 400);
  const noPlan = await makeLink(c.plain, 'pay');
  assert.equal(noPlan.status, 409);
  assert.equal((await noPlan.json()).error.code, 'no_plan');
  const noKey = await realFetch(`${base}/api/v1/account/links`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"purpose":"pay"}' });
  assert.equal(noKey.status, 401);
});

test('AC4 facebook_pages: allowed for every account (Lead Ads on for all, 2026-12-22)', async () => {
  assert.equal((await makeLink(c.plain, 'facebook_pages')).status, 201);
  assert.equal((await makeLink(c.fb, 'facebook_pages')).status, 201);
});

test('AC5 the page reads a live link (business, plan, price, no-store); a bad token is 404 link_invalid', async () => {
  const token = tokenOf((await (await makeLink(c.unpaid, 'pay')).json()).url);
  const res = await pub('/link', { token });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.purpose, 'pay');
  assert.equal(body.business_name, `${SUITE}unpaid`);
  assert.deepEqual(body.plan, { id: 'Zeedra', price_inr: 2500 });
  for (const bad of ['x'.repeat(43), '', null]) {
    const r = await pub('/link', { token: bad });
    assert.equal(r.status, 404);
    assert.equal((await r.json()).error, 'link_invalid');
  }
});

test('AC6 an expired link and a link used for the wrong purpose are refused', async () => {
  const token = tokenOf((await (await makeLink(c.unpaid, 'pay')).json()).url);
  await pool.query("update partner_action_links set expires_at = now() - interval '1 second' where token_hash = $1",
    [crypto.createHash('sha256').update(token).digest('hex')]);
  assert.equal((await pub('/link', { token })).status, 404);
  const fbToken = tokenOf((await (await makeLink(c.fb, 'facebook_pages')).json()).url);
  assert.equal((await pub('/link/checkout', { token: fbToken })).status, 404, 'a Pages link cannot start a payment');
});

test('AC7 pay: checkout makes a Razorpay order for the plan price; verify activates the account and uses up the link', async () => {
  const token = tokenOf((await (await makeLink(c.unpaid, 'pay')).json()).url);
  const order = await (await pub('/link/checkout', { token })).json();
  assert.equal(order.amount, 250000);
  assert.equal(order.keyId, 'rzp_test_key');
  assert.equal(rzpOrders.at(-1).notes.client_id, c.unpaid.id);
  const { rows: [sub] } = await pool.query('select status from subscriptions where payment_provider_ref = $1', [order.razorpayOrderId]);
  assert.equal(sub.status, 'pending_payment');
  const { rows: [inv] } = await pool.query('select amount_inr from invoices where razorpay_order_id = $1', [order.razorpayOrderId]);
  assert.equal(Number(inv.amount_inr), 2500);

  const bad = await pub('/link/verify-payment', { token, razorpay_order_id: order.razorpayOrderId, razorpay_payment_id: 'pay_1', razorpay_signature: 'f'.repeat(64) });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'payment_not_verified');
  assert.equal((await pub('/link', { token })).status, 200, 'a failed verify leaves the link usable');

  const ok = await pub('/link/verify-payment', { token, razorpay_order_id: order.razorpayOrderId, razorpay_payment_id: 'pay_1', razorpay_signature: sig(order.razorpayOrderId, 'pay_1') });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, status: 'payment_confirmed' });
  const { rows: [after] } = await pool.query('select status from subscriptions where payment_provider_ref = $1', [order.razorpayOrderId]);
  assert.equal(after.status, 'active');
  assert.equal((await pub('/link', { token })).status, 404, 'the link is used up');
  assert.equal((await realFetch(`${base}/api/v1/account`, { headers: { Authorization: `Bearer ${c.unpaid.key}` } })).status, 200, 'the API works again');
});

test('AC8 verify refuses an order that belongs to another account', async () => {
  await pool.query("update clients set status = 'pending_setup' where id = $1", [c.unpaid.id]);
  const token = tokenOf((await (await makeLink(c.unpaid, 'pay')).json()).url);
  const res = await pub('/link/verify-payment', { token, razorpay_order_id: 'order_someone_else', razorpay_payment_id: 'pay_2', razorpay_signature: sig('order_someone_else', 'pay_2') });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'order_not_found');
});

test('AC9 facebook_pages: the link opens Facebook with a signed state naming the account and link; a connect returns to the page and uses up the link', async () => {
  const token = tokenOf((await (await makeLink(c.fb, 'facebook_pages')).json()).url);
  const res = await pub('/link/facebook-pages', { token });
  assert.equal(res.status, 200);
  const fbUrl = new URL((await res.json()).url);
  assert.equal(fbUrl.hostname, 'www.facebook.com');
  assert.equal(fbUrl.searchParams.get('redirect_uri'), 'https://wasi.test/api/lead-ads/callback');
  const state = readStateData(fbUrl.searchParams.get('state'));
  assert.equal(state.c, c.fb.id);
  const { rows: [link] } = await pool.query('select id from partner_action_links where token_hash = $1', [crypto.createHash('sha256').update(token).digest('hex')]);
  assert.equal(state.l, link.id);

  const cancelled = await realFetch(`${base}/api/lead-ads/callback?error=access_denied&state=${encodeURIComponent(fbUrl.searchParams.get('state'))}`, { redirect: 'manual' });
  assert.equal(cancelled.headers.get('location'), 'https://wasi.test/marketing/partner-action.html#fb=cancelled');
  assert.equal((await pub('/link', { token })).status, 200, 'a cancelled connect leaves the link usable');

  const done = await realFetch(`${base}/api/lead-ads/callback?code=abc&state=${encodeURIComponent(fbUrl.searchParams.get('state'))}`, { redirect: 'manual' });
  assert.equal(done.headers.get('location'), 'https://wasi.test/marketing/partner-action.html#fb=connected&n=1');
  assert.equal((await pub('/link', { token })).status, 404, 'the link is used up');
  const { rows: pages } = await pool.query('select client_id from meta_lead_pages where page_id = $1', [`${SUITE}PAGE`]);
  assert.equal(pages[0].client_id, c.fb.id);
});

test('AC10 the CRM Lead Ads connect (no link) still returns to the app as before', async () => {
  const { signState } = require('../src/routes/ads');
  const res = await realFetch(`${base}/api/lead-ads/callback?error=access_denied&state=${encodeURIComponent(signState(c.fb.id))}`, { redirect: 'manual' });
  assert.equal(res.headers.get('location'), 'https://wasi.test/app?leadads=cancelled#ctwa');
});

test('AC11 coupon (coupon-sirah1year.md): SIRAH1YEAR makes the Zeedra pay link Rs 1, once per account; bad codes are refused', async () => {
  let token = tokenOf((await (await makeLink(c.fb, 'pay')).json()).url);
  for (const [code, message] of [['NOPE', 'Invalid coupon code.'], ['', 'Enter a coupon code.'], [{ x: 1 }, 'Invalid coupon code.']]) {
    const r = await pub('/link/coupon', { token, couponCode: code });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: 'coupon_refused', message });
  }
  const preview = await pub('/link/coupon', { token, couponCode: 'sirah1year' });
  assert.deepEqual(await preview.json(), { couponApplied: 'SIRAH1YEAR', amountInr: 1, originalAmountInr: 2500 });

  const ordersBefore = rzpOrders.length;
  assert.equal((await pub('/link/checkout', { token, couponCode: 'NOPE' })).status, 400);
  assert.equal(rzpOrders.length, ordersBefore, 'a refused coupon makes no Razorpay order');
  const order = await (await pub('/link/checkout', { token, couponCode: 'Sirah1year' })).json();
  assert.equal(order.amount, 100);
  assert.equal(order.couponApplied, 'SIRAH1YEAR');
  assert.equal(rzpOrders.at(-1).notes.coupon, 'SIRAH1YEAR');
  const { rows: [inv] } = await pool.query('select amount_inr, coupon_code from invoices where razorpay_order_id = $1', [order.razorpayOrderId]);
  assert.deepEqual(inv, { amount_inr: 1, coupon_code: 'SIRAH1YEAR' });
  const ok = await pub('/link/verify-payment', { token, razorpay_order_id: order.razorpayOrderId, razorpay_payment_id: 'pay_coupon', razorpay_signature: sig(order.razorpayOrderId, 'pay_coupon') });
  assert.equal(ok.status, 200);

  token = tokenOf((await (await makeLink(c.fb, 'pay')).json()).url);
  for (const path of ['/link/coupon', '/link/checkout']) {
    const r = await pub(path, { token, couponCode: 'SIRAH1YEAR' });
    assert.equal(r.status, 400, path);
    assert.equal((await r.json()).message, 'This coupon has already been used on your account.');
  }
  const full = await (await pub('/link/checkout', { token })).json();
  assert.equal(full.amount, 250000, 'without a coupon the link charges the plan price');
});

test('AC12 (UI) the pay page shows a coupon box; SIRAH1YEAR changes the button to Pay ₹1 and checkout carries it', async () => {
  const { chromium } = require('playwright');
  c.ui = await makeClient('ui', { status: 'pending_setup', plan: 'Zeedra', subStatus: 'pending_payment' });
  const token = tokenOf((await (await makeLink(c.ui, 'pay')).json()).url);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // On localhost the page calls port 4000; send those calls to this test's server.
    await page.route('http://localhost:4000/api/**', async (route) => {
      const cors = { 'access-control-allow-origin': base, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const { origin, ...headers } = route.request().headers(); // same-origin to the test server
      const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', base), headers });
      return route.fulfill({ response, headers: { ...response.headers(), ...cors } });
    });
    await page.route('https://checkout.razorpay.com/**', (route) => route.abort());
    await page.goto(`${base}/marketing/partner-action.html#t=${token}`);
    await page.waitForSelector('#coupon-box:not([hidden])');
    assert.equal(await page.textContent('#action-btn'), 'Pay ₹2,500');
    await page.fill('#coupon-code', 'nope');
    await page.click('#coupon-apply-btn');
    await page.waitForSelector('#coupon-status.bad');
    assert.equal(await page.textContent('#coupon-status'), 'Invalid coupon code.');
    await page.fill('#coupon-code', 'sirah1year');
    await page.click('#coupon-apply-btn');
    await page.waitForSelector('#coupon-status.ok');
    assert.equal(await page.textContent('#coupon-status'), 'Coupon SIRAH1YEAR applied: ₹1 for this payment. Later months are ₹2,500.');
    assert.equal(await page.textContent('#action-btn'), 'Pay ₹1');
    const checkout = page.waitForRequest((r) => r.url().endsWith('/api/partner/link/checkout'));
    await page.click('#action-btn');
    assert.deepEqual(JSON.parse((await checkout).postData()), { token, couponCode: 'SIRAH1YEAR' });
    // Razorpay's script is blocked here, so the page reports it and offers the coupon box again.
    await page.waitForSelector('#action-message.form-error-banner');
    assert.match(await page.textContent('#action-message'), /payment window could not load/);
    assert.ok(await page.isVisible('#coupon-box'));
    assert.deepEqual(errors, []);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await browser.close();
  }
});
