// inbox-media-and-unsupported.md AC7-AC9 in a real browser. The file download
// itself is stubbed; inboxMediaAndUnsupported.test.js covers the route.
process.env.ALLOWED_ORIGINS = 'http://localhost:4000';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const EMAIL = `test-suite-inboxmediaui-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const base = 'http://localhost:4000';
let server, browser, page, clientId, chatId;
const ids = {};
const errors = [];

async function add(key, body, extra = {}) {
  const { rows } = await pool.query(
    `insert into messages (chat_id, client_id, direction, body, status, meta_message_id, sent_at, media, error_reason, meta_error_code)
     values ($1,$2,'in',$3,'delivered',$4, now(), $5,$6,$7) returning id`,
    [chatId, clientId, body, `wamid.ui_${key}_${Date.now()}`, extra.media ? JSON.stringify(extra.media) : null, extra.kind || null, extra.code || null]);
  ids[key] = rows[0].id;
}
const bubble = (key) => page.locator(`[data-message-id="${ids[key]}"]`);

before(async () => {
  server = createApp().listen(4000);
  await new Promise((r) => server.once('listening', r));
  const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__inboxmediaui', email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
  clientId = reg.client.id;
  chatId = (await fetch(`${base}/api/chats`, { method: 'POST', headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Asha', phone: '919000000078' }) }).then((r) => r.json())).id;
  await add('photo', '[image]', { media: { kind: 'image', id: 'x', caption: 'site <b>plan</b>' } });
  await add('voice', '[audio]', { media: { kind: 'audio', id: 'x', mime_type: 'audio/ogg' } });
  await add('doc', '[document]', { media: { kind: 'document', id: 'x', filename: 'rate"list.pdf' } });
  await add('edit', '[unsupported]', { kind: 'edit', code: 131051 });
  await add('old', '[unsupported]');
  await add('phone', '[unsupported]', { code: 131060 });

  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/chats/*/messages/*/media', (route) => (route.request().url().includes(ids.voice)
    ? route.fulfill({ status: 410, contentType: 'application/json', body: JSON.stringify({ error: 'WhatsApp no longer has this file (kept about 30 days).' }) })
    : route.fulfill({ status: 200, contentType: 'image/png', body: PNG })));
  await page.goto(`${base}/index.html`);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none');
  await page.evaluate(() => { location.hash = '#chat'; });
  await page.locator('#view-chat').getByText('Asha').first().click();
  await bubble('photo').waitFor();
});

after(async () => {
  await browser?.close();
  if (clientId) await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

// Photos open by themselves since inbox-message-cards.md (was: a View button).
test('AC7: a photo shows its caption as text and opens in the chat, with Save in the viewer', async () => {
  assert.match(await bubble('photo').innerText(), /site <b>plan<\/b>/);
  await bubble('photo').locator('.msg-photo img').waitFor();
  assert.equal(await bubble('photo').locator('img').evaluate((i) => i.decode().then(() => i.naturalWidth)), 1);
  await bubble('photo').locator('[data-open-media]').click();
  assert.match(await page.locator('#media-viewer-save').getAttribute('href'), /^blob:/);
  await page.locator('[data-close-viewer]').click();
});

test('AC7: a document downloads under its own name and is not opened', async () => {
  const [download] = await Promise.all([page.waitForEvent('download'), bubble('doc').locator('[data-open-media]').click()]);
  assert.match(download.suggestedFilename(), /^rate.list\.pdf$/);
});

test('AC7: a file WhatsApp has deleted says so', async () => {
  await bubble('voice').locator('[data-open-media]').click();
  await page.getByText('WhatsApp no longer has this file').first().waitFor();
});

test('AC8: unsupported messages explain themselves, old ones included', async () => {
  assert.match(await bubble('edit').innerText(), /edited a message/);
  assert.match(await bubble('old').innerText(), /didn't share this message/);
  assert.match(await bubble('phone').innerText(), /open the chat on that phone/);
  assert.equal((await page.locator('#chat-messages-container').innerText()).includes('[unsupported]'), false);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

test('AC9: the real content appears in the open chat without a reload', async () => {
  await pool.query("update messages set body = 'Real text at last', meta_error_code = null where id = $1", [ids.edit]);
  await bubble('edit').getByText('Real text at last').waitFor({ timeout: 10000 });
  assert.deepEqual(errors, []);
});
