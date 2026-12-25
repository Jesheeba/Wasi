// MC-3 flow steps through the real API, the real engine on a real database,
// and both editors (build-docs/features/mc-3-flow-steps.md). Uses :4000 like
// every UI suite; LOCAL Postgres only, with migration 134 applied. The Visual
// Editor half needs flow-editor/dist (npm run build in flow-editor/).
// WhatsApp sends are stubbed in-process: nothing reaches Meta.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const flowEngine = require('../src/services/flowEngine');
const messagingService = require('../src/services/messagingService');
const chatsRepo = require('../src/repositories/chatsRepo');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
let server, browser, client;
const sent = [];
const realSend = messagingService.sendChatMessage;

const call = (path, body, method = 'POST') => fetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: body && JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: r.status === 204 ? null : await r.json() }));
const node = async (flowId, type, config) => (await call(`/api/automation-flows/${flowId}/nodes`, { type, config })).body;
const edge = (flowId, from, to, condition_type, condition_value) => call(`/api/automation-flows/${flowId}/edges`,
  { from_node_id: from, to_node_id: to, condition_type, ...(condition_value ? { condition_value } : {}) });

before(async () => {
  messagingService.sendChatMessage = async (db, clientId, chat, msg) => { sent.push(msg); return {}; };
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-mc3ui-${stamp}@wasi.local`;
  await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__mc3ui', email, password: PASSWORD }),
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  client = { email, id: rows[0].id, token: login.token };
  browser = await chromium.launch();
});

after(async () => {
  messagingService.sendChatMessage = realSend;
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 API: randomizer branches are one per path, and activation needs every path routed', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Split test' })).body;
  const r = await node(flow.id, 'randomizer', { paths: [{ id: 'path_1', label: 'A', weight: 70 }, { id: 'path_2', label: 'B', weight: 30 }] });
  const end = await node(flow.id, 'end');
  await call(`/api/automation-flows/${flow.id}`, { entry_node_id: r.id }, 'PATCH');
  assert.equal((await edge(flow.id, r.id, end.id, 'always')).status, 400);
  assert.match((await edge(flow.id, r.id, end.id, 'path', 'path_9')).body.error, /not one of this randomizer/);
  assert.equal((await edge(flow.id, r.id, end.id, 'path', 'path_1')).status, 201);
  assert.match((await edge(flow.id, r.id, end.id, 'path', 'path_1')).body.error, /Path "A" already has a branch/);
  const early = await call(`/api/automation-flows/${flow.id}`, { status: 'active' }, 'PATCH');
  assert.deepEqual(early.body.issues.map((i) => i.code), ['randomizer_path_missing']);
  assert.equal((await edge(flow.id, r.id, end.id, 'path', 'path_2')).status, 201);
  assert.equal((await call(`/api/automation-flows/${flow.id}`, { status: 'active' }, 'PATCH')).status, 200);
});

test('edge: Change with AI refuses a flow with steps it cannot edit yet, before any model call', async () => {
  const flow = (await call('/api/automation-flows', { name: 'Has a list' })).body;
  await node(flow.id, 'send_list', { body: 'Pick', button: 'Go', rows: [{ id: 'row_1', title: 'A' }] });
  const res = await call(`/api/automation-flows/${flow.id}/ai-change`, { description: 'Add a thank-you message at the end' });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /can't edit flows with these steps yet: send_list/);
});

test('AC1 + AC5 engine on a real DB: go to flow moves the contact, a list tap routes, handoff flags the chat and a human reply clears it', async () => {
  const contact = (await call('/api/contacts', { name: 'Priya', phone: `9198${String(stamp).slice(-8)}` })).body;
  const chat = await chatsRepo.findOrCreateByContact(pool, client.id, contact);

  const b = (await call('/api/automation-flows', { name: 'Flow B' })).body;
  const list = await node(b.id, 'send_list', { body: 'Which batch?', button: 'Batches', rows: [{ id: 'row_1', title: 'Morning' }, { id: 'row_2', title: 'Evening' }] });
  const handoff = await node(b.id, 'action', { kind: 'human_handoff', reason: 'Wants the morning batch' });
  await edge(b.id, list.id, handoff.id, 'button_id', 'row_1');
  await edge(b.id, list.id, handoff.id, 'button_id', 'row_2');
  await call(`/api/automation-flows/${b.id}`, { entry_node_id: list.id }, 'PATCH');
  assert.equal((await call(`/api/automation-flows/${b.id}`, { status: 'active' }, 'PATCH')).status, 200);

  const a = (await call('/api/automation-flows', { name: 'Flow A' })).body;
  const go = await node(a.id, 'go_to_flow', { flow_id: b.id });
  await call(`/api/automation-flows/${a.id}`, { entry_node_id: go.id }, 'PATCH');
  const flowA = (await call(`/api/automation-flows/${a.id}`, { status: 'active' }, 'PATCH')).body;

  sent.length = 0;
  assert.deepEqual(await flowEngine.startFlow(pool, client.id, contact, chat, flowA), { started: true });
  const { rows: [st] } = await pool.query('select flow_id, current_node_id, status from contact_flow_state where contact_id = $1', [contact.id]);
  assert.deepEqual(st, { flow_id: b.id, current_node_id: list.id, status: 'active' });
  assert.equal(sent[0].sections[0].rows.length, 2);

  const outcome = await flowEngine.evaluate(pool, client.id, contact, chat, { interactive: { type: 'list_reply', list_reply: { id: 'row_1', title: 'Morning' } } }, 'Morning');
  assert.deepEqual(outcome, { handled: true, how: 'flow_continued' });
  const flagged = await chatsRepo.findById(pool, client.id, chat.id);
  assert.equal(flagged.ai_handover_reason, 'Wants the morning batch');

  const conn = await pool.connect();
  try {
    await conn.query('begin');
    await chatsRepo.markAgentReplyNonFatal(conn, client.id, chat.id);
    await conn.query('commit');
  } finally { conn.release(); }
  assert.equal((await chatsRepo.findById(pool, client.id, chat.id)).ai_handover_reason, null);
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

async function addNode(page, type, fill) {
  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  await page.selectOption('#new-bot-flow-node-type', type);
  await fill();
  await page.click('#add-bot-flow-node-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-add-bot-flow-node').classList.contains('open'));
}

test('AC6 List view creates all five new steps and routes list options and paths by name', async () => {
  const other = (await call('/api/automation-flows', { name: 'Follow-up flow' })).body;
  const flow = (await call('/api/automation-flows', { name: 'Steps List' })).body;
  await node(flow.id, 'end');
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await openFlow(page, flow.id);
  const fields = page.locator('#new-bot-flow-node-config-fields');

  await addNode(page, 'send_media', async () => {
    await page.selectOption('#new-bot-flow-node-media-type', 'document');
    await page.fill('#new-bot-flow-node-media-url', 'https://cdn.example.com/fees.pdf');
    await page.fill('#new-bot-flow-node-filename', 'fees.pdf');
  });
  await addNode(page, 'send_list', async () => {
    await page.fill('#new-bot-flow-node-body', 'Which batch?');
    await page.fill('#new-bot-flow-node-list-button', 'Batches');
    await fields.locator('.list-row-title').nth(0).fill('Morning');
    await fields.locator('.list-row-desc').nth(0).fill('7 am');
    await fields.locator('.list-row-title').nth(1).fill('Evening');
  });
  await addNode(page, 'randomizer', async () => {
    await fields.locator('.path-row-weight').nth(0).fill('70');
    await fields.locator('.path-row-weight').nth(1).fill('30');
  });
  await addNode(page, 'go_to_flow', async () => {
    assert.ok((await page.locator('#new-bot-flow-node-go-flow option').allTextContents()).includes('Follow-up flow (draft)'));
    await page.selectOption('#new-bot-flow-node-go-flow', other.id);
  });
  await addNode(page, 'notify_team', async () => {
    await page.fill('#new-bot-flow-node-notify-message', '{{customer_name}} wants a call back');
  });
  await page.locator('#bot-flow-editor-nodes').getByText('Go to: Follow-up flow').waitFor();

  const graph = (await call(`/api/automation-flows/${flow.id}`, undefined, 'GET')).body;
  const by = (type) => graph.nodes.find((n) => n.type === type);
  assert.deepEqual(by('send_media').config, { media_type: 'document', media_url: 'https://cdn.example.com/fees.pdf', filename: 'fees.pdf' });
  assert.deepEqual(by('send_list').config, { body: 'Which batch?', button: 'Batches', rows: [{ id: 'row_1', title: 'Morning', description: '7 am' }, { id: 'row_2', title: 'Evening' }] });
  assert.deepEqual(by('randomizer').config, { paths: [{ id: 'path_1', label: 'A', weight: 70 }, { id: 'path_2', label: 'B', weight: 30 }] });
  assert.deepEqual(by('go_to_flow').config, { flow_id: other.id });
  assert.deepEqual(by('notify_team').config, { message: '{{customer_name}} wants a call back' });

  // A list option branch, picked by its title.
  await page.click(`.add-flow-edge-btn[data-node-id="${by('send_list').id}"]`);
  await page.waitForSelector('#modal-add-bot-flow-edge.open');
  assert.equal(await page.locator('#new-bot-flow-edge-condition-type option').first().textContent(), 'A specific option is picked');
  await page.fill('#new-bot-flow-edge-condition-value', 'evening');
  await page.click('#add-bot-flow-edge-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-add-bot-flow-edge').classList.contains('open'));
  // A randomizer path branch, picked by its name.
  await page.click(`.add-flow-edge-btn[data-node-id="${by('randomizer').id}"]`);
  await page.waitForSelector('#modal-add-bot-flow-edge.open');
  await page.fill('#new-bot-flow-edge-condition-value', 'B');
  await page.click('#add-bot-flow-edge-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-add-bot-flow-edge').classList.contains('open'));

  const edges = (await call(`/api/automation-flows/${flow.id}`, undefined, 'GET')).body.edges;
  assert.ok(edges.some((e) => e.from_node_id === by('send_list').id && e.condition_type === 'button_id' && e.condition_value === 'row_2'));
  assert.ok(edges.some((e) => e.from_node_id === by('randomizer').id && e.condition_type === 'path' && e.condition_value === 'path_2'));
  await ctx.close();
});

test('AC6 Visual Editor shows list option handles, randomizer path handles and the go-to-flow picker', async () => {
  const target = (await call('/api/automation-flows', { name: 'Target flow' })).body;
  const flow = (await call('/api/automation-flows', { name: 'Steps Canvas' })).body;
  await node(flow.id, 'send_list', { body: 'Pick', button: 'Go', rows: [{ id: 'row_1', title: 'Morning' }] });
  await node(flow.id, 'randomizer', { paths: [{ id: 'path_1', label: 'A', weight: 50 }, { id: 'path_2', label: 'B', weight: 50 }] });
  await node(flow.id, 'go_to_flow', { flow_id: target.id });
  await node(flow.id, 'notify_team', { message: 'New lead' });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  const page = await ctx.newPage();
  await openFlow(page, flow.id);
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  await frame.getByText('Randomizer', { exact: true }).first().waitFor();
  await frame.locator('[data-handleid="button-row_1"]').waitFor();
  await frame.locator('[data-handleid="path-path_1"]').waitFor();
  await frame.locator('[data-handleid="path-path_2"]').waitFor();
  assert.equal(await frame.locator('select[aria-label="Flow to go to"]').inputValue(), target.id);
  assert.equal(await frame.locator('textarea[aria-label="Message for your team"]').inputValue(), 'New lead');
  await ctx.close();
});
