// Instagram: subscribe the linked Facebook Page (build-docs/features/instagram-page-subscribe.md).
// Real embedded Postgres; Meta faked by stubbing fetch for graph.facebook.com only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const APP_ID = '1671800907458020';
const STAMP = Date.now();
const IG = '17841400000000077';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let encrypt; let signState;
let clientA; let tokenA; let tokenB;

// Per-test Meta state.
let meAccounts; // array of Pages, or null = refused
let pageIg; // page id -> linked Instagram id (for GET /{page}?fields=instagram_business_account)
let installed; // page ids where the app is already subscribed
let pagePostFails;
let graphCalls;
beforeEach(() => { meAccounts = []; pageIg = {}; installed = new Set(); pagePostFails = false; graphCalls = []; });

function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const token = url.searchParams.get('access_token') || String(opts.headers?.Authorization || '').replace('Bearer ', '');
  graphCalls.push({ method, path: p, search: url.search, token });
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if (p === '/oauth/access_token') return json(200, { access_token: 'system-user-token' });
  if (p === '/me/assigned_instagram_accounts') return json(200, { data: [{ id: IG, username: 'tnpsc' }] });
  if (p === `/${IG}/subscribed_apps`) return json(200, { success: true });
  if (p === '/me/accounts') return meAccounts ? json(200, { data: meAccounts }) : json(403, { error: { message: '(#200) pages permission missing', code: 200 } });
  const page = p.match(/^\/(PAGE_\w+)(\/subscribed_apps)?$/);
  if (page && !page[2] && method === 'GET') {
    return json(200, pageIg[page[1]] ? { id: page[1], instagram_business_account: { id: pageIg[page[1]] } } : { id: page[1] });
  }
  if (page && page[2] && method === 'GET') return json(200, { data: installed.has(page[1]) ? [{ id: APP_ID, subscribed_fields: ['leadgen'] }] : [] });
  if (page && page[2] && method === 'POST') {
    if (pagePostFails) return json(403, { error: { message: '(#200) needs pages_manage_metadata', code: 200 } });
    installed.add(page[1]);
    return json(200, { success: true });
  }
  if (page && page[2] && method === 'DELETE') return json(200, { success: true });
  return json(404, { error: { message: `unknown ${method} ${p}` } });
}

const api = (path, token, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const connect = () => realFetch(`${base}/api/instagram/callback?code=c&state=${encodeURIComponent(signState(clientA))}`, { redirect: 'manual' });
const account = () => one('select page_id, page_check from ig_accounts where ig_user_id = $1', [IG]);
const pagePosts = () => graphCalls.filter((c) => c.method === 'POST' && /^\/PAGE_/.test(c.path));

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: APP_ID, SOCIAL_META_APP_SECRET: 'test-social-app-secret', SOCIAL_IG_CONFIG_ID: '3830667340420169',
    APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => (String(url).includes('graph.facebook.com') ? fakeGraph(String(url), opts) : realFetch(url, opts));
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  ({ encrypt } = require('../src/utils/encryption'));
  ({ signState } = require('../src/routes/ads'));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (n) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG page ${n}`, email: `igp-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('a'); clientA = a.client.id; tokenA = a.token;
  const b = await register('b'); tokenB = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, b.client.id]]);
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('AC1: connect finds the linked Page without the app and subscribes it with leadgen, using that Page\'s token', async () => {
  meAccounts = [{ id: 'PAGE_OTHER', access_token: 'tok-other' }, { id: 'PAGE_A', access_token: 'tok-a', instagram_business_account: { id: IG } }];
  const res = await connect();
  assert.match(res.headers.get('location'), /instagram=connected/);
  const posts = pagePosts();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, '/PAGE_A/subscribed_apps');
  assert.equal(new URLSearchParams(posts[0].search).get('subscribed_fields'), 'leadgen');
  assert.equal(posts[0].token, 'tok-a');
  assert.deepEqual(await account(), { page_id: 'PAGE_A', page_check: 'subscribed' });
  const st = await (await api('/api/instagram/status', tokenA)).json();
  assert.equal(st.accounts[0].pageCheck, 'subscribed');
});

