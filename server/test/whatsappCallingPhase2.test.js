// WhatsApp calling, phase 2: the business calls the customer
// (build-docs/features/whatsapp-calling-phase2.md). Names map to the doc's
// acceptance criteria (AC1-AC10) and decisions. Meta is faked by stubbing
// global.fetch for graph.facebook.com only; real local database, disposable
// clients deleted in after(). Webhooks go through the real router, signed.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');
const { signTeamMemberToken } = require('../src/utils/auth');

const PREFIX = '__test_suite__calls2_';
const STAMP = Date.now();
const APP_SECRET = 'test-calls2-app-secret';
const WABA_ID = `${PREFIX}waba_${STAMP}`;
const PHONE_ID = `${PREFIX}phone_${STAMP}`;
const OFFER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=offer\r\n';
const ANSWER = 'v=0\r\no=- 9 9 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=answer\r\n';

let server, base, savedSecret;
let clientA, tokenA, clientB, tokenB, agentToken, managerToken;
let metaCalls = [];
let metaReply;
let customerSeq = 0;
const realFetch = global.fetch;

// Meta's ids are unique; the fake's must be too, across tests.
let fakeId = 0;
const okReply = (call) => {
  if (call.url.includes('/calls') && call.body?.action === 'connect') return { status: 200, body: { messaging_product: 'whatsapp', calls: [{ id: `wacid.out.${STAMP}.${++fakeId}` }] } };
  if (call.url.includes('/messages')) return { status: 200, body: { messaging_product: 'whatsapp', messages: [{ id: `wamid.req.${STAMP}.${++fakeId}` }] } };
  return { status: 200, body: { messaging_product: 'whatsapp', success: true } };
};
// One fake for both reads the permission check makes: the number's calling
// settings and the customer's permission.
// With calling never switched on, real Meta (seen on production 2026-12-08)
// reports status NOT_SET and refuses the permission read with 138000.
const permissionReply = (status, opts = {}) => (call) => {
  if (call.url.includes('/settings')) return { status: 200, body: { calling: { status: opts.callingOff ? 'NOT_SET' : 'ENABLED' } } };
  if (opts.callingOff) return { status: 400, body: { error: { message: 'Calling API not enabled.', code: 138000, error_subcode: 2593051, error_user_title: 'Calling not enabled', error_user_msg: 'WhatsApp Cloud API calling not enabled for this phone number.' } } };
  return permissionBody(status, opts);
};
const permissionBody = (status, { request = true, start = true, limits } = {}) => ({
  status: 200,
  body: {
    messaging_product: 'whatsapp',
    permission: { status, ...(status === 'temporary' ? { expiration_time: Math.floor(Date.now() / 1000) + 7 * 86400 } : {}) },
    actions: [
      { action_name: 'send_call_permission_request', can_perform_action: request, limits: limits || [{ time_period: 'PT24H', max_allowed: 1, current_usage: request ? 0 : 1 }] },
      { action_name: 'start_call', can_perform_action: start, limits: [{ time_period: 'PT24H', max_allowed: 100, current_usage: start ? 0 : 100 }] },
    ],
  },
});

async function register(name) {
  const res = await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${PREFIX}${name}`, email: `test-suite-calls2-${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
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
  const members = (await pool.query(
    `insert into team_members (client_id, name, email, role, status) values
     ($1, 'Priya', $2, 'Agent', 'active'), ($1, 'Meena', $3, 'Manager', 'active') returning *`,
    [clientA, `p2-${STAMP}@wasi.local`, `m2-${STAMP}@wasi.local`]
  )).rows;
  agentToken = signTeamMemberToken(members.find((r) => r.role === 'Agent'));
  managerToken = signTeamMemberToken(members.find((r) => r.role === 'Manager'));
});

after(async () => {
  global.fetch = realFetch;
  if (savedSecret === undefined) delete process.env.META_APP_SECRET;
  else process.env.META_APP_SECRET = savedSecret;
  await new Promise((r) => server.close(r));
  for (const id of [clientA, clientB].filter(Boolean)) {
    await pool.query('delete from audit_log where target like $1', [`${id}:%`]);
    await pool.query('delete from clients where id = $1', [id]);
  }
  await pool.end();
});

