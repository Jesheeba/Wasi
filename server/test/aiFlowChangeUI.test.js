// Change a flow with AI (build-docs/features/agentic-flow-builder.md, step 4).
// Test names carry the acceptance criterion they cover. Uses :4000 like every
// UI suite; run serially, against a LOCAL Postgres (the DB guard refuses the
// shared one). Nothing reaches Anthropic: model.callStructured is stubbed on
// its module object (the app runs in this process).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const model = require('../src/services/aiAgent/model');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
let server, browser, client, flowId;
const original = { callStructured: model.callStructured };
const calls = [];

const api = (path, body) => fetch(`${BASE}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: JSON.stringify(body),
}).then((r) => r.json());

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-aichangeui-${stamp}@wasi.local`;
  await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__aichangeui', email, password: PASSWORD }),
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  client = { email, id: rows[0].id, token: login.token };
  process.env.AI_BUILDER_CLIENT_IDS = client.id;
  process.env.ANTHROPIC_API_KEY = 'test-platform-key';

  flowId = (await api('/api/automation-flows', { name: 'Welcome' })).id;
  await api(`/api/automation-flows/${flowId}/nodes`, { type: 'send_text', config: { body: 'Hello and welcome!' } });
  await pool.query("insert into automation_rules (client_id, title, trigger, flow_id) values ($1, 'Hi rule', 'hi', $2)", [client.id, flowId]);

  // The model adds one step after the greeting.
  model.callStructured = async (args) => {
    calls.push(args);
    const f = JSON.parse(args.messages[0].content.match(/<flow>\n([\s\S]*?)\n<\/flow>/)[1]);
    f.nodes.push({ key: 'n2', type: 'action', config: { action: 'human_handoff' } });
    f.edges.push({ from: 'n1', to: 'n2', condition_type: 'always', condition_value: null });
    const draft = { ...f, trigger_keyword: null, not_supported: [] };
    return { json: draft, text: JSON.stringify(draft), stopReason: 'end_turn', tokensIn: 4000, tokensOut: 2000, costPaise: 246 };
  };
  browser = await chromium.launch();
});

after(async () => {
  model.callStructured = original.callStructured;
  delete process.env.AI_BUILDER_CLIENT_IDS;
  delete process.env.ANTHROPIC_API_KEY;
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('Step4 AC1/AC2/AC6 Change with AI from the flow editor opens the changed copy with what changed; the original stays', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', client.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.evaluate(() => { location.hash = '#automation'; });
  await page.click('#automation-tab-flows');
  await page.waitForSelector('#open-ai-flow-builder-btn:not([hidden])');
  await page.click(`.flow-card[data-flow-id="${flowId}"]`);
  await page.waitForSelector('#modal-bot-flow-editor.open');
  await page.waitForSelector('#bot-flow-editor-ai-change-btn:not([hidden])');

  await page.click('#bot-flow-editor-ai-change-btn');
  await page.waitForSelector('#modal-ai-flow-builder.open');
  assert.equal(await page.textContent('#ai-flow-builder-title'), 'Change this flow with AI');
  assert.equal(await page.isHidden('#ai-flow-builder-examples'), true);
  assert.match(await page.textContent('#ai-flow-builder-privacy'), /this flow is not changed/);
  // The AI modal sits above the full-screen editor and is the one you click.
  await page.fill('#ai-flow-builder-description', 'After the greeting, hand the chat to a person.');
  await page.click('#ai-flow-builder-submit');

  await page.waitForSelector('#bot-flow-editor-ai-note:not([hidden])');
  await page.waitForFunction(() => document.getElementById('bot-flow-editor-title').textContent === 'Welcome (AI edit)');
  const note = await page.textContent('#bot-flow-editor-ai-note');
  assert.match(note, /Your original flow has not been changed/);
  assert.match(note, /Added step n2 \(action: "human_handoff"\)/);
  assert.match(note, /"Hi rule"/);
  assert.equal(await page.isVisible('#modal-ai-flow-builder.open'), false);
  assert.equal(calls.length, 1);

  const flows = (await pool.query('select name, status from automation_flows where client_id = $1 order by created_at', [client.id])).rows;
  assert.deepEqual(flows, [{ name: 'Welcome', status: 'draft' }, { name: 'Welcome (AI edit)', status: 'draft' }]);
  assert.equal((await pool.query('select count(*)::int as n from flow_nodes where flow_id = $1', [flowId])).rows[0].n, 1, 'original keeps one step');

  // Back on the list, "Describe a flow" opens in describe mode again.
  await page.click('#modal-bot-flow-editor [data-close-modal="modal-bot-flow-editor"]');
  await page.click('#open-ai-flow-builder-btn');
  await page.waitForSelector('#modal-ai-flow-builder.open');
  assert.equal(await page.textContent('#ai-flow-builder-title'), 'Describe a flow');
  assert.equal(await page.isVisible('#ai-flow-builder-examples'), true);
  await ctx.close();
});

test('Step4 the Change with AI button is hidden when the builder is off', async () => {
  process.env.AI_BUILDER_CLIENT_IDS = '';
  try {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/app`);
    await page.fill('#login-email', client.email);
    await page.fill('#login-password', PASSWORD);
    await page.click('#login-form button[type="submit"]');
    await page.waitForSelector('#app-shell', { state: 'visible' });
    await page.evaluate(() => { location.hash = '#automation'; });
    await page.click('#automation-tab-flows');
    await page.click(`.flow-card[data-flow-id="${flowId}"]`);
    await page.waitForSelector('#modal-bot-flow-editor.open');
    await page.waitForTimeout(300);
    assert.equal(await page.isHidden('#bot-flow-editor-ai-change-btn'), true);
    await ctx.close();
  } finally {
    process.env.AI_BUILDER_CLIENT_IDS = client.id;
  }
});
