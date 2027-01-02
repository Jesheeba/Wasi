// MC-6b UI: Instagram chats linked to WhatsApp contacts (build-docs/features/mc-6-instagram-flows.md).
// Real browser (Playwright) against a throwaway embedded Postgres; Meta faked
// in this process (graph.facebook.com only). Editor half needs flow-editor/dist
// (npm run build in flow-editor/).
const PORT = 4022;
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
    body: JSON.stringify({ businessName: 'IG link UI', email: `mc6bui-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  token = owner.token;
  await pool.query("update clients set status = 'active' where id = $1", [owner.client.id]);
  await pool.query(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '17841400000000008', 'rd_bricks', $2, true)",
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

test('UI AC3: "Ask for WhatsApp number" is offered only in Instagram flows, in both editors, and saves its texts', async () => {
  const wa = await call('/api/automation-flows', { name: `WA ask ${STAMP}` });
  const ig = await call('/api/automation-flows', { name: `IG ask ${STAMP}`, channel: 'instagram' });
  const page = await open('automation');
  await page.click('#automation-tab-flows');
  const optionState = async () => page.$eval('#new-bot-flow-node-type option[value="ask_whatsapp_number"]', (o) => o.hidden && o.disabled);

  await page.click(`[data-flow-id="${wa.id}"]`);
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  assert.equal(await optionState(), true, 'hidden on a WhatsApp flow');
  await page.click('#modal-add-bot-flow-node [data-close-modal="modal-add-bot-flow-node"]');
  await page.close();

  const igPage = await open('automation');
  await igPage.click('#automation-tab-flows');
  await igPage.click(`[data-flow-id="${ig.id}"]`);
  await igPage.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
  await igPage.click('#bot-flow-editor-add-node-btn');
  await igPage.waitForSelector('#modal-add-bot-flow-node.open');
  assert.equal(await igPage.$eval('#new-bot-flow-node-type option[value="ask_whatsapp_number"]', (o) => o.hidden), false);
  await igPage.selectOption('#new-bot-flow-node-type', 'ask_whatsapp_number');
  assert.match(await igPage.inputValue('#new-bot-flow-node-body'), /WhatsApp number/);
  await igPage.fill('#new-bot-flow-node-retry', 'Please send digits only.');
  await igPage.fill('#new-bot-flow-node-timeout', '60');
  await igPage.click('#add-bot-flow-node-form button[type="submit"]');
  await igPage.waitForFunction(() => !document.querySelector('#modal-add-bot-flow-node.open'));
  const node = (await pool.query("select config from flow_nodes where flow_id = $1 and type = 'ask_whatsapp_number'", [ig.id])).rows[0];
  assert.equal(node.config.retry_body, 'Please send digits only.');
  assert.equal(node.config.timeout_minutes, 60);
  assert.match(node.config.body, /WhatsApp number/);

  await igPage.click('[data-flow-view="canvas"]');
  const frame = igPage.frameLocator('#bot-flow-editor-iframe');
  await frame.locator('.wf-palette-item', { hasText: 'Send Text' }).waitFor();
  assert.ok((await frame.locator('.wf-palette-item').allInnerTexts()).includes('Ask for WhatsApp number'));
  await frame.locator('.wf-card-type', { hasText: 'Ask for WhatsApp number' }).waitFor();
  await igPage.close();

  const waCanvas = await open('automation');
  await waCanvas.click('#automation-tab-flows');
  await waCanvas.click(`[data-flow-id="${wa.id}"]`);
  await waCanvas.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
  await waCanvas.click('[data-flow-view="canvas"]');
  const waFrame = waCanvas.frameLocator('#bot-flow-editor-iframe');
  await waFrame.locator('.wf-palette-item', { hasText: 'Send Text' }).waitFor();
  assert.equal((await waFrame.locator('.wf-palette-item').allInnerTexts()).includes('Ask for WhatsApp number'), false);
  await waCanvas.close();
});

test('UI AC4: the Instagram inbox offers "Link to <name>" for a number that belongs to a contact, shows the flow, and can unlink', async () => {
  const { rows: [owner] } = await pool.query("select id from clients where email = $1", [`mc6bui-${STAMP}@wasi.local`]);
  const { rows: [acc] } = await pool.query('select id from ig_accounts where client_id = $1', [owner.id]);
  const { rows: [priya] } = await pool.query("insert into contacts (client_id, name, phone, status) values ($1, 'Priya Kumar', '919876522222', 'Active') returning id", [owner.id]);
  const { rows: [conv] } = await pool.query(
    `insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_inbound_at, whatsapp_phone, whatsapp_phone_at)
     values ($1, $2, 'U77', 'priya.k', now(), '919876522222', now()) returning id`, [owner.id, acc.id]
  );
  await pool.query(
    "insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, text, occurred_at) values ($1, $2, $3, 'dm', 'mid.ui.1', 'U77', '+91 98765 22222', now())",
    [owner.id, acc.id, conv.id]
  );
  const flow = await call('/api/automation-flows', { name: `IG waiting ${STAMP}`, channel: 'instagram' });
  const node = await call(`/api/automation-flows/${flow.id}/nodes`, { type: 'send_text', config: { body: 'hi' } });
  await pool.query("insert into contact_flow_state (client_id, ig_conversation_id, flow_id, current_node_id) values ($1, $2, $3, $4)", [owner.id, conv.id, flow.id, node.id]);

  const page = await open('instagram');
  await page.waitForSelector('#view-instagram.active');
  await page.click('[data-ig-conv] >> text=priya.k');
  await page.waitForSelector('.ig-contact-link');
  assert.match(await page.locator('.ig-thread-head').innerText(), /In bot flow: IG waiting/);
  assert.match(await page.locator('.ig-contact-link').innerText(), /\+919876522222[\s\S]*Priya Kumar/);
  const [put] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/contact') && r.request().method() === 'PUT'),
    page.click('[data-ig-link-contact] >> text=Link to Priya Kumar'),
  ]);
  assert.equal(put.status(), 200, await put.text());
  await page.waitForFunction(() => /WhatsApp contact:\s+Priya Kumar/.test(document.querySelector('.ig-contact-link')?.innerText || ''));
  assert.equal((await pool.query('select contact_id from ig_conversations where id = $1', [conv.id])).rows[0].contact_id, priya.id);
  await page.click('[data-ig-link-contact] >> text=Unlink');
  await page.waitForFunction(() => /Link to Priya Kumar/.test(document.querySelector('.ig-contact-link')?.innerText || ''));
  assert.equal((await pool.query('select contact_id from ig_conversations where id = $1', [conv.id])).rows[0].contact_id, null);
  await page.close();
});

test('Ask for email (instagram-ask-email.md EM6): made in both editors, and saving in the visual editor keeps it', async () => {
  const ig = await call('/api/automation-flows', { name: `IG email ${STAMP}`, channel: 'instagram' });
  const nodes = async () => (await pool.query("select config from flow_nodes where flow_id = $1 and type = 'ask_whatsapp_number' order by created_at", [ig.id])).rows.map((r) => r.config);
  const page = await open('automation');
  await page.click('#automation-tab-flows');
  await page.click(`[data-flow-id="${ig.id}"]`);
  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  await page.selectOption('#new-bot-flow-node-type', 'ask_whatsapp_number');
  await page.selectOption('#new-bot-flow-node-collect', 'email');
  await page.fill('#new-bot-flow-node-body', 'Your email?');
  await page.click('#add-bot-flow-node-form button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector('#modal-add-bot-flow-node.open'));
  assert.deepEqual((await nodes()).map((c) => [c.collect, c.body]), [['email', 'Your email?']]);
  await page.getByText('saves the email').first().waitFor();
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  const card = frame.locator('.react-flow__node', { has: frame.locator('.wf-card-type', { hasText: 'Ask for email' }) });
  await card.waitFor();
  assert.ok((await frame.locator('.wf-palette-item').allInnerTexts()).includes('Ask for email'));
  const box = card.locator('textarea').first();
  await box.fill('Your email, please?'); await box.blur();
  for (let i = 0; i < 50 && (await nodes())[0].body !== 'Your email, please?'; i += 1) await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual((await nodes()).map((c) => [c.collect, c.body]), [['email', 'Your email, please?']]);
  await page.close();
});
