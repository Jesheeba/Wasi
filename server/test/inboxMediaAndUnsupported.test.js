// inbox-media-and-unsupported.md: AC1-AC8. Real app, local database, Meta faked.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
process.env.META_APP_SECRET = process.env.META_APP_SECRET || 'test-suite-secret';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const { encrypt } = require('../src/utils/encryption');
const { unsupportedDetails } = require('../src/utils/unsupportedMessage');
const aiAgentRunner = require('../src/services/aiAgentRunner');
const flowEngine = require('../src/services/flowEngine');
const webhookDeliveriesRepo = require('../src/repositories/webhookDeliveriesRepo');
const forwardRunner = require('../src/services/forwardRunner');

const SUITE = '__test_suite__inboxmedia_';
const WABA_ID = `${SUITE}waba_${Date.now()}`;
const PHONE = '919000000077';
let server, baseUrl, clientId, token, otherToken, otherId, realFetch, originals;
let metaFails = false;
const seen = { ai: [], flow: [], forwards: [] };

const register = (tag) => fetch(`${baseUrl}/api/auth/register`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ businessName: `${SUITE}${tag}`, email: `test-suite-inboxmedia-${tag}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
}).then((r) => r.json());

async function receive(msg) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA_ID, changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: `${SUITE}pn` }, contacts: [{ wa_id: PHONE, profile: { name: 'Asha' } }],
    messages: [{ from: PHONE, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }],
  } }] }] });
  const signature = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
  const res = await fetch(`${baseUrl}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }, body });
  assert.equal(res.status, 200);
  return (await pool.query('select * from messages where client_id = $1 and meta_message_id = $2', [clientId, msg.id])).rows;
}
const unsupportedMsg = (id, code, kind) => ({ id, type: 'unsupported', errors: [{ code, title: 'Message type unknown' }], ...(kind ? { unsupported: { type: kind } } : {}) });
const getMedia = (m, t = token) => fetch(`${baseUrl}/api/chats/${m.chat_id}/messages/${m.id}/media`, { headers: { Authorization: `Bearer ${t}` } });
const wamid = (tag) => `wamid.${SUITE}${tag}_${Date.now()}`;

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  const [a, b] = [await register('a'), await register('b')];
  clientId = a.client.id; token = a.token; otherId = b.client.id; otherToken = b.token;
  await wabasRepo.upsertForClient(clientId, { waba_id: WABA_ID, phone_number_id: `${SUITE}pn`, status: 'connected',
    access_token_encrypted: encrypt('good-token'), forward_to_url: 'https://crm.example/hook', forward_secret: 's', forward_events: ['message.received'] });

  originals = { enqueueIfEligible: aiAgentRunner.enqueueIfEligible, evaluate: flowEngine.evaluate, enqueue: webhookDeliveriesRepo.enqueue, attempt: forwardRunner.attemptImmediately };
  aiAgentRunner.enqueueIfEligible = async (job) => { seen.ai.push(job.inboundMessageId); };
  flowEngine.evaluate = async (db, c, contact, chat, msg, body) => { seen.flow.push(body); return { handled: false, how: null }; };
  webhookDeliveriesRepo.enqueue = async (db, row) => { seen.forwards.push(JSON.stringify(row)); return { id: 'x' }; };
  forwardRunner.attemptImmediately = () => {};

  realFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    const u = String(url);
    const json = (status, v) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (u.startsWith('https://graph.facebook.com/')) {
      if (metaFails || new URL(u).searchParams.get('access_token') !== 'good-token') return json(400, { error: { message: 'no access', code: 100 } });
      return json(200, { url: 'https://lookaside.fbsbx.com/f' });
    }
    if (u.startsWith('https://lookaside.fbsbx.com/')) return new Response(Buffer.from('filebytes'), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    return realFetch(url, options);
  };
});