beforeEach(() => {
  metaCalls = [];
  metaReply = okReply;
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

// A customer writes in (opens the 24-hour window); returns their chat.
async function customerChat() {
  const phone = `91900${String(STAMP).slice(-5)}${String(++customerSeq).padStart(2, '0')}`;
  await webhook('messages', {
    contacts: [{ profile: { name: `Kavya ${customerSeq}` }, wa_id: phone }],
    messages: [{ from: phone, id: `wamid.in.${STAMP}.${customerSeq}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Hello' } }],
  });
  const { rows } = await pool.query('select * from chats where client_id = $1 and phone = $2', [clientA, phone]);
  return rows[0];
}

const callRow = async (id) => (await pool.query('select * from whatsapp_calls where id = $1', [id])).rows[0];

async function placeCall(token, chat) {
  const res = await api(token, '/api/calls/outbound', { method: 'POST', body: { chat_id: chat.id, sdp: OFFER } });
  return { res, body: await res.json() };
}

test('AC1: permission check reads Meta live; with no permission and an open window, asking is allowed and calling is not', async () => {
  const chat = await customerChat();
  metaReply = permissionReply('no_permission');
  const res = await api(tokenA, `/api/calls/permission?chat_id=${chat.id}`);
  assert.equal(res.status, 200);
  const got = await res.json();
  assert.equal(got.permission.status, 'no_permission');
  assert.equal(got.request.allowed, true);
  assert.equal(got.call.allowed, false);
  assert.equal(got.windowOpen, true);
  assert.ok(metaCalls.some((c) => new RegExp(`/v24\\.0/${PHONE_ID}/call_permissions\\?user_wa_id=${chat.phone}`).test(c.url)));

  metaReply = permissionReply('temporary');
  const granted = await (await api(tokenA, `/api/calls/permission?chat_id=${chat.id}`)).json();
  assert.equal(granted.enabled, true);
  assert.equal(granted.call.allowed, true);
  assert.equal(granted.request.allowed, false);
  assert.ok(granted.permission.expiresAt);

  // Calling switched off on the number: nothing is offered.
  metaReply = permissionReply('temporary', { callingOff: true });
  const off = await (await api(tokenA, `/api/calls/permission?chat_id=${chat.id}`)).json();
  assert.equal(off.enabled, false);
  assert.equal(off.call.allowed, false);
  assert.equal(off.request.allowed, false);
  assert.match(off.call.reason, /Settings > WhatsApp/);
});

test('AC1: Ask to call sends one call_permission_request inside the window and shows in the chat', async () => {
  const chat = await customerChat();
  const res = await api(tokenA, `/api/chats/${chat.id}/call-permission-request`, { method: 'POST', body: {} });
  assert.equal(res.status, 201);
  const sends = metaCalls.filter((c) => c.url.includes('/messages'));
  assert.equal(sends.length, 1);
  assert.equal(sends[0].body.type, 'interactive');
  assert.equal(sends[0].body.to, chat.phone);
  assert.deepEqual(sends[0].body.interactive.action, { name: 'call_permission_request' });
  assert.equal(sends[0].body.interactive.type, 'call_permission_request');
  assert.ok(sends[0].body.interactive.body.text.length > 0);
  const { rows } = await pool.query("select body, status from messages where chat_id = $1 and direction = 'out'", [chat.id]);
  assert.equal(rows.length, 1);
  assert.match(rows[0].body, /^\[call request\]/);
});

test('AC1: asking is refused outside the 24-hour window (no Meta call) and the permission check says why', async () => {
  const chat = await customerChat();
  await pool.query("update chats set last_inbound_at = now() - interval '2 days' where id = $1", [chat.id]);
  await pool.query("update messages set sent_at = now() - interval '2 days' where chat_id = $1", [chat.id]);
  const res = await api(tokenA, `/api/chats/${chat.id}/call-permission-request`, { method: 'POST', body: {} });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'session_window_closed');
  assert.equal(metaCalls.length, 0);

  metaReply = permissionReply('no_permission');
  const got = await (await api(tokenA, `/api/calls/permission?chat_id=${chat.id}`)).json();
  assert.equal(got.request.allowed, false);
  assert.match(got.request.reason, /24 hours/);
});

test("AC1: Meta's request limit drives the reason", async () => {
  const chat = await customerChat();
  metaReply = permissionReply('no_permission', { request: false });
  const got = await (await api(tokenA, `/api/calls/permission?chat_id=${chat.id}`)).json();
  assert.equal(got.request.allowed, false);
  assert.match(got.request.reason, /Limit reached: 1 call requests today/);
});

test('Decision 1: Agents cannot ask or call until the Owner/Admin switch is on; Managers can; only Owner/Admin flip it', async () => {
  const chat = await customerChat();
  assert.equal((await api(agentToken, `/api/chats/${chat.id}/call-permission-request`, { method: 'POST', body: {} })).status, 403);
  assert.equal((await placeCall(agentToken, chat)).res.status, 403);
  const perm = await (await api(agentToken, `/api/calls/permission?chat_id=${chat.id}`)).json();
  assert.equal(perm.canPlace, false);
  assert.equal(perm.call.allowed, false);
  assert.match(perm.call.reason, /Settings > WhatsApp > Voice calls/);
  assert.equal(metaCalls.length, 0, 'no Meta call for a refused role');

  assert.equal((await api(managerToken, `/api/chats/${chat.id}/call-permission-request`, { method: 'POST', body: {} })).status, 201);

  assert.equal((await api(agentToken, '/api/calls/settings', { method: 'PUT', body: { agentsCanCall: true } })).status, 403);
  assert.equal((await api(managerToken, '/api/calls/settings', { method: 'PUT', body: { agentsCanCall: true } })).status, 403);
  const on = await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { agentsCanCall: true } });
  assert.equal(on.status, 200);
  const { rows: audit } = await pool.query("select action from audit_log where action = 'calling_agents_can_call_on' and target like $1", [`${clientA}:%`]);
  assert.equal(audit.length, 1);

  const chat2 = await customerChat();
  assert.equal((await api(agentToken, `/api/chats/${chat2.id}/call-permission-request`, { method: 'POST', body: {} })).status, 201);
  await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { agentsCanCall: false } });
  assert.equal((await api(agentToken, `/api/chats/${chat2.id}/call-permission-request`, { method: 'POST', body: {} })).status, 403);
});

test('AC2/AC3: a permission reply shows in the timeline and never triggers rules, flows, AI or forwarding', async () => {
  const chat = await customerChat();
  await pool.query(
    "update wabas set forward_to_url = 'http://127.0.0.1:9/never', forward_secret = 'test-secret', forward_events = array['message.received'] where phone_number_id = $1",
    [PHONE_ID]
  );
  await pool.query(
    "insert into automation_rules (client_id, title, trigger, action, status) values ($1, 'test', 'allowed', 'Auto reply', 'Enabled'), ($1, 'test2', 'declined', 'Auto reply 2', 'Enabled')",
    [clientA]
  );
  try {
    const reply = (id, r) => webhook('messages', {
      contacts: [{ profile: { name: 'Kavya' }, wa_id: chat.phone }],
      messages: [{ from: chat.phone, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'interactive', context: { id: 'wamid.x' }, interactive: { type: 'call_permission_reply', call_permission_reply: r } }],
    });
    await reply(`wamid.acc.${STAMP}`, { response: 'accept', is_permanent: false, expiration_timestamp: String(Math.floor(Date.now() / 1000) + 7 * 86400), response_source: 'user_action' });
    await reply(`wamid.rej.${STAMP}`, { response: 'reject', response_source: 'user_action' });
    await reply(`wamid.perm.${STAMP}`, { response: 'accept', is_permanent: true, response_source: 'user_action' });

    const { rows } = await pool.query("select body from messages where chat_id = $1 and direction = 'in' order by sent_at, id", [chat.id]);
    const bodies = rows.map((r) => r.body);
    assert.ok(bodies.includes('Allowed calls from you for 7 days'), bodies.join(' | '));
    assert.ok(bodies.includes('Declined calls from you'));
    assert.ok(bodies.includes('Allowed calls from you (no end date)'));

    assert.equal(metaCalls.filter((c) => c.url.includes('/messages')).length, 0, 'no automatic reply sent');
    const { rows: fwd } = await pool.query(
      "select payload->>'message_id' as mid from webhook_deliveries where client_id = $1 and event = 'message.received'",
      [clientA]
    );
    const forwarded = fwd.map((r) => r.mid);
    assert.ok(!forwarded.some((m) => m && (m.startsWith('wamid.acc.') || m.startsWith('wamid.rej.') || m.startsWith('wamid.perm.'))));
    // Control: an ordinary message IS forwarded with this configuration.
    await webhook('messages', {
      contacts: [{ profile: { name: 'Kavya' }, wa_id: chat.phone }],
      messages: [{ from: chat.phone, id: `wamid.ctl.${STAMP}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'ok' } }],
    });
    const { rows: ctl } = await pool.query("select 1 from webhook_deliveries where client_id = $1 and payload->>'message_id' = $2", [clientA, `wamid.ctl.${STAMP}`]);
    assert.equal(ctl.length, 1);
  } finally {
    await pool.query("delete from automation_rules where client_id = $1 and title in ('test', 'test2')", [clientA]);
    await pool.query('delete from webhook_deliveries where client_id = $1', [clientA]);
    await pool.query('update wabas set forward_to_url = null, forward_secret = null, forward_events = null where phone_number_id = $1', [PHONE_ID]);
  }
});

