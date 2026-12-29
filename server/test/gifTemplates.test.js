// GIF header templates (build-docs/features/gif-templates.md). Names carry the
// acceptance-criterion number. Only graph.facebook.com is faked. Local
// database only; disposable __test_suite__ client deleted in after().
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const messageTemplatesRepo = require('../src/repositories/messageTemplatesRepo');
const templateMediaCacheRepo = require('../src/repositories/templateMediaCacheRepo');
const messageRetryRunner = require('../src/services/messageRetryRunner');
const { validateFlow } = require('../src/services/flowValidation');
const { encrypt } = require('../src/utils/encryption');

const PREFIX = '__test_suite__gif_';
const WABA_ID = `test_suite_gif_waba_${Date.now()}`;
const PHONE_ID = `test_suite_gif_phone_${Date.now()}`;
const MP4 = Buffer.from('000000186674797069736f6d', 'hex');
const BODY = 'See our new offers for this week and reply to this message to know more about them.';
const GIF = 'gif_promo';

let server, baseUrl, clientId, token, apiKey, savedAppId, restoreFetch;
let calls = [];
let sendStatus = 200;
let n = 0;

before(async () => {
  savedAppId = process.env.META_APP_ID;
  process.env.META_APP_ID = 'test-app';
  const realFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, options);
    const json = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    calls.push({ url: u, method: options.method || 'GET', body: json });
    const reply = (status, j) => ({ ok: status < 400, status, json: async () => j, text: async () => JSON.stringify(j) });
    if (u.includes('/uploads')) return reply(200, { id: 'upload:FAKE' });
    if (u.includes('upload:FAKE')) return reply(200, { h: 'FAKE_HANDLE' });
    if (u.endsWith(`${PHONE_ID}/media`)) return reply(200, { id: 'FAKE_MEDIA_ID' });
    if (u.includes(`${WABA_ID}/message_templates`)) return reply(200, { id: `meta_${++n}`, status: 'PENDING', category: 'MARKETING' });
    if (/\/(messages|marketing_messages)$/.test(u)) {
      return sendStatus === 200 ? reply(200, { messages: [{ id: `wamid.${PREFIX}${++n}_${Date.now()}` }] }) : reply(sendStatus, {});
    }
    return reply(200, { success: true });
  };
  restoreFetch = () => { global.fetch = realFetch; };

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${PREFIX}client`, email: `test-suite-gif-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  clientId = reg.client.id;
  token = reg.token;
  await pool.query("update clients set status = 'active', email_verified = true where id = $1", [clientId]);
  await wabasRepo.upsertForClient(clientId, { waba_id: WABA_ID, phone_number_id: PHONE_ID, status: 'connected', access_token_encrypted: encrypt('fake-token') });
  apiKey = (await apiKeysRepo.create(pool, clientId, `${PREFIX}key`)).rawKey;
  for (const [name, type] of [[GIF, 'GIF'], ['video_promo', 'VIDEO']]) {
    const t = await messageTemplatesRepo.create(pool, { client_id: clientId, name, category: 'Marketing', language: 'en_US', status: 'approved', body: BODY, header: { type }, meta_template_id: `meta_${name}` });
    await templateMediaCacheRepo.upsert(pool, clientId, t.id, { mediaId: 'CACHED_MEDIA', filename: null });
  }
  await pool.query('update message_templates set approved_at = now() where client_id = $1', [clientId]);
});

beforeEach(async () => { calls = []; sendStatus = 200; await setSwitch(true); });

after(async () => {
  restoreFetch();
  if (savedAppId === undefined) delete process.env.META_APP_ID; else process.env.META_APP_ID = savedAppId;
  if (clientId) {
    await pool.query('delete from audit_log where actor_id = $1 or target like $2', [clientId, `${clientId}%`]);
    await pool.query('delete from clients where id = $1', [clientId]);
  }
  await new Promise((r) => server.close(r));
  await pool.end();
});

