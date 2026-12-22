// API-only page in the CRM app (build-docs/features/partner-plan.md): a client
// on the Zeedra plan logs in and sees the partner page, not the app; a 403
// plan_api_only mid-session switches to it too. Port 4000 like every UI test
// (app.js talks to :4000 when served from localhost). Local DB only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

process.env.SOCIAL_CLIENTS = '';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const PASSWORD = 'test-suite-password-12345';
let server, browser, base, client, savedRedirects;
const ZEEDRA_REDIRECT = 'https://zeedra.test/api/wasi/callback';

before(async () => {
  server = createApp().listen(4000);
  await new Promise((r) => server.once('listening', r));
  base = 'http://localhost:4000';
  const email = `test-suite-partnerplanui-${Date.now()}@wasi.local`;
  const reg = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__partnerplanui', email, password: PASSWORD }),
  }).then((r) => r.json());
  client = { id: reg.client.id, email };
  await pool.query("insert into subscriptions (client_id, plan, status) values ($1, 'Zeedra', 'active')", [client.id]);
  // The "Go to Zeedra" link is the origin of Zeedra's registered redirect (restored in after()).
  savedRedirects = (await pool.query("select redirect_uris from partner_apps where id = 'zeedra'")).rows[0].redirect_uris;
  await pool.query("update partner_apps set redirect_uris = array[$1] where id = 'zeedra'", [ZEEDRA_REDIRECT]);
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  if (savedRedirects) await pool.query("update partner_apps set redirect_uris = $1 where id = 'zeedra'", [savedRedirects]);
  if (client) await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('an API-only client is sent back to Zeedra: link to Zeedra and log out only, never the app', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/app`);
  await page.fill('#login-email', client.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#api-only-view', { state: 'visible' });
  assert.equal(await page.isVisible('#app-shell'), false);
  assert.equal(await page.textContent('#api-only-title'), 'Your account is managed in Zeedra');
  assert.equal((await page.textContent('#api-only-partner-link')).trim(), 'Go to Zeedra');
  assert.equal(await page.getAttribute('#api-only-partner-link', 'href'), 'https://zeedra.test');
  // Never clicked Allow: told how to finish it (Kl Solar Tech, 2026-12-22).
  await page.waitForFunction(() => /not linked to this account yet/.test(document.getElementById('api-only-message').textContent));
  assert.equal(await page.textContent('#api-only-message'),
    'Zeedra is not linked to this account yet. Go back to Zeedra, click Connect WhatsApp and then Allow. You will not need to sign up or pay again.');
  assert.equal(await page.locator('#api-only-view button, #api-only-view a.btn-primary').count(), 2, 'only Go to Zeedra and Log out');

  // Linked: just the pointer to Zeedra.
  await pool.query("insert into partner_connections (partner_app_id, client_id) values ('zeedra', $1)", [client.id]);
  await page.reload();
  await page.waitForSelector('#api-only-view', { state: 'visible' });
  await page.waitForFunction(() => /nothing to do here/.test(document.getElementById('api-only-message').textContent));
  assert.equal(await page.textContent('#api-only-message'), 'Use Zeedra for WhatsApp, payments and Facebook leads. There is nothing to do here.');

  await page.click('#api-only-logout-btn');
  await page.waitForSelector('#auth-view', { state: 'visible' });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a 403 plan_api_only during a session switches to the partner page', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  // Pretend login did not flag the plan (e.g. a tab opened before the plan
  // changed): the first CRM call's 403 must still switch to the partner page.
  await page.route('**/api/auth/login', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, client: { ...body.client, apiOnly: false } } });
  });
  await page.goto(`${base}/app`);
  await page.fill('#login-email', client.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#api-only-view', { state: 'visible' });
  assert.equal(await page.isVisible('#app-shell'), false);
  await ctx.close();
});
