// Marketing consent through the Hub API for partner-managed accounts
// (build-docs/features/partner-marketing-consent.md). Test names carry the
// acceptance criterion. Disposable clients with no WABA: a send that passes
// the consent gate stops at waba_not_connected, which is how "allowed" shows.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const { ACCOUNT_CONSENT_STATEMENT, ACCOUNT_CONSENT_VERSION } = require('../src/utils/consentStatement');

const SUITE = '__test_suite__partner_consent_';
const TEMPLATE = `${SUITE}promo`.toLowerCase();
const PHONES = { unknown: '917700000001', optedOut: '917700000002' };
const CONFIRM = { confirmed: true, confirmed_by: 'Priya (owner)', statement_version: ACCOUNT_CONSENT_VERSION };
let server, base;
const c = {};

async function makeClient(label) {
  const reg = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}${label}`, email: `test-suite-pconsent-${label}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  const id = reg.client.id;
  await pool.query("update clients set status = 'active' where id = $1", [id]);
  await pool.query("insert into subscriptions (client_id, plan, status) values ($1, 'Zeedra', 'active')", [id]);
  const partner = await apiKeysRepo.create(pool, id, 'Zeedra');
  const plain = await apiKeysRepo.create(pool, id, 'n8n');
  await pool.query(
    "insert into partner_connections (partner_app_id, client_id, api_key_id, webhook_url) values ('zeedra', $1, $2, 'https://zeedra.test/hook')",
    [id, partner.record.id]);
  await pool.query(
    `insert into message_templates (client_id, name, category, language, body, status)
     values ($1, $2, 'Marketing', 'en_US', 'Our new offer is here for you today', 'approved')`, [id, TEMPLATE]);
  await pool.query("insert into contacts (client_id, name, phone, opt_in_status) values ($1, 'Out', $2, 'opted_out')", [id, PHONES.optedOut]);
  return { id, token: reg.token, key: partner.rawKey, keyId: partner.record.id, plainKey: plain.rawKey };
}

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  c.a = await makeClient('a');
  c.b = await makeClient('b');
});