const setSwitch = (on) => pool.query('update wabas set mm_api_enabled = $1 where client_id = $2', [on, clientId]);
const template = (name) => messageTemplatesRepo.findByNameAndClient(pool, clientId, name);

// CRM (headerFile) or Hub API (file), create or edit.
async function submit({ hub = false, method = 'POST', id = '', category = 'Marketing', name = `gif_${Date.now()}_${++n}`, file = MP4, type = 'video/mp4', header = 'GIF' } = {}) {
  const form = new FormData();
  form.append('data', JSON.stringify({ ...(method === 'POST' ? { name, category, language: 'en_US' } : {}), body: BODY, header: { type: header } }));
  form.append(hub ? 'file' : 'headerFile', new Blob([file], { type }), 'clip.mp4');
  const res = await fetch(`${baseUrl}${hub ? '/api/v1/templates' : '/api/templates'}${id && `/${id}`}`, {
    method, headers: { Authorization: `Bearer ${hub ? apiKey : token}` }, body: form,
  });
  return { status: res.status, body: await res.json() };
}
async function send(name) {
  const res = await fetch(`${baseUrl}/api/v1/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: `9190001${String(++n).padStart(5, '0')}`, type: 'template', template: name, optIn: { method: 'website_form' } }),
  });
  return { status: res.status, body: await res.json() };
}
const outbound = async () => (await pool.query("select * from messages where client_id = $1 and direction = 'out' order by sent_at desc", [clientId])).rows;
const sends = () => calls.filter((c) => /\/(messages|marketing_messages)$/.test(c.url));

for (const hub of [false, true]) {
  const where = hub ? 'Hub API' : 'CRM';
  test(`AC1/AC10 ${where}: a GIF template is submitted with format GIF and its handle, on the tested Graph version`, async () => {
    const res = await submit({ hub });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.header_type, 'GIF');
    const create = calls.find((c) => c.url.includes('/message_templates'));
    assert.match(create.url, /\/v24\.0\//);
    assert.deepEqual(create.body.components[0], { type: 'HEADER', format: 'GIF', example: { header_handle: ['FAKE_HANDLE'] } });
    const cached = await templateMediaCacheRepo.findByTemplateId(pool, clientId, res.body.id);
    assert.equal(cached.media_id, 'FAKE_MEDIA_ID', 'the same file is ready to send');
  });

  test(`AC2 ${where}: a .gif file, a file over 3.5MB and a Utility template are refused before Meta`, async () => {
    const text = (r) => JSON.stringify(r.body);
    const wrongType = await submit({ hub, type: 'image/gif' });
    assert.equal(wrongType.status, 400);
    assert.match(text(wrongType), /video\/mp4/);
    const big = await submit({ hub, file: Buffer.alloc(3_500_001) });
    assert.equal(big.status, 400);
    assert.match(text(big), /limited to 3\.5MB/);
    const utility = await submit({ hub, category: 'Utility' });
    assert.equal(utility.status, hub ? 409 : 400);
    assert.match(text(utility), /gif_not_available/);
    assert.match(text(utility), /only on Marketing templates/);
    assert.equal(calls.length, 0);
  });

  test(`AC3 ${where}: with Marketing Messages off, create and edit are refused before Meta`, async () => {
    await setSwitch(false);
    const id = (await template(GIF)).id;
    for (const res of [await submit({ hub }), await submit({ hub, method: 'PUT', id })]) {
      assert.equal(res.status, hub ? 409 : 400);
      assert.match(JSON.stringify(res.body), /gif_not_available/);
      assert.match(JSON.stringify(res.body), /not switched on/);
    }
    assert.equal(calls.length, 0);
  });

  test(`AC10 ${where}: a GIF template can be edited with its file again`, async () => {
    const created = await submit({ hub });
    calls = [];
    const res = await submit({ hub, method: 'PUT', id: created.body.id });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const edit = calls.find((c) => c.body?.components);
    assert.match(edit.url, /\/v24\.0\//);
    assert.equal(edit.body.components[0].format, 'GIF');
  });
}

test('AC4 a GIF template goes to /marketing_messages as STRICT with a gif parameter', async () => {
  const res = await send(GIF);
  assert.ok(res.status < 300, JSON.stringify(res.body));
  const [call] = sends();
  assert.match(call.url, new RegExp(`/v24\\.0/${PHONE_ID}/marketing_messages$`));
  assert.equal(call.body.product_policy, 'STRICT');
  assert.deepEqual(call.body.template.components, [{ type: 'header', parameters: [{ type: 'gif', gif: { id: 'CACHED_MEDIA' } }] }]);
});

test('AC5 switch off, or Meta moved it to Utility: refused, no message row, no Meta call', async () => {
  const before = (await outbound()).length;
  await setSwitch(false);
  let res = await send(GIF);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'gif_not_available');
  await setSwitch(true);
  await pool.query("update message_templates set category = 'Utility' where client_id = $1 and name = $2", [clientId, GIF]);
  try {
    res = await send(GIF);
    assert.equal(res.body.error.code, 'gif_not_available');
  } finally {
    await pool.query("update message_templates set category = 'Marketing' where client_id = $1 and name = $2", [clientId, GIF]);
  }
  assert.equal((await outbound()).length, before);
  assert.equal(sends().length, 0);
});

test('AC6 a campaign and a flow are stopped up front, not once per contact', async () => {
  await setSwitch(false);
  const tag = await pool.query("insert into tags (client_id, name) values ($1, 'gif') returning id", [clientId]);
  const post = () => fetch(`${baseUrl}/api/broadcasts`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'GIF campaign', templateName: GIF, tag_id: tag.rows[0].id }),
  });
  const res = await post();
  const body = await res.json();
  assert.deepEqual([res.status, body.code], [400, 'gif_not_available'], JSON.stringify(body));
  assert.equal((await pool.query('select 1 from broadcasts where client_id = $1', [clientId])).rowCount, 0);

  const nodes = [{ id: 'n1', type: 'send_template', config: { templateName: GIF } }];
  assert.deepEqual((await validateFlow(pool, clientId, nodes, [])).map((i) => i.code), ['gif_not_available']);
  await setSwitch(true);
  assert.deepEqual(await validateFlow(pool, clientId, nodes, []), []);
});

test('AC7 a video template sends exactly as before, switch on and off', async () => {
  await send('video_promo');
  assert.equal(sends()[0].body.product_policy, 'CLOUD_API_FALLBACK');
  assert.deepEqual(sends()[0].body.template.components, [{ type: 'header', parameters: [{ type: 'video', video: { id: 'CACHED_MEDIA' } }] }]);
  calls = [];
  await setSwitch(false);
  await send('video_promo');
  assert.match(sends()[0].url, /\/messages$/);
  assert.deepEqual(Object.keys(sends()[0].body).sort(), ['messaging_product', 'template', 'to', 'type']);
  calls = [];
  const res = await submit({ header: 'VIDEO' });
  assert.equal(res.status, 201);
  assert.doesNotMatch(calls.find((c) => c.url.includes('/message_templates')).url, /\/v24\.0\//);
});

test('AC8 a send Meta could not take is queued and retried still as STRICT', async () => {
  sendStatus = 503;
  assert.equal((await send(GIF)).status, 202);
  const { rows: [row] } = await pool.query("select * from messages where client_id = $1 and send_request is not null", [clientId]);
  sendStatus = 200;
  calls = [];
  await messageRetryRunner.processRow(row);
  assert.equal(sends().length, 1);
  assert.equal(sends()[0].body.product_policy, 'STRICT');
  assert.match(sends()[0].url, /marketing_messages$/);
});