test("AC4/AC5/AC6: placing a call sends connect with the browser's offer, the answer reaches only the caller, and it never rings in the incoming bar", async () => {
  const chat = await customerChat();
  const { res, body } = await placeCall(tokenA, chat);
  assert.equal(res.status, 201);
  const connect = metaCalls.find((c) => c.body?.action === 'connect');
  assert.match(connect.url, new RegExp(`/v24\\.0/${PHONE_ID}/calls$`));
  assert.equal(connect.body.to, chat.phone);
  assert.deepEqual(connect.body.session, { sdp_type: 'offer', sdp: OFFER });
  const row = await callRow(body.id);
  assert.equal(row.direction, 'outbound');
  assert.equal(row.status, 'ringing');
  assert.match(row.meta_call_id, /^wacid\.out\./);

  const ringing = await (await api(tokenA, '/api/calls/ringing')).json();
  assert.ok(!ringing.some((c) => c.id === row.id), 'outgoing call must not ring in the incoming bar');
  assert.equal((await api(managerToken, `/api/calls/${row.id}/answer`, { method: 'POST', body: { sdp: ANSWER } })).status, 409);
  assert.equal((await api(managerToken, `/api/calls/${row.id}/reject`, { method: 'POST' })).status, 409);

  await webhook('calls', { statuses: [{ id: row.meta_call_id, type: 'call', status: 'RINGING', recipient_id: chat.phone, timestamp: '1' }] });
  await webhook('calls', { calls: [{ id: row.meta_call_id, to: chat.phone, from: '15550001111', event: 'connect', direction: 'BUSINESS_INITIATED', timestamp: '2', session: { sdp_type: 'answer', sdp: ANSWER } }] });
  assert.equal((await callRow(row.id)).status, 'connecting');

  const mine = await (await api(tokenA, `/api/calls/${row.id}`)).json();
  assert.equal(mine.answer_sdp, ANSWER);
  const theirs = await (await api(managerToken, `/api/calls/${row.id}`)).json();
  assert.equal(theirs.answer_sdp, undefined, 'only the caller gets the SDP answer');

  assert.equal((await api(managerToken, `/api/calls/${row.id}/connected`, { method: 'POST' })).status, 409);
  await webhook('calls', { statuses: [{ id: row.meta_call_id, type: 'call', status: 'ACCEPTED', recipient_id: chat.phone, timestamp: '3' }] });
  assert.equal((await callRow(row.id)).status, 'in_progress');
  assert.equal((await api(tokenA, `/api/calls/${row.id}/connected`, { method: 'POST' })).status, 200);
  assert.ok((await callRow(row.id)).answered_at);

  metaCalls = [];
  assert.equal((await api(tokenA, `/api/calls/${row.id}/hangup`, { method: 'POST', body: {} })).status, 200);
  assert.deepEqual(metaCalls[0].body, { messaging_product: 'whatsapp', call_id: row.meta_call_id, action: 'terminate' });
  await webhook('calls', { calls: [{ id: row.meta_call_id, to: chat.phone, event: 'terminate', direction: 'BUSINESS_INITIATED', status: 'COMPLETED', duration: 161 }] });
  const done = await callRow(row.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.duration_seconds, 161);
  assert.equal(done.answer_sdp, null);

  const history = await (await api(tokenA, `/api/calls?chat_id=${chat.id}`)).json();
  assert.equal(history[0].direction, 'outbound');
  assert.equal(history[0].answered_by_type, 'owner');
  assert.equal(history[0].offer_sdp, undefined);
});

