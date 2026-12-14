// MC-3b webhook step through the real API and both editors
// (build-docs/features/mc-3-flow-steps.md). Uses :4000 like every UI suite;
// LOCAL Postgres only, with migration 134 applied. The Visual Editor half
// needs flow-editor/dist (npm run build in flow-editor/). No request is made
// to any webhook address here - only saving, masking and the editors.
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
const SECRET = 'sk_live_mc3b_do_not_leak';
let server, browser, client, attrId;

const call = (path, body, method = 'POST') => fetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: body && JSON.stringify(body),
}).then(async (r) => ({ status: r.status, text: r.status === 204 ? '' : await r.text() })).then((r) => ({ ...r, body: r.text ? JSON.parse(r.text) : null }));
const storedConfig = async (nodeId) => (await pool.query('select config from flow_nodes where id = $1', [nodeId])).rows[0].config;

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-mc3bui-${stamp}@wasi.local`;
  await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__mc3bui', email, password: PASSWORD }),
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  client = { email, id: rows[0].id, token: login.token };
  attrId = (await call('/api/contact-attributes', { name: 'order_status', type: 'text' })).body.id;
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 API: header values are stored encrypted, never returned, and survive edits; one branch per outcome', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Hook API' })).body;
  const created = await call(`/api/automation-flows/${flow.id}/nodes`, {
    type: 'http_request',
    config: { method: 'POST', url: 'https://api.example.com/leads', headers: [{ name: 'X-Api-Key', value: SECRET }], body: '{"n":"{{customer_name}}"}', save: [{ path: 'order.status', attribute_id: attrId }] },
  });
  assert.equal(created.status, 201, created.text);
  assert.ok(!created.text.includes(SECRET));
  assert.deepEqual(created.body.config.headers, [{ name: 'X-Api-Key', saved: true }]);
  const stored = await storedConfig(created.body.id);
  assert.ok(stored.headers[0].secret && !JSON.stringify(stored).includes(SECRET));

  const graph = await call(`/api/automation-flows/${flow.id}`, undefined, 'GET');
  assert.ok(!graph.text.includes(SECRET) && !graph.text.includes(stored.headers[0].secret));
  assert.deepEqual(graph.body.issues, []);

  // The editor sends the masked config back with a changed URL: the secret stays.
  const patched = await call(`/api/automation-flows/${flow.id}/nodes/${created.body.id}`, { config: { ...graph.body.nodes[0].config, url: 'https://api.example.com/v2/leads' } }, 'PATCH');
  assert.equal(patched.status, 200);
  assert.equal((await storedConfig(created.body.id)).headers[0].secret, stored.headers[0].secret);
  await call(`/api/automation-flows/${flow.id}/nodes/${created.body.id}`, { position: { x: 10, y: 20 } }, 'PATCH');
  assert.equal((await storedConfig(created.body.id)).headers[0].secret, stored.headers[0].secret);

  const end = (await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'end' })).body;
  const edge = (type) => call(`/api/automation-flows/${flow.id}/edges`, { from_node_id: created.body.id, to_node_id: end.id, condition_type: type });
  assert.equal((await edge('always')).status, 400);
  assert.equal((await edge('success')).status, 201);
  assert.match((await edge('success')).body.error, /already has a "Succeeded" branch/);
  assert.equal((await edge('failure')).status, 201);
  assert.equal((await call(`/api/automation-flows/${flow.id}`, { status: 'active' }, 'PATCH')).status, 200);
});

test('AC2 API: activation is refused for a private address', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Hook private' })).body;
  await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'http_request', config: { method: 'GET', url: 'https://169.254.169.254/latest' } });
  const res = await call(`/api/automation-flows/${flow.id}`, { status: 'active' }, 'PATCH');
  assert.equal(res.status, 400);
  assert.deepEqual(res.body.issues.map((i) => i.code), ['http_request_invalid']);
  assert.match(res.body.issues[0].message, /not reachable from the internet/);
});

async function openFlow(page, flowId) {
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

test('AC6 List view creates a webhook with a header and a saved value, and offers Succeeded / Failed branches', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Hook List' })).body;
  await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'end' });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await openFlow(page, flow.id);
  const fields = page.locator('#new-bot-flow-node-config-fields');
  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  await page.selectOption('#new-bot-flow-node-type', 'http_request');
  await page.fill('#new-bot-flow-node-http-url', 'https://api.example.com/orders?phone={{customer_phone}}');
  await page.click('.step-row-add[data-kind="header"]');
  await fields.locator('.header-row-name').fill('Authorization');
  await fields.locator('.header-row-value').fill(`Bearer ${SECRET}`);
  await page.fill('#new-bot-flow-node-http-body', '{"name": "{{customer_name}}"}');
  await page.click('.step-row-add[data-kind="save"]');
  await fields.locator('.save-row-path').fill('order.status');
  await fields.locator('.save-row-attr').selectOption(attrId);
  await page.click('#add-bot-flow-node-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-add-bot-flow-node').classList.contains('open'));
  await page.locator('#bot-flow-editor-nodes').getByText('POST api.example.com - saves 1 value').waitFor();

  const node = (await pool.query("select id, config from flow_nodes where flow_id = $1 and type = 'http_request'", [flow.id])).rows[0];
  assert.equal(node.config.method, 'POST');
  assert.deepEqual(node.config.save, [{ path: 'order.status', attribute_id: attrId }]);
  assert.equal(node.config.headers[0].name, 'Authorization');
  assert.ok(!JSON.stringify(node.config).includes(SECRET));
  assert.ok(!(await page.content()).includes(SECRET));

  await page.click(`.add-flow-edge-btn[data-node-id="${node.id}"]`);
  assert.deepEqual(await page.locator('#new-bot-flow-edge-condition-type option').allTextContents(),
    ['Succeeded (2xx answer)', 'Failed (error, timeout or non-2xx)']);
  await ctx.close();
});

test('AC6 Visual Editor shows the webhook card with a saved header and Succeeded / Failed handles', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Hook Canvas' })).body;
  await call(`/api/automation-flows/${flow.id}/nodes`, {
    type: 'http_request', config: { method: 'GET', url: 'https://api.example.com/status', headers: [{ name: 'X-Api-Key', value: SECRET }], save: [] },
  });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  const page = await ctx.newPage();
  await openFlow(page, flow.id);
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  await frame.getByText('Webhook', { exact: true }).first().waitFor();
  assert.equal(await frame.locator('input[aria-label="Address"]').inputValue(), 'https://api.example.com/status');
  assert.equal(await frame.locator('input[aria-label="Header name"]').inputValue(), 'X-Api-Key');
  assert.equal(await frame.locator('input[aria-label="Header value"]').getAttribute('placeholder'), 'saved - type to replace');
  await frame.locator('[data-handleid="http-success"]').waitFor();
  await frame.locator('[data-handleid="http-failure"]').waitFor();
  await ctx.close();
});
