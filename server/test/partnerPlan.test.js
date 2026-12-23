// Partner plan (build-docs/features/partner-plan.md): the ₹2,500 Zeedra plan
// is hidden from public pricing, sold only through its partner or as a
// renewal, has no Wasi limit, makes the account API-only and switches Lead
// Ads on. Runs against TEST_DATABASE_URL (a local database), never production.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

process.env.SOCIAL_CLIENTS = ''; // nobody on the env list: only the plan can switch Lead Ads on

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const { API_ONLY_OPEN } = require('../src/middleware/requireActiveSubscription');

const SUITE_PREFIX = '__test_suite__partnerplan_';
const REDIRECT = 'https://zeedra.test/wasi/callback';
let savedApp;
let server;
let baseUrl;
const clients = {};

async function register(tag) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE_PREFIX}${tag}`, email: `test-suite-partnerplan-${tag}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  assert.ok(res.client?.id && res.token, 'registration must succeed');
  return { id: res.client.id, token: res.token };
}

const subscribe = (clientId, plan, status = 'active') => pool.query(
  'insert into subscriptions (client_id, plan, status) values ($1, $2, $3)', [clientId, plan, status]
);

const get = (who, path) => fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${who.token}` } });
const post = (who, path, body) => fetch(`${baseUrl}${path}`, {
  method: 'POST', headers: { Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

before(async () => {
  delete process.env.RAZORPAY_KEY_ID; // checkout then stops at Razorpay (502), after the plan guard
  delete process.env.RAZORPAY_KEY_SECRET;
  const app = createApp();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://localhost:${server.address().port}`;
  clients.fresh = await register('fresh');
  clients.zeedra = await register('zeedra');
  clients.growth = await register('growth');
  await subscribe(clients.zeedra.id, 'Zeedra');
  await subscribe(clients.growth.id, 'Growth');
  clients.zeedra.apiKey = (await apiKeysRepo.create(pool, clients.zeedra.id, `${SUITE_PREFIX}key`)).rawKey;
  clients.growth.apiKey = (await apiKeysRepo.create(pool, clients.growth.id, `${SUITE_PREFIX}key`)).rawKey;
  // Connect switched on for zeedra with a test redirect (restored in after()).
  savedApp = (await pool.query("select secret_hash, redirect_uris from partner_apps where id = 'zeedra'")).rows[0];
  await pool.query("update partner_apps set secret_hash = 'x', redirect_uris = array[$1] where id = 'zeedra'", [REDIRECT]);
});

