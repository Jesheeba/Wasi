// Lead Ads + Instagram per-client switch (SOCIAL_CLIENTS) and the pass-on of
// Meta's events to another system (SOCIAL_RELAY_*_URL), build-docs/features/meta-social-foundation.md.
// Real embedded Postgres; Meta and the other system faked by stubbing fetch.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const IG_SECRET = 'test-instagram-app-secret';
const STAMP = Date.now();
const IG = '17841400000000077';
const PAGE = '109000000000077';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let router; let signState;
let tnpsc; let other; let tnpscToken; let otherToken; let otherKey;
const relayed = [];
let relayFails = false;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_APP_SECRET: IG_SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://sirah.test/')) {
      relayed.push({ url: u, body: Buffer.from(opts.body).toString('utf8'), sig: opts.headers['X-Hub-Signature-256'] });
      if (relayFails) throw new Error('connect ECONNREFUSED');
      return { ok: true, status: 200 };
    }
    if (u.includes('graph.facebook.com')) {
      return { ok: true, status: 200, json: async () => ({ id: 'x', field_data: [{ name: 'full_name', values: ['A'] }], form_id: 'F1', username: 'u' }) };
    }
    return realFetch(url, opts);
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  router = require('../src/routes/socialWebhook');
  ({ signState } = require('../src/routes/ads'));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (n) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `Social ${n}`, email: `social-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('tnpsc'); tnpsc = a.client.id; tnpscToken = a.token;
  const b = await register('other'); other = b.client.id; otherToken = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[tnpsc, other]]);
  const key = await realFetch(`${base}/api/api-keys`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` }, body: JSON.stringify({ app_name: 'k' }) });
  otherKey = (await key.json()).key;
  // Both clients have something connected; only TNPSC is switched on.
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, 'other_ig', $3)", [other, IG, encrypt('t')]);
  await pool.query("insert into meta_lead_pages (client_id, page_id, access_token_encrypted, subscribed) values ($1, $2, $3, true)", [other, PAGE, encrypt('t')]);
  process.env.SOCIAL_CLIENTS = tnpsc;
});

