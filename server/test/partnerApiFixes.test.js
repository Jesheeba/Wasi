// Hub API fixes for partner apps (build-docs/features/partner-api-fixes.md):
// #2 wasi_message_id in message.status, #3 partner revoke, #4 customer media
// download. Meta is faked (signed webhook in, graph.facebook.com stubbed);
// forwards go to a local HTTP target. Local DB only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const contactsRepo = require('../src/repositories/contactsRepo');
const chatsRepo = require('../src/repositories/chatsRepo');
const apiKeysRepo = require('../src/repositories/apiKeysRepo');
const { encrypt } = require('../src/utils/encryption');
const clientWebhooksRepo = require('../src/repositories/clientWebhooksRepo');

const SUITE = '__test_suite__partnerapifixes_';
const WABA_ID = `${SUITE}waba_${Date.now()}`;
let server, baseUrl, target, clientId, apiKey, savedApp, realFetch;
const PARTNER_SECRET = `${SUITE}secret_${crypto.randomBytes(8).toString('hex')}`;
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const META_FILE = Buffer.from('%PDF-1.4 fake invoice');
let metaMediaFails = false;
const forwarded = [];

const signedMetaPost = (payload) => {
  const body = JSON.stringify(payload);
  const signature = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
  return fetch(`${baseUrl}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }, body });
};
const change = (value) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: WABA_ID, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '910000000000', phone_number_id: `${SUITE}pn` }, ...value } }] }],
});
async function waitForForward(match, timeoutMs = 4000) {
  const start = Date.now();
  for (;;) {
    const hit = forwarded.find(match);
    if (hit) return hit;
    if (Date.now() - start > timeoutMs) throw new Error('no matching forward arrived');
    await new Promise((r) => setTimeout(r, 25));
  }
}

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  target = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { forwarded.push(JSON.parse(body)); res.writeHead(200); res.end('ok'); });
  });
  await new Promise((r) => target.listen(0, r));
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}client`, email: `test-suite-partnerapifixes-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  clientId = reg.client.id;
  await wabasRepo.upsertForClient(clientId, {
    waba_id: WABA_ID, phone_number_id: `${SUITE}pn`, status: 'connected',
    access_token_encrypted: encrypt('fake-meta-token'),
    forward_to_url: `http://localhost:${target.address().port}/hook`, forward_secret: 'fwd-secret',
    forward_events: ['message.received', 'message.status', 'message_template_status_update'],
  });
  apiKey = (await apiKeysRepo.create(pool, clientId, `${SUITE}key`)).rawKey;
  savedApp = (await pool.query("select secret_hash from partner_apps where id = 'zeedra'")).rows[0];
  await pool.query("update partner_apps set secret_hash = $1 where id = 'zeedra'", [sha256(PARTNER_SECRET)]);
  // Meta faked: the media id resolves to a lookaside URL, which returns the file.
  realFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith('https://graph.facebook.com/')) {
      if (metaMediaFails) return new Response(JSON.stringify({ error: { message: 'Invalid media id', code: 100 } }), { status: 400, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', mime_type: 'application/pdf' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.startsWith('https://lookaside.fbsbx.com/')) {
      assert.equal(options.headers.Authorization, 'Bearer fake-meta-token');
      return new Response(META_FILE, { status: 200, headers: { 'content-type': 'application/pdf' } });
    }
    return realFetch(url, options);
  };
});

