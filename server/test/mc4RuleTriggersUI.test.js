// MC-4 rule triggers through the real API, the real engine on a real database,
// and the rule drawer (build-docs/features/mc-4-triggers.md). Uses :4000 like
// every UI suite; LOCAL Postgres only, with migration 135 applied.
// graph.facebook.com is stubbed and rule replies are captured in-process:
// nothing reaches Meta or WhatsApp.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');
const automationEngine = require('../src/services/automationEngine');
const messagingService = require('../src/services/messagingService');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
let server, browser, client, chatId, contactId, qrId, otherQrId;
const sent = [];
const realSend = messagingService.sendChatMessage;
const realFetch = global.fetch;

const call = (path, body, method = 'POST') => realFetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: body && JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: r.status === 204 ? null : await r.json() }));

before(async () => {
  messagingService.sendChatMessage = async (db, clientId, chat, msg) => { sent.push(msg.body); return {}; };
  global.fetch = async (url, opts) => (String(url).includes('graph.facebook.com')
    ? new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    : realFetch(url, opts));
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-mc4ui-${stamp}@wasi.local`;
  await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__mc4ui', email, password: PASSWORD }),
  });
  const login = await realFetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  client = { email, id: rows[0].id, token: login.token };
  await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted, registration_is_on_biz_app)
     values ($1, $2, $3, 'connected', $4, false)`,
    [client.id, `waba-mc4-${stamp}`, `phone-mc4-${stamp}`, encrypt('fake-token')]
  );
  contactId = (await pool.query(`insert into contacts (client_id, name, phone) values ($1, 'MC4 Contact', '919092766740') returning id`, [client.id])).rows[0].id;
  chatId = (await pool.query(`insert into chats (client_id, name, phone, contact_id) values ($1, 'MC4 Contact', '919092766740', $2) returning id`, [client.id, contactId])).rows[0].id;
  const qr = (code, message) => pool.query(
    `insert into whatsapp_qr_codes (client_id, code, prefilled_message, deep_link_url) values ($1, $2, $3, $4) returning id`,
    [client.id, code, message, `https://wa.me/message/${code}`]
  ).then((r) => r.rows[0].id);
  qrId = await qr(`MC4A${stamp}`, 'Hi, I saw your poster');
  otherQrId = await qr(`MC4B${stamp}`, 'Hi from the counter');
  // An ad click a customer already made, for the ad picker.
  await pool.query(
    `insert into messages (client_id, chat_id, direction, body, referral) values ($1, $2, 'in', 'hello', $3)`,
    [client.id, chatId, JSON.stringify({ source_type: 'ad', source_id: '120200000111', headline: 'Diwali batch' })]
  );
  browser = await chromium.launch();
});

