// Fix plan B4: the List view's Add Node offers a 24-hour fallback template on
// WhatsApp free-form steps (approved templates without variables only), saves
// it on the step and shows it in the step summary. Uses :4000 like every UI
// suite; run against a LOCAL Postgres (the DB guard refuses the shared one).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
let server, browser, client, flowId;

const api = (path, body, method = 'POST') => fetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: body && JSON.stringify(body),
}).then((r) => r.json());

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-winui-${stamp}@wasi.local`;
  await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__winui', email, password: PASSWORD }),
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  client = { email, id: rows[0].id, token: login.token };
  for (const [name, body] of [['win_plain', 'Reply to continue'], ['win_vars', 'Hi {{name}}']]) {
    await pool.query("insert into message_templates (client_id, name, language, category, status, body) values ($1, $2, 'en', 'UTILITY', 'approved', $3)", [client.id, name, body]);
  }
  flowId = (await api('/api/automation-flows', { name: 'Window' })).id;
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('TC-0601 TC-0618: Add Node offers a fallback template on a text step, saves it and shows it', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', client.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.evaluate(() => { location.hash = '#automation'; });
  await page.click('#automation-tab-flows');
  await page.click(`[data-flow-id="${flowId}"]`);
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });

  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  const options = await page.$$eval('#new-bot-flow-node-window-template option', (os) => os.map((o) => o.value));
  assert.deepEqual(options, ['', 'win_plain'], 'only approved templates without variables');
  await page.selectOption('#new-bot-flow-node-type', 'delay');
  assert.equal(await page.$('#new-bot-flow-node-window-template'), null, 'a delay sends nothing, so no fallback');
  await page.selectOption('#new-bot-flow-node-type', 'send_text');
  await page.fill('#new-bot-flow-node-body', 'Later');
  await page.selectOption('#new-bot-flow-node-window-template', 'win_plain');
  await page.click('#add-bot-flow-node-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-add-bot-flow-node').classList.contains('open'));

  const { rows: [node] } = await pool.query("select config from flow_nodes where flow_id = $1 and type = 'send_text'", [flowId]);
  assert.deepEqual(node.config.window_template, { templateName: 'win_plain' });
  await page.waitForFunction(() => document.getElementById('bot-flow-editor-nodes').textContent.includes('after 24 h: template win_plain'));
  await ctx.close();
});