test('AC2: Page that already has the app is left alone (no POST that would replace its fields)', async () => {
  meAccounts = [{ id: 'PAGE_A', access_token: 'tok-a', instagram_business_account: { id: IG } }];
  installed.add('PAGE_A');
  await connect();
  assert.equal(pagePosts().length, 0);
  assert.deepEqual(await account(), { page_id: 'PAGE_A', page_check: 'subscribed' });
});

test('AC3: no linked Page: no_page, connect still succeeds, nothing posted', async () => {
  meAccounts = [{ id: 'PAGE_A', access_token: 'tok-a' }];
  const res = await connect();
  assert.match(res.headers.get('location'), /instagram=connected/);
  assert.equal(pagePosts().length, 0);
  assert.deepEqual(await account(), { page_id: null, page_check: 'no_page' });
  const st = await (await api('/api/instagram/status', tokenA)).json();
  assert.equal(st.accounts[0].pageCheck, 'no_page');
});

test('AC4: Meta refuses to subscribe the Page: failed, connect still succeeds', async () => {
  meAccounts = [{ id: 'PAGE_A', access_token: 'tok-a', instagram_business_account: { id: IG } }];
  pagePostFails = true;
  const res = await connect();
  assert.match(res.headers.get('location'), /instagram=connected/);
  assert.deepEqual(await account(), { page_id: 'PAGE_A', page_check: 'failed' });
});

test('AC5: Instagram token cannot list Pages: the client\'s Lead Ads Page token finds and subscribes the Page', async () => {
  meAccounts = null;
  pageIg.PAGE_LEAD = IG;
  await pool.query('insert into meta_lead_pages (client_id, page_id, page_name, access_token_encrypted, subscribed) values ($1, $2, $3, $4, true)',
    [clientA, 'PAGE_LEAD', 'TNPSC Mentors', encrypt('tok-lead')]);
  try {
    await connect();
    const posts = pagePosts();
    assert.equal(posts.length, 1);
    assert.equal(posts[0].path, '/PAGE_LEAD/subscribed_apps');
    assert.equal(posts[0].token, 'tok-lead');
    assert.deepEqual(await account(), { page_id: 'PAGE_LEAD', page_check: 'subscribed' });
  } finally {
    await pool.query("delete from meta_lead_pages where page_id = 'PAGE_LEAD'");
  }
});

test('AC6: Check again re-runs the Page check; another client gets 404', async () => {
  meAccounts = [{ id: 'PAGE_A', access_token: 'tok-a' }];
  await connect();
  assert.equal((await account()).page_check, 'no_page');
  meAccounts = [{ id: 'PAGE_A', access_token: 'tok-a', instagram_business_account: { id: IG } }]; // owner linked it on Facebook
  const r = await api(`/api/instagram/accounts/${IG}/resubscribe`, tokenA, { method: 'POST' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).pageCheck, 'subscribed');
  assert.deepEqual(await account(), { page_id: 'PAGE_A', page_check: 'subscribed' });
  assert.equal((await api(`/api/instagram/accounts/${IG}/resubscribe`, tokenB, { method: 'POST' })).status, 404);
});

test('AC7: disconnecting Lead Ads keeps the app on a Page an active Instagram account uses', async () => {
  pageIg.PAGE_LEAD = IG;
  meAccounts = null;
  await pool.query('insert into meta_lead_pages (client_id, page_id, page_name, access_token_encrypted, subscribed) values ($1, $2, $3, $4, true)',
    [clientA, 'PAGE_LEAD', 'TNPSC Mentors', encrypt('tok-lead')]);
  await connect();
  assert.equal((await account()).page_id, 'PAGE_LEAD');
  graphCalls = [];
  assert.equal((await api('/api/lead-ads/pages/PAGE_LEAD', tokenA, { method: 'DELETE' })).status, 204);
  assert.equal(graphCalls.filter((c) => c.method === 'DELETE').length, 0);
  assert.equal(await one("select 1 as x from meta_lead_pages where page_id = 'PAGE_LEAD'"), undefined);
});