test('AC5: a declined call is rejected; an unanswered one is missed; cancelling while it rings terminates it', async () => {
  const chat = await customerChat();
  let { body } = await placeCall(tokenA, chat);
  let row = await callRow(body.id);
  await webhook('calls', { statuses: [{ id: row.meta_call_id, type: 'call', status: 'REJECTED', recipient_id: chat.phone, timestamp: '1' }] });
  row = await callRow(row.id);
  assert.equal(row.status, 'rejected');
  assert.equal(row.end_reason, 'Declined by the customer');
  await webhook('calls', { calls: [{ id: row.meta_call_id, event: 'terminate', direction: 'BUSINESS_INITIATED', status: 'COMPLETED' }] });
  assert.equal((await callRow(row.id)).status, 'rejected');

  ({ body } = await placeCall(tokenA, chat));
  row = await callRow(body.id);
  await webhook('calls', { calls: [{ id: row.meta_call_id, event: 'terminate', direction: 'BUSINESS_INITIATED', status: 'COMPLETED' }] });
  assert.equal((await callRow(row.id)).status, 'missed');

  ({ body } = await placeCall(tokenA, chat));
  row = await callRow(body.id);
  metaCalls = [];
  const res = await api(tokenA, `/api/calls/${row.id}/hangup`, { method: 'POST', body: {} });
  assert.equal((await res.json()).status, 'missed');
  assert.equal(metaCalls[0].body.action, 'terminate');
  assert.equal((await callRow(row.id)).end_reason, 'Cancelled before the customer answered');
});

