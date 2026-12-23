// Undelivered login codes (build-docs/features/undelivered-login-codes.md).
// Real app + LOCAL Postgres; the UI test uses :4000 like every UI suite.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const chatsRepo = require('../src/repositories/chatsRepo');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const wabasRepo = require('../src/repositories/wabasRepo');
const runner = require('../src/services/undeliveredCodesRunner');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const EMAIL = `test-suite-undelivered-${stamp}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
let server, receiver, browser, token, clientId, otherToken, otherId, chatId, keyId, rawKey;
const received = [];
let seq = 0;

const register = (email) => fetch(`${BASE}/api/auth/register`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ businessName: '__test_suite__undelivered', email, password: PASSWORD }),
}).then((r) => r.json());

async function addMessage({ template = 'login_otp', minutesAgo = 12, status = 'sent', retryCount = 0, key = true } = {}) {
  const { rows: [m] } = await pool.query(
    `insert into messages (chat_id, client_id, direction, body, status, meta_message_id, api_key_id, retry_count, sent_at)
     values ($1, $2, 'out', $3, $4, $5, $6, $7, now() - make_interval(mins => $8)) returning *`,
    [chatId, clientId, `[template: ${template}]`, status, `wamid.UNDELIV_${stamp}_${++seq}`, key ? keyId : null, retryCount, minutesAgo]);
  return m;
}
const flagged = async (id) => (await pool.query('select undelivered_at from messages where id = $1', [id])).rows[0].undelivered_at;
const list = (t = token) => fetch(`${BASE}/api/chats/undelivered-codes`, { headers: { Authorization: `Bearer ${t}` } }).then((r) => r.json());
const eventsFor = (id) => received.filter((e) => e.data.wasi_message_id === id);
async function waitFor(check, label) {
  for (let i = 0; i < 50; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out: ${label}`);
}

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  receiver = http.createServer((req, res) => {
    let raw = ''; req.on('data', (d) => { raw += d; }); req.on('end', () => { received.push(JSON.parse(raw)); res.end('ok'); });
  }).listen(0);
  await new Promise((r) => receiver.once('listening', r));
  const a = await register(EMAIL); token = a.token; clientId = a.client.id;
  const b = await register(`test-suite-undelivered-b-${stamp}@wasi.local`); otherToken = b.token; otherId = b.client.id;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientId, otherId]]);
  await wabasRepo.upsertForClient(clientId, { waba_id: `test_undeliv_${stamp}`, phone_number_id: `test_undeliv_ph_${stamp}`, status: 'connected' });
  await pool.query("update wabas set forward_to_url = $2, forward_secret = 's', forward_events = array['message.undelivered'] where client_id = $1",
    [clientId, `http://localhost:${receiver.address().port}/hook`]);
  await pool.query(`insert into message_templates (client_id, name, category, language, status) values
    ($1, 'login_otp', 'Authentication', 'en', 'approved'), ($1, 'login_otp', 'Authentication', 'ta', 'approved'),
    ($1, 'order_update', 'Utility', 'en', 'approved')`, [clientId]);
  const { rows: [chat] } = await pool.query("insert into chats (client_id, name, phone) values ($1, 'Asha', '919800000001') returning id", [clientId]);
  chatId = chat.id;
  const key = await apiKeysRepo.create(pool, clientId, 'LEXTEST'); rawKey = key.rawKey;
  keyId = (await pool.query('select id from api_keys where client_id = $1', [clientId])).rows[0].id;
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from clients where id = any($1)', [[clientId, otherId]]);
  await new Promise((r) => server.close(r));
  await new Promise((r) => receiver.close(r));
  await pool.end();
});

