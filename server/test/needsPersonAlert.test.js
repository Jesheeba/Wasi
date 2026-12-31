// "Needs a person" alert inside Wasi (build-docs/features/needs-person-alert.md).
// API + real browser (Playwright) against a throwaway embedded Postgres.
// No WhatsApp message is sent: handovers are set directly in the database.
const PORT = 4025;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser;
let token; let clientId; let otherClientId;

const get = async (path) => {
  const res = await realFetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  assert.equal(res.status, 200, `${path}: ${text}`);
  return JSON.parse(text);
};
const register = async (name) => (await (await realFetch(`${BASE}/api/auth/register`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ businessName: name, email: `np-${name.replace(/\W/g, '')}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
})).json());
const addChat = async (cid, name, reason, status = 'open') => (await pool.query(
  `insert into chats (client_id, name, phone, status, ai_handover_reason, ai_handover_at)
   values ($1, $2, '919000000001', $3, $4::text, case when $4::text is null then null else now() end) returning id`,
  [cid, name, status, reason])).rows[0].id;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
  });
  global.fetch = async (url, opts = {}) => (String(url).includes('graph.facebook.com')
    ? { ok: true, status: 200, json: async () => ({ data: [] }) } : realFetch(url, opts));
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const owner = await register('Needs Person');
  token = owner.token; clientId = owner.client.id;
  otherClientId = (await register('Other Biz')).client.id;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientId, otherClientId]]);
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('API: lists only open handovers of the caller, WhatsApp and Instagram, newest first', async () => {
  const pending = await addChat(clientId, 'Priya', 'Question outside what the assistant was told');
  await addChat(clientId, 'Quiet', null);
  await addChat(clientId, 'Done', 'AI error', 'resolved');
  await addChat(otherClientId, 'Not yours', 'AI error');
  const acc = (await pool.query(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, 'shop', 'x') returning id",
    [clientId, `ig-${STAMP}`])).rows[0].id;
  const ig = (await pool.query(
    `insert into ig_conversations (client_id, account_id, ig_user_id, handle, ai_handover_reason, ai_handover_at)
     values ($1, $2, 'u1', 'ravi', 'Hand off step', now() + interval '1 second') returning id`, [clientId, acc])).rows[0].id;

  const list = await get('/api/chats/needs-person');
  assert.deepEqual(list.map((h) => [h.channel, h.id, h.name, h.reason]), [
    ['instagram', ig, '@ravi', 'Hand off step'],
    ['whatsapp', pending, 'Priya', 'Question outside what the assistant was told'],
  ]);
  assert.ok(list.every((h) => h.at), 'each has its handover time');

  await pool.query('delete from ig_conversations where id = $1', [ig]);
  await pool.query('delete from chats where client_id = $1', [clientId]);
});

test('UI: pending at login only shows the badge; a new handover pops up and Open goes to the chat', async () => {
  await addChat(clientId, 'Already waiting', 'AI error');
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  page.setDefaultTimeout(30000);
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
  await page.goto(`${BASE}/app#contacts`);
  await page.reload();
  await page.waitForSelector('#app-shell', { state: 'visible' });

  await page.waitForFunction(() => !document.getElementById('nav-needs-person-chat').hidden);
  assert.equal((await page.textContent('#nav-needs-person-chat')).trim(), '1');
  assert.equal(await page.locator('.needs-person-toast').count(), 0, 'no pop-up for what was already waiting');

  const fresh = await addChat(clientId, 'Karthik', 'Question outside what the assistant was told');
  await page.waitForSelector('.needs-person-toast');
  const text = await page.textContent('.needs-person-toast');
  assert.match(text, /Karthik needs a person/);
  assert.match(text, /Question outside what the assistant was told/);
  assert.equal((await page.textContent('#nav-needs-person-chat')).trim(), '2');
  assert.equal(await page.locator('.needs-person-toast').count(), 1, 'one pop-up per new handover');

  await page.click('.needs-person-toast .toast-open');
  await page.waitForFunction(() => document.getElementById('view-chat')?.classList.contains('active')
    || getComputedStyle(document.getElementById('view-chat')).display !== 'none');
  await page.waitForFunction((n) => document.body.innerText.includes(n), 'Karthik');
  await page.waitForFunction(() => !document.querySelector('.needs-person-toast')); // the pop-up closes on Open

  await pool.query("update chats set status = 'resolved', ai_handover_reason = null where id = $1", [fresh]);
  await page.waitForFunction(() => document.getElementById('nav-needs-person-chat').textContent.trim() === '1');
  await page.close();
});

test('Mark done: closes the tag and keeps the chat open, on a computer and a phone', async () => {
  for (const [width, height] of [[1400, 1000], [390, 844]]) {
    await pool.query('delete from chats where client_id = $1', [clientId]);
    const id = await addChat(clientId, 'Claimed offer', 'New Year offer: claimed the free month of Instagram automation. Please call.');
    const page = await browser.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(30000);
    await page.goto(`${BASE}/app`);
    await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
    await page.goto(`${BASE}/app#chat`);
    await page.reload();
    await page.locator('.chat-item', { hasText: 'Claimed offer' }).click();
    const btn = page.locator('#chat-needs-done-btn');
    await btn.waitFor({ state: 'visible' });
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/done-${width}.png` });
    const box = await btn.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.height >= (width < 900 ? 44 : 24), JSON.stringify(box));
    await btn.click();
    await btn.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.getElementById('nav-needs-person-chat').hidden && !document.querySelector('.is-needs-person'));
    const row = (await pool.query('select status, ai_handover_reason, ai_handover_at from chats where id = $1', [id])).rows[0];
    assert.deepEqual(row, { status: 'open', ai_handover_reason: null, ai_handover_at: null });
    await page.close();
  }
});

test('Mark done: another account cannot use it, and an "until my team replies" AI pause ends', async () => {
  const post = (id) => realFetch(`${BASE}/api/chats/${id}/needs-person-done`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  const theirs = await addChat(otherClientId, 'Not yours', 'AI error');
  assert.equal((await post(theirs)).status, 404);
  assert.equal((await pool.query('select ai_handover_reason r from chats where id = $1', [theirs])).rows[0].r, 'AI error');

  const mine = await addChat(clientId, 'Paused', 'AI error');
  await pool.query("update chats set ai_cooldown_until = 'infinity' where id = $1", [mine]);
  assert.equal((await post(mine)).status, 200);
  assert.equal((await pool.query('select ai_cooldown_until c from chats where id = $1', [mine])).rows[0].c, null, 'the AI may answer again, as after Resolve');
});
