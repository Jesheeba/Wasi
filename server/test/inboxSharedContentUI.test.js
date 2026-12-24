// inbox-shared-location-contacts.md AC6-AC7 in a real browser.
process.env.ALLOWED_ORIGINS = 'http://localhost:4000';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const EMAIL = `test-suite-sharedui-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const base = 'http://localhost:4000';
let server, browser, page, clientId, chatId;
const ids = {};
const errors = [];

async function add(key, body, shared, replyTo) {
  const { rows } = await pool.query(
    `insert into messages (chat_id, client_id, direction, body, status, meta_message_id, sent_at, shared, reply_to_message_id)
     values ($1,$2,'in',$3,'delivered',$4, now(), $5, $6) returning id`,
    [chatId, clientId, body, `wamid.sharedui_${key}_${Date.now()}`, shared ? JSON.stringify(shared) : null, replyTo || null]);
  ids[key] = rows[0].id;
}
const bubble = (key) => page.locator(`[data-message-id="${ids[key]}"]`);

before(async () => {
  server = createApp().listen(4000);
  await new Promise((r) => server.once('listening', r));
  const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__sharedui', email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
  clientId = reg.client.id;
  chatId = (await fetch(`${base}/api/chats`, { method: 'POST', headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Asha', phone: '919000000074' }) }).then((r) => r.json())).id;
  await add('place', '[location]', { kind: 'location', latitude: 12.9249, longitude: 80.1, name: 'Office <img src=x onerror=alert(1)>', address: '1 Main Road' });
  await add('pin', '[location]', { kind: 'location', latitude: -1.5, longitude: 0, name: null, address: null });
  await add('cards', '[contacts]', { kind: 'contacts', more: 5, contacts: [
    { name: 'Ravi <b>Kumar</b>', company: 'RK Bricks', phones: ['+91 90000 00072'], emails: ['ravi@example.com'] },
    { name: null, company: null, phones: ['919000000073'], emails: [] }] });
  await add('old', '[location]');
  await add('reply', 'Is this the place?', null, ids.place);

  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/index.html`);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none');
  await page.evaluate(() => { location.hash = '#chat'; });
  await page.locator('#view-chat').getByText('Asha').first().click();
  await bubble('place').waitFor();
});

after(async () => {
  await browser?.close();
  if (clientId) await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC6: a location shows its name, address and a Google Maps link', async () => {
  assert.match(await bubble('place').innerText(), /Office <img src=x[\s\S]*1 Main Road[\s\S]*Open in Google Maps/);
  assert.equal(await bubble('place').locator('img').count(), 0);
  const link = bubble('place').locator('a');
  assert.equal(await link.getAttribute('href'), 'https://www.google.com/maps/search/?api=1&query=12.9249%2C80.1');
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  assert.match(await bubble('pin').innerText(), /^\s*Location\s/);
  assert.match(await bubble('reply').locator('.msg-quote').innerText(), /^Location: Office/);
  // Messages from before this feature keep the old label.
  assert.match(await bubble('old').innerText(), /\[location\]/);
});

test('AC7: contact cards show names, company, numbers and emails as plain text', async () => {
  const text = await bubble('cards').innerText();
  for (const part of ['Ravi <b>Kumar</b>', 'RK Bricks', '+91 90000 00072', 'ravi@example.com', '919000000073', 'and 5 more']) assert.ok(text.includes(part), part);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  assert.deepEqual(errors, []);
});
