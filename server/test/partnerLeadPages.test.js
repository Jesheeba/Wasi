// partner-lead-pages (build-docs/features/partner-lead-pages.md). Real embedded
// Postgres; Meta faked by stubbing fetch for graph.facebook.com only.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let leadAds;
let clientA; let keyA; let keyB;
let graphError = null; // the error body Meta answers with
let gate = null; // holds Meta's answer while set
const forwards = async () => Number((await pool.query('select count(*) from webhook_deliveries')).rows[0].count);
const LEADS = Array.from({ length: 30 }, (_, i) => ({
  id: `PL${i}`, created_time: '2026-11-10T10:00:00+0000', platform: 'fb',
  field_data: [{ name: 'full_name', values: [`Past ${i}`] }, { name: 'phone_number', values: [`9198765400${String(i).padStart(2, '0')}`] }],
}));

const v1 = (path, key, opts = {}) => realFetch(`${base}/api/v1${path}`, { ...opts, headers: { Authorization: `Bearer ${key}` } });
const start = (page, key) => v1(`/pages/${page}/import-leads`, key, { method: 'POST' });
const pagesOf = async (key) => (await (await v1('/pages', key)).json()).pages;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1', SOCIAL_META_APP_SECRET: 's', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, opts);
    if (gate) await gate;
    const p = new URL(u).pathname.replace(/^\/v[\d.]+/, '');
    if (graphError) return { ok: false, status: 400, json: async () => ({ error: graphError }) };
    const data = p === '/PAGE1/leadgen_forms' ? [{ id: 'FORM1', name: 'Solar enquiry' }] : p === '/FORM1/leads' ? LEADS : [];
    return { ok: true, status: 200, json: async () => ({ data }) };
  };
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  leadAds = require('../src/services/leadAdsService');
  const { encrypt } = require('../src/utils/encryption');
  const apiKeysRepo = require('../src/repositories/apiKeysRepo');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (n) => (await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `Pages ${n}`, email: `pages-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json()).client.id;
  clientA = await register('a');
  const clientB = await register('b');
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, clientB]]);
  await pool.query("insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted) values ($1, 'w_pages', 'p_pages', 'connected', 'x')", [clientA]);
  await pool.query("insert into client_webhooks (client_id, callback_url, secret, events) values ($1, 'https://hooks.test/l', 's', $2)", [clientA, ['lead.received']]);
  await pool.query("insert into meta_lead_pages (client_id, page_id, page_name, access_token_encrypted, subscribed) values ($1, 'PAGE1', 'KL Solar', $2, true)", [clientA, encrypt('secret-page-token')]);
  keyA = (await apiKeysRepo.create(pool, clientA, 'crm')).rawKey;
  keyB = (await apiKeysRepo.create(pool, clientB, 'crm')).rawKey;
});
beforeEach(() => { graphError = null; gate = null; });
after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('AC1: lists the key\'s own Pages with name and state; never the token', async () => {
  const res = await v1('/pages', keyA);
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.doesNotMatch(raw, /token|secret/i);
  const [page, ...rest] = JSON.parse(raw).pages;
  assert.equal(rest.length, 0);
  assert.deepEqual({ ...page, connected_at: null }, { page_id: 'PAGE1', name: 'KL Solar', enabled: true, subscribed: true, last_error: null, connected_at: null, import: null });
});

test('AC2: another account sees no Pages and cannot import one (404); no key answers 401', async () => {
  assert.deepEqual(await pagesOf(keyB), []);
  const res = await start('PAGE1', keyB);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error.code, 'page_not_found');
  assert.equal((await realFetch(`${base}/api/v1/pages`)).status, 401);
  assert.equal((await pagesOf(keyA))[0].import, null);
});

test('AC3+AC4: import answers 202 at once, a second start is 409, then the leads are readable and none is forwarded', async () => {
  const before0 = await forwards();
  let release; gate = new Promise((r) => { release = r; });
  const [one, two] = await Promise.all([start('PAGE1', keyA), start('PAGE1', keyA)]);
  assert.deepEqual([one.status, two.status].sort(), [202, 409]);
  assert.equal((await pagesOf(keyA))[0].import.status, 'running');
  release(); gate = null;
  await leadAds.lastImport;
  const { import: done } = (await pagesOf(keyA))[0];
  assert.deepEqual({ ...done, updated_at: null }, { status: 'done', imported: 30, skipped: 0, error: null, updated_at: null });
  const { leads } = await (await v1('/leads', keyA)).json();
  assert.equal(leads.length, 30);
  assert.equal(leads[0].page_id, 'PAGE1');
  assert.equal(await forwards(), before0);
});

test('AC3: a second import adds nothing', async () => {
  assert.equal((await start('PAGE1', keyA)).status, 202);
  await leadAds.lastImport;
  const { import: done } = (await pagesOf(keyA))[0];
  assert.deepEqual([done.status, done.imported, done.skipped], ['done', 0, 30]);
});

test('AC5: a Meta failure is reported with its reason; an expired token also marks the Page for reconnecting', async () => {
  graphError = { message: 'Missing permission', code: 200 };
  await start('PAGE1', keyA); await leadAds.lastImport;
  let [page] = await pagesOf(keyA);
  assert.deepEqual([page.import.status, page.import.error, page.subscribed], ['failed', 'Missing permission', true]);
  graphError = { message: 'Session has expired', code: 190 };
  await start('PAGE1', keyA); await leadAds.lastImport;
  [page] = await pagesOf(keyA);
  assert.deepEqual([page.import.status, page.subscribed, page.last_error], ['failed', false, 'Session has expired']);
});

test('AC6: a run whose server restarted reads as failed and can be started again', async () => {
  await pool.query("update meta_lead_pages set import_status = 'running', import_updated_at = now() - interval '16 minutes' where page_id = 'PAGE1'");
  assert.equal((await pagesOf(keyA))[0].import.status, 'failed');
  assert.equal((await start('PAGE1', keyA)).status, 202);
  await leadAds.lastImport;
  assert.equal((await pagesOf(keyA))[0].import.status, 'done');
});
