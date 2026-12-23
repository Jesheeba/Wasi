// Connect with Wasi (build-docs/features/partner-connect.md), API level:
// connect-link lookup, allow/deny, the partner server's code exchange,
// replay, reconnect, disconnect, and that no secret leaks. Local DB only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

process.env.SOCIAL_CLIENTS = '';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { WEBHOOK_EVENT_TYPES } = require('../src/utils/webhookEvents');

const SECRET = `wps_test_${crypto.randomBytes(16).toString('hex')}`;
const REDIRECT = 'https://zeedra.test/wasi/callback';
const HOOK = 'https://hooks.zeedra.test/wasi';
const SUITE = '__test_suite__partnerconnect_';
let server, baseUrl, savedApp;
const clients = {};
const printed = [];

const register = async (tag) => {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}${tag}`, email: `test-suite-partnerconnect-${tag}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  });
  const body = await res.json();
  return { id: body.client.id, token: body.token };
};
const call = (who, method, path, body) => fetch(`${baseUrl}${path}`, {
  method, headers: { ...(who ? { Authorization: `Bearer ${who.token}` } : {}), 'Content-Type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
});
const authorize = (who, extra = {}) => call(who, 'POST', '/api/partner/authorize', { partner: 'zeedra', redirect_uri: REDIRECT, state: 'st-1', allow: true, ...extra });
const exchange = (code, extra = {}) => call(null, 'POST', '/api/partner/token', { partner: 'zeedra', secret: SECRET, code, redirect_uri: REDIRECT, webhook_url: HOOK, ...extra });
const codeFrom = async (res) => new URL((await res.json()).redirect).searchParams.get('code');
const keyWorks = async (apiKey) => (await fetch(`${baseUrl}/api/v1/account`, { headers: { Authorization: `Bearer ${apiKey}` } })).status;

before(async () => {
  for (const k of ['log', 'warn', 'error']) {
    const orig = console[k];
    console[k] = (...args) => { printed.push(args.map(String).join(' ')); orig.apply(console, args); };
  }
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  savedApp = (await pool.query("select secret_hash, redirect_uris, webhook_hosts from partner_apps where id = 'zeedra'")).rows[0];
  await pool.query("update partner_apps set secret_hash = $1, redirect_uris = array[$2], webhook_hosts = array['hooks.zeedra.test'] where id = 'zeedra'",
    [crypto.createHash('sha256').update(SECRET).digest('hex'), REDIRECT]);
  for (const tag of ['ready', 'nowaba', 'ownhook']) clients[tag] = await register(tag);
  for (const tag of ['ready', 'ownhook']) {
    await pool.query("insert into wabas (client_id, waba_id, phone_number_id, status, display_phone_number) values ($1, $2, $3, 'connected', '+91 90000 00000')",
      [clients[tag].id, `${SUITE}waba_${tag}_${Date.now()}`, `${SUITE}pn_${tag}`]);
  }
  await pool.query("insert into client_webhooks (client_id, callback_url, secret, events) values ($1, 'https://own.example/hook', 's', $2)",
    [clients.ownhook.id, ['message.received']]);
});

after(async () => {
  await pool.query('update partner_apps set secret_hash = $1, redirect_uris = $2, webhook_hosts = $3 where id = $4',
    [savedApp.secret_hash, savedApp.redirect_uris, savedApp.webhook_hosts, 'zeedra']);
  for (const c of Object.values(clients)) {
    await pool.query("delete from audit_log where actor_id = $1 or target like $2", [c.id, `${c.id}%`]);
    await pool.query('delete from clients where id = $1', [c.id]);
  }
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1: an unregistered redirect_uri or unknown partner is refused and never redirected to', async () => {
  let res = await fetch(`${baseUrl}/api/partner/app?partner=zeedra&redirect_uri=${encodeURIComponent('https://evil.example/cb')}`);
  assert.equal(res.status, 404);
  res = await fetch(`${baseUrl}/api/partner/app?partner=nope&redirect_uri=${encodeURIComponent(REDIRECT)}`);
  assert.equal(res.status, 404);
  res = await fetch(`${baseUrl}/api/partner/app?partner=zeedra&redirect_uri=${encodeURIComponent(REDIRECT)}`);
  assert.deepEqual(await res.json(), { id: 'zeedra', name: 'Zeedra', plan: { id: 'Zeedra', price_inr: 2500, trial_days: 7 } });

  res = await authorize(clients.ready, { redirect_uri: 'https://evil.example/cb' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).redirect, undefined);
  res = await authorize(clients.ready, { redirect_uri: `${REDIRECT}?x=1` });
  assert.equal(res.status, 400, 'exact match only');
});

test('AC2: Allow returns a code; the exchange gives a working key and webhook secret once, and sets the webhook', async () => {
  const res = await authorize(clients.ready);
  assert.equal(res.status, 200);
  const redirect = new URL((await res.json()).redirect);
  assert.equal(`${redirect.origin}${redirect.pathname}`, REDIRECT);
  assert.equal(redirect.searchParams.get('state'), 'st-1');
  const code = redirect.searchParams.get('code');
  assert.ok(code.length >= 40);

  const tok = await exchange(code);
  assert.equal(tok.status, 200);
  assert.equal(tok.headers.get('cache-control'), 'no-store');
  const body = await tok.json();
  assert.equal(body.clientId, clients.ready.id);
  assert.match(body.apiKey, /^wasi_/);
  assert.equal(body.phoneNumber, '+91 90000 00000');
  assert.equal(await keyWorks(body.apiKey), 200);
  clients.ready.apiKey = body.apiKey;

  const { rows: [hook] } = await pool.query('select callback_url, secret, events from client_webhooks where client_id = $1', [clients.ready.id]);
  assert.deepEqual(hook, { callback_url: HOOK, secret: body.webhookSecret, events: WEBHOOK_EVENT_TYPES });
  const { rows: [key] } = await pool.query("select app_name from api_keys where client_id = $1 and revoked_at is null", [clients.ready.id]);
  assert.equal(key.app_name, 'Zeedra');

  const leadsStatus = (await (await call(clients.ready, 'GET', '/api/lead-ads/status')).json()).enabled;
  assert.equal(leadsStatus, true, 'Lead Ads is on for a connected partner account');
  assert.equal((await (await call(clients.nowaba, 'GET', '/api/lead-ads/status')).json()).enabled, true, 'Lead Ads is on for every account since 2026-12-22');
  const list = await (await call(clients.ready, 'GET', '/api/partner/connections')).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].partner, 'zeedra');
  assert.ok(!JSON.stringify(list).includes(body.apiKey));
});

