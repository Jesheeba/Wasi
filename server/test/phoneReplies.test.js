// send-from-whatsapp.md: phone replies in the inbox.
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
let server, browser, page, token, clientId;

const api = (path, init = {}) => fetch(base + path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }).then((r) => r.json());
async function echo(to, text, content = { type: 'text', text: { body: text } }) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA, changes: [{ field: 'smb_message_echoes', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: 'P' },
    message_echoes: [{ from: '919789961631', to, id: `wamid.sfw_${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), ...content }] } }] }] });
  const sig = crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
  const res = await fetch(`${base}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` }, body });
  assert.equal(res.status, 200);
}
async function chat(name, phone, hoursAgo) {
  const { id } = await api('/api/chats', { method: 'POST', body: JSON.stringify({ name, phone }) });
  if (hoursAgo !== null) await pool.query(`insert into messages (chat_id, client_id, direction, body, status, meta_message_id, sent_at) values ($1,$2,'in','hello','delivered',$3, now() - $4 * interval '1 hour')`, [id, clientId, `wamid.${crypto.randomUUID()}`, hoursAgo]);
  return id;
}
const open = async (name) => { await page.locator('#chat-list-items, #view-chat').first().getByText(name, { exact: true }).first().click(); await page.waitForTimeout(400); };

let oldChat;
before(async () => {
  server = createApp().listen(4000);
  await new Promise((r, j) => { server.once('listening', r); server.once('error', j); });
  const reg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessName: '__test_suite__sfw', email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
  token = reg.token; clientId = reg.client.id;
  await pool.query(`insert into wabas (client_id, waba_id, phone_number_id, status, display_phone_number, registration_is_on_biz_app) values ($1,$2,'P','connected','+91 97899 61631',true)`, [clientId, WABA]);
  oldChat = await chat('Oldie', OLD, 30);
  await chat('Fresh', '919000000082', 1);
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (clientId) await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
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

test('a reaction from the phone goes on the message, not in a new one', async () => {
  const { rows: [m] } = await pool.query(`select id, meta_message_id from messages where chat_id = $1 and direction = 'in'`, [oldChat]);
  const rows = async () => (await pool.query('select count(*)::int n from messages where client_id = $1', [clientId])).rows[0].n;
  const mine = async () => (await pool.query('select agent_reaction_emoji e from messages where id = $1', [m.id])).rows[0].e;
  const react = (message_id, emoji) => echo(OLD, null, { type: 'reaction', reaction: { message_id, ...(emoji && { emoji }) } });
  const before = await rows();
  await react(m.meta_message_id, '\u{1F64F}'); assert.equal(await mine(), '\u{1F64F}');
  await react(m.meta_message_id); assert.equal(await mine(), null);
  await react('wamid.unknown', '\u{1F64F}');
  assert.equal(await rows(), before);
  await react(m.meta_message_id, '\u{1F64F}');
  await pool.query(`update messages set customer_reaction_emoji = '\u{1F44D}' where id = $1`, [m.id]);
});

test('setup: a second message right after the reacted one', async () => {
  await pool.query(`insert into messages (chat_id, client_id, direction, body, status, meta_message_id, sent_at) select chat_id, client_id, 'in', 'hello again', 'delivered', 'wamid.${crypto.randomUUID()}', sent_at + interval '5 seconds' from messages where chat_id = $1 and customer_reaction_emoji is not null`, [oldChat]);
});

test('the inbox shows the phone message, and no button that leaves Wasi', async () => {
  page = await browser.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/index.html`);
  await page.fill('#login-email', EMAIL); await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none');
  await page.evaluate(() => { location.hash = '#chat'; });
  await open('Oldie');
  await page.getByText('from my phone').first().waitFor();
  assert.match(await page.locator('#chat-window-status').innerText(), /only takes a template from here/);
  assert.equal(await page.getByText('Send from WhatsApp').count(), 0);
  assert.equal(await page.locator('a[href*="web.whatsapp.com"]:visible').count(), 0);
  // The emoji only; hovering says whose it is.
  const badges = page.locator('.msg-reaction-badge');
  const shown = async () => (await badges.allInnerTexts()).map((s) => s.trim());
  assert.deepEqual(await shown(), ['\u{1F44D}', '\u{1F64F}']);
  await badges.nth(0).hover(); assert.deepEqual(await shown(), ['Customer \u{1F44D}', '\u{1F64F}']);
  await badges.nth(1).hover(); assert.deepEqual(await shown(), ['\u{1F44D}', 'You \u{1F64F}']);
  assert.match(await badges.nth(0).getAttribute('aria-label'), /The customer reacted/);
  // The next message in the same group does not cover the badge.
  const box = await page.locator('.msg-bubble', { has: badges }).first().evaluate((b) => { const n = b.nextElementSibling; return n && n.getBoundingClientRect().top - b.querySelector('.msg-reactions').getBoundingClientRect().bottom; });
  assert.ok(box !== null && box >= 0, `gap ${box}`);
  if (process.env.SHOT) await page.locator('#view-chat').screenshot({ path: process.env.SHOT });
  await open('Fresh');
  assert.match(await page.locator('#chat-window-status').innerText(), /You can reply freely for 2[23]h/);
  assert.deepEqual(errors, []);
});
