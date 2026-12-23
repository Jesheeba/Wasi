// hidden-phone-numbers.md AC10 in a real browser: the ID is never shown.
process.env.ALLOWED_ORIGINS = 'http://localhost:4000';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const EMAIL = `test-suite-hiddenui-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const ID = `IN.${Date.now()}`;
const base = 'http://localhost:4000';
let server, browser, page, clientId;
const errors = [];

before(async () => {
  server = createApp().listen(4000);
  await new Promise((r) => server.once('listening', r));
  const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__hiddenui', email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
  clientId = reg.client.id;
  const { rows: [c] } = await pool.query(`insert into contacts (client_id, name, phone, wa_user_id) values ($1, 'Asha', $2, $2) returning id`, [clientId, ID]);
  await pool.query(`insert into chats (client_id, name, phone, contact_id) values ($1, 'Asha', $2, $3)`, [clientId, ID, c.id]);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/index.html`);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none');
});

after(async () => {
  await browser?.close();
  if (clientId) await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC10: chat, contacts list and contact panel say the number is hidden', async () => {
  await page.evaluate(() => { location.hash = '#chat'; });
  await page.locator('#view-chat').getByText('Asha').first().click();
  await page.waitForFunction(() => document.getElementById('drawer-contact-phone').textContent === 'Phone number hidden');
  await page.evaluate(() => { location.hash = '#contacts'; });
  const row = page.locator('#view-contacts tr', { hasText: 'Asha' }).first();
  await row.waitFor();
  assert.match(await row.innerText(), /Phone number hidden/);
  await row.locator('.contacts-phone').click();
  await page.waitForFunction(() => document.getElementById('contact-detail-phone').textContent === 'Phone number hidden');
  assert.ok(!(await page.locator('body').innerText()).includes(ID));
});

test('AC11: the export leaves the phone empty', async () => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('export-contacts-csv-btn').click())]);
  const text = require('fs').readFileSync(await download.path(), 'utf8');
  assert.match(text, /Asha,,/);
  assert.ok(!text.includes(ID));
  assert.deepEqual(errors, []);
});
