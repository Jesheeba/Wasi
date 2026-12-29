// GIF header in the Create Template window (build-docs/features/gif-templates.md AC3, AC9).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

process.env.ALLOWED_ORIGINS = 'http://localhost:4087'; // read by createApp()

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const { encrypt } = require('../src/utils/encryption');

const EMAIL = `test-suite-gifui-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
let server, browser, page, baseUrl, clientId;
const pageErrors = [];

before(async () => {
  server = createApp().listen(4087);
  await new Promise((r) => server.once('listening', r));
  baseUrl = 'http://localhost:4087';
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__gifui_client', email: EMAIL, password: PASSWORD }),
  }).then((r) => r.json());
  clientId = reg.client.id;
  await wabasRepo.upsertForClient(clientId, { waba_id: `gifui_${Date.now()}`, phone_number_id: `gifui_p_${Date.now()}`, status: 'connected', access_token_encrypted: encrypt('fake') });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', baseUrl) });
    await route.fulfill({ response });
  });
  await page.goto(`${baseUrl}/index.html`);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none', null, { timeout: 10000 });
});

after(async () => {
  await browser?.close();
  if (clientId) await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

const set = (id, value) => page.evaluate(({ id, value }) => {
  const el = document.getElementById(id);
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, { id, value });
const gifState = () => page.evaluate(() => ({
  disabled: document.querySelector('#new-template-header-type option[value="GIF"]').disabled,
  header: document.getElementById('new-template-header-type').value,
  hint: document.getElementById('template-header-gif-hint').textContent,
}));
async function openCreate(mmOn) {
  await pool.query('update wabas set mm_api_enabled = $1 where client_id = $2', [mmOn, clientId]);
  await page.evaluate(() => { location.hash = '#template'; });
  await page.evaluate(() => document.querySelectorAll('.modal-overlay.open').forEach((m) => m.classList.remove('open')));
  const status = page.waitForResponse((r) => r.url().includes('/api/onboarding/whatsapp/status'));
  await page.evaluate(() => document.querySelector('[data-template-type]').click());
  await status;
  await page.waitForSelector('#modal-create-template.open');
}

test('AC3 the GIF choice is off, with the reason, until Marketing Messages is on', async () => {
  await openCreate(false);
  await set('new-template-category', 'Marketing');
  let s = await gifState();
  assert.equal(s.disabled, true);
  assert.match(s.hint, /Marketing Messages/);

  await openCreate(true);
  await set('new-template-category', 'Marketing');
  s = await gifState();
  assert.equal(s.disabled, false);
  assert.equal(s.hint, '');

  await set('new-template-header-type', 'GIF');
  await set('new-template-category', 'Utility');
  s = await gifState();
  assert.deepEqual([s.disabled, s.header], [true, 'NONE'], 'a GIF header does not survive a change to Utility');
  assert.match(s.hint, /Marketing templates/);
});

test('AC9 the preview loops muted, and waits for a click with reduced motion', async () => {
  await openCreate(true);
  await set('new-template-category', 'Marketing');
  await set('new-template-header-type', 'GIF');
  assert.equal(await page.getAttribute('#new-template-header-file', 'accept'), '.mp4');
  assert.match(await page.textContent('#template-header-media-hint'), /3\.5MB/);
  const pick = () => page.setInputFiles('#new-template-header-file', { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('000000186674797069736f6d', 'hex') });
  const video = () => page.$eval('#template-preview-bubble video', (v) => ({ loop: v.loop, autoplay: v.autoplay, muted: v.muted || v.defaultMuted, controls: v.controls }));
  await pick();
  assert.deepEqual(await video(), { loop: true, autoplay: true, muted: true, controls: false });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await pick();
  assert.deepEqual(await video(), { loop: true, autoplay: false, muted: true, controls: true });
  assert.deepEqual(pageErrors, []);
});