after(async () => {
  global.fetch = realFetch;
  delete process.env.SOCIAL_CLIENTS;
  delete process.env.SOCIAL_RELAY_PAGE_URL;
  delete process.env.SOCIAL_RELAY_INSTAGRAM_URL;
  delete process.env.SOCIAL_RELAY_IG_LOGIN_URL;
  delete process.env.SOCIAL_IG_APP_SECRET;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

const api = (path, token, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
const sign = (raw, secret = SECRET) => `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
async function webhook(payload, secret = SECRET) {
  const raw = JSON.stringify(payload);
  const r = await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sign(raw, secret) }, body: raw });
  await router.lastRelay;
  return { status: r.status, raw };
}
const igDm = (mid, ig = IG) => ({ object: 'instagram', entry: [{ id: ig, time: 1, messaging: [{ sender: { id: 'IGSID9' }, recipient: { id: ig }, timestamp: Date.now(), message: { mid, text: 'hi' } }] }] });
const lead = (id) => ({ object: 'page', entry: [{ id: PAGE, time: 1, changes: [{ field: 'leadgen', value: { leadgen_id: id, page_id: PAGE, form_id: 'F1' } }] }] });

test('switch: a listed client gets Lead Ads and Instagram; others get "not enabled", never data', async () => {
  assert.equal((await (await api('/api/instagram/status', tnpscToken)).json()).enabled, true);
  assert.equal((await (await api('/api/lead-ads/status', tnpscToken)).json()).enabled, true);
  assert.deepEqual(await (await api('/api/instagram/status', otherToken)).json(), { enabled: false });
  assert.deepEqual(await (await api('/api/lead-ads/status', otherToken)).json(), { enabled: false });
  for (const p of ['/api/instagram/conversations', '/api/instagram/rules', '/api/lead-ads/leads']) {
    const r = await api(p, otherToken);
    assert.equal(r.status, 403, p);
    assert.equal((await r.json()).code, 'social_not_enabled');
  }
  assert.equal((await api('/api/instagram/connect', otherToken, { method: 'POST' })).status, 403);
  const hub = await realFetch(`${base}/api/v1/leads`, { headers: { Authorization: `Bearer ${otherKey}` } });
  assert.equal(hub.status, 403);
});

test('switch: unset or empty means nobody; * means everyone', async () => {
  try {
    process.env.SOCIAL_CLIENTS = '';
    assert.equal((await (await api('/api/instagram/status', tnpscToken)).json()).enabled, false);
    process.env.SOCIAL_CLIENTS = '*';
    assert.equal((await (await api('/api/instagram/status', otherToken)).json()).enabled, true);
  } finally { process.env.SOCIAL_CLIENTS = tnpsc; }
});

test('switch: a connect sign-in for a client that is not listed is refused', async () => {
  for (const path of ['/api/instagram/callback', '/api/lead-ads/callback']) {
    const r = await realFetch(`${base}${path}?state=${encodeURIComponent(signState(other))}&code=abc`, { redirect: 'manual' });
    assert.match(r.headers.get('location'), /=not_enabled/, path);
  }
  assert.equal((await pool.query('select count(*)::int as n from ig_accounts where client_id = $1', [other])).rows[0].n, 1, 'nothing new saved');
});

test('switch: webhook events for an account of a client that is not listed are not stored', async () => {
  assert.equal((await webhook(igDm('mid.off.1'))).status, 200);
  assert.equal((await webhook(lead('LEADOFF1'))).status, 200);
  assert.equal((await pool.query("select count(*)::int as n from ig_events where provider_id = 'mid.off.1'")).rows[0].n, 0);
  assert.equal((await pool.query("select count(*)::int as n from leads where leadgen_id = 'LEADOFF1'")).rows[0].n, 0);
});

test('pass-on: every signed payload goes to the other system unchanged, with Meta\'s own signature', async () => {
  process.env.SOCIAL_RELAY_PAGE_URL = 'https://sirah.test/api/meta/leadgen';
  process.env.SOCIAL_RELAY_INSTAGRAM_URL = 'https://sirah.test/api/meta/instagram-webhook';
  relayed.length = 0;
  const p = await webhook(lead('LEADRELAY1'));
  const i = await webhook(igDm('mid.relay.1'));
  assert.deepEqual(relayed.map((r) => r.url), ['https://sirah.test/api/meta/leadgen', 'https://sirah.test/api/meta/instagram-webhook']);
  assert.equal(relayed[0].body, p.raw, 'byte-identical body');
  assert.equal(relayed[0].sig, sign(p.raw), 'original signature still valid for the other system');
  assert.equal(relayed[1].body, i.raw);
});

test('pass-on: bad signature is never passed on; a failing other system does not change Wasi\'s answer', async () => {
  relayed.length = 0;
  const raw = JSON.stringify(lead('LEADFAKE'));
  const bad = await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=00' }, body: raw });
  assert.equal(bad.status, 401);
  assert.equal(relayed.length, 0);
  relayFails = true;
  try {
    assert.equal((await webhook(lead('LEADRELAY2'))).status, 200);
    assert.equal(relayed.length, 1);
  } finally { relayFails = false; }
});

test('pass-on: off when unset; an http:// address is ignored', async () => {
  relayed.length = 0;
  delete process.env.SOCIAL_RELAY_PAGE_URL;
  process.env.SOCIAL_RELAY_INSTAGRAM_URL = 'http://sirah.test/insecure';
  await webhook(lead('LEADRELAY3'));
  await webhook(igDm('mid.relay.3'));
  assert.equal(relayed.length, 0);
});

// Accounts connected through the Instagram-login-compatible flow get webhooks from the
// app's Instagram login product, signed with the Instagram app secret
// (build-docs/features/instagram-login-webhooks.md).
test('instagram login: an event signed with the Instagram app secret is accepted, stored and passed on to its own address', async () => {
  const IG2 = '17841400000000078';
  const { encrypt } = require('../src/utils/encryption');
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, 'tnpsc_ig', $3)", [tnpsc, IG2, encrypt('t')]);
  process.env.SOCIAL_RELAY_INSTAGRAM_URL = 'https://sirah.test/api/meta/instagram-webhook';
  process.env.SOCIAL_RELAY_IG_LOGIN_URL = 'https://sirah.test/api/ig/webhook';
  try {
    relayed.length = 0;
    const r = await webhook(igDm('mid.iglogin.1', IG2), IG_SECRET);
    assert.equal(r.status, 200);
    assert.equal((await pool.query("select count(*)::int as n from ig_events where provider_id = 'mid.iglogin.1'")).rows[0].n, 1, 'stored for the connected account');
    assert.deepEqual(relayed.map((x) => x.url), ['https://sirah.test/api/ig/webhook'], 'Instagram-login events go to the Instagram-login address');
    assert.equal(relayed[0].body, r.raw);
    assert.equal(relayed[0].sig, sign(r.raw, IG_SECRET), 'Meta\'s own Instagram signature kept');
    relayed.length = 0;
    await webhook(igDm('mid.iglogin.2', IG2));
    assert.deepEqual(relayed.map((x) => x.url), ['https://sirah.test/api/meta/instagram-webhook'], 'app-signed events keep their address');
  } finally {
    delete process.env.SOCIAL_RELAY_IG_LOGIN_URL;
    delete process.env.SOCIAL_RELAY_INSTAGRAM_URL;
  }
});

test('instagram login: any other secret is refused; no Instagram secret set means only the app secret works', async () => {
  relayed.length = 0;
  assert.equal((await webhook(igDm('mid.iglogin.bad'), 'some-other-secret')).status, 401);
  const saved = process.env.SOCIAL_IG_APP_SECRET;
  delete process.env.SOCIAL_IG_APP_SECRET;
  try {
    assert.equal((await webhook(igDm('mid.iglogin.unset'), IG_SECRET)).status, 401);
    assert.equal((await webhook(igDm('mid.iglogin.app'))).status, 200);
  } finally { process.env.SOCIAL_IG_APP_SECRET = saved; }
  assert.equal(relayed.length, 0);
});
