// WhatsApp calling, phase 1 (build-docs/features/whatsapp-calling.md).
// Names map to the doc's acceptance criteria (AC1-AC10). Meta is faked by
// stubbing global.fetch for graph.facebook.com only; real local database,
// disposable clients deleted in after(). Webhooks go through the real router
// with a validly signed body.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');
const { signTeamMemberToken } = require('../src/utils/auth');

const PREFIX = '__test_suite__calls_';
const STAMP = Date.now();
const APP_SECRET = 'test-calls-app-secret';
const WABA_ID = `${PREFIX}waba_${STAMP}`;
const PHONE_ID = `${PREFIX}phone_${STAMP}`;
const CALLER = '919092766740';
const OFFER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
const ANSWER = 'v=0\r\no=- 9 9 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=answer\r\n';

let server, base, savedSecret;
let clientA, tokenA, clientB, tokenB, agent1Token, agent2Token, agent1Id;
let metaCalls = [];
let metaReply = () => ({ status: 200, body: { messaging_product: 'whatsapp', success: true } });
const realFetch = global.fetch;

async function register(name) {
  const res = await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${PREFIX}${name}`, email: `test-suite-calls-${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  });
  return res.json();
}

before(async () => {
  savedSecret = process.env.META_APP_SECRET;
  process.env.META_APP_SECRET = APP_SECRET;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, opts);
    const call = { url: u, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null };
    metaCalls.push(call);
    const { status, body } = metaReply(call);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;

  const a = await register('a');
  clientA = a.client.id; tokenA = a.token;
  const b = await register('b');
  clientB = b.client.id; tokenB = b.token;
  await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted, registration_is_on_biz_app)
     values ($1, $2, $3, 'connected', $4, false)`,
    [clientA, WABA_ID, PHONE_ID, encrypt('fake-token')]
  );
  const agents = (await pool.query(
    `insert into team_members (client_id, name, email, role, status) values
     ($1, 'Priya', $2, 'Agent', 'active'), ($1, 'Ravi', $3, 'Agent', 'active') returning *`,
    [clientA, `p-${STAMP}@wasi.local`, `r-${STAMP}@wasi.local`]
  )).rows;
  const priya = agents.find((r) => r.name === 'Priya');
  const ravi = agents.find((r) => r.name === 'Ravi');
  agent1Id = priya.id;
  agent1Token = signTeamMemberToken(priya);
  agent2Token = signTeamMemberToken(ravi);
});

after(async () => {
  global.fetch = realFetch;
  if (savedSecret === undefined) delete process.env.META_APP_SECRET;
  else process.env.META_APP_SECRET = savedSecret;
  await new Promise((r) => server.close(r));
  for (const id of [clientA, clientB].filter(Boolean)) {
    await pool.query("delete from audit_log where target like $1", [`${id}:%`]);
    await pool.query('delete from clients where id = $1', [id]);
  }
  await pool.end();
});

beforeEach(() => {
  metaCalls = [];
  metaReply = () => ({ status: 200, body: { messaging_product: 'whatsapp', success: true } });
});

const api = (token, p, opts = {}) => realFetch(`${base}${p}`, {
  ...opts,
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: opts.body ? JSON.stringify(opts.body) : undefined,
});

async function webhook(field, value) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: WABA_ID, changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID }, ...value } }] }],
  });
  const sig = 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex');
  const res = await realFetch(`${base}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig }, body });
  assert.equal(res.status, 200);
}

let seq = 0;
async function ring(extra = {}) {
  const callId = `wacid.${STAMP}.${++seq}`;
  await webhook('calls', {
    contacts: [{ profile: { name: 'Kavya' }, wa_id: CALLER }],
    calls: [{ id: callId, from: CALLER, to: '15550001111', event: 'connect', direction: 'USER_INITIATED', timestamp: String(Math.floor(Date.now() / 1000)), session: { sdp_type: 'offer', sdp: OFFER }, ...extra }],
  });
  const { rows } = await pool.query('select * from whatsapp_calls where meta_call_id = $1', [callId]);
  return rows[0];
}

const terminate = (callId, extra = {}) => webhook('calls', {
  calls: [{ id: callId, from: CALLER, to: '15550001111', event: 'terminate', direction: 'USER_INITIATED', timestamp: String(Math.floor(Date.now() / 1000)), status: 'COMPLETED', ...extra }],
});

const callRow = async (id) => (await pool.query('select * from whatsapp_calls where id = $1', [id])).rows[0];

