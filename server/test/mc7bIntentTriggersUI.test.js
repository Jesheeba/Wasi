// MC-7b UI: intent ("meaning") triggers in the rule drawer
// (build-docs/features/mc-7-ai-in-flows.md). Real browser (Playwright) against
// a throwaway embedded Postgres. No model is called (saving a rule never runs it).
const PORT = 4024;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let token; let clientId;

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
    body: JSON.stringify({ businessName: 'Intent UI', email: `mc7bui-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  token = owner.token; clientId = owner.client.id;
  await pool.query("update clients set status = 'active' where id = $1", [clientId]);
  await pool.query("insert into ai_agents (client_id, ai_consent_at, business_name) values ($1, now(), 'Intent UI')", [clientId]);
  process.env.AI_LIVE_ALLOWLIST = `${clientId}:*`;
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  delete process.env.AI_LIVE_ALLOWLIST;
  await browser?.close();
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('UI: the drawer builds a meaning (AI) rule, lists it, and reopens it with its examples', async () => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  page.setDefaultTimeout(10000);
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
  await page.goto(`${BASE}/app#automation`);
  await page.reload();
  await page.waitForSelector('#app-shell', { state: 'visible' });

  await page.click('#open-create-rule-modal');
  await page.waitForSelector('#modal-create-rule.open');
  assert.equal(await page.isVisible('#new-rule-intent-group'), false, 'hidden for a keyword rule');
  await page.selectOption('#new-rule-trigger-type', 'intent');
  assert.equal(await page.isVisible('#new-rule-intent-group'), true);
  assert.equal(await page.isVisible('#new-rule-keyword-group'), false);
  assert.equal(await page.isVisible('#new-rule-source-hint'), false);
  assert.equal(await page.textContent('#new-rule-trigger-warning'), '', 'no "already starts this way" warning for intent rules');

  await page.fill('#new-rule-title', 'Fees question');
  await page.fill('#new-rule-intent', 'asking about fees or price');
  await page.fill('#new-rule-intent-examples', 'How much is the fee?\nfees evlo?');
  await page.fill('#new-rule-action', 'Fees are Rs 12,000 per term.');
  await page.click('#rule-submit-btn');
  await page.waitForSelector('.toast');
  assert.equal(await page.evaluate(() => document.getElementById('modal-create-rule').classList.contains('open')), true, 'two examples: stays open');
  assert.equal((await call('/api/automation-rules', null, 'GET')).length, 0, 'nothing sent to the server');

  await page.fill('#new-rule-intent-examples', 'How much is the fee?\n\nfees evlo?\nprice pls\n');
  await page.click('#rule-status-toggle');
  await page.click('#rule-submit-btn');
  await page.waitForFunction(() => !document.getElementById('modal-create-rule').classList.contains('open'));
  const [saved] = await call('/api/automation-rules', null, 'GET');
  assert.deepEqual([saved.trigger_type, saved.trigger, saved.intent_examples, saved.status],
    ['intent', 'asking about fees or price', ['How much is the fee?', 'fees evlo?', 'price pls'], 'Disabled'], 'one POST, status kept');

  await page.waitForSelector(`[data-rule-id="${saved.id}"]`);
  const cell = await page.textContent(`[data-rule-id="${saved.id}"] td[data-label="Trigger"]`);
  assert.match(cell, /Means: asking about fees or price/);

  await page.click(`[data-rule-id="${saved.id}"] .automation-name`);
  await page.waitForSelector('#modal-create-rule.open');
  assert.equal(await page.inputValue('#new-rule-trigger-type'), 'intent');
  assert.equal(await page.inputValue('#new-rule-intent'), 'asking about fees or price');
  assert.equal(await page.inputValue('#new-rule-intent-examples'), 'How much is the fee?\nfees evlo?\nprice pls');
  await page.close();
});