after(async () => {
  global.fetch = realFetch;
  aiAgentRunner.enqueueIfEligible = originals.enqueueIfEligible;
  flowEngine.evaluate = originals.evaluate;
  webhookDeliveriesRepo.enqueue = originals.enqueue;
  forwardRunner.attemptImmediately = originals.attempt;
  await pool.query('delete from clients where id = any($1)', [[clientId, otherId]]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1: the inbox opens a customer photo, as an attachment that is never cached', async () => {
  const [m] = await receive({ id: wamid('photo'), type: 'image', image: { id: 'm1', mime_type: 'image/jpeg', caption: 'site plan' } });
  const res = await getMedia(m);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.match(res.headers.get('content-disposition'), /^attachment/);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(await res.text(), 'filebytes');
});

test('AC1: a Tamil file name and an HTML file are still served as a plain download', async () => {
  const [m] = await receive({ id: wamid('doc'), type: 'document', document: { id: 'm2', mime_type: 'text/html', filename: 'விலை பட்டியல்.html' } });
  const res = await getMedia(m);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /^attachment;.*filename\*=UTF-8''/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('AC2: another account, a message without a file, and no login get nothing', async () => {
  const [photo] = await receive({ id: wamid('photo2'), type: 'image', image: { id: 'm3' } });
  assert.equal((await getMedia(photo, otherToken)).status, 404);
  assert.equal((await getMedia(photo, 'nope')).status, 401);
  const [text] = await receive({ id: wamid('text'), type: 'text', text: { body: 'hi' } });
  assert.equal((await getMedia(text)).status, 404);
});

test('AC3: Meta failing gives 502, and 410 once the file is older than Meta keeps it', async () => {
  const [m] = await receive({ id: wamid('gone'), type: 'audio', audio: { id: 'm4' } });
  metaFails = true;
  try {
    assert.equal((await getMedia(m)).status, 502);
    await pool.query("update messages set sent_at = now() - interval '40 days' where id = $1", [m.id]);
    const res = await getMedia(m);
    assert.equal(res.status, 410);
    assert.match((await res.json()).error, /no longer has this file/);
  } finally { metaFails = false; }
});

test('AC4: an unsupported message keeps its kind and code, and the webhook contract is unchanged', async () => {
  const id = wamid('edit');
  const [m] = await receive(unsupportedMsg(id, 131051, 'edit'));
  assert.deepEqual([m.body, m.error_reason, m.meta_error_code, m.status], ['[unsupported]', 'edit', 131051, 'delivered']);
  assert.ok(seen.ai.includes(m.id), 'a message whose content will not follow still reaches the AI agent');
  const forward = seen.forwards.find((f) => f.includes(id));
  assert.ok(forward);
  assert.equal(/error_reason|meta_error_code/.test(forward), false);
});

test('AC4: odd or missing details never break the message', () => {
  assert.equal(unsupportedDetails({ type: 'text' }), null);
  assert.deepEqual(unsupportedDetails({ type: 'unsupported' }), { kind: null, code: null });
  assert.deepEqual(unsupportedDetails({ type: 'unsupported', errors: 'x', unsupported: { type: 5 } }), { kind: null, code: null });
  assert.deepEqual(unsupportedDetails({ type: 'unsupported', errors: [{ code: 'abc', title: ' T ' }] }), { kind: 'T', code: null });
});

test('AC5: the second copy fills the same row and is handled as a real message, counted once', async () => {
  const id = wamid('second');
  const [first] = await receive(unsupportedMsg(id, 131060));
  assert.equal(seen.ai.includes(first.id), false, 'the AI job is kept for the real content');
  const unread = async () => (await pool.query('select unread_count from chats where id = $1', [first.chat_id])).rows[0].unread_count;
  const before = await unread();

  const rows = await receive({ id, type: 'text', text: { body: 'Price for 500 bricks?' } });
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].id, rows[0].body, rows[0].error_reason, rows[0].meta_error_code], [first.id, 'Price for 500 bricks?', null, null]);
  assert.equal(await unread(), before);
  assert.ok(seen.flow.includes('Price for 500 bricks?'));
  assert.ok(seen.ai.includes(first.id));
  assert.ok(seen.forwards.some((f) => f.includes(id) && f.includes('500 bricks')));

  const flows = seen.flow.length;
  await receive({ id, type: 'text', text: { body: 'Price for 500 bricks?' } });
  assert.equal(seen.flow.length, flows, 'a third delivery does nothing');
});

test('AC5: a second copy that is a photo brings its file', async () => {
  const id = wamid('secondphoto');
  await receive(unsupportedMsg(id, 131060));
  const [m] = await receive({ id, type: 'image', image: { id: 'm5', caption: 'wall' } });
  assert.equal(m.media.caption, 'wall');
  assert.equal((await getMedia(m)).status, 200);
});

test('AC6: an unsupported copy never overwrites real content, and STOP in a second copy counts', async () => {
  const id = wamid('real');
  await receive({ id, type: 'text', text: { body: 'hello' } });
  const [kept] = await receive(unsupportedMsg(id, 131051));
  assert.equal(kept.body, 'hello');
  const stop = wamid('stop');
  await receive(unsupportedMsg(stop, 131060));
  await receive({ id: stop, type: 'text', text: { body: 'STOP' } });
  const { rows: [c] } = await pool.query('select opt_in_status from contacts where client_id = $1 and phone = $2', [clientId, PHONE]);
  assert.equal(c.opt_in_status, 'opted_out');
});