test('AC1: a connect webhook stores one ringing call, links the chat and opens the reply window; a redelivery adds nothing', async () => {
  const call = await ring();
  assert.equal(call.status, 'ringing');
  assert.equal(call.client_id, clientA);
  assert.equal(call.caller_phone, CALLER);
  assert.equal(call.caller_name, 'Kavya');
  assert.equal(call.offer_sdp, OFFER);
  assert.ok(call.chat_id && call.contact_id);
  const chat = (await pool.query('select last_inbound_at from chats where id = $1', [call.chat_id])).rows[0];
  assert.ok(chat.last_inbound_at, 'a call opens the 24-hour window');

  await webhook('calls', {
    contacts: [{ profile: { name: 'Kavya' }, wa_id: CALLER }],
    calls: [{ id: call.meta_call_id, from: CALLER, event: 'connect', direction: 'USER_INITIATED', session: { sdp_type: 'offer', sdp: OFFER } }],
  });
  const { rows } = await pool.query('select count(*)::int n from whatsapp_calls where meta_call_id = $1', [call.meta_call_id]);
  assert.equal(rows[0].n, 1);
  await terminate(call.meta_call_id);
});

test('AC2 (server side): GET /ringing returns the call with its offer, for any role', async () => {
  const call = await ring();
  for (const token of [tokenA, agent1Token]) {
    const list = await (await api(token, '/api/calls/ringing')).json();
    const found = list.find((c) => c.id === call.id);
    assert.ok(found);
    assert.equal(found.offer_sdp, OFFER);
    assert.equal(found.caller_name, 'Kavya');
  }
  await terminate(call.meta_call_id);
});

test('AC3/AC4: answer pre-accepts on Meta, a second answer gets 409, connected accepts with the same SDP', async () => {
  const call = await ring();
  const res = await api(agent1Token, `/api/calls/${call.id}/answer`, { method: 'POST', body: { sdp: ANSWER } });
  assert.equal(res.status, 200);
  assert.equal(metaCalls.length, 1);
  assert.match(metaCalls[0].url, new RegExp(`/v24\\.0/${PHONE_ID}/calls$`));
  assert.deepEqual(metaCalls[0].body, { messaging_product: 'whatsapp', call_id: call.meta_call_id, action: 'pre_accept', session: { sdp_type: 'answer', sdp: ANSWER } });
  const claimed = await callRow(call.id);
  assert.equal(claimed.status, 'connecting');
  assert.equal(claimed.answered_by_name, 'Priya');
  assert.equal(claimed.answered_by_id, agent1Id);

  const second = await api(agent2Token, `/api/calls/${call.id}/answer`, { method: 'POST', body: { sdp: ANSWER } });
  assert.equal(second.status, 409);
  assert.equal(metaCalls.length, 1, 'the loser never reaches Meta');

  assert.equal((await api(agent2Token, `/api/calls/${call.id}/connected`, { method: 'POST' })).status, 409, 'only the person who answered connects');

  const conn = await api(agent1Token, `/api/calls/${call.id}/connected`, { method: 'POST' });
  assert.equal(conn.status, 200);
  assert.deepEqual(metaCalls[1].body, { messaging_product: 'whatsapp', call_id: call.meta_call_id, action: 'accept', session: { sdp_type: 'answer', sdp: ANSWER } });
  const live = await callRow(call.id);
  assert.equal(live.status, 'in_progress');
  assert.ok(live.answered_at);
  assert.equal(live.offer_sdp, null);

  // AC5 (hang up): someone else cannot end it; the person on the call can.
  assert.equal((await api(agent2Token, `/api/calls/${call.id}/hangup`, { method: 'POST' })).status, 403);
  const hang = await api(agent1Token, `/api/calls/${call.id}/hangup`, { method: 'POST' });
  assert.equal(hang.status, 200);
  assert.deepEqual(metaCalls[2].body, { messaging_product: 'whatsapp', call_id: call.meta_call_id, action: 'terminate' });
  const ended = await callRow(call.id);
  assert.equal(ended.status, 'completed');
  assert.equal(ended.answer_sdp, null);

  // The browser on the call reads the live state (no SDP) to see it ended.
  const state = await (await api(agent1Token, `/api/calls/${call.id}`)).json();
  assert.equal(state.status, 'completed');
  assert.ok(!('answer_sdp' in state) && !('offer_sdp' in state));
  assert.equal((await api(tokenB, `/api/calls/${call.id}`)).status, 404);

  // AC6: Meta's terminate webhook then supplies the real duration.
  await terminate(call.meta_call_id, { duration: 42, start_time: '1', end_time: '43' });
  assert.equal((await callRow(call.id)).duration_seconds, 42);
  assert.equal((await callRow(call.id)).status, 'completed');
});