after(async () => {
  global.fetch = realFetch;
  if (savedApp) await pool.query("update partner_apps set secret_hash = $1 where id = 'zeedra'", [savedApp.secret_hash]);
  await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => target.close(r));
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('#2 message.status carries the Wasi message id of a message Wasi sent, and null for an unknown one', async () => {
  const contact = await contactsRepo.upsertByPhone(pool, clientId, { phone: '919000000001', name: 'Status Test' });
  const chat = await chatsRepo.findOrCreateByContact(pool, clientId, contact);
  const wamid = `wamid.${SUITE}status_${Date.now()}`;
  const { rows: [sent] } = await pool.query(
    `insert into messages (chat_id, client_id, direction, body, status, meta_message_id) values ($1, $2, 'out', 'hello', 'sent', $3) returning id`,
    [chat.id, clientId, wamid]);

  assert.equal((await signedMetaPost(change({ statuses: [{ id: wamid, status: 'delivered', timestamp: '1786973208', recipient_id: '919000000001' }] }))).status, 200);
  const known = await waitForForward((f) => f.event === 'message.status' && f.data.message_id === wamid);
  assert.equal(known.data.wasi_message_id, sent.id);
  assert.equal(known.data.status, 'delivered');

  const unknown = `wamid.${SUITE}unknown_${Date.now()}`;
  await signedMetaPost(change({ statuses: [{ id: unknown, status: 'delivered', timestamp: '1786973208', recipient_id: '919000000001' }] }));
  const other = await waitForForward((f) => f.event === 'message.status' && f.data.message_id === unknown);
  assert.equal(other.data.wasi_message_id, null);
});

test('#4 a customer document is forwarded with message.media and downloads through the Hub API', async () => {
  const wamid = `wamid.${SUITE}doc_${Date.now()}`;
  const payload = change({
    contacts: [{ profile: { name: 'Media Test' }, wa_id: '919000000002' }],
    messages: [{ from: '919000000002', id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), type: 'document',
      document: { id: 'meta-media-1', mime_type: 'application/pdf', sha256: 'abc', filename: 'invoice.pdf', caption: 'my bill' } }],
  });
  assert.equal((await signedMetaPost(payload)).status, 200);
  const fwd = await waitForForward((f) => f.event === 'message.received' && f.data.message_id === wamid);
  assert.deepEqual(fwd.data.message.media, { kind: 'document', mime_type: 'application/pdf', filename: 'invoice.pdf', caption: 'my bill' });
  assert.equal(JSON.stringify(fwd).includes('meta-media-1'), false, "Meta's media id never leaves Wasi");

  const auth = { Authorization: `Bearer ${apiKey}` };
  for (const id of [wamid, (await pool.query('select id from messages where meta_message_id = $1', [wamid])).rows[0].id]) {
    const res = await fetch(`${baseUrl}/api/v1/messages/${encodeURIComponent(id)}/media`, { headers: auth });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition'), /filename="invoice\.pdf"/);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), META_FILE);
  }

  // Another account's key cannot read this customer's file.
  const other = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}other`, email: `test-suite-partnerapifixes-other-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  try {
    const otherKey = (await apiKeysRepo.create(pool, other.client.id, `${SUITE}otherkey`)).rawKey;
    const foreign = await fetch(`${baseUrl}/api/v1/messages/${encodeURIComponent(wamid)}/media`, { headers: { Authorization: `Bearer ${otherKey}` } });
    assert.equal(foreign.status, 404);
    assert.equal((await foreign.json()).error.code, 'message_not_found');
  } finally {
    await pool.query('delete from clients where id = $1', [other.client.id]);
  }

  metaMediaFails = true;
  try {
    const failed = await fetch(`${baseUrl}/api/v1/messages/${encodeURIComponent(wamid)}/media`, { headers: auth });
    assert.equal(failed.status, 502);
    assert.equal((await failed.json()).error.code, 'media_download_failed');
    await pool.query("update messages set sent_at = now() - interval '31 days' where meta_message_id = $1", [wamid]);
    const old = await fetch(`${baseUrl}/api/v1/messages/${encodeURIComponent(wamid)}/media`, { headers: auth });
    assert.equal(old.status, 410);
    assert.equal((await old.json()).error.code, 'media_expired');
  } finally {
    metaMediaFails = false;
  }
});

test('#4 a text message has no media field, and asking for its media is 404 media_not_found', async () => {
  const wamid = `wamid.${SUITE}text_${Date.now()}`;
  await signedMetaPost(change({
    contacts: [{ profile: { name: 'Media Test' }, wa_id: '919000000002' }],
    messages: [{ from: '919000000002', id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'hi' } }],
  }));
  const fwd = await waitForForward((f) => f.event === 'message.received' && f.data.message_id === wamid);
  assert.deepEqual(Object.keys(fwd.data.message).sort(), ['body', 'interactive', 'sent_at']);
  const auth = { Authorization: `Bearer ${apiKey}` };
  const res = await fetch(`${baseUrl}/api/v1/messages/${encodeURIComponent(wamid)}/media`, { headers: auth });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error.code, 'media_not_found');
  const missing = await fetch(`${baseUrl}/api/v1/messages/wamid.nope/media`, { headers: auth });
  assert.equal((await missing.json()).error.code, 'message_not_found');
});

