// MC-2 condition step through the real API and both editors
// (build-docs/features/mc-2-flow-condition.md). Uses :4000 like every UI
// suite; LOCAL Postgres only, with migration 133 applied. The Visual Editor
// half needs flow-editor/dist (npm run build in flow-editor/).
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
let server, browser, client, tagId;

const call = (path, body, method = 'POST') => fetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: body && JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: r.status === 204 ? null : await r.json() }));

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-mc2ui-${stamp}@wasi.local`;
  await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__mc2ui', email, password: PASSWORD }),
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  client = { email, id: rows[0].id, token: login.token };
  tagId = (await call('/api/tags', { name: 'VIP' })).body.id;
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC2 API: a condition saves, takes one Yes and one No branch, and activates only with both', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Cond API' })).body;
  const cond = await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'condition', config: { match: 'all', rules: [{ subject: 'tag', op: 'has', ref: tagId }] } });
  assert.equal(cond.status, 201, JSON.stringify(cond.body));
  const end = (await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'end' })).body;
  await call(`/api/automation-flows/${flow.id}`, { entry_node_id: cond.body.id }, 'PATCH');

  const always = await call(`/api/automation-flows/${flow.id}/edges`, { from_node_id: cond.body.id, to_node_id: end.id, condition_type: 'always' });
  assert.equal(always.status, 400);
  const yes = await call(`/api/automation-flows/${flow.id}/edges`, { from_node_id: cond.body.id, to_node_id: end.id, condition_type: 'true' });
  assert.equal(yes.status, 201);
  const yesAgain = await call(`/api/automation-flows/${flow.id}/edges`, { from_node_id: cond.body.id, to_node_id: end.id, condition_type: 'true' });
  assert.equal(yesAgain.status, 400);
  assert.match(yesAgain.body.error, /already has a "Yes" branch/);

  const early = await call(`/api/automation-flows/${flow.id}`, { status: 'active' }, 'PATCH');
  assert.notEqual(early.status, 200, 'activation must be refused without a No branch');
  assert.deepEqual(early.body.issues.map((i) => i.code), ['condition_branch_missing']);
  assert.match(early.body.issues[0].message, /"No" branch/);

  assert.equal((await call(`/api/automation-flows/${flow.id}/edges`, { from_node_id: cond.body.id, to_node_id: end.id, condition_type: 'false' })).status, 201);
  const ok = await call(`/api/automation-flows/${flow.id}`, { status: 'active' }, 'PATCH');
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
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

test('AC4 List view builds a two-check condition and offers Yes / No branches', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Cond List' })).body;
  await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'end' });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await openFlow(page, flow.id);

  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  await page.selectOption('#new-bot-flow-node-type', 'condition');
  await page.selectOption('#new-bot-flow-node-cond-match', 'any');
  const rows = page.locator('#new-bot-flow-node-config-fields .cond-rule');
  await rows.nth(0).locator('.cond-ref').selectOption(tagId);
  await page.click('#new-bot-flow-node-config-fields .cond-add');
  await rows.nth(1).locator('.cond-subject').selectOption('opt_in');
  await rows.nth(1).locator('.cond-value').selectOption('opted_out');
  await page.click('#add-bot-flow-node-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-add-bot-flow-node').classList.contains('open'));

  await page.locator('#bot-flow-editor-nodes').getByText('If any: has the tag VIP OR opt-in is Opted out').waitFor();
  const graph = (await call(`/api/automation-flows/${flow.id}`, undefined, 'GET')).body;
  const cond = graph.nodes.find((n) => n.type === 'condition');
  assert.deepEqual(cond.config, { match: 'any', rules: [{ subject: 'tag', op: 'has', ref: tagId }, { subject: 'opt_in', op: 'is', value: 'opted_out' }] });

  await page.click(`.add-flow-edge-btn[data-node-id="${cond.id}"]`);
  const options = await page.locator('#new-bot-flow-edge-condition-type option').allTextContents();
  assert.deepEqual(options, ['Yes - the checks pass', 'No - the checks fail']);
  await ctx.close();
});

test('AC4 Visual Editor shows the condition card with its checks and Yes / No handles', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Cond Canvas' })).body;
  await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'condition', config: { match: 'all', rules: [{ subject: 'time', op: 'inside', days: [1, 2, 3], start: '09:00', end: '18:00' }] } });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await openFlow(page, flow.id);
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  await frame.getByText('Condition', { exact: true }).first().waitFor();
  assert.equal(await frame.locator('select[aria-label="What to check"]').first().inputValue(), 'time');
  assert.equal(await frame.locator('input[aria-label="From"]').first().inputValue(), '09:00');
  await frame.locator('[data-handleid="cond-true"]').waitFor();
  await frame.locator('[data-handleid="cond-false"]').waitFor();
  await ctx.close();
});