test('AC5: decline rejects on Meta and stays rejected after the terminate webhook', async () => {
  const call = await ring();
  const res = await api(agent2Token, `/api/calls/${call.id}/reject`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.deepEqual(metaCalls[0].body, { messaging_product: 'whatsapp', call_id: call.meta_call_id, action: 'reject' });
  assert.equal((await callRow(call.id)).status, 'rejected');
  assert.equal((await callRow(call.id)).answered_by_name, 'Ravi');
  await terminate(call.meta_call_id);
  assert.equal((await callRow(call.id)).status, 'rejected');
  assert.equal((await api(agent1Token, `/api/calls/${call.id}/answer`, { method: 'POST', body: { sdp: ANSWER } })).status, 409);
});

test('AC6: a call nobody answered becomes missed (terminate webhook, or the 90 s sweep when the webhook is lost)', async () => {
  const a = await ring();
  await terminate(a.meta_call_id, { status: 'FAILED', errors: [{ code: 1, message: 'Not answered' }] });
  const missed = await callRow(a.id);
  assert.equal(missed.status, 'missed');
  assert.equal(missed.end_reason, 'Not answered');
  assert.equal(missed.offer_sdp, null);

  const b = await ring();
  await pool.query("update whatsapp_calls set ringing_at = now() - interval '2 minutes' where id = $1", [b.id]);
  const list = await (await api(tokenA, '/api/calls/ringing')).json();
  assert.ok(!list.some((c) => c.id === b.id));
  assert.equal((await callRow(b.id)).status, 'missed');
});

test('Meta refusing pre_accept frees the call for someone else (the release is not rolled back)', async () => {
  const call = await ring();
  metaReply = () => ({ status: 400, body: { error: { message: 'Accept an already Completed call', error_user_msg: 'Call has ended' } } });
  const res = await api(agent1Token, `/api/calls/${call.id}/answer`, { method: 'POST', body: { sdp: ANSWER } });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).detail, 'Call has ended');
  const row = await callRow(call.id);
  assert.equal(row.status, 'ringing');
  assert.equal(row.answered_by_id, null);
  assert.equal(row.answer_sdp, null);
  await terminate(call.meta_call_id);
});

test('Meta refusing accept marks the call failed and terminates it', async () => {
  const call = await ring();
  await api(agent1Token, `/api/calls/${call.id}/answer`, { method: 'POST', body: { sdp: ANSWER } });
  metaReply = (c) => (c.body?.action === 'accept' ? { status: 400, body: { error: { message: 'SDP mismatch' } } } : { status: 200, body: { success: true } });
  const res = await api(agent1Token, `/api/calls/${call.id}/connected`, { method: 'POST' });
  assert.equal(res.status, 502);
  assert.equal((await callRow(call.id)).status, 'failed');
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(metaCalls.some((c) => c.body?.action === 'terminate'));
});

test('A browser that cannot connect reports it: the call ends as failed', async () => {
  const call = await ring();
  await api(agent1Token, `/api/calls/${call.id}/answer`, { method: 'POST', body: { sdp: ANSWER } });
  const res = await api(agent1Token, `/api/calls/${call.id}/hangup`, { method: 'POST', body: { reason: 'connection_failed' } });
  assert.equal((await res.json()).status, 'failed');
  assert.equal((await callRow(call.id)).end_reason, 'Call did not connect (network)');
});

test('Input checks: a non-SDP answer is 400, an unknown id is 404, nothing reaches Meta', async () => {
  const call = await ring();
  assert.equal((await api(agent1Token, `/api/calls/${call.id}/answer`, { method: 'POST', body: { sdp: 'hello there friend' } })).status, 400);
  assert.equal((await api(agent1Token, '/api/calls/not-a-uuid/answer', { method: 'POST', body: { sdp: ANSWER } })).status, 404);
  assert.equal((await api(agent1Token, `/api/calls/${crypto.randomUUID()}/answer`, { method: 'POST', body: { sdp: ANSWER } })).status, 404);
  assert.equal(metaCalls.length, 0);
  await terminate(call.meta_call_id);
});

test('AC7: chat call history lists the calls, without any SDP', async () => {
  const call = await ring();
  await terminate(call.meta_call_id);
  const list = await (await api(tokenA, `/api/calls?chat_id=${call.chat_id}`)).json();
  assert.ok(list.length >= 1);
  assert.ok(list.every((c) => !('offer_sdp' in c) && !('answer_sdp' in c)));
  assert.equal((await api(tokenA, '/api/calls')).status, 400);
});

test('AC9: another client never sees or touches these calls', async () => {
  const call = await ring();
  const list = await (await api(tokenB, '/api/calls/ringing')).json();
  assert.deepEqual(list, []);
  assert.equal((await api(tokenB, `/api/calls/${call.id}/answer`, { method: 'POST', body: { sdp: ANSWER } })).status, 404);
  assert.deepEqual(await (await api(tokenB, `/api/calls?chat_id=${call.chat_id}`)).json(), []);
  assert.equal((await callRow(call.id)).status, 'ringing');
  await terminate(call.meta_call_id);
});

