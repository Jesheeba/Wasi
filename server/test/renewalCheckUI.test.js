// Renewal banner in the CRM (build-docs/features/renewal-check.md). Port 4000
// like every UI test (app.js talks to :4000 when served from localhost).
// Local DB only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const SUITE = '__test_suite__renewalui_';
let server, browser, base;
const clients = {};

async function register(label, renewsInDays) {
  const reg = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}${label}`, email: `test-suite-renewalui-${label}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  await pool.query("update clients set status = 'active' where id = $1", [reg.client.id]);
  if (renewsInDays !== undefined) {
    await pool.query(
      "insert into subscriptions (client_id, plan, status, renews_at) values ($1, 'Starter', 'active', now() + make_interval(days => $2))",
      [reg.client.id, renewsInDays]);
  }
  return { id: reg.client.id, token: reg.token };
}

async function openApp(who) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${base}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, who.token);
  await page.goto(`${base}/app`);
  await page.waitForSelector('#app-shell', { state: 'visible' });
  return page;
}

before(async () => {
  server = createApp().listen(4000);
  await new Promise((r) => server.once('listening', r));
  base = 'http://localhost:4000';
  clients.offline = await register('offline');
  clients.later = await register('later', 20);
  clients.grace = await register('grace', -1);
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  const ids = Object.values(clients).map((c) => c.id);
  if (ids.length) await pool.query('delete from clients where id = any($1)', [ids]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC2 (UI): no banner for offline billing or a plan ending in 20 days', async () => {
  for (const who of [clients.offline, clients.later]) {
    const page = await openApp(who);
    assert.equal(await page.isVisible('#renewal-banner'), false);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
});

test('AC2 (UI): within the 3 days the banner says when the plan ended and by when to pay; Pay now opens the plan picker', async () => {
  const page = await openApp(clients.grace);
  await page.waitForSelector('#renewal-banner', { state: 'visible' });
  assert.match(await page.textContent('#renewal-banner-title'), /^Your plan ended on \d{1,2} \w+ \d{4}$/);
  assert.match(await page.textContent('#renewal-banner-text'), /^Pay by \d{1,2} \w+ \d{4} to keep Wasi running\. After that, sending stops until you pay\.$/);
  await page.click('#renewal-banner-pay');
  await page.waitForSelector('#modal-choose-plan.open');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