after(async () => {
  await pool.query("update partner_apps set secret_hash = $1, redirect_uris = $2 where id = 'zeedra'", [savedApp.secret_hash, savedApp.redirect_uris]);
  for (const c of Object.values(clients)) {
    await pool.query('delete from audit_log where actor_id = $1 or target like $2', [c.id, `${c.id}%`]);
    await pool.query('delete from clients where id = $1', [c.id]);
  }
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('AC1: the Zeedra plan is not in the public plan list; a client on it sees it to renew', async () => {
  const fresh = await (await get(clients.fresh, '/api/billing/plans')).json();
  assert.ok(fresh.some((p) => p.id === 'Growth'));
  assert.ok(!fresh.some((p) => p.id === 'Zeedra'), 'partner plan must stay hidden');
  const own = await (await get(clients.zeedra, '/api/billing/plans')).json();
  assert.equal(own[0].id, 'Zeedra');
  assert.equal(own[0].price_inr, 2500);
});

test('AC2: checkout for the Zeedra plan is refused without a registered connect request; with one or as a renewal it passes the guard', async () => {
  let res = await post(clients.fresh, '/api/billing/checkout', { plan: 'Zeedra' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /only available through its partner/);
  res = await post(clients.fresh, '/api/billing/checkout', { plan: 'Zeedra', partner: 'zeedra' });
  assert.equal(res.status, 400, 'the partner name alone is not enough');
  res = await post(clients.fresh, '/api/billing/checkout', { plan: 'Zeedra', partner: 'zeedra', partnerRedirectUri: 'https://evil.example/cb' });
  assert.equal(res.status, 400, 'an unregistered redirect is refused');
  res = await post(clients.fresh, '/api/billing/checkout', { plan: 'Zeedra', partner: 'zeedra', partnerRedirectUri: REDIRECT });
  assert.equal(res.status, 502, 'past the guard, stopped only by Razorpay not being configured here');
  res = await post(clients.zeedra, '/api/billing/checkout', { plan: 'Zeedra' });
  assert.equal(res.status, 502);
  res = await post(clients.fresh, '/api/billing/checkout', { plan: 'Nope' });
  assert.equal(res.status, 400);
});

test('AC3: the Zeedra plan has no conversation limit', async () => {
  const { rows } = await pool.query("select price_inr, conversation_limit, partner_app_id, api_only from plans where id = 'Zeedra'");
  assert.deepEqual(rows[0], { price_inr: 2500, conversation_limit: null, partner_app_id: 'zeedra', api_only: true });
});

test('AC4: an API-only client is refused the CRM screens and keeps the open ones', async () => {
  for (const path of ['/api/chats', '/api/contacts', '/api/broadcasts', '/api/templates', '/api/automation-flows', '/api/analytics/setup', '/api/api-keys']) {
    const res = await get(clients.zeedra, path);
    assert.equal(res.status, 403, path);
    assert.equal((await res.json()).code, 'plan_api_only', path);
  }
  for (const path of ['/api/onboarding/whatsapp/status', '/api/lead-ads/status', '/api/client-webhook', '/api/marketing-consent', '/api/billing/subscription']) {
    assert.equal((await get(clients.zeedra, path)).status, 200, path);
  }
  const me = await (await get(clients.zeedra, '/api/auth/me')).json();
  assert.equal(me.apiOnly, true);
  assert.equal(me.partnerName, 'Zeedra');
  assert.equal(me.partnerUrl, 'https://zeedra.test', 'the CRM sends the account back to Zeedra (origin of its redirect URI)');
  assert.ok(API_ONLY_OPEN.has('/api/support-tickets'));
  // No self-made API keys on a partner plan: creating one is refused too.
  const created = await post(clients.zeedra, '/api/api-keys', { app_name: 'mine' });
  assert.equal(created.status, 403);
  assert.equal((await created.json()).code, 'plan_api_only');
});

test('AC5: Lead Ads is on without SOCIAL_CLIENTS for the Zeedra plan and Growth alike (on for all, 2026-12-22)', async () => {
  assert.equal((await (await get(clients.zeedra, '/api/lead-ads/status')).json()).enabled, true);
  assert.equal((await (await get(clients.growth, '/api/lead-ads/status')).json()).enabled, true);
  const v1 = (key) => fetch(`${baseUrl}/api/v1/leads`, { headers: { Authorization: `Bearer ${key}` } });
  assert.equal((await v1(clients.zeedra.apiKey)).status, 200);
  assert.equal((await v1(clients.growth.apiKey)).status, 200);
});

test('AC6: Growth clients see no change; upgrading an API-only client to Growth opens the app', async () => {
  assert.equal((await get(clients.growth, '/api/chats')).status, 200);
  assert.equal((await (await get(clients.growth, '/api/auth/me')).json()).apiOnly, false);
  // A pending (unpaid) Growth checkout does not change anything yet ...
  await subscribe(clients.zeedra.id, 'Growth', 'pending_payment');
  assert.equal((await get(clients.zeedra, '/api/chats')).status, 403, 'an unpaid checkout never unlocks another plan (instagram-plans.md)');
  // ... a paid one is the latest active plan.
  await pool.query("update subscriptions set status = 'active' where client_id = $1 and plan = 'Growth'", [clients.zeedra.id]);
  assert.equal((await get(clients.zeedra, '/api/chats')).status, 200);
  assert.equal((await (await get(clients.zeedra, '/api/auth/me')).json()).apiOnly, false);
});
