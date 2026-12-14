// MC-1 AC5: both flow editors offer and show the tag/field steps
// (build-docs/features/mc-1-flow-tags-fields.md). Uses :4000 like every UI
// suite; run against a LOCAL Postgres (the DB guard refuses the shared one).
// The Visual Editor half needs flow-editor/dist (npm run build in flow-editor/).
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
let server, browser, client, flowId, tagId, attributeId;

const api = (path, body, method = 'POST') => fetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: body && JSON.stringify(body),
}).then((r) => r.json());

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-mc1ui-${stamp}@wasi.local`;
  await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__mc1ui', email, password: PASSWORD }),
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  client = { email, id: rows[0].id, token: login.token };
  tagId = (await api('/api/tags', { name: 'VIP' })).id;
  attributeId = (await api('/api/contact-attributes', { name: 'city', type: 'text' })).id;
  flowId = (await api('/api/automation-flows', { name: 'Tagging' })).id;
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

async function openFlow(page) {
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', client.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.evaluate(() => { location.hash = '#automation'; });
  await page.click('#automation-tab-flows');
  await page.click(`[data-flow-id="${flowId}"]`);
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
}

async function addActionNode(page, kind, fill) {
  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  await page.selectOption('#new-bot-flow-node-type', 'action');
  await page.selectOption('#new-bot-flow-node-action-kind', kind);
  if (fill) await fill();
  await page.click('#add-bot-flow-node-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-add-bot-flow-node').classList.contains('open'));
}

test('AC5 List view adds each tag/field step and shows a readable summary', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await openFlow(page);

  await addActionNode(page, 'add_tag', () => page.selectOption('#new-bot-flow-node-tag-id', tagId));
  await addActionNode(page, 'remove_tag', () => page.selectOption('#new-bot-flow-node-tag-id', tagId));
  await addActionNode(page, 'set_field', async () => {
    await page.selectOption('#new-bot-flow-node-attribute-id', attributeId);
    await page.fill('#new-bot-flow-node-field-value', 'Chennai');
  });
  await addActionNode(page, 'clear_field', () => page.selectOption('#new-bot-flow-node-attribute-id', attributeId));

  const list = page.locator('#bot-flow-editor-nodes');
  for (const text of ['Add tag: VIP', 'Remove tag: VIP', 'Set city to "Chennai"', 'Clear city']) {
    await list.getByText(text, { exact: false }).first().waitFor();
  }

  const graph = await api(`/api/automation-flows/${flowId}`, undefined, 'GET');
  const kinds = graph.nodes.map((n) => n.config.kind).sort();
  assert.deepEqual(kinds, ['add_tag', 'clear_field', 'remove_tag', 'set_field']);
  assert.deepEqual(graph.nodes.find((n) => n.config.kind === 'set_field').config, { kind: 'set_field', attribute_id: attributeId, value: 'Chennai' });
  await ctx.close();
});

test('AC5 Visual Editor offers the four steps and shows the field picker on a Set Contact Field step', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await openFlow(page);
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  for (const label of ['Add Tag', 'Remove Tag', 'Set Contact Field', 'Clear Contact Field']) {
    await frame.getByText(label, { exact: true }).first().waitFor();
  }
  // The set_field node added by the previous test renders its field picker and value.
  await frame.locator('select[aria-label="Contact field"]').first().waitFor();
  const value = await frame.locator('input[aria-label="Value"]').first().inputValue();
  assert.equal(value, 'Chennai');
  await ctx.close();
});