after(async () => {
  const ids = Object.values(c).map((x) => x.id);
  await pool.query("delete from audit_log where split_part(target, ':', 1) = any($1::text[]) or actor_id::text = any($1::text[])", [ids]);
  await pool.query('delete from clients where id = any($1)', [ids]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

async function call(method, path, key, body) {
  const res = await fetch(`${base}${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}
const put = (key, body) => call('PUT', '/api/v1/account/marketing-consent', key, body);
const state = async (key) => (await call('GET', '/api/v1/account', key)).data.marketing_consent;
const send = async (key, to) => (await call('POST', '/api/v1/messages', key, { to, type: 'template', template: TEMPLATE })).data.error?.code;
const rows = async (id) => (await pool.query('select * from marketing_consent_attestations where client_id = $1 order by created_at', [id])).rows;

test('AC4 an ordinary API key is refused and nothing is written', async () => {
  const res = await put(c.a.plainKey, CONFIRM);
  assert.equal(res.status, 403);
  assert.equal(res.data.error.code, 'partner_key_required');
  assert.equal((await rows(c.a.id)).length, 0);
});

test('AC4 a revoked partner connection is refused', async () => {
  await pool.query('update partner_connections set revoked_at = now() where client_id = $1', [c.a.id]);
  assert.equal((await put(c.a.key, CONFIRM)).status, 403);
  await pool.query('update partner_connections set revoked_at = null where client_id = $1', [c.a.id]);
});

test('AC5 confirming without the current statement_version is refused, nothing written', async () => {
  const missing = await put(c.a.key, { confirmed: true, confirmed_by: 'Priya' });
  assert.equal(missing.status, 400);
  const old = await put(c.a.key, { ...CONFIRM, statement_version: 'v0' });
  assert.equal(old.status, 409);
  assert.equal(old.data.error.code, 'statement_outdated');
  assert.equal((await rows(c.a.id)).length, 0);
});

test('AC6 bad bodies are 400', async () => {
  for (const body of [{}, { ...CONFIRM, confirmed_by: undefined }, { ...CONFIRM, confirmed_by: '   ' }, { ...CONFIRM, confirmed_by: 'x'.repeat(201) },
    { ...CONFIRM, confirmed: 'true' }, { ...CONFIRM, extra: 1 }, { confirmed: false }]) {
    assert.equal((await put(c.a.key, body)).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await rows(c.a.id)).length, 0);
});

test('AC8 the account shows not confirmed, with the exact wording; withdrawing then is a no-op', async () => {
  const expected = { confirmed: false, confirmed_at: null, statement: { version: ACCOUNT_CONSENT_VERSION, text: ACCOUNT_CONSENT_STATEMENT } };
  assert.deepEqual(await state(c.a.key), expected);
  const res = await put(c.a.key, { confirmed: false, confirmed_by: 'Priya' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.marketing_consent, expected);
  assert.equal((await rows(c.a.id)).length, 0);
});

test('AC1 AC3 AC7 AC8 confirming lets unknown contacts through, never opted-out ones, and is recorded verbatim', async () => {
  assert.equal(await send(c.a.key, PHONES.unknown), 'consent_required');
  const res = await put(c.a.key, { ...CONFIRM, confirmed_by: '  Priya (owner) ' });
  assert.equal(res.status, 200);
  assert.equal(res.data.marketing_consent.confirmed, true);
  assert.ok(res.data.marketing_consent.confirmed_at);
  assert.deepEqual(await state(c.a.key), res.data.marketing_consent);
  assert.equal(await send(c.a.key, PHONES.unknown), 'waba_not_connected');
  assert.equal(await send(c.a.key, PHONES.optedOut), 'contact_opted_out');

  const [row] = await rows(c.a.id);
  assert.equal(row.event, 'attested');
  assert.equal(row.actor_type, 'partner');
  assert.equal(row.actor_name, 'Priya (owner)');
  assert.equal(row.api_key_id, c.a.keyId);
  assert.equal(row.statement_version, ACCOUNT_CONSENT_VERSION);
  assert.equal(row.statement_text, ACCOUNT_CONSENT_STATEMENT);
  const audit = await pool.query("select action from audit_log where target like $1 || ':%' and action = 'marketing_consent_attested'", [c.a.id]);
  assert.equal(audit.rowCount, 1);
});

test('AC8 the account reports consent when WhatsApp is connected too', async () => {
  const { rows: [w] } = await pool.query("insert into wabas (client_id, status) values ($1, 'connected') returning id", [c.a.id]);
  const res = await call('GET', '/api/v1/account', c.a.key);
  await pool.query('delete from wabas where id = $1', [w.id]);
  assert.equal(res.data.connected, true);
  assert.equal(res.data.marketing_consent.confirmed, true);
});

test('AC9 confirming again adds no row and keeps the first time', async () => {
  const before = await state(c.a.key);
  assert.equal((await put(c.a.key, CONFIRM)).status, 200);
  assert.deepEqual(await state(c.a.key), before);
  assert.equal((await rows(c.a.id)).length, 1);
});

test('the Settings route shows a partner confirmation as the partner\'s, with the reported name', async () => {
  const { data } = await call('GET', '/api/marketing-consent', c.a.token);
  assert.equal(data.current.actor_type, 'partner');
  assert.equal(data.current.actor_name, 'Priya (owner)');
});

test('AC10 one account\'s confirmation does not affect another', async () => {
  assert.equal((await state(c.b.key)).confirmed, false);
  assert.equal(await send(c.b.key, PHONES.unknown), 'consent_required');
});

test('AC2 AC3 withdrawing blocks unknown contacts again; opted-out ones stay blocked', async () => {
  const res = await put(c.a.key, { confirmed: false, confirmed_by: 'Priya' });
  assert.equal(res.status, 200);
  assert.equal(res.data.marketing_consent.confirmed, false);
  assert.equal(res.data.marketing_consent.confirmed_at, null);
  assert.equal(await send(c.a.key, PHONES.unknown), 'consent_required');
  assert.equal(await send(c.a.key, PHONES.optedOut), 'contact_opted_out');
  assert.deepEqual((await rows(c.a.id)).map((r) => r.event), ['attested', 'withdrawn']);
});

test('AC11 the Allow screen says the partner can confirm marketing consent', () => {
  const js = require('fs').readFileSync(require('path').join(__dirname, '../../marketing/signup.js'), 'utf8');
  assert.match(js, /<ul class="partner-scopes">[\s\S]*?marketing consent[\s\S]*?<\/ul>/);
});