after(async () => {
  messagingService.sendChatMessage = realSend;
  global.fetch = realFetch;
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('API: source rules get labels, one rule per source, ownership and required fields checked', async () => {
  const nc = await call('/api/automation-rules', { title: 'Welcome', trigger_type: 'new_chat', action: 'Welcome!' });
  assert.equal(nc.status, 201);
  assert.equal(nc.body.trigger, 'New chat');
  assert.equal(nc.body.trigger_type, 'new_chat');
  const dupNc = await call('/api/automation-rules', { title: 'Welcome 2', trigger_type: 'new_chat', action: 'Hi' });
  assert.equal(dupNc.status, 409);
  assert.match(dupNc.body.error, /already starts when a customer opens a new chat/);

  const anyAd = await call('/api/automation-rules', { title: 'Any ad', trigger_type: 'ad', action: 'From an ad' });
  assert.equal(anyAd.body.trigger, 'Any ad');
  const oneAd = await call('/api/automation-rules', { title: 'Diwali', trigger_type: 'ad', ad_id: '120200000111', action: 'Diwali!' });
  assert.equal(oneAd.status, 201);
  assert.equal(oneAd.body.trigger, 'Ad 120200000111');
  assert.equal((await call('/api/automation-rules', { title: 'Diwali 2', trigger_type: 'ad', ad_id: '120200000111', action: 'x' })).status, 409);
  assert.equal((await call('/api/automation-rules', { title: 'bad', trigger_type: 'ad', ad_id: '12 34', action: 'x' })).status, 400);

  const qr = await call('/api/automation-rules', { title: 'Poster', trigger_type: 'qr_code', qr_code_id: qrId, action: 'Thanks for scanning' });
  assert.equal(qr.status, 201);
  assert.equal(qr.body.qr_message, 'Hi, I saw your poster');
  assert.equal((await call('/api/automation-rules', { title: 'no qr', trigger_type: 'qr_code', action: 'x' })).status, 400);
  assert.equal((await call('/api/automation-rules', { title: 'foreign qr', trigger_type: 'qr_code', qr_code_id: '00000000-0000-4000-8000-000000000000', action: 'x' })).status, 400);
  assert.equal((await call('/api/automation-rules', { title: 'no keyword', action: 'x' })).status, 400);

  // Switching an ad rule to a keyword needs a real keyword (the "Any ad" label is never reused).
  assert.equal((await call(`/api/automation-rules/${anyAd.body.id}`, { trigger_type: 'keyword' }, 'PATCH')).status, 400);
  const kw = await call(`/api/automation-rules/${anyAd.body.id}`, { trigger_type: 'keyword', trigger: 'fee', match_mode: 'contains' }, 'PATCH');
  assert.equal(kw.status, 200);
  assert.deepEqual([kw.body.trigger_type, kw.body.trigger, kw.body.match_mode, kw.body.ad_id], ['keyword', 'fee', 'contains', null]);
  // A status-only edit keeps the trigger.
  const off = await call(`/api/automation-rules/${oneAd.body.id}`, { status: 'Disabled' }, 'PATCH');
  assert.deepEqual([off.body.trigger_type, off.body.ad_id, off.body.status], ['ad', '120200000111', 'Disabled']);
  await call(`/api/automation-rules/${oneAd.body.id}`, { status: 'Enabled' }, 'PATCH');

  const ads = await call('/api/automation-rules/ads', null, 'GET');
  assert.deepEqual(ads.body.map((a) => [a.ad_id, a.headline, a.chats]), [['120200000111', 'Diwali batch', 1]]);
});

test('real DB engine: ad and new chat fire once per chat, QR on its exact message, first message detected', async () => {
  sent.length = 0;
  const chat = { id: chatId };
  const contact = { id: contactId };
  // Like the webhook: the inbound message is stored before the rules run.
  const run = async (body, msg = {}) => {
    await pool.query(`insert into messages (client_id, chat_id, direction, body) values ($1, $2, 'in', $3)`, [client.id, chatId, body]);
    return automationEngine.evaluate(pool, client.id, chat, body, contact, { msg });
  };
  const adMsg = { type: 'text', referral: { source_type: 'ad', source_id: '120200000111' } };
  await run('hello', adMsg);
  await run('hello', adMsg);
  assert.deepEqual(sent, ['Diwali!'], 'second click of the same ad: no rule; not a new chat either');
  sent.length = 0;
  await run('hi, i saw your poster');
  await run('Hi, I saw your poster');
  assert.deepEqual(sent, ['Thanks for scanning', 'Thanks for scanning']);

  // A brand-new chat: its only inbound message is the one being handled.
  const newChat = (await pool.query(`insert into chats (client_id, name, phone) values ($1, 'New', '919000000001') returning id`, [client.id])).rows[0].id;
  await pool.query(`insert into messages (client_id, chat_id, direction, body) values ($1, $2, 'in', 'hey')`, [client.id, newChat]);
  sent.length = 0;
  await automationEngine.evaluate(pool, client.id, { id: newChat }, 'hey', contact, { msg: {} });
  await pool.query(`insert into messages (client_id, chat_id, direction, body) values ($1, $2, 'in', 'hey again')`, [client.id, newChat]);
  await automationEngine.evaluate(pool, client.id, { id: newChat }, 'hey again', contact, { msg: { type: 'request_welcome' } });
  assert.deepEqual(sent, ['Welcome!'], 'new chat rule fired once, even for a later request_welcome');
  const { rows } = await pool.query('select count(*)::int as n from automation_rule_runs where client_id = $1', [client.id]);
  assert.equal(rows[0].n, 2, 'one run for the ad rule, one for the new chat rule');
});

test('deleting a QR code turns its rule off and the list says why', async () => {
  const before = (await call('/api/automation-rules', null, 'GET')).body.find((r) => r.trigger_type === 'qr_code');
  const del = await call(`/api/whatsapp-tools/qr-codes/MC4A${stamp}`, null, 'DELETE');
  assert.equal(del.status, 204);
  const afterRule = (await call('/api/automation-rules', null, 'GET')).body.find((r) => r.id === before.id);
  assert.deepEqual([afterRule.status, afterRule.qr_code_id], ['Disabled', null]);
  // A second QR rule can be made after the first one's QR was deleted.
  assert.equal((await call('/api/automation-rules', { title: 'Counter', trigger_type: 'qr_code', qr_code_id: otherQrId, action: 'Counter hi' })).status, 201);
});

test('UI: the rule drawer picks the trigger, shows seen ads and QR codes, warns, and saves', async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, client.token);
  await page.goto(`${BASE}/app#automation`);
  await page.reload();
  await page.waitForSelector('#automation-rules-grid [data-rule-id]');
  const cells = await page.$$eval('#automation-rules-grid td[data-label="Trigger"]', (tds) => tds.map((td) => td.textContent.trim()));
  assert.ok(cells.includes('New chat'));
  assert.ok(cells.includes('Ad 120200000111'));
  assert.ok(cells.includes('QR code deleted'));
  assert.ok(cells.includes('fee (anywhere)'));

  await page.click('#open-create-rule-modal');
  await page.waitForSelector('#modal-create-rule.open');
  assert.equal(await page.isVisible('#new-rule-keyword-group'), true);
  await page.fill('#new-rule-trigger', 'ok');
  await page.selectOption('#new-rule-match-mode', 'contains');
  assert.match(await page.textContent('#new-rule-trigger-warning'), /very short/);

  assert.equal(await page.isVisible('#new-rule-ad-group'), false, 'ad picker hidden for a keyword rule');
  assert.equal(await page.isVisible('#new-rule-qr-group'), false, 'QR picker hidden for a keyword rule');
  await page.selectOption('#new-rule-trigger-type', 'ad');
  assert.equal(await page.isVisible('#new-rule-keyword-group'), false);
  assert.equal(await page.isVisible('#new-rule-ad-group'), true);
  assert.equal(await page.isVisible('#new-rule-qr-group'), false);
  await page.waitForFunction(() => document.querySelectorAll('#new-rule-ad-id option').length > 1);
  assert.match(await page.textContent('#new-rule-ad-id'), /Diwali batch - 1 chat/);
  await page.selectOption('#new-rule-ad-id', '120200000111');
  assert.match(await page.textContent('#new-rule-trigger-warning'), /already starts this way/);

  await page.selectOption('#new-rule-trigger-type', 'qr_code');
  await page.waitForFunction(() => [...document.querySelectorAll('#new-rule-qr-code-id option')].some((o) => o.textContent === 'Hi from the counter'));
  await page.selectOption('#new-rule-trigger-type', 'new_chat');
  await page.fill('#new-rule-title', 'Second welcome');
  await page.fill('#new-rule-action', 'Hello again');
  await page.click('#rule-submit-btn');
  await page.waitForSelector('#modal-error-dialog.open, .toast', { timeout: 5000 });
  assert.equal(await page.evaluate(() => document.getElementById('modal-create-rule').classList.contains('open')), true, 'refused duplicate keeps the drawer open');

  await page.selectOption('#new-rule-trigger-type', 'keyword');
  await page.fill('#new-rule-trigger', 'admission');
  await page.selectOption('#new-rule-match-mode', 'exact');
  await page.fill('#new-rule-title', 'Admission exact');
  await page.click('#rule-submit-btn');
  await page.waitForFunction(() => !document.getElementById('modal-create-rule').classList.contains('open'));
  const saved = (await call('/api/automation-rules', null, 'GET')).body.find((r) => r.title === 'Admission exact');
  assert.deepEqual([saved.trigger_type, saved.trigger, saved.match_mode], ['keyword', 'admission', 'exact']);

  // Reopening an ad rule shows its trigger.
  const adRule = (await call('/api/automation-rules', null, 'GET')).body.find((r) => r.ad_id === '120200000111');
  await page.click(`[data-rule-id="${adRule.id}"] .automation-name`);
  await page.waitForSelector('#modal-create-rule.open');
  await page.waitForFunction(() => document.getElementById('new-rule-ad-id').value === '120200000111');
  assert.equal(await page.inputValue('#new-rule-trigger-type'), 'ad');
  await page.close();
});