test('Deny returns access_denied and no code', async () => {
  const res = await authorize(clients.ready, { allow: false });
  const redirect = new URL((await res.json()).redirect);
  assert.equal(redirect.searchParams.get('error'), 'access_denied');
  assert.equal(redirect.searchParams.get('code'), null);
});

test('AC3: a second exchange of the same code fails and revokes the key it issued', async () => {
  const code = await codeFrom(await authorize(clients.ready));
  const first = await (await exchange(code)).json();
  assert.equal(await keyWorks(first.apiKey), 200);
  assert.equal(await keyWorks(clients.ready.apiKey), 401, 'reconnecting revoked the earlier Zeedra key');
  const again = await exchange(code);
  assert.equal(again.status, 400);
  assert.equal((await again.json()).error, 'invalid_grant');
  assert.equal(await keyWorks(first.apiKey), 401);
  const { rows } = await pool.query('select revoked_at from partner_connections where client_id = $1', [clients.ready.id]);
  assert.equal(rows.length, 1, 'one connection row per partner and client');
  assert.ok(rows[0].revoked_at);
});

test('the exchange refuses a wrong secret, an expired or mismatched code and a webhook off the allowed host', async () => {
  const code = await codeFrom(await authorize(clients.ready));
  let res = await exchange(code, { secret: 'wrong' });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'invalid_client' });
  res = await exchange(code, { webhook_url: 'https://evil.example/hook' });
  assert.equal(res.status, 400);
  res = await exchange(code, { webhook_url: 'http://hooks.zeedra.test/wasi' });
  assert.equal(res.status, 400);
  res = await exchange(code, { redirect_uri: 'https://zeedra.test/other' });
  assert.equal(res.status, 400);
  await pool.query("update partner_auth_codes set expires_at = now() - interval '1 minute' where client_id = $1 and used_at is null", [clients.ready.id]);
  res = await exchange(code);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_grant');
});

test('Allow needs a paid account, a connected WhatsApp number and consent to replace another webhook', async () => {
  let res = await authorize(clients.nowaba);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'whatsapp_not_connected');

  await pool.query("update clients set status = 'pending_setup' where id = $1", [clients.nowaba.id]);
  res = await authorize(clients.nowaba);
  assert.equal(res.status, 402);
  await pool.query("update clients set status = 'active' where id = $1", [clients.nowaba.id]);

  const consent = await (await call(clients.ownhook, 'GET', `/api/partner/consent?partner=zeedra&redirect_uri=${encodeURIComponent(REDIRECT)}`)).json();
  assert.equal(consent.otherWebhookUrl, 'https://own.example/hook');
  assert.equal(consent.wabaConnected, true);
  res = await authorize(clients.ownhook);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'webhook_replace_needed');
  res = await authorize(clients.ownhook, { replaceWebhook: true });
  assert.equal(res.status, 200);
});

test('AC5: Disconnect makes the key return 401 and removes the partner webhook', async () => {
  const code = await codeFrom(await authorize(clients.ownhook, { replaceWebhook: true }));
  const body = await (await exchange(code)).json();
  assert.equal(await keyWorks(body.apiKey), 200);
  const res = await call(clients.ownhook, 'DELETE', '/api/partner/connections/zeedra');
  assert.equal(res.status, 200);
  assert.equal(await keyWorks(body.apiKey), 401);
  const { rows } = await pool.query('select 1 from client_webhooks where client_id = $1', [clients.ownhook.id]);
  assert.equal(rows.length, 0, 'forwarding to the partner stops');
  assert.deepEqual(await (await call(clients.ownhook, 'GET', '/api/partner/connections')).json(), []);
  assert.equal((await call(clients.ownhook, 'DELETE', '/api/partner/connections/zeedra')).status, 404);
});

test('AC6: the partner secret, codes and keys never appear in logs; only a hash of the secret is stored', async () => {
  const { rows: [app] } = await pool.query("select secret_hash from partner_apps where id = 'zeedra'");
  assert.notEqual(app.secret_hash, SECRET);
  const { rows: codes } = await pool.query('select code_hash from partner_auth_codes where client_id = $1', [clients.ready.id]);
  assert.ok(codes.every((c) => /^[0-9a-f]{64}$/.test(c.code_hash)));
  const logs = printed.join('\n');
  assert.ok(!logs.includes(SECRET), 'secret not logged');
  assert.ok(!/wasi_[0-9a-f]{48}/.test(logs), 'no API key logged');
});
