// PUT / DELETE /api/v1/templates/:id (build-docs/features/hub-api-template-edit-delete.md).
// Only graph.facebook.com is faked. Runs against TEST_DATABASE_URL (a local
// database), never the shared production one.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const messageTemplatesRepo = require('../src/repositories/messageTemplatesRepo');
const { encrypt } = require('../src/utils/encryption');

const SUITE_PREFIX = '__test_suite__tpleditdel_';
const WABA_ID = 'test_suite_tpleditdel_waba';
const PHONE_ID = 'test_suite_tpleditdel_phone';
const BODY = 'Hi {{customer_name}}, your order has shipped and will reach you soon. Thank you.';

let server;
let baseUrl;
let clientId;
let otherClientId;
let apiKey;
let graphCalls = [];
let graphReply = () => ({ success: true });
let restoreFetch;

function installFakeGraph() {
  const realFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, options);
    graphCalls.push({ url: u, method: options.method || 'GET', body: options.body });
    const reply = graphReply(u, options);
    const status = reply.__status || 200;
    return { ok: status < 400, status, json: async () => reply, text: async () => JSON.stringify(reply) };
  };
  return () => { global.fetch = realFetch; };
}

async function register(tag) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE_PREFIX}${tag}`, email: `test-suite-tpleditdel-${tag}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  assert.ok(res.client?.id, 'registration must succeed');
  return res.client.id;
}

let seq = 0;
async function seedTemplate(owner = clientId, extra = {}) {
  seq += 1;
  const t = await messageTemplatesRepo.create(pool, {
    client_id: owner, name: `tpleditdel_${Date.now()}_${seq}`, category: 'Utility', language: 'en_US',
    body: BODY, bodyParamExamples: { customer_name: 'Priya' }, status: 'approved', meta_template_id: `META_${seq}`,
  });
  if (extra.orphaned) await pool.query('update message_templates set orphaned_at = now() where id = $1', [t.id]);
  return t;
}

const api = (method, id, body) => fetch(`${baseUrl}/api/v1/templates/${id}`, {
  method,
  headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
});

before(async () => {
  const app = createApp();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://localhost:${server.address().port}`;
  clientId = await register('a');
  otherClientId = await register('b');
  await wabasRepo.upsertForClient(clientId, {
    waba_id: WABA_ID, phone_number_id: PHONE_ID, status: 'connected',
    access_token_encrypted: encrypt('fake-token-never-sent-to-meta'),
  });
  apiKey = (await apiKeysRepo.create(pool, clientId, `${SUITE_PREFIX}key`)).rawKey;
  restoreFetch = installFakeGraph();
});

beforeEach(() => { graphCalls = []; graphReply = () => ({ success: true }); });

after(async () => {
  restoreFetch();
  for (const id of [clientId, otherClientId].filter(Boolean)) {
    await pool.query('delete from audit_log where actor_id = $1 or target like $2', [id, `${id}%`]);
    await pool.query('delete from clients where id = $1', [id]);
  }
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('AC1: PUT edits the body on Meta and locally, status back to pending', async () => {
  const t = await seedTemplate();
  const newBody = 'Hi {{customer_name}}, your parcel is on its way and should arrive within two days.';
  const res = await api('PUT', t.id, { body: newBody, bodyParamExamples: { customer_name: 'Priya' }, footer: 'Team Wasi' });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.body, newBody);
  assert.equal(body.footer_text, 'Team Wasi');
  assert.equal(body.status, 'pending');
  assert.equal(body.name, t.name, 'name cannot change');
  const edit = graphCalls.find((c) => c.url.includes(`/${t.meta_template_id}`) && c.method === 'POST');
  assert.ok(edit, 'Meta edit endpoint must be called');
  assert.match(String(edit.body), /parcel is on its way/);
});

test('AC2: PUT with a body ending in a variable or a missing sample is 400 before any Meta call', async () => {
  const t = await seedTemplate();
  let res = await api('PUT', t.id, { body: 'Your order has shipped, thank you {{customer_name}}', bodyParamExamples: { customer_name: 'Priya' } });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'invalid_template_body');
  res = await api('PUT', t.id, { body: 'Hi {{customer_name}}, your order has shipped and is on the way to you.' });
  assert.equal(res.status, 400);
  assert.equal(graphCalls.length, 0);
  const { rows } = await pool.query('select body, status from message_templates where id = $1', [t.id]);
  assert.deepEqual(rows[0], { body: BODY, status: 'approved' });
});

test('AC3: PUT with a media header and no file is 400 header_media_required', async () => {
  const t = await seedTemplate();
  const res = await api('PUT', t.id, { body: BODY, bodyParamExamples: { customer_name: 'Priya' }, header: { type: 'IMAGE' } });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'header_media_required');
  assert.equal(graphCalls.length, 0);
});

test('AC4: PUT and DELETE on another client\'s template are 404', async () => {
  const foreign = await seedTemplate(otherClientId);
  assert.equal((await api('PUT', foreign.id, { body: BODY, bodyParamExamples: { customer_name: 'Priya' } })).status, 404);
  assert.equal((await api('DELETE', foreign.id)).status, 404);
  assert.equal(graphCalls.length, 0);
  const { rowCount } = await pool.query('select 1 from message_templates where id = $1', [foreign.id]);
  assert.equal(rowCount, 1);
});

test('AC5: DELETE removes it on Meta (name + hsm_id) and then locally', async () => {
  const t = await seedTemplate();
  const res = await api('DELETE', t.id);
  assert.equal(res.status, 204);
  const del = graphCalls.find((c) => c.method === 'DELETE');
  assert.ok(del, 'Meta delete must be called');
  assert.match(del.url, new RegExp(`name=${t.name}`));
  assert.match(del.url, new RegExp(`hsm_id=${t.meta_template_id}`));
  const { rowCount } = await pool.query('select 1 from message_templates where id = $1', [t.id]);
  assert.equal(rowCount, 0);
});

test('AC6: DELETE keeps the row when Meta refuses, deletes it when Meta says it is already gone', async () => {
  const kept = await seedTemplate();
  graphReply = () => ({ __status: 400, error: { message: 'Permission denied' } });
  let res = await api('DELETE', kept.id);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error.code, 'meta_template_delete_failed');
  assert.equal((await pool.query('select 1 from message_templates where id = $1', [kept.id])).rowCount, 1);

  const gone = await seedTemplate();
  graphReply = () => ({ __status: 400, error: { message: 'Template does not exist' } });
  res = await api('DELETE', gone.id);
  assert.equal(res.status, 204);
  assert.equal((await pool.query('select 1 from message_templates where id = $1', [gone.id])).rowCount, 0);
});

test('orphaned template: edit 409, delete removes only the local row', async () => {
  const t = await seedTemplate(clientId, { orphaned: true });
  const res = await api('PUT', t.id, { body: BODY, bodyParamExamples: { customer_name: 'Priya' } });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'template_not_on_meta');
  assert.equal((await api('DELETE', t.id)).status, 204);
  assert.equal(graphCalls.length, 0);
});

test('WhatsApp disconnected: 409 and nothing changes', async () => {
  const t = await seedTemplate();
  await pool.query(`update wabas set status = 'disconnected' where client_id = $1`, [clientId]);
  try {
    const res = await api('DELETE', t.id);
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error.code, 'whatsapp_not_connected');
    assert.equal((await pool.query('select 1 from message_templates where id = $1', [t.id])).rowCount, 1);
  } finally {
    await pool.query(`update wabas set status = 'connected' where client_id = $1`, [clientId]);
  }
});
