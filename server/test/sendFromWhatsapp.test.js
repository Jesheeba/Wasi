// send-from-whatsapp.md: server rules and the chat screen in a real browser.
process.env.ALLOWED_ORIGINS = 'http://localhost:4000';
process.env.META_APP_SECRET = 'test-suite-secret';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const base = 'http://localhost:4000';
const EMAIL = `test-suite-sendfromwa-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const WABA = `waba-sfw-${Date.now()}`;
const OLD = '919000000081';
const opened = [];
let server, browser, page, token, clientId;

const api = (path, init = {}) => fetch(base + path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }).then((r) => r.json());
const number = async () => (await api('/api/chats/phone-send')).number;
async function echo(to, text) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'smb_message_echoes', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: 'P' },
    message_echoes: [{ from: '919789961631', to, id: `wamid.sfw_${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] } }] }] });
  const sig = crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
  const res = await fetch(`${base}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` }, body });
  assert.equal(res.status, 200);
}
async function chat(name, phone, hoursAgo) {
  const { id } = await api('/api/chats', { method: 'POST', body: JSON.stringify({ name, phone }) });
  if (hoursAgo !== null) await pool.query(`insert into messages (chat_id, client_id, direction, body, status, meta_message_id, sent_at) values ($1,$2,'in','hello','delivered',$3, now() - $4 * interval '1 hour')`, [id, clientId, `wamid.${crypto.randomUUID()}`, hoursAgo]);
  return id;
}
const setWaba = (biz, status = 'connected') => pool.query('update wabas set registration_is_on_biz_app = $2, status = $3 where client_id = $1', [clientId, biz, status]);
const open = async (name) => { await page.locator('#chat-list-items, #view-chat').first().getByText(name, { exact: true }).first().click(); await page.waitForTimeout(400); };
const box = () => page.locator('#chat-phone-send');

let oldChat;
before(async () => {
  server = createApp().listen(4000);
  await new Promise((r, j) => { server.once('listening', r); server.once('error', j); });
  const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessName: '__test_suite__sfw', email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
  token = reg.token; clientId = reg.client.id;
  await pool.query(`insert into wabas (client_id, waba_id, phone_number_id, status, display_phone_number, registration_is_on_biz_app) values ($1,$2,'P','connected','+91 97899 61631',true)`, [clientId, WABA]);
  oldChat = await chat('Oldie', OLD, 30);
  await chat('Fresh', '919000000082', 1);
  await chat('Hidden', 'IN.1349abc', 30);
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (clientId) await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1: only listed accounts with a connected number that is also on the phone app', async () => {
  delete process.env.PHONE_CHAT_CLIENT_IDS; assert.equal(await number(), null);
  process.env.PHONE_CHAT_CLIENT_IDS = 'someone-else'; assert.equal(await number(), null);
  process.env.PHONE_CHAT_CLIENT_IDS = `someone-else, ${clientId}`; assert.equal(await number(), '+91 97899 61631');
  process.env.PHONE_CHAT_CLIENT_IDS = '*'; assert.equal(await number(), '+91 97899 61631');
  await setWaba(false); assert.equal(await number(), null);
  await setWaba(null); assert.equal(await number(), null);
  await setWaba(true, 'disconnected'); assert.equal(await number(), null);
  await setWaba(true);
});

test('AC4: a phone reply is stored for a listed account only, and clears "needs a person"', async () => {
  const count = async () => (await pool.query(`select count(*)::int n from messages where client_id = $1 and source = 'whatsapp_app'`, [clientId])).rows[0].n;
  await pool.query(`update chats set ai_handover_reason = 'x', ai_handover_at = now() where id = $1`, [oldChat]);
  process.env.PHONE_CHAT_CLIENT_IDS = 'someone-else';
  await echo(OLD, 'private'); assert.equal(await count(), 0);
  process.env.PHONE_CHAT_CLIENT_IDS = clientId;
  await echo(OLD, 'from my phone'); assert.equal(await count(), 1);
  const { rows: [c] } = await pool.query('select ai_handover_reason, last_agent_reply_at, last_inbound_at from chats where id = $1', [oldChat]);
  assert.equal(c.ai_handover_reason, null);
  assert.ok(c.last_agent_reply_at);
});

test('AC2, AC3: the button shows only after 24 hours and opens the customer with the typed text', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { window.__opened = []; window.open = (...a) => { window.__opened.push(a); return {}; }; });
  await page.goto(`${base}/index.html`);
  await page.fill('#login-email', EMAIL); await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none');
  await page.evaluate(() => { location.hash = '#chat'; });
  await open('Oldie');
  await box().waitFor({ state: 'visible' });
  assert.match(await box().innerText(), /open as \+91 97899 61631/);
  await page.getByText('from my phone').first().waitFor();
  await page.fill('#chat-message-input', 'Rate is ₹50 & 2% off?');
  await page.click('#chat-phone-send-link');
  const [[url, name]] = await page.evaluate(() => window.__opened);
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://web.whatsapp.com/send');
  assert.equal(u.searchParams.get('phone'), OLD);
  assert.equal(u.searchParams.get('text'), 'Rate is ₹50 & 2% off?');
  assert.equal(name, 'wasi-whatsapp');
  assert.equal(await page.inputValue('#chat-message-input'), 'Rate is ₹50 & 2% off?', 'the draft stays');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await open('Fresh');
  assert.equal(await box().isVisible(), false);
  assert.match(await page.locator('#chat-window-status').innerText(), /You can reply freely for 2[23]h/);
  await open('Hidden');
  assert.equal(await box().isVisible(), false, 'a hidden number cannot be opened');
  assert.deepEqual(errors, []);
  await context.close();
});

test('AC3: on a phone the link goes to the WhatsApp app', async () => {
  const context = await browser.newContext({ viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });
  await context.route('https://wa.me/**', (r) => { opened.push(r.request().url()); return r.fulfill({ body: 'ok' }); });
  page = await context.newPage();
  await page.goto(`${base}/index.html`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
  await page.goto(`${base}/index.html#chat`); await page.reload();
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none');
  await open('Oldie');
  await box().waitFor({ state: 'visible' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-phone.png') });
  const popup = context.waitForEvent('page');
  await page.locator('#chat-phone-send-link').click();
  await (await popup).waitForLoadState();
  assert.equal(opened[0], `https://wa.me/${OLD}?text=`);
  await context.close();
});
