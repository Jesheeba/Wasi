// Idempotency-Key on POST /api/v1/messages (build-docs/features/hub-api-idempotency.md).
// Test names carry the acceptance criterion. Real app and local DB; Meta's
// send endpoint is faked and counted.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const contactsRepo = require('../src/repositories/contactsRepo');
const chatsRepo = require('../src/repositories/chatsRepo');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const idempotencyKeysRepo = require('../src/repositories/idempotencyKeysRepo');
const { encrypt } = require('../src/utils/encryption');

const SUITE = '__test_suite__idempotency_';
const PHONE = '919000000077';
let server, baseUrl, clientId, apiKey, apiKeyId, otherKey, realFetch, metaSends = 0, metaFails = false;

before(async () => {
  realFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith('https://graph.facebook.com/') && u.endsWith('/messages')) {
      metaSends += 1;
      if (metaFails) return new Response(JSON.stringify({ error: { message: 'Invalid parameter', code: 100 } }), { status: 400, headers: { 'content-type': 'application/json' } });
      return Response.json({ messages: [{ id: `wamid.${SUITE}${metaSends}_${Date.now()}` }] });
    }
    return realFetch(url, options);
  };
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  const reg = await realFetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}client`, email: `test-suite-idempotency-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  clientId = reg.client.id;
  await wabasRepo.upsertForClient(clientId, {
    waba_id: `${SUITE}waba_${Date.now()}`, phone_number_id: `${SUITE}pn`, status: 'connected',
    access_token_encrypted: encrypt('fake-meta-token'),
  });
  const created = await apiKeysRepo.create(pool, clientId, `${SUITE}key`);
  apiKey = created.rawKey; apiKeyId = created.record.id;
  otherKey = (await apiKeysRepo.create(pool, clientId, `${SUITE}key2`)).rawKey;
  // An inbound message opens the 24-hour window, so plain text can be sent.
  const contact = await contactsRepo.upsertByPhone(pool, clientId, { phone: PHONE, name: 'Idem Test' });
  const chat = await chatsRepo.findOrCreateByContact(pool, clientId, contact);
  await chatsRepo.insertInbound(pool, clientId, chat.id, { metaMessageId: `wamid.${SUITE}in_${Date.now()}`, body: 'hi' });
});

after(async () => {
  global.fetch = realFetch;
  await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

const send = (body, key, apiKeyToUse = apiKey) => realFetch(`${baseUrl}/api/v1/messages`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKeyToUse}`, ...(key ? { 'Idempotency-Key': key } : {}) },
  body: JSON.stringify(body),
});
const text = (b) => ({ to: PHONE, type: 'text', body: b });
const outCount = async () => Number((await pool.query("select count(*) from messages where client_id = $1 and direction = 'out'", [clientId])).rows[0].count);

test('AC1 same key and body twice: one send, the same answer, the second marked replayed', async () => {
  const before = metaSends; const rows = await outCount();
  const first = await send(text('order 1 shipped'), 'k-same-1');
  assert.equal(first.status, 201);
  const a = await first.json();
  const second = await send(text('order 1 shipped'), 'k-same-1');
  assert.equal(second.status, 201);
  assert.equal(second.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(await second.json(), a);
  assert.equal(metaSends - before, 1, 'Meta called once');
  assert.equal(await outCount() - rows, 1, 'one message row');
});

test('AC2 same key with a different body: 422 idempotency_key_reused, nothing sent', async () => {
  await send(text('first body'), 'k-reuse');
  const before = metaSends;
  const res = await send(text('another body'), 'k-reuse');
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.code, 'idempotency_key_reused');
  assert.equal(metaSends, before);
});

test('AC3 a key still in flight: 409 idempotency_key_in_progress', async () => {
  const body = text('in flight');
  const hash = require('crypto').createHash('sha256').update(JSON.stringify(body)).digest('hex');
  assert.equal(await idempotencyKeysRepo.claim(apiKeyId, 'k-flight', hash), true);
  const before = metaSends;
  const res = await send(body, 'k-flight');
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'idempotency_key_in_progress');
  assert.equal(metaSends, before);
});

test('AC4 a 4xx answer is replayed; a 5xx frees the key for a real retry', async () => {
  const bad = { to: '12', type: 'text', body: 'x' };
  const r1 = await send(bad, 'k-4xx');
  assert.equal(r1.status, 400);
  const r2 = await send(bad, 'k-4xx');
  assert.equal(r2.status, 400);
  assert.equal(r2.headers.get('idempotent-replayed'), 'true');

  metaFails = true;
  try {
    const before = metaSends;
    const f1 = await send(text('meta refuses'), 'k-5xx');
    assert.equal(f1.status, 502);
    const f2 = await send(text('meta refuses'), 'k-5xx');
    assert.equal(f2.status, 502);
    assert.equal(f2.headers.get('idempotent-replayed'), null, 'not a replay: it ran again');
    assert.equal(metaSends - before, 2);
  } finally {
    metaFails = false;
  }
});

test('AC5 another API key with the same key text sends normally', async () => {
  await send(text('key A'), 'k-shared');
  const before = metaSends;
  const res = await send(text('key B'), 'k-shared', otherKey);
  assert.equal(res.status, 201);
  assert.equal(metaSends - before, 1);
});

test('AC6 no header: unchanged; a bad header: 400 invalid_idempotency_key', async () => {
  const before = metaSends;
  assert.equal((await send(text('no key'))).status, 201);
  assert.equal((await send(text('no key'))).status, 201);
  assert.equal(metaSends - before, 2);
  for (const key of ['x'.repeat(256), 'has space']) {
    const res = await send(text('bad key'), key);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_idempotency_key');
  }
});

test('AC7 an expired key (over 24 hours) can be used again', async () => {
  await send(text('old'), 'k-old');
  await pool.query("update api_idempotency_keys set created_at = now() - interval '25 hours' where api_key_id = $1 and idem_key = 'k-old'", [apiKeyId]);
  const before = metaSends;
  const res = await send(text('new use of old key'), 'k-old');
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('idempotent-replayed'), null);
  assert.equal(metaSends - before, 1);
  await idempotencyKeysRepo.purgeOld();
});

test('AC8 two identical requests at the same moment send once', async () => {
  const before = metaSends;
  const results = await Promise.all([1, 2, 3].map(() => send(text('burst'), 'k-burst')));
  const statuses = results.map((r) => r.status).sort();
  assert.equal(statuses.filter((s) => s === 201).length >= 1, true);
  assert.ok(statuses.every((s) => s === 201 || s === 409), String(statuses));
  assert.equal(metaSends - before, 1);
});
