// inbox-message-cards.md AC1-AC8 in a real browser. Files are stubbed;
// inboxMediaAndUnsupported.test.js covers the route that fetches them.
process.env.ALLOWED_ORIGINS = 'http://localhost:4000';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const EMAIL = `test-suite-cardsui-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const base = 'http://localhost:4000';
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#D9902A"/><circle cx="450" cy="300" r="180" fill="#2F7DDC"/></svg>');
// 20 s of silence, 8 kHz 8-bit mono.
const WAV = (() => {
  const n = 160000; const b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b;
})();
let server, browser, context, page, clientId, chatId;
const ids = {};
const errors = [];
const requests = [];
let failBroken = true;

async function add(key, body, { media, shared, daysAgo = 0 } = {}) {
  const { rows } = await pool.query(
    `insert into messages (chat_id, client_id, direction, body, status, meta_message_id, sent_at, media, shared)
     values ($1,$2,'in',$3,'delivered',$4, now() - make_interval(days => $5), $6, $7) returning id`,
    [chatId, clientId, body, `wamid.cards_${key}_${Date.now()}`, daysAgo, media ? JSON.stringify({ id: 'x', ...media }) : null, shared ? JSON.stringify(shared) : null]);
  ids[key] = rows[0].id;
}
const bubble = (key) => page.locator(`[data-message-id="${ids[key]}"]`);
const count = (key) => requests.filter((u) => u.includes(ids[key])).length;
const shot = (name) => (process.env.SHOT ? page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) : null);

before(async () => {
  server = createApp().listen(4000);
  await new Promise((r) => server.once('listening', r));
  const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__cardsui', email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
  clientId = reg.client.id;
  chatId = (await fetch(`${base}/api/chats`, { method: 'POST', headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Asha', phone: '919000000071' }) }).then((r) => r.json())).id;
  await add('oldPhoto', '[image]', { media: { kind: 'image' }, daysAgo: 60 });
  await add('gone', '[image]', { media: { kind: 'image' } });
  await add('broken', '[image]', { media: { kind: 'image' } });
  await add('video', '[video]', { media: { kind: 'video', caption: 'Site visit' } });
  await add('place', '[location]', { shared: { kind: 'location', latitude: 12.9249, longitude: 80.1, name: 'Sirah Office', address: '1 Main Road, Chennai' } });
  await add('card', '[contacts]', { shared: { kind: 'contacts', contacts: [{ name: 'Ravi "K" Kumar', company: 'RK Bricks', phones: ['+91 90000 00072'], emails: ['ravi@example.com'] }] } });
  await add('photo', '[image]', { media: { kind: 'image', caption: 'New sample <i>board</i>' } });
  await add('voice', '[audio]', { media: { kind: 'audio' } });
  await add('doc', '[document]', { media: { kind: 'document', filename: 'Rate list December 2026.pdf' } });

  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/chats/*/messages/*/media', (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url.includes(ids.gone)) return route.fulfill({ status: 410, contentType: 'application/json', body: '{"error":"WhatsApp no longer has this file (kept about 30 days)."}' });
    if (url.includes(ids.broken) && failBroken) return route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"Could not download"}' });
    if (url.includes(ids.voice)) return route.fulfill({ status: 200, contentType: 'audio/wav', body: WAV });
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG });
  });
  await page.route('**/api/onboarding/whatsapp/status', (route) => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ connected: true, waba: { display_name: 'Sirah digital', display_phone_number: '+91 90000 00070', phone_number_id: '111', status: 'connected' } }) }));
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

test('AC1: a photo shows by itself, once, and opens full size', async () => {
  await bubble('photo').locator('.msg-photo img').waitFor();
  assert.match(await bubble('photo').innerText(), /New sample <i>board<\/i>/);
  await page.waitForTimeout(400);
  await shot('light');
  await bubble('photo').locator('.msg-photo').click();
  await page.locator('#media-viewer[open] img').waitFor();
  assert.equal(await page.locator('#media-viewer-caption').innerText(), 'New sample <i>board</i>');
  await shot('viewer');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#media-viewer[open]').count(), 0);
  assert.equal(count('photo'), 1);
});

test('AC2: a voice message plays, pauses, and survives a new message arriving', async () => {
  const card = bubble('voice').locator('.msg-voice');
  await card.locator('button').click();
  await page.waitForFunction((id) => /0:0[1-9]/.test(document.querySelector(`[data-voice="${id}"] .msg-voice-time`).textContent), ids.voice);
  await add('later', 'Any update?');
  await bubble('later').waitFor({ timeout: 15000 });
  assert.equal(await card.evaluate((e) => e.classList.contains('is-playing')), true);
  assert.equal(await card.locator('button').getAttribute('aria-label'), 'Pause voice message');
  await card.locator('button').click();
  await page.waitForFunction((id) => !document.querySelector(`[data-voice="${id}"]`).classList.contains('is-playing'), ids.voice);
  await card.locator('input').evaluate((i) => { i.value = 500; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction((id) => document.querySelector(`[data-voice="${id}"] .msg-voice-time`).textContent === '0:10', ids.voice);
  assert.equal(count('voice'), 1);
});

test('AC3: contact details copy with one click', async () => {
  assert.match(await bubble('card').innerText(), /Ravi "K" Kumar[\s\S]*RK Bricks/);
  await bubble('card').getByRole('button', { name: 'Copy number +91 90000 00072' }).click();
  await page.waitForFunction(() => navigator.clipboard.readText().then((t) => t === '+91 90000 00072'));
});

test('AC4: the location card is one link and loads no map from outside', async () => {
  assert.match(await bubble('place').locator('a.msg-place').getAttribute('href'), /^https:\/\/www\.google\.com\/maps\/search/);
  assert.equal(await bubble('place').locator('img, iframe').count(), 0);
});

test('AC5: deleted, failed and old photos say so; a failed one can be retried', async () => {
  await bubble('gone').scrollIntoViewIfNeeded();
  await bubble('gone').getByText('No longer on WhatsApp').waitFor();
  await bubble('broken').getByText('Tap to try again').waitFor();
  await bubble('oldPhoto').scrollIntoViewIfNeeded();
  await bubble('oldPhoto').getByText('View photo').waitFor();
  await shot('top');
  assert.equal(count('oldPhoto'), 0);
  failBroken = false;
  await bubble('broken').locator('.msg-photo').click();
  await page.locator('#media-viewer[open] img').waitFor();
  await page.keyboard.press('Escape');
  await bubble('broken').locator('img').waitFor();
});

test('AC6: a video loads only on click and opens in the viewer', async () => {
  assert.equal(count('video'), 0);
  await bubble('video').locator('.msg-photo').click();
  await page.locator('#media-viewer[open] video').waitFor();
  await page.locator('[data-close-viewer]').click();
  assert.equal(await page.locator('#media-viewer video').count(), 0);
});

test('AC7: cards fit a phone screen and dark mode', async () => {
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await bubble('doc').scrollIntoViewIfNeeded();
  await shot('dark');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(300);
  await shot('phone');
  for (const key of ['place', 'card', 'photo', 'voice', 'doc']) {
    assert.equal(await bubble(key).evaluate((b) => b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().right <= innerWidth), true, key);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
});

test('AC8: Settings > WhatsApp shows the phone number', async () => {
  await page.evaluate(() => { location.hash = '#settings'; });
  await page.locator('.channel-number').waitFor({ state: 'attached' });
  assert.match(await page.locator('.channel-number').textContent(), /\+91 90000 00070/);
  await page.waitForTimeout(300);
  await shot('settings');
  assert.deepEqual(errors, []);
});

test('message-paragraphs: Shift+Enter starts a line, Enter sends, and the chat shows the spacing', async () => {
  const text = 'Thanks for your enquiry.\n\nIt takes 4 minutes to read.';
  let posted;
  await page.route('**/api/chats/*/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posted = route.request().postDataJSON();
    await add('paragraphs', posted.body);
    return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => { location.hash = '#chat'; });
  await page.click(`[data-chat-id="${chatId}"]`);
  const box = page.locator('#chat-message-input');
  await box.waitFor();
  const oneLine = (await box.boundingBox()).height;
  assert.ok(oneLine < 45, "the empty box is one line");
  await box.click();
  await page.keyboard.type('Thanks for your enquiry.');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('It takes 4 minutes to read.');
  assert.equal(await box.inputValue(), text);
  assert.ok((await box.boundingBox()).height > oneLine + 30);
  await shot('compose');
  await page.keyboard.press('Enter');
  await bubble('oldPhoto').waitFor({ state: 'attached' });
  await page.waitForFunction(() => document.getElementById('chat-message-input').value === '');
  await page.locator('.msg-text', { hasText: 'Thanks for your enquiry.' }).waitFor();
  assert.equal(posted.body, text);
  assert.equal(await page.locator('.msg-text', { hasText: 'Thanks for your enquiry.' }).innerText(), text);
  assert.equal((await box.boundingBox()).height, oneLine);
  await shot('paragraphs');
});
