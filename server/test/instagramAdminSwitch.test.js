// Instagram on/off per account from admin (build-docs/features/instagram-admin-switch.md), AC1-AC6.
const PORT = 4032;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let client; let auth; let instagram; let encrypt;
const admins = {};

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url, JWT_SECRET: 'test-jwt-secret', SERVER_SECRET: 'test-server-secret',
    SOCIAL_META_APP_ID: '1', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts) => (String(url).includes('graph.facebook.com') ? { ok: true, status: 200, json: async () => ({}) } : realFetch(url, opts));
  ({ pool } = require('../src/db/pool'));
  ({ encrypt } = require('../src/utils/encryption'));
  auth = require('../src/utils/auth');
  instagram = require('../src/services/instagramService');
  server = require('../src/app').createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  client = await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'Switch Shop', email: 'switch@wasi.local', password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  await pool.query("update clients set status = 'active' where id = $1", [client.client.id]);
  for (const role of ['super_admin', 'support', 'billing']) {
    const { rows: [a] } = await pool.query("insert into admin_users (name, email, password_hash, role) values ($1, $2, 'x', $1) returning *", [role, `${role}@switch.local`]);
    admins[role] = auth.signAdminToken(a);
  }
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  if (browser) await browser.close();
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
  if (pool) await pool.end();
  if (pgServer) await pgServer.stop();
});

