// MC-7a UI: the AI step in both flow editors (build-docs/features/mc-7-ai-in-flows.md).
// Real browser (Playwright) against a throwaway embedded Postgres. No model is
// called (adding a step never runs it). Editor half needs flow-editor/dist
// (npm run build in flow-editor/).
const PORT = 4023;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let token;

const call = async (path, body, method = 'POST') => {
  const res = await realFetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  assert.ok(res.status < 300, `${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
};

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
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const owner = await (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'AI step UI', email: `mc7aui-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  token = owner.token;
  await pool.query("update clients set status = 'active' where id = $1", [owner.client.id]);
  await call('/api/contact-attributes', { name: 'City', type: 'text' });
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

async function open(hash) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  page.setDefaultTimeout(10000);
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
  await page.goto(`${BASE}/app#${hash}`);
  await page.reload();
  await page.waitForSelector('#app-shell', { state: 'visible' });
  return page;
}
async function openFlow(page, flowId) {
  await page.click('#automation-tab-flows');
  await page.click(`[data-flow-id="${flowId}"]`);
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
}
async function addNodeModal(page) {
  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
}
const submitNode = async (page) => {
  await page.click('#add-bot-flow-node-form button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector('#modal-add-bot-flow-node.open'));
};

test('UI AC4: the List view builds classify and extract AI steps, offers mode-specific branches, and hides the step on Instagram', async () => {
  const wa = await call('/api/automation-flows', { name: `WA ai ${STAMP}` });
  const page = await open('automation');
  await openFlow(page, wa.id);

  await addNodeModal(page);
  await page.selectOption('#new-bot-flow-node-type', 'ai_step');
  assert.equal(await page.isVisible('#ai-step-classify'), true);
  await page.fill('#new-bot-flow-node-ai-instruction', 'Fees or timings?');
  const outcomes = page.locator('.outcome-row-label');
  await outcomes.nth(0).fill('Fees');
  await outcomes.nth(1).fill('Timings');
  await submitNode(page);
  const classify = (await pool.query("select id, config from flow_nodes where flow_id = $1 and type = 'ai_step'", [wa.id])).rows[0];
  assert.deepEqual(classify.config, { mode: 'classify', instruction: 'Fees or timings?', paths: [{ id: 'outcome_1', label: 'Fees' }, { id: 'outcome_2', label: 'Timings' }] });
  await page.locator('#bot-flow-editor-nodes', { hasText: 'AI sorts the message: Fees / Timings' }).waitFor();

  await addNodeModal(page);
  await page.selectOption('#new-bot-flow-node-type', 'ai_step');
  await page.selectOption('#new-bot-flow-node-ai-mode', 'extract');
  assert.equal(await page.isVisible('#ai-step-classify'), false);
  await page.check('.ai-step-field');
  await submitNode(page);
  const extract = (await pool.query("select config from flow_nodes where flow_id = $1 and type = 'ai_step' and config->>'mode' = 'extract'", [wa.id])).rows[0];
  assert.equal(extract.config.attribute_ids.length, 1);

  // Branch choices follow the mode: classify gets outcome / none / failed.
  await page.click(`.add-flow-edge-btn[data-node-id="${classify.id}"]`);
  await page.waitForSelector('#modal-add-bot-flow-edge.open');
  const types = await page.$$eval('#new-bot-flow-edge-condition-type option', (os) => os.map((o) => o.value));
  assert.deepEqual(types, ['path', 'default', 'failure']);
  assert.match(await page.locator('#new-bot-flow-edge-value-label').innerText(), /Outcome/);
  await page.fill('#new-bot-flow-edge-condition-value', 'timings');
  await page.click('#add-bot-flow-edge-form button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector('#modal-add-bot-flow-edge.open'));
  const edge = (await pool.query('select condition_type, condition_value from flow_edges where from_node_id = $1', [classify.id])).rows[0];
  assert.deepEqual(edge, { condition_type: 'path', condition_value: 'outcome_2' });
  await page.close();

  const ig = await call('/api/automation-flows', { name: `IG ai ${STAMP}`, channel: 'instagram' });
  const igPage = await open('automation');
  await openFlow(igPage, ig.id);
  await addNodeModal(igPage);
  assert.equal(await igPage.$eval('#new-bot-flow-node-type option[value="ai_step"]', (o) => o.hidden && o.disabled), true);
  await igPage.close();
});

test('UI AC4: the Visual Editor offers the AI step on WhatsApp only and shows its outcomes and branches', async () => {
  const wa = await call('/api/automation-flows', { name: `WA canvas ${STAMP}` });
  await call(`/api/automation-flows/${wa.id}/nodes`, { type: 'ai_step', config: { mode: 'classify', paths: [{ id: 'outcome_1', label: 'Fees' }, { id: 'outcome_2', label: 'Timings' }] } });
  const page = await open('automation');
  await openFlow(page, wa.id);
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  await frame.locator('.wf-palette-item', { hasText: 'Send Text' }).waitFor();
  assert.ok((await frame.locator('.wf-palette-item').allInnerTexts()).includes('AI step'));
  const card = frame.locator('.wf-card', { has: frame.locator('.wf-card-type', { hasText: 'AI step' }) });
  await card.waitFor();
  assert.deepEqual(await card.locator('input[aria-label="Outcome name"]').evaluateAll((els) => els.map((e) => e.value)), ['Fees', 'Timings']);
  const cardText = await card.innerText();
  assert.match(cardText, /No outcome fits/);
  assert.match(cardText, /Failed/);
  // Switching the mode to "answer" swaps the branches to Worked / Failed.
  await card.locator('select[aria-label="What the AI step does"]').selectOption('answer');
  await card.locator('text=Worked').waitFor();
  await page.close();

  const ig = await call('/api/automation-flows', { name: `IG canvas ${STAMP}`, channel: 'instagram' });
  const igPage = await open('automation');
  await openFlow(igPage, ig.id);
  await igPage.click('[data-flow-view="canvas"]');
  const igFrame = igPage.frameLocator('#bot-flow-editor-iframe');
  await igFrame.locator('.wf-palette-item', { hasText: 'Send Text' }).waitFor();
  assert.equal((await igFrame.locator('.wf-palette-item').allInnerTexts()).includes('AI step'), false);
  await igPage.close();
});