test('AC1+AC2: an overdue login code is flagged once, status stays sent, the webhook gets one message.undelivered', async () => {
  const m = await addMessage();
  await Promise.all([runner.tick(), runner.tick()]);
  await runner.tick();
  assert.ok(await flagged(m.id));
  await waitFor(() => eventsFor(m.id).length > 0, 'webhook');
  await new Promise((r) => setTimeout(r, 300));
  const events = eventsFor(m.id);
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'message.undelivered');
  const { sent_at: sentAt, enqueued_at: _e, waba_id: _w, ...rest } = events[0].data;
  assert.deepEqual(rest, { message_id: m.meta_message_id, wasi_message_id: m.id, to: '919800000001', template: 'login_otp', reason: 'delivery_not_confirmed' });
  assert.equal(new Date(sentAt).getTime(), m.sent_at.getTime());
  const status = await fetch(`${BASE}/api/v1/messages/${m.id}/status`, { headers: { Authorization: `Bearer ${rawKey}` } }).then((r) => r.json());
  assert.equal(status.status, 'sent');
  assert.ok(status.undelivered_at);
});

test('AC3: not flagged: too recent, other categories, delivered, failed, over 24 hours, still inside the retry window', async () => {
  const rows = await Promise.all([
    addMessage({ minutesAgo: 10 }), addMessage({ template: 'order_update' }), addMessage({ status: 'delivered' }),
    addMessage({ status: 'failed' }), addMessage({ minutesAgo: 60 * 25 }), addMessage({ retryCount: 2, minutesAgo: 60 }),
  ]);
  const lateRetry = await addMessage({ retryCount: 2, minutesAgo: 90 });
  await runner.tick();
  for (const m of rows) assert.equal(await flagged(m.id), null);
  assert.ok(await flagged(lateRetry.id));
});

test('AC4: a late "delivered" from Meta corrects it everywhere', async () => {
  const m = await addMessage();
  await runner.tick();
  assert.ok((await list()).some((r) => r.id === m.id));
  await chatsRepo.updateStatusByMetaId(pool, clientId, m.meta_message_id, 'delivered');
  assert.ok(!(await list()).some((r) => r.id === m.id));
  const status = await fetch(`${BASE}/api/v1/messages/${m.id}/status`, { headers: { Authorization: `Bearer ${rawKey}` } }).then((r) => r.json());
  assert.equal(status.status, 'delivered');
  assert.equal(status.undelivered_at, null);
});

test('AC5: an account that did not switch the event on gets no webhook, but still sees the notice', async () => {
  await pool.query("update wabas set forward_events = array['message.status'] where client_id = $1", [clientId]);
  const m = await addMessage();
  await runner.tick();
  assert.ok((await list()).some((r) => r.id === m.id && r.app_name === 'LEXTEST' && r.phone === '919800000001'));
  const { rows } = await pool.query("select 1 from webhook_deliveries where client_id = $1 and payload->>'wasi_message_id' = $2", [clientId, m.id]);
  assert.equal(rows.length, 0);
});

test('AC6: another account never sees them; no login is refused', async () => {
  assert.deepEqual(await list(otherToken), []);
  assert.equal((await fetch(`${BASE}/api/chats/undelivered-codes`)).status, 401);
});

test('AC7: Home lists them with app and number, and the chat says Not delivered', async () => {
  await pool.query("delete from messages where client_id = $1", [clientId]);
  const shots = process.env.SHOT_DIR;
  for (let i = 0; i < 6; i++) await addMessage({ minutesAgo: 15 + i });
  await runner.tick();
  const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#home-attention .attention-item:has-text("Login code to")');
  const text = await page.textContent('#home-attention');
  assert.equal(text.match(/Login code to 919800000001 from LEXTEST at/g).length, 5);
  assert.match(text, /and 1 more login code not delivered in the last 24 hours/);
  if (shots) await page.screenshot({ path: `${shots}/home.png` });
  await page.click('#home-attention .attention-item:has-text("Login code to") button');
  await page.waitForSelector('.msg-status[data-status="undelivered"]');
  assert.match(await page.textContent('.msg-status[data-status="undelivered"]'), /Not delivered/);
  if (shots) await page.screenshot({ path: `${shots}/chat.png` });
  assert.deepEqual(errors, []);
  await page.close();
});
