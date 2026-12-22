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
let server, browser, base, client;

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
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  if (client) await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('an API-only client sees the partner page with status, billing and log out, never the app', async () => {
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
  assert.equal(await page.textContent('#api-only-title'), 'Your WhatsApp runs through Zeedra');
  await page.waitForFunction(() => !document.getElementById('api-only-whatsapp').textContent.includes('Checking'));
  assert.match(await page.textContent('#api-only-whatsapp'), /Not connected yet/);
  // Never clicked Allow: sent back to Zeedra to finish (Kl Solar Tech, 2026-12-22).
  await page.waitForFunction(() => /not linked to this account yet/.test(document.getElementById('api-only-message').textContent));
  assert.equal(await page.textContent('#api-only-message'),
    'Zeedra is not linked to this account yet. Go back to Zeedra, click Connect WhatsApp and then Allow. You will not need to sign up or pay again.');
  assert.ok(await page.isVisible('#api-only-billing-btn'));

  await page.click('#api-only-billing-btn');
  await page.waitForSelector('.modal-overlay.open');
  assert.match(await page.textContent('.modal-overlay.open'), /Zeedra/, 'the renewal plan is offered');
  await page.keyboard.press('Escape');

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