test('template status webhook carries wasi_template_id for one matching template, null for an unknown one', async () => {
  const metaId = `${Date.now()}`;
  const { rows: [tpl] } = await pool.query(
    `insert into message_templates (client_id, name, category, language, body, status, meta_template_id)
     values ($1, $2, 'Utility', 'en_US', 'Hello', 'pending', $3) returning id`,
    [clientId, `${SUITE}tpl_${metaId}`.toLowerCase(), metaId]);
  const update = (id, name) => signedMetaPost({ object: 'whatsapp_business_account', entry: [{ id: WABA_ID, changes: [{ field: 'message_template_status_update',
    value: { event: 'APPROVED', reason: 'NONE', message_template_id: Number(id), message_template_name: name, message_template_language: 'en_US' } }] }] });

  assert.equal((await update(metaId, `${SUITE}tpl_${metaId}`.toLowerCase())).status, 200);
  const known = await waitForForward((f) => f.event === 'message_template_status_update' && String(f.data.message_template_id) === metaId);
  assert.equal(known.data.wasi_template_id, tpl.id);
  assert.equal((await pool.query('select status from message_templates where id = $1', [tpl.id])).rows[0].status, 'approved');

  const otherId = `${Number(metaId) + 1}`;
  await update(otherId, `${SUITE}nope_${otherId}`);
  const unknown = await waitForForward((f) => f.event === 'message_template_status_update' && String(f.data.message_template_id) === otherId);
  assert.equal(unknown.data.wasi_template_id, null);
});

test('GET /api/v1/leads without Lead Ads answers the standard Hub API error shape', async () => {
  const res = await fetch(`${baseUrl}/api/v1/leads`, { headers: { Authorization: `Bearer ${apiKey}` } });
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.error.code, 'social_not_enabled');
  assert.equal(typeof body.error.message, 'string');
});

// Last: it adds a client_webhooks row the earlier tests would forward to.
test('#3 the partner revokes a key it holds: key stops working, its webhook goes, other keys stay', async () => {
  const { record: partnerKey, rawKey: partnerRawKey } = await apiKeysRepo.create(pool, clientId, 'Zeedra');
  const hook = 'https://hooks.zeedra.test/wasi';
  await clientWebhooksRepo.upsert(pool, clientId, hook, 'partner-hook-secret', ['message.received']);
  await pool.query(`insert into partner_connections (partner_app_id, client_id, api_key_id, webhook_url) values ('zeedra', $1, $2, $3)`, [clientId, partnerKey.id, hook]);
  const revoke = (body) => fetch(`${baseUrl}/api/partner/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const account = (key) => fetch(`${baseUrl}/api/v1/account`, { headers: { Authorization: `Bearer ${key}` } });

  assert.equal((await revoke({ partner: 'zeedra', secret: 'wrong', api_key: partnerRawKey })).status, 401);
  assert.equal((await account(partnerRawKey)).status, 200, 'a wrong secret revokes nothing');

  // A plain client key is not the partner's: answered ok, left alone.
  const plain = await revoke({ partner: 'zeedra', secret: PARTNER_SECRET, api_key: apiKey });
  assert.equal(plain.status, 200);
  assert.deepEqual(await plain.json(), { ok: true });
  assert.equal((await account(apiKey)).status, 200);

  const res = await revoke({ partner: 'zeedra', secret: PARTNER_SECRET, api_key: partnerRawKey });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal((await account(partnerRawKey)).status, 401);
  assert.equal(await clientWebhooksRepo.findByClientId(pool, clientId), null);
  const { rows: [conn] } = await pool.query("select revoked_at from partner_connections where client_id = $1 and partner_app_id = 'zeedra'", [clientId]);
  assert.ok(conn.revoked_at);
  assert.equal((await account(apiKey)).status, 200, "the client's own key keeps working");

  // Revoking again is still a quiet ok.
  assert.deepEqual(await (await revoke({ partner: 'zeedra', secret: PARTNER_SECRET, api_key: partnerRawKey })).json(), { ok: true });
});
