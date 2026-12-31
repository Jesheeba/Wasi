// WhatsApp on/off per account from admin (build-docs/features/whatsapp-admin-switch.md), AC1-AC9.
const PORT = 4047;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let auth; let encrypt; let shop;
const admins = {};
const metaSends = [];

async function register(name) {
  const r = await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: name, email: `${name.replace(/\W/g, '')}@waswitch.local`, password: 'test-suite-password-12345' }),
  }).then((x) => x.json());
  await pool.query("update clients set status = 'active' where id = $1", [r.client.id]);
  return { id: r.client.id, token: r.token };
}

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url, JWT_SECRET: 'test-jwt-secret', SERVER_SECRET: 'test-server-secret',
    SOCIAL_META_APP_ID: '1', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts) => {
    if (!String(url).includes('graph.facebook.com')) return realFetch(url, opts);
    if (/\/messages$/.test(String(url))) metaSends.push(JSON.parse(opts.body));
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${metaSends.length}` }] }) };
  };
  ({ pool } = require('../src/db/pool'));
  ({ encrypt } = require('../src/utils/encryption'));
  auth = require('../src/utils/auth');
  server = require('../src/app').createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  shop = await register('WA Switch Shop');
  await pool.query("insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted) values ($1, 'WSW', 'PSW', 'connected', $2)", [shop.id, encrypt('t')]);
  for (const role of ['super_admin', 'support', 'billing']) {
    const { rows: [a] } = await pool.query("insert into admin_users (name, email, password_hash, role) values ($1, $2, 'x', $1) returning *", [role, `${role}@waswitch.local`]);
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
const set = (v, { role = 'super_admin', id = shop.id } = {}) => call(admins[role], 'PATCH', `/api/clients/${id}`, { whatsapp_enabled: v });
const isOn = async (c = shop) => (await call(c.token, 'GET', '/api/auth/me')).body.whatsapp;
let phone = 919000000100;
async function openChat(clientId = shop.id) {
  phone += 1;
  const { rows: [contact] } = await pool.query("insert into contacts (client_id, name, phone) values ($1, 'Asha', $2) returning *", [clientId, String(phone)]);
  const { rows: [chat] } = await pool.query("insert into chats (client_id, contact_id, name, phone, last_inbound_at) values ($1, $2, 'Asha', $3, now()) returning *", [clientId, contact.id, String(phone)]);
  await pool.query("insert into messages (client_id, chat_id, direction, body, status, sent_at) values ($1, $2, 'in', 'hi', 'delivered', now())", [clientId, chat.id]);
  return { contact, chat };
}

test('AC1 WhatsApp is on for a new account; switching is saved and audited once per change', async () => {
  assert.equal(await isOn(), true);
  assert.equal((await set(false)).body.whatsapp_enabled, false);
  await set(false);
  assert.equal(await isOn(), false);
  await set(true);
  assert.equal(await isOn(), true);
  const { rows } = await pool.query("select action from audit_log where target = $1 and action like 'whatsapp_%abled' order by created_at", [shop.id]);
  assert.deepEqual(rows.map((r) => r.action), ['whatsapp_disabled', 'whatsapp_enabled']);
});

test('AC2 only full and support admins can switch it; a client cannot', async () => {
  assert.equal((await set(true, { role: 'support' })).status, 200);
  assert.equal((await set(false, { role: 'billing' })).status, 403);
  assert.ok([401, 403].includes((await call(shop.token, 'PATCH', `/api/clients/${shop.id}`, { whatsapp_enabled: false })).status));
  assert.equal((await set('no')).status, 400);
  assert.equal(await isOn(), true);
});

test('AC3 off: nothing is sent from any path and changes are refused; reading works; on restores it', async () => {
  const { chat } = await openChat();
  const messaging = require('../src/services/messagingService');
  const send = () => call(shop.token, 'POST', `/api/chats/${chat.id}/messages`, { type: 'text', body: 'hello' });
  const { rawKey } = await require('../src/repositories/apiKeysRepo').create(pool, shop.id, 'Test');
  await set(false);
  const before = metaSends.length;
  assert.equal((await send()).status, 409);
  await assert.rejects(messaging.sendReactionToMessage(pool, shop.id, chat, chat.id, 'x'), { code: 'whatsapp_off' });
  await assert.rejects(messaging.retryMessage(pool, shop.id, chat, { status: 'failed' }), { code: 'whatsapp_off' });
  const hub = await call(rawKey, 'POST', '/api/v1/messages', { to: '919000000999', type: 'text', body: 'hi' });
  assert.deepEqual([hub.status, hub.body.error.code], [403, 'whatsapp_off']);
  assert.equal((await pool.query("select 1 from contacts where phone = '919000000999'")).rowCount, 0, 'nothing is stored');
  assert.equal((await call(rawKey, 'POST', '/api/v1/templates', {})).body.error.code, 'whatsapp_off');
  assert.equal((await call(rawKey, 'GET', '/api/v1/templates')).status, 200);
  for (const url of ['/api/broadcasts', '/api/templates', '/api/automation-rules', '/api/onboarding/whatsapp/connect']) {
    const r = await call(shop.token, 'POST', url, {});
    assert.deepEqual([r.status, r.body.code], [403, 'whatsapp_off'], url);
  }
  for (const url of ['/api/chats', '/api/contacts', '/api/broadcasts', '/api/templates']) assert.equal((await call(shop.token, 'GET', url)).status, 200, url);
  assert.equal(metaSends.length, before);
  assert.equal((await pool.query('select status from wabas where client_id = $1', [shop.id])).rows[0].status, 'connected', 'the number stays connected');
  await set(true);
  assert.equal((await send()).status, 201);
  assert.equal(metaSends.length, before + 1);
});

test('AC4 off: campaigns, sequences and WhatsApp flows wait; Instagram flows go on; rules do not run', async () => {
  const flowState = require('../src/repositories/contactFlowStateRepo');
  const broadcasts = require('../src/repositories/broadcastsRepo');
  const sequences = require('../src/repositories/sequencesRepo');
  const { contact } = await openChat();
  await pool.query("insert into broadcasts (client_id, title, status) values ($1, 'Held', 'Sending')", [shop.id]);
  const { rows: [seq] } = await pool.query("insert into sequences (client_id, name, status) values ($1, 'Drip', 'active') returning id", [shop.id]);
  await pool.query("insert into sequence_enrolments (client_id, sequence_id, contact_id, status, next_due_at) values ($1, $2, $3, 'active', now() - interval '1 minute')", [shop.id, seq.id, contact.id]);
  const { rows: [acc] } = await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, 'IGWS', 'shop', 'x') returning id", [shop.id]);
  const { rows: [conv] } = await pool.query("insert into ig_conversations (client_id, account_id, ig_user_id) values ($1, $2, 'U1') returning id", [shop.id, acc.id]);
  const run = async (channel, column, id) => {
    const { rows: [flow] } = await pool.query("insert into automation_flows (client_id, name, channel, status) values ($1, $2, $2, 'active') returning id", [shop.id, channel]);
    const { rows: [node] } = await pool.query("insert into flow_nodes (flow_id, client_id, type, config) values ($1, $2, 'delay', '{}') returning id", [flow.id, shop.id]);
    await pool.query(`insert into contact_flow_state (client_id, ${column}, flow_id, current_node_id, status, due_at) values ($1, $2, $3, $4, 'active', now() - interval '1 minute')`, [shop.id, id, flow.id, node.id]);
  };
  await run('whatsapp', 'contact_id', contact.id);
  await run('instagram', 'ig_conversation_id', conv.id);
  const { automationBlockReason } = require('../src/services/partnerPlan');
  await set(false);
  assert.equal(await automationBlockReason(shop.id), 'whatsapp_off');
  assert.equal((await broadcasts.listActive(pool)).length, 0);
  assert.equal((await sequences.claimDue(pool, 10)).length, 0);
  assert.deepEqual((await flowState.claimDueBatch(pool, 10)).map((r) => r.ig_conversation_id), [conv.id]);
  await set(true);
  assert.equal(await automationBlockReason(shop.id), null);
  assert.equal((await broadcasts.listActive(pool)).length, 1);
  assert.equal((await sequences.claimDue(pool, 10)).length, 1);
  assert.deepEqual((await flowState.claimDueBatch(pool, 10)).map((r) => r.contact_id), [contact.id], 'the held run continues');
});

test('AC5 off: no "needs a person" alert and no ringing call for WhatsApp', async () => {
  const { chat } = await openChat();
  await pool.query("update chats set ai_handover_reason = 'asked', ai_handover_at = now() where id = $1", [chat.id]);
  await pool.query("insert into whatsapp_calls (client_id, chat_id, meta_call_id, direction, status, offer_sdp) values ($1, $2, 'c1', 'inbound', 'ringing', 'v=0')", [shop.id, chat.id]);
  const seen = async () => [(await call(shop.token, 'GET', '/api/chats/needs-person')).body.length, (await call(shop.token, 'GET', '/api/calls/ringing')).body.length];
  assert.deepEqual(await seen(), [1, 1]);
  await set(false);
  assert.deepEqual(await seen(), [0, 0]);
  await set(true);
});

test('AC6 paying follows the plan when the plan changes; a renewal keeps the admin switch', async () => {
  const { confirmSubscriptionPayment } = require('../src/services/subscriptionPayment');
  const c = await register('Payer');
  let n = 0;
  const pay = async (plan) => {
    n += 1;
    await pool.query("insert into subscriptions (client_id, plan, status, payment_provider_ref) values ($1, $2, 'pending_payment', $3)", [c.id, plan, `o${n}`]);
    await confirmSubscriptionPayment(`o${n}`, `p${n}`, { actorType: 'razorpay_webhook', action: 'order.paid' });
  };
  await pay('Instagram');
  assert.equal(await isOn(c), false);
  assert.equal((await call(c.token, 'POST', '/api/templates', {})).body.code, 'plan_no_whatsapp');
  await set(true, { id: c.id });
  await pay('Instagram');
  assert.equal(await isOn(c), true, 'renewal keeps the admin choice');
  await pay('Growth + Instagram');
  await set(false, { id: c.id });
  await pay('Growth + Instagram');
  assert.equal(await isOn(c), false, 'renewal keeps the admin choice');
  await pay('Instagram');
  await pay('Growth');
  assert.equal(await isOn(c), true, 'a plan with WhatsApp switches it on');
});

test('AC7 migration 175 switches off only accounts now on a plan without WhatsApp', async () => {
  const ids = {};
  for (const [name, subs] of Object.entries({
    none: [], ig: [['Instagram', 'active']], unpaid: [['Instagram', 'pending_payment']],
    moved: [['Instagram', 'active'], ['Growth', 'active']], growth: [['Growth', 'active']],
  })) {
    ids[name] = (await register(`mig ${name}`)).id;
    for (const [i, [plan, status]] of subs.entries()) {
      await pool.query("insert into subscriptions (client_id, plan, status, created_at) values ($1, $2, $3, now() + $4 * interval '1 second')", [ids[name], plan, status, i]);
    }
  }
  const sql = [];
  require('../src/db/migrations/175_clients_whatsapp_enabled').up({ addColumn() {}, sql: (q) => sql.push(q) });
  for (const q of sql) await pool.query(q);
  const { rows } = await pool.query('select id from clients where not whatsapp_enabled and id = any($1::uuid[])', [Object.values(ids)]);
  assert.deepEqual(rows.map((r) => r.id), [ids.ig]);
});

async function openPage(url, storage) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  await ctx.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, storage);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': '*' } });
  });
  await page.goto(`${BASE}${url}`);
  return page;
}
const adminPage = (id) => openPage(`/admin/#client-detail/${id}?tab=billing`, { admin_token: admins.super_admin, admin_profile: JSON.stringify({ name: 'A', role: 'super_admin' }) });
const state = (page, label) => page.waitForFunction((l) => { const t = document.getElementById('whatsapp-toggle'); return t && t.checked === (l === 'On') && t.nextElementSibling.textContent === l; }, label);

test('AC8 Client Detail switch: one click without a number, asks first with one; Clients list marks it', async () => {
  const plain = await register('No Number Shop');
  let page = await adminPage(plain.id);
  const click = () => page.locator('label.wasi-toggle', { has: page.locator('#whatsapp-toggle') }).click();
  await state(page, 'On');
  await click();
  await state(page, 'Off');
  assert.equal(await isOn(plain), false);
  assert.match(await page.locator('.client-summary-strip').innerText(), /Off\s*WhatsApp/i);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/admin-wa-switch.png` });
  await page.goto(`${BASE}/admin/#clients`);
  await page.locator('#clients-table-body tr', { hasText: 'No Number Shop' }).locator('.badge', { hasText: 'WhatsApp off' }).waitFor();
  assert.equal(await page.locator('#clients-table-body tr', { hasText: 'WA Switch Shop' }).locator('.badge', { hasText: 'WhatsApp off' }).count(), 0);
  assert.deepEqual(page.errors, []);
  await page.context().close();

  page = await adminPage(shop.id);
  await state(page, 'On');
  await click();
  await page.locator('#confirm-modal-action-btn', { hasText: 'Turn Off' }).waitFor();
  assert.equal(await isOn(), true, 'nothing changes before confirming');
  await page.click('#confirm-modal-action-btn');
  await state(page, 'Off');
  assert.equal(await isOn(), false);
  await click();
  await state(page, 'On');
  assert.equal(await isOn(), true);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('AC9 WhatsApp off: every page stays in the menu and opens; using a WhatsApp page shows the plans', async () => {
  const c = await register('IG Only Shop');
  await openChat(c.id);
  await call(admins.super_admin, 'PATCH', `/api/clients/${c.id}`, { whatsapp_enabled: false, instagram_enabled: true });
  const page = await openPage('/app#campaigns', { client_token: c.token, actor_type: 'owner' });
  const refused = [];
  page.on('response', (r) => { if (r.status() === 403) refused.push(r.url()); });
  await page.waitForSelector('#view-campaigns.active');
  const LOCKED = ['chat', 'campaigns', 'template', 'template-library', 'whatsapp-flows', 'ctwa', 'payments', 'ecommerce', 'analytics', 'integrations'];
  const menu = await page.locator('.nav-item[data-view]:visible').evaluateAll((els) => els.map((e) => [e.dataset.view, e.classList.contains('is-locked')]));
  assert.equal(menu.length, 16, 'nothing is hidden');
  assert.deepEqual(menu.map(([v]) => v), ['home', 'instagram', 'contacts', 'automation', 'support', ...LOCKED, 'settings'], 'what works first, then WhatsApp');
  assert.deepEqual(menu.filter(([, l]) => l).map(([v]) => v), LOCKED);
  assert.equal(await page.getByText('Locked', { exact: true }).locator('visible=true').count(), 0);
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.waitForTimeout(400);
    const bad = await page.evaluate(async () => (await window.axe.run('.sidebar')).violations.map((v) => `${v.id}: ${v.nodes[0].html}`));
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/menu-${theme}.png` });
    assert.deepEqual(bad, [], theme);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

  const plans = page.locator('#modal-choose-plan.open');
  const offered = async (what) => {
    await plans.waitFor({ timeout: 5000 }).catch(() => assert.fail(`no plans shown: ${what}`));
    await page.locator('#choose-plan-options .plan-option.selected', { hasText: 'Growth' }).waitFor();
    await page.locator('#choose-plan-confirm-btn', { hasText: 'Pay ₹2,999' }).waitFor();
    assert.equal(await page.locator('#choose-plan-options .plan-option').count(), 1, 'only the plan that adds WhatsApp');
    assert.match(await plans.innerText(), /Add WhatsApp[\s\S]*You pay only for WhatsApp: ₹2,999 a month\. Instagram stays on and is not charged here/);
    if (process.env.SHOT_DIR && what === 'campaigns') { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.SHOT_DIR}/client-plans.png` }); }
    await page.click('#modal-choose-plan .close-modal-btn');
    await page.waitForFunction(() => !document.querySelector('.modal-overlay.open'));
  };
  await page.click('#nav-wa-add');
  await offered('Add');
  // Every page opens, and the first thing you can use on it shows the plans.
  for (const v of LOCKED) {
    await page.click(`.nav-item[data-view="${v}"]`);
    await page.waitForSelector(`#view-${v}.active`);
    await page.waitForTimeout(300);
    const used = await page.evaluate((view) => {
      const el = [...document.querySelectorAll(`#view-${view} :is(button, a, input, select)`)]
        .find((x) => x.checkVisibility() && !x.disabled && !x.closest('[role="tab"], .page-help-btn'));
      el?.click();
      return Boolean(el);
    }, v);
    if (used) await offered(v); else assert.fail(`nothing to use on ${v}`);
  }
  await page.click('.nav-item[data-view="chat"]');
  await page.locator('#view-chat', { hasText: 'Asha' }).waitFor();
  await page.locator('#view-chat').getByText('Asha').first().click();
  await offered('opening a chat');

  await page.click('.nav-item[data-view="automation"]');
  assert.ok(await page.isVisible('#automation-panel-flows'), 'opens on Flows, which works');
  await page.click('#automation-tab-sequences');
  await page.click('#open-create-sequence-btn');
  await offered('new sequence');

  await page.click('.nav-item[data-view="settings"]');
  assert.ok(await page.isVisible('#sec-view-team'), 'Settings opens on a section that works');
  await page.click('.sec-nav-item[data-sec-view="developer"]');
  await page.locator('#sec-view-developer button:visible').first().click();
  await offered('developer');
  await page.click('.sec-nav-item[data-sec-view="tags"]');
  await page.locator('#sec-view-tags input:visible').first().click();
  assert.equal(await plans.count(), 0, 'what works is left alone');
  assert.deepEqual(refused, [], 'opening the pages asks for nothing that is refused');

  // Paid for but switched off: contact Wasi, never buy again.
  await pool.query("insert into subscriptions (client_id, plan, status) values ($1, 'Growth', 'active')", [c.id]);
  await page.goto(`${BASE}/app#campaigns`);
  await page.reload();
  await page.waitForSelector('#view-campaigns.active');
  await page.waitForTimeout(300);
  await page.locator('#view-campaigns button:visible:not(.page-help-btn)').first().click();
  await page.locator('#modal-confirm.open', { hasText: 'Message the Wasi team to switch it on' }).waitFor();
  await page.click('#modal-confirm-action-btn');
  await page.waitForFunction(() => document.getElementById('new-ticket-subject').value === 'Switch on WhatsApp for my account');

  // Switched on again: coming back to the tab unlocks it.
  await set(true, { id: c.id });
  await Promise.all([page.waitForNavigation(), page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))]);
  await page.waitForSelector('#view-campaigns.active');
  assert.equal(await page.locator('.is-locked, .wa-locked-area').count(), 0);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
