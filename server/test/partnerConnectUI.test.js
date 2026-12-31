// Connect with Wasi in the browser (build-docs/features/partner-connect.md):
// the signup wizard in partner mode (bad link, log in, consent, Allow returns
// to the partner with a code; a new account is offered only the partner plan)
// and Disconnect in Settings > Developer. Port 4000 like every UI test. Local
// DB only. Razorpay keys are removed so checkout never reaches Razorpay.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const SECRET = `wps_test_${crypto.randomBytes(16).toString('hex')}`;
const REDIRECT = 'https://zeedra.test/wasi/callback';
const PASSWORD = 'test-suite-password-12345';
const SUITE = '__test_suite__partnerconnectui_';
const connectUrl = (redirect = REDIRECT) => `/marketing/signup.html?partner=zeedra&redirect_uri=${encodeURIComponent(redirect)}&state=abc123`;
let server, browser, base, savedApp, savedEnd, client;
const newClients = [];

before(async () => {
  server = createApp().listen(4000);
  await new Promise((r) => server.once('listening', r));
  base = 'http://localhost:4000';
  savedApp = (await pool.query("select secret_hash, redirect_uris, webhook_hosts from partner_apps where id = 'zeedra'")).rows[0];
  await pool.query("update partner_apps set secret_hash = $1, redirect_uris = array[$2], webhook_hosts = array['hooks.zeedra.test'] where id = 'zeedra'",
    [crypto.createHash('sha256').update(SECRET).digest('hex'), REDIRECT]);
  // The coupon really ends on 31 Dec 2026; the test must work on any day.
  savedEnd = (await pool.query("select ends_at from coupons where code = 'SIRAH1YEAR'")).rows[0].ends_at;
  await pool.query("update coupons set ends_at = now() + interval '1 day' where code = 'SIRAH1YEAR'");
  const email = `test-suite-partnerconnectui-${Date.now()}@wasi.local`;
  const reg = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}ready`, email, password: PASSWORD }),
  }).then((r) => r.json());
  client = { id: reg.client.id, email, token: reg.token };
  await pool.query("insert into wabas (client_id, waba_id, phone_number_id, status, display_phone_number) values ($1, $2, 'pn', 'connected', '+91 90000 11111')",
    [client.id, `${SUITE}waba_${Date.now()}`]);
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await pool.query('update partner_apps set secret_hash = $1, redirect_uris = $2, webhook_hosts = $3 where id = $4',
    [savedApp.secret_hash, savedApp.redirect_uris, savedApp.webhook_hosts, 'zeedra']);
  await pool.query("update coupons set ends_at = $1 where code = 'SIRAH1YEAR'", [savedEnd]);
  const ids = [client.id, ...newClients];
  const { rows } = await pool.query('select id from clients where id = any($1) or name like $2', [ids, `${SUITE}%`]);
  for (const { id } of rows) {
    await pool.query("delete from audit_log where actor_id = $1 or target like $2", [id, `${id}%`]);
    await pool.query('delete from clients where id = $1', [id]);
  }
  await new Promise((r) => server.close(r));
  await pool.end();
});

async function freshPage() {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return page;
}

test('an unregistered redirect_uri shows an error page and offers nothing to click through', async () => {
  const page = await freshPage();
  await page.goto(`${base}${connectUrl('https://evil.example/cb')}`);
  await page.waitForSelector('text=This connect link does not work');
  assert.equal(await page.isVisible('#step1-form'), false);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('an existing client logs in, allows Zeedra and lands back on Zeedra with a code that exchanges for a key', async () => {
  const page = await freshPage();
  await page.route('https://zeedra.test/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>back in Zeedra</p>' }));
  await page.goto(`${base}${connectUrl()}`);
  await page.waitForSelector('#partner-banner.visible');
  assert.match(await page.textContent('#partner-banner'), /Connecting Wasi to Zeedra/);
  await page.click('#partner-login-toggle');
  await page.fill('#login-email', client.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#partner-login-submit');
  await page.waitForSelector('text=Allow Zeedra to use your Wasi account?');
  assert.match(await page.textContent('#partner-consent'), /\+91 90000 11111/);
  await page.click('#partner-allow');
  await page.waitForURL((url) => url.href.startsWith(REDIRECT));
  const back = new URL(page.url());
  assert.equal(back.searchParams.get('state'), 'abc123');
  const code = back.searchParams.get('code');
  assert.ok(code);

  const tok = await fetch(`${base}/api/partner/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ partner: 'zeedra', secret: SECRET, code, redirect_uri: REDIRECT, webhook_url: 'https://hooks.zeedra.test/wasi' }),
  });
  assert.equal(tok.status, 200);
  client.apiKey = (await tok.json()).apiKey;
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('a new account in partner mode is offered only the Zeedra plan and checks out with the connect request', async () => {
  const page = await freshPage();
  await page.goto(`${base}${connectUrl()}`);
  await page.waitForSelector('#partner-banner.visible');
  await page.fill('#businessName', `${SUITE}new`);
  await page.fill('#email', `test-suite-partnerconnectui-new-${Date.now()}@wasi.local`);
  await page.fill('#password', PASSWORD);
  await page.click('#step1-submit');
  await page.waitForSelector('.wizard-step[data-step="2"]:not([hidden])');
  newClients.push((await page.evaluate(() => JSON.parse(localStorage.getItem('client_info')))).id);
  assert.equal(await page.locator('.plan-option').count(), 1);
  assert.match(await page.textContent('.plan-option'), /Zeedra[\s\S]*₹2,500/);
  // Owner 2026-12-21: the coupon box is shown here for SIRAH1YEAR (Zeedra plan only).
  await page.fill('#coupon-code', 'sirah1year');
  await page.click('#coupon-apply-btn');
  await page.waitForSelector('#coupon-status.ok');
  assert.match(await page.textContent('#coupon-status'), /SIRAH1YEAR applied: ₹1 for this payment\. Later months are ₹2,500\./);
  const checkout = page.waitForRequest((r) => r.url().endsWith('/api/billing/checkout'));
  await page.click('#step2-checkout-btn');
  const sent = JSON.parse((await checkout).postData());
  assert.deepEqual(sent, { plan: 'Zeedra', couponCode: 'SIRAH1YEAR', partner: 'zeedra', partnerRedirectUri: REDIRECT });
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('partner-trial AC1 (UI): a new account starts the 7-day free trial without paying and moves on to WhatsApp', async () => {
  const page = await freshPage();
  await page.goto(`${base}${connectUrl()}`);
  await page.waitForSelector('#partner-banner.visible');
  await page.fill('#businessName', `${SUITE}trial`);
  await page.fill('#email', `test-suite-partnerconnectui-trial-${Date.now()}@wasi.local`);
  await page.fill('#password', PASSWORD);
  await page.click('#step1-submit');
  await page.waitForSelector('.wizard-step[data-step="2"]:not([hidden])');
  const id = (await page.evaluate(() => JSON.parse(localStorage.getItem('client_info')))).id;
  newClients.push(id);
  // test/helpers/activateRegisteredClients.js activates every signup; a real one starts unpaid.
  await pool.query("update clients set status = 'pending_setup' where id = $1", [id]);
  assert.equal((await page.textContent('#step2-trial-btn')).trim(), 'Start 7-day free trial');
  assert.match(await page.textContent('#step2-info'), /Try it free for 7 days, or pay now/);
  const started = page.waitForRequest((r) => r.url().endsWith('/api/billing/start-trial'));
  await page.click('#step2-trial-btn');
  assert.deepEqual(JSON.parse((await started).postData()), { plan: 'Zeedra', partner: 'zeedra', partnerRedirectUri: REDIRECT });
  await page.waitForSelector('#step2-next-btn:not([hidden])');
  assert.match(await page.textContent('#step2-info'), /Your free trial runs until .+\. Next, connect WhatsApp\./);
  assert.equal(await page.isHidden('#step2-checkout-btn'), true);
  assert.equal((await pool.query('select status from clients where id = $1', [id])).rows[0].status, 'trial');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// Google sign-in on the connect page (fix 2026-12-22): Google's script and our
// /api/auth/google are faked, so only this page's handling is under test.
async function withFakeGoogle(page, onAuth) {
  await page.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `window.google = { accounts: { id: {
      initialize(o) { window.__googleCallback = o.callback; },
      renderButton(el) {
        el.innerHTML = '<button type="button" id="fake-google">Continue with Google</button>';
        el.firstChild.onclick = () => window.__googleCallback({ credential: 'h.eyJlbWFpbCI6ImFAYi5jIn0.s' });
      },
    } } };`,
  }));
  await page.route('**/api/auth/google/config', (route) => route.fulfill({ json: { clientId: 'test-client-id' } }));
  const me = await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${client.token}` } }).then((r) => r.json());
  const sent = [];
  await page.route('**/api/auth/google', (route) => {
    sent.push(JSON.parse(route.request().postData()));
    route.fulfill({ json: { token: client.token, client: me, created: false } });
  });
  return sent;
}

test('google on partner login: Log in instead keeps the Google button, and it logs in without leaving the connect flow', async () => {
  const page = await freshPage();
  const sent = await withFakeGoogle(page);
  await page.goto(`${base}${connectUrl()}`);
  await page.waitForSelector('#partner-banner.visible');
  await page.click('#partner-login-toggle');
  await page.waitForSelector('#fake-google');
  assert.equal(await page.isVisible('#fake-google'), true);
  assert.match(await page.textContent('#google-signin-hint'), /Log in with the Google account/);
  await page.click('#fake-google');
  await page.waitForSelector('text=Allow Zeedra to use your Wasi account?');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].intent, 'login');
  assert.equal(new URL(page.url()).pathname, '/marketing/signup.html');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('google on partner signup: an existing Google account stays in the connect flow instead of opening the CRM', async () => {
  const page = await freshPage();
  const sent = await withFakeGoogle(page);
  await page.goto(`${base}${connectUrl()}`);
  await page.waitForSelector('#partner-banner.visible');
  await page.fill('#businessName', `${SUITE}google`);
  await page.click('#fake-google');
  await page.waitForSelector('text=Allow Zeedra to use your Wasi account?');
  assert.equal(sent[0].intent, 'signup');
  assert.equal(new URL(page.url()).pathname, '/marketing/signup.html');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('fix (Kl Solar Tech): after WhatsApp connects in partner mode the page goes straight to Allow, no Next click', async () => {
  const page = await freshPage();
  // Meta is faked: the shared helper returns a code, and the connect call
  // records the number the way the real route would.
  await page.route('**/embeddedSignup.js*', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: "window.WasiEmbeddedSignup = { connect: async () => ({ code: 'test-code', waba_id: 'w', phone_number_id: 'p', via_coexistence: false }) };",
  }));
  await page.route('**/api/onboarding/config', (route) => route.fulfill({ json: { configured: true, appId: 'a', configId: 'c' } }));
  await page.route('**/api/onboarding/whatsapp/connect', async (route) => {
    const id = (await page.evaluate(() => JSON.parse(localStorage.getItem('client_info')))).id;
    await pool.query("insert into wabas (client_id, waba_id, phone_number_id, status, display_phone_number) values ($1, $2, 'pn', 'connected', '+91 90000 22222')",
      [id, `${SUITE}waba_auto_${Date.now()}`]);
    await route.fulfill({ json: { waba: { display_name: 'Auto Test' } } });
  });
  await page.goto(`${base}${connectUrl()}`);
  await page.waitForSelector('#partner-banner.visible');
  await page.fill('#businessName', `${SUITE}autoallow`);
  await page.fill('#email', `test-suite-partnerconnectui-autoallow-${Date.now()}@wasi.local`);
  await page.fill('#password', PASSWORD);
  await page.click('#step1-submit');
  await page.waitForSelector('.wizard-step[data-step="2"]:not([hidden])');
  const id = (await page.evaluate(() => JSON.parse(localStorage.getItem('client_info')))).id;
  newClients.push(id);
  await pool.query("update clients set status = 'pending_setup' where id = $1", [id]);
  await page.click('#step2-trial-btn');
  await page.click('#step2-next-btn');
  await page.click('#fb-connect-btn');
  await page.waitForSelector('#partner-allow:not([disabled])');
  assert.match(await page.textContent('#partner-consent'), /\+91 90000 22222/);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('Settings > Developer lists the connected app, and Disconnect revokes its key', async () => {
  const page = await freshPage();
  await page.goto(`${base}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, client.token);
  await page.goto(`${base}/app#settings`);
  await page.reload();
  await page.waitForSelector('.sec-nav-item[data-sec-view="developer"]', { state: 'attached' });
  await page.evaluate(() => document.querySelector('.sec-nav-item[data-sec-view="developer"]').click());
  await page.waitForSelector('#connected-apps-card:not([hidden])');
  assert.match(await page.textContent('#connected-apps-list'), /Zeedra/);
  await page.click('[data-disconnect-partner="zeedra"]');
  await page.click('#modal-confirm-action-btn');
  await page.waitForSelector('#connected-apps-card[hidden]', { state: 'attached' });
  const status = (await fetch(`${base}/api/v1/account`, { headers: { Authorization: `Bearer ${client.apiKey}` } })).status;
  assert.equal(status, 401);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