test('One live outgoing call per chat and per person', async () => {
  const chat = await customerChat();
  const chat2 = await customerChat();
  const first = await placeCall(tokenA, chat);
  assert.equal(first.res.status, 201);
  const other = await placeCall(managerToken, chat);
  assert.equal(other.res.status, 409);
  assert.match(other.body.error, /already calling this customer/);
  const again = await placeCall(tokenA, chat2);
  assert.equal(again.res.status, 409);
  assert.match(again.body.error, /already on a call/);
  await api(tokenA, `/api/calls/${first.body.id}/hangup`, { method: 'POST', body: {} });
  assert.equal((await placeCall(managerToken, chat)).res.status, 201);
});

test("Meta refusing the call (no permission) ends it as failed, says why in plain words, and frees the chat", async () => {
  const chat = await customerChat();
  metaReply = (call) => (call.body?.action === 'connect'
    ? { status: 400, body: { error: { message: '(#138006) No approved call permission', code: 138006 } } }
    : okReply(call));
  const { res, body } = await placeCall(tokenA, chat);
  assert.equal(res.status, 502);
  assert.match(body.detail, /has not allowed calls/);
  const { rows } = await pool.query("select status, end_reason from whatsapp_calls where chat_id = $1 and direction = 'outbound'", [chat.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'failed');
  metaReply = okReply;
  assert.equal((await placeCall(tokenA, chat)).res.status, 201);
});

test('AC8: the call back switch sets callback_permission_status on Meta, Owner/Admin only, audited; settings report it', async () => {
  assert.equal((await api(managerToken, '/api/calls/settings', { method: 'PUT', body: { callback: true } })).status, 403);
  const res = await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { callback: true } });
  assert.equal(res.status, 200);
  const set = metaCalls.find((c) => c.method === 'POST' && c.url.includes('/settings'));
  assert.deepEqual(set.body, { calling: { callback_permission_status: 'ENABLED' } });
  const { rows } = await pool.query("select 1 from audit_log where action = 'whatsapp_calling_callback_enabled' and target like $1", [`${clientA}:%`]);
  assert.equal(rows.length, 1);

  metaReply = () => ({ status: 200, body: { calling: { status: 'ENABLED', callback_permission_status: 'ENABLED' } } });
  const got = await (await api(tokenA, '/api/calls/settings')).json();
  assert.equal(got.callback, 'ENABLED');
  assert.equal(got.agentsCanCall, false);

  metaReply = () => ({ status: 400, body: { error: { message: 'Not eligible', code: 100, error_user_msg: 'Calling is not available for this number.' } } });
  const refused = await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { callback: false } });
  assert.equal(refused.status, 502);
  assert.match((await refused.json()).detail, /not available/);
  assert.equal((await api(tokenA, '/api/calls/settings', { method: 'PUT', body: { callback: true, enabled: true } })).status, 400);
});

test('AC9: another client never sees these calls or this chat', async () => {
  const chat = await customerChat();
  const { body } = await placeCall(tokenA, chat);
  assert.equal((await api(tokenB, `/api/calls/${body.id}`)).status, 404);
  assert.equal((await api(tokenB, `/api/calls/${body.id}/hangup`, { method: 'POST', body: {} })).status, 404);
  assert.equal((await api(tokenB, `/api/calls/permission?chat_id=${chat.id}`)).status, 404);
  assert.equal((await api(tokenB, '/api/calls/outbound', { method: 'POST', body: { chat_id: chat.id, sdp: OFFER } })).status, 404);
  await api(tokenA, `/api/calls/${body.id}/hangup`, { method: 'POST', body: {} });
});