test('AC10: call statuses are never treated as message statuses', async () => {
  const id = `wacid.status.${STAMP}`;
  await webhook('calls', { statuses: [{ id, type: 'call', status: 'RINGING', recipient_id: CALLER, timestamp: '1' }] });
  await webhook('messages', { statuses: [{ id, type: 'call', status: 'ACCEPTED', recipient_id: CALLER, timestamp: '2' }] });
  const { rows } = await pool.query('select count(*)::int n from message_status_forwards where meta_message_id = $1', [id]);
  assert.equal(rows[0].n, 0);
});

test('A caller without a phone number (username) is stored without a chat; a call without an offer is not offered for answering', async () => {
  const call = await ring({ from: undefined, session: undefined });
  // ring() sent contacts with wa_id, so the phone comes from there.
  assert.equal(call.caller_phone, CALLER);
  const list = await (await api(tokenA, '/api/calls/ringing')).json();
  assert.ok(!list.some((c) => c.id === call.id), 'no SDP offer: cannot be answered');
  await terminate(call.meta_call_id);
  assert.equal((await callRow(call.id)).status, 'missed');

  const id = `wacid.nophone.${STAMP}`;
  await webhook('calls', { calls: [{ id, event: 'connect', direction: 'USER_INITIATED', session: { sdp_type: 'offer', sdp: OFFER } }] });
  const row = (await pool.query('select * from whatsapp_calls where meta_call_id = $1', [id])).rows[0];
  assert.equal(row.chat_id, null);
  assert.equal(row.caller_name, 'WhatsApp caller');
  await terminate(id);
});

test('A business-initiated connect for a call Wasi did not place creates nothing', async () => {
  const id = `wacid.biz.${STAMP}`;
  await webhook('calls', { calls: [{ id, from: CALLER, event: 'connect', direction: 'BUSINESS_INITIATED', session: { sdp_type: 'answer', sdp: OFFER } }] });
  const { rows } = await pool.query('select count(*)::int n from whatsapp_calls where meta_call_id = $1', [id]);
  assert.equal(rows[0].n, 0);
});

test('AC8: calling on/off is Owner/Admin only, reads Meta live, and shows Meta refusals', async () => {
  assert.equal((await api(agent1Token, '/api/calls/settings')).status, 403);
  assert.equal((await api(agent1Token, '/api/calls/settings', { method: 'PUT', body: { enabled: true } })).status, 403);
  assert.equal(metaCalls.length, 0);

  metaReply = () => ({ status: 200, body: { calling: { status: 'DISABLED' }, id: PHONE_ID } });
  const got = await (await api(tokenA, '/api/calls/settings')).json();
  assert.equal(got.status, 'DISABLED');
  assert.equal(got.coexistence, false);
  assert.match(metaCalls[0].url, new RegExp(`/v24\\.0/${PHONE_ID}/settings`));

  metaReply = () => ({ status: 200, body: { success: true } });
  const put = await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { enabled: true } });
  assert.equal(put.status, 200);
  assert.deepEqual(metaCalls[1].body, { calling: { status: 'ENABLED' } });
  const audit = await pool.query("select action from audit_log where target = $1 order by created_at desc limit 1", [`${clientA}: ${PHONE_ID}`]);
  assert.equal(audit.rows[0].action, 'whatsapp_calling_enabled');

  metaReply = () => ({ status: 400, body: { error: { message: 'x', error_user_title: 'Not eligible', error_user_msg: 'Messaging limit must be 2000 or more' } } });
  const refused = await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { enabled: true } });
  assert.equal(refused.status, 502);
  assert.equal((await refused.json()).detail, 'Not eligible - Messaging limit must be 2000 or more');

  // Seen on production 2026-12-08 for a number also in the WhatsApp Business
  // app: Meta's code 141000, shown in plain words.
  metaReply = () => ({ status: 400, body: { error: { message: '(#141000) The phone number is not a valid Cloud API number', code: 141000 } } });
  const coex = await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { enabled: true } });
  assert.equal(coex.status, 502);
  assert.match((await coex.json()).detail, /also in the WhatsApp Business app/);

  assert.equal((await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { enabled: 'yes' } })).status, 400);
});

test('No connected WhatsApp number: calling routes say so instead of calling Meta', async () => {
  assert.equal((await api(tokenB, '/api/calls/settings')).status, 409);
  assert.equal(metaCalls.length, 0);
});