const call = async (token, method, url, body) => {
  const r = await realFetch(`${BASE}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const enabled = async () => (await call(client.token, 'GET', '/api/instagram/status')).body.enabled;
const set = (role, v) => call(admins[role], 'PATCH', `/api/clients/${client.client.id}`, { instagram_enabled: v });

test('AC1 a new account has no Instagram until an admin switches it on', async () => {
  assert.equal(await enabled(), false);
  assert.equal((await call(client.token, 'POST', '/api/instagram/connect')).body.code, 'social_not_enabled');
  await set('super_admin', true);
  assert.equal(await enabled(), true);
  assert.equal((await call(client.token, 'POST', '/api/instagram/connect')).status, 200);
});

test('AC2 + AC4 switched off: page off, connect refused, events not processed; on again restores it', async () => {
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, 'IGSW', 'shop', $2)", [client.client.id, encrypt('t')]);
  const comment = (id) => instagram.handleInstagramEntry({ id: 'IGSW', changes: [{ field: 'comments', value: { id, text: 'price?', from: { id: 'U1', username: 'asha' }, media: { id: 'M1' } } }] });
  const count = async () => (await pool.query('select count(*)::int as n from ig_events')).rows[0].n;
  assert.equal((await set('super_admin', false)).body.instagram_enabled, false);
  assert.equal(await enabled(), false);
  assert.equal((await call(client.token, 'POST', '/api/instagram/connect')).body.code, 'social_not_enabled');
  await comment('off1');
  assert.equal(await count(), 0);
  await set('super_admin', true);
  assert.equal(await enabled(), true);
  await comment('on1');
  assert.equal(await count(), 1, 'the connected account is still there');
  const { rows } = await pool.query("select action from audit_log where target = $1 and action like 'instagram_%abled' order by created_at", [client.client.id]);
  assert.deepEqual(rows.map((r) => r.action), ['instagram_enabled', 'instagram_disabled', 'instagram_enabled']);
});

test('AC3 only full and support admins can switch it; a client cannot', async () => {
  assert.equal((await set('support', true)).status, 200);
  assert.equal((await set('billing', false)).status, 403);
  assert.ok([401, 403].includes((await call(client.token, 'PATCH', `/api/clients/${client.client.id}`, { instagram_enabled: false })).status));
  assert.equal((await set('super_admin', 'no')).status, 400);
  assert.equal(await enabled(), true);
});

test('AC2 while off: a waiting bot flow sends nothing, no stuck alert, and a repeated payment message does not switch it on', async () => {
  const id = client.client.id;
  const { rows: [acc] } = await pool.query("select id from ig_accounts where client_id = $1", [id]);
  const { rows: [conv] } = await pool.query("update ig_conversations set ai_handover_reason = 'asked', ai_handover_at = now() where account_id = $1 returning id", [acc.id]);
  const { rows: [flow] } = await pool.query("insert into automation_flows (client_id, name, channel, status) values ($1, 'Wait', 'instagram', 'active') returning id", [id]);
  const { rows: [node] } = await pool.query("insert into flow_nodes (flow_id, client_id, type, config) values ($1, $2, 'delay', '{}') returning id", [flow.id, id]);
  const alerts = async () => (await call(client.token, 'GET', '/api/chats/needs-person')).body.length;
  assert.equal(await alerts(), 1);
  await pool.query("insert into subscriptions (client_id, plan, status, payment_provider_ref) values ($1, 'Growth + Instagram', 'pending_payment', 'order_sw')", [id]);
  const { confirmSubscriptionPayment } = require('../src/services/subscriptionPayment');
  const pay = () => confirmSubscriptionPayment('order_sw', 'pay_sw', { actorType: 'razorpay_webhook', action: 'order.paid' });
  await set('super_admin', false);
  await pay();
  assert.equal(await enabled(), true, 'paying for the plan switches it on');
  await set('super_admin', false);
  await pay();
  assert.equal(await enabled(), false, 'the same payment again does not');
  assert.equal(await alerts(), 0);
  await pool.query("insert into contact_flow_state (client_id, ig_conversation_id, flow_id, current_node_id, status, due_at) values ($1, $2, $3, $4, 'active', now() - interval '1 minute')", [id, conv.id, flow.id, node.id]);
  await require('../src/services/flowRunner').tick();
  assert.equal((await pool.query('select status from contact_flow_state where ig_conversation_id = $1', [conv.id])).rows[0].status, 'cancelled');
  assert.equal((await pool.query('select count(*)::int as n from ig_sends where client_id = $1', [id])).rows[0].n, 0);
  await set('super_admin', true);
});

test('AC5 an unpaid or suspended account has no Instagram even when switched on', async () => {
  const { instagramAllowed } = require('../src/services/partnerPlan');
  for (const status of ['pending_setup', 'suspended']) {
    await pool.query('update clients set status = $2 where id = $1', [client.client.id, status]);
    assert.equal(await instagramAllowed(client.client.id), false, status);
  }
  await pool.query("update clients set status = 'active' where id = $1", [client.client.id]);
});

test('AC6 the switch on Client Detail works with one click and shows the saved state', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  await ctx.addInitScript((t) => { localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', JSON.stringify({ name: 'A', role: 'super_admin' })); }, admins.super_admin);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': '*' } });
  });
  await page.goto(`${BASE}/admin/#client-detail/${client.client.id}?tab=billing`);
  await page.waitForSelector('#instagram-toggle', { state: 'attached' });
  assert.equal(await page.isChecked('#instagram-toggle'), true);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/admin-switch.png` });
  await page.locator('label.wasi-toggle', { has: page.locator('#instagram-toggle') }).click();
  await page.waitForFunction(() => { const t = document.getElementById('instagram-toggle'); return t && !t.checked && t.nextElementSibling.textContent === 'Off'; });
  assert.equal(await enabled(), false);
  await page.goto(`${BASE}/admin/#clients`);
  const row = page.locator('#clients-table-body tr', { hasText: 'Switch Shop' });
  await row.waitFor();
  assert.equal(await row.locator('.badge', { hasText: 'Instagram' }).count(), 0);
  await set('super_admin', true);
  await page.reload();
  await row.locator('.badge', { hasText: 'Instagram' }).waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('AC9 migration 156 switches off existing accounts except those paying for Instagram or already connected', async () => {
  const add = async (name) => (await pool.query("insert into clients (name, email, status, tenant_slug, password_hash, instagram_enabled) values ($1::text, $1 || '@mig.local', 'active', $1, 'x', true) returning id", [name])).rows[0].id;
  const ids = {};
  for (const name of ['none', 'growth', 'unpaid', 'paid', 'connected', 'expired', 'disconnected']) ids[name] = await add(name);
  const sub = (id, plan, status) => pool.query('insert into subscriptions (client_id, plan, status) values ($1, $2, $3)', [id, plan, status]);
  await sub(ids.growth, 'Growth', 'active');
  await sub(ids.unpaid, 'Instagram', 'pending_payment');
  await sub(ids.paid, 'Instagram', 'active');
  for (const [name, status] of [['connected', 'active'], ['expired', 'expired'], ['disconnected', 'revoked']]) {
    await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, status) values ($1, $2, $2, 'x', $3)", [ids[name], `mig-${name}`, status]);
  }
  const sql = [];
  require('../src/db/migrations/156_clients_instagram_default_off').up({ alterColumn() {}, sql: (q) => sql.push(q) });
  for (const q of sql) await pool.query(q);
  const { rows } = await pool.query("select name from clients where instagram_enabled and email like '%@mig.local' order by name");
  assert.deepEqual(rows.map((r) => r.name), ['connected', 'expired', 'paid']);
});
