// MC-6a UI: Instagram bot flows (build-docs/features/mc-6-instagram-flows.md).
// Real browser (Playwright) against a throwaway embedded Postgres; Meta faked
// in this process (graph.facebook.com only). Editor half needs flow-editor/dist
// (npm run build in flow-editor/).
const PORT = 4021;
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
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => {
    if (!String(url).includes('graph.facebook.com')) return realFetch(url, opts);
    return { ok: true, status: 200, json: async () => ({ data: [] }) };
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const owner = await (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'IG flows UI', email: `mc6ui-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  token = owner.token;
  await pool.query("update clients set status = 'active' where id = $1", [owner.client.id]);
  await pool.query(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '17841400000000007', 'rd_bricks', $2, true)",
    [owner.client.id, encrypt('t')]
  );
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
  // The app calls its API on :4000 when served from localhost (as instagramUI.test.js reroutes).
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

test('UI AC1: New Flow offers Instagram; the flow is badged and its Add Step list has no WhatsApp-only steps', async () => {
  const page = await open('automation');
  await page.click('#automation-tab-flows');
  await page.click('#open-create-bot-flow-btn');
  await page.waitForSelector('#modal-create-bot-flow.open');
  assert.equal(await page.isVisible('#new-bot-flow-channel'), true);
  await page.fill('#new-bot-flow-name', `IG welcome ${STAMP}`);
  await page.selectOption('#new-bot-flow-channel', 'instagram');
  await page.click('#create-bot-flow-form button[type="submit"]');
  await page.waitForSelector('#modal-create-bot-flow:not(.open)', { state: 'attached' }); // saved
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
  const saved = (await pool.query('select channel from automation_flows where name = $1', [`IG welcome ${STAMP}`])).rows[0];
  assert.equal(saved.channel, 'instagram');
  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  const hidden = await page.$$eval('#new-bot-flow-node-type option', (os) => os.filter((o) => o.hidden && o.disabled).map((o) => o.value).sort());
  assert.deepEqual(hidden, ['ai_step', 'send_form', 'send_list', 'send_template']);
  await page.selectOption('#new-bot-flow-node-type', 'action');
  const kinds = await page.$$eval('#new-bot-flow-node-action-kind option', (os) => os.map((o) => o.value));
  assert.equal(kinds.includes('set_opt_in'), false);
  assert.equal(kinds.includes('add_tag'), true);
  await page.close();
  const list = await open('automation');
  await list.click('#automation-tab-flows');
  await list.locator('tr', { hasText: `IG welcome ${STAMP}` }).locator('.badge', { hasText: 'Instagram' }).waitFor();
  await list.close();
});

test('UI AC1: the Visual Editor palette drops WhatsApp-only steps and Go to Flow lists only Instagram flows', async () => {
  const wa = await call('/api/automation-flows', { name: `WA target ${STAMP}` });
  const igTarget = await call('/api/automation-flows', { name: `IG target ${STAMP}`, channel: 'instagram' });
  const flow = await call('/api/automation-flows', { name: `IG canvas ${STAMP}`, channel: 'instagram' });
  await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'go_to_flow', config: { flow_id: igTarget.id } });
  const page = await open('automation');
  await page.click('#automation-tab-flows');
  await page.click(`[data-flow-id="${flow.id}"]`);
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  await frame.locator('.wf-palette-item', { hasText: 'Send Text' }).waitFor();
  const palette = await frame.locator('.wf-palette-item').allInnerTexts();
  for (const gone of ['Send Template', 'Send Form', 'Send List', 'Set Opt-In']) assert.equal(palette.includes(gone), false, gone);
  assert.equal(palette.includes('Add Tag'), true);
  const options = await frame.locator('select[aria-label="Flow to go to"] option').allInnerTexts();
  assert.ok(options.some((o) => o.includes(`IG target ${STAMP}`)), options.join('|'));
  assert.equal(options.some((o) => o.includes(wa.name)), false);
  await page.close();
});

test('UI AC2: Instagram rule drawer: "Start a bot flow" picks an Instagram flow; story mention needs no keywords', async () => {
  const flow = await call('/api/automation-flows', { name: `IG rule flow ${STAMP}`, channel: 'instagram' });
  await call('/api/automation-flows', { name: `WA not listed ${STAMP}` });
  const page = await open('instagram');
  await page.waitForSelector('#view-instagram.active');
  await page.click('#ig-tab-rules');
  await page.click('#ig-rule-new');
  assert.equal(await page.isVisible('#ig-rule-flow'), false);
  await page.selectOption('#ig-rule-do', 'flow');
  assert.equal(await page.isVisible('#ig-rule-flow'), true);
  assert.equal(await page.isVisible('#ig-rule-reply'), false);
  assert.equal(await page.isVisible('#ig-rule-qr'), false);
  await page.waitForSelector(`#ig-rule-flow option[value="${flow.id}"]`, { state: 'attached' });
  const names = await page.$$eval('#ig-rule-flow option', (os) => os.map((o) => o.textContent));
  assert.equal(names.some((n) => n.includes('WA not listed')), false);
  await page.fill('#ig-rule-name', 'Menu flow');
  await page.fill('#ig-rule-keywords', 'menu');
  await page.selectOption('#ig-rule-flow', flow.id);
  await page.click('#ig-rule-form button[type="submit"]');
  await page.waitForSelector('[data-ig-rule]');
  assert.match(await page.locator('[data-ig-rule]').innerText(), /Menu flow[\s\S]*DM[\s\S]*menu[\s\S]*Starts a bot flow[\s\S]*IG rule flow[\s\S]*draft, will not run/);
  const rule = (await pool.query("select action, flow_id from ig_rules where name = 'Menu flow'")).rows[0];
  assert.deepEqual([rule.action, rule.flow_id], ['start_flow', flow.id]);
  // The on/off switch sends the rule back unchanged, flow included.
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/instagram/rules/') && r.request().method() === 'PUT' && r.status() === 200),
    page.uncheck('[data-ig-rule-toggle]'),
  ]);
  // Story mention: keywords hidden, saved as any mention.
  await page.click('#ig-rule-new');
  await page.selectOption('#ig-rule-applies', 'story_mention');
  assert.equal(await page.isVisible('#ig-rule-keywords'), false);
  await page.fill('#ig-rule-name', 'Thanks for mention');
  await page.fill('#ig-rule-reply', 'Thanks for the mention!');
  await page.click('#ig-rule-form button[type="submit"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-ig-rule]').length === 2);
  const mention = (await pool.query("select applies_to, keywords, action from ig_rules where name = 'Thanks for mention'")).rows[0];
  assert.deepEqual([mention.applies_to, mention.keywords, mention.action], ['story_mention', ['*'], 'dm_reply']);
  await page.close();
});
