// hidden-phone-numbers.md: AC1-AC9, AC11. Real app, local database, Meta faked.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
process.env.META_APP_SECRET = process.env.META_APP_SECRET || 'test-suite-secret';
process.env.PHONE_CHAT_CLIENT_IDS = '*';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const metaClient = require('../src/utils/metaClient');
const { encrypt } = require('../src/utils/encryption');
const { resolveParamValues } = require('../src/utils/templateParamMapping');
const { normalizePhone } = require('../src/utils/csvContacts');
const webhookDeliveriesRepo = require('../src/repositories/webhookDeliveriesRepo');
const forwardRunner = require('../src/services/forwardRunner');

const STAMP = Date.now();
const SUITE = `__test_suite__hidden_${STAMP}`;
const uid = (tag) => `IN.${STAMP}${tag}`;
let n = 0;
const nextPhone = () => `9190${String(STAMP).slice(-6)}${String(n++).padStart(2, '0')}`;
const a = {}; const b = {};
let server, baseUrl, realFetch, originals;
const graph = []; const forwards = [];

async function account(tag) {
  const r = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE}${tag}`, email: `test-suite-hidden-${tag}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((x) => x.json());
  const waba = `${SUITE}waba_${tag}`;
  await wabasRepo.upsertForClient(r.client.id, { waba_id: waba, phone_number_id: `pn${STAMP}${tag}`, status: 'connected',
    access_token_encrypted: encrypt('good-token'), forward_to_url: 'https://crm.example/hook', forward_secret: 's', forward_events: ['message.received'] });
  return { id: r.client.id, token: r.token, waba };
}

async function deliver(acc, field, value) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: acc.waba, changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: 'x' }, ...value } }] }] });
  const signature = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
  return (await fetch(`${baseUrl}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }, body })).status;
}
const now = () => String(Math.floor(Date.now() / 1000));
let m = 0;
// A message as Meta sends it: number and user ID, or the user ID alone.
async function receive(acc, { phone, userId, name = 'Asha', text = 'hi', extra = {} }) {
  const id = `wamid.${SUITE}_${m++}`;
  const status = await deliver(acc, 'messages', {
    contacts: [{ profile: { name }, ...(phone ? { wa_id: phone } : {}), ...(userId ? { user_id: userId } : {}) }],
    messages: [{ id, timestamp: now(), type: 'text', text: { body: text }, ...(phone ? { from: phone } : {}), ...(userId ? { from_user_id: userId } : {}), ...extra }],
  });
  assert.equal(status, 200);
  const { rows } = await pool.query(
    `select m.id, m.chat_id, ch.phone as chat_phone, ct.id as contact_id, ct.phone, ct.wa_user_id, ct.name
     from messages m join chats ch on ch.id = m.chat_id join contacts ct on ct.id = ch.contact_id
     where m.client_id = $1 and m.meta_message_id = $2`, [acc.id, id]);
  return rows[0];
}
const api = (acc, path, body, key) => fetch(`${baseUrl}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key || acc.token}` }, body: JSON.stringify(body),
});
const contactCount = async (acc) => Number((await pool.query('select count(*) from contacts where client_id = $1', [acc.id])).rows[0].count);

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  Object.assign(a, await account('a')); Object.assign(b, await account('b'));
  originals = { enqueue: webhookDeliveriesRepo.enqueue, attempt: forwardRunner.attemptImmediately };
  webhookDeliveriesRepo.enqueue = async (db, row) => { forwards.push(row); return { id: 'x' }; };
  forwardRunner.attemptImmediately = () => {};
  realFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    if (!String(url).startsWith('https://graph.facebook.com/')) return realFetch(url, options);
    graph.push({ url: String(url), body: options.body ? JSON.parse(options.body) : null });
    return new Response(JSON.stringify({ messages: [{ id: `wamid.out_${STAMP}_${graph.length}` }], calls: [{ id: 'c1' }], block_users: { added_users: [{}] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
});

after(async () => {
  global.fetch = realFetch;
  webhookDeliveriesRepo.enqueue = originals.enqueue;
  forwardRunner.attemptImmediately = originals.attempt;
  await pool.query('delete from clients where id = any($1::uuid[])', [[a.id, b.id]]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 + AC2: a hidden sender gets a chat, is forwarded with user_id, and the reply uses recipient', async () => {
  const got = await receive(a, { userId: uid('one'), name: 'Hidden Asha', text: 'are you open?' });
  assert.equal(got.phone, uid('one'));
  assert.equal(got.chat_phone, uid('one'));
  assert.equal(got.name, 'Hidden Asha');
  const { contact } = forwards.at(-1).payload;
  assert.deepEqual(contact, { wa_id: null, name: 'Hidden Asha', user_id: uid('one') });

  const again = await receive(a, { userId: uid('one'), text: 'hello?' });
  assert.equal(again.chat_id, got.chat_id);

  const res = await api(a, `/api/chats/${got.chat_id}/messages`, { body: 'Yes we are' });
  assert.equal(res.status, 201, await res.text());
  const sent = graph.at(-1).body;
  assert.equal(sent.recipient, uid('one'));
  assert.equal(sent.recipient_type, 'individual');
  assert.ok(!('to' in sent));
});

test('AC1: no profile name still works', async () => {
  const got = await receive(a, { userId: uid('noname'), name: null });
  assert.ok(got.name);
  assert.notEqual(got.name, uid('noname'));
});

test('AC2: every sender picks to or recipient', async () => {
  const calls = {
    sendTextMessage: ['x'], sendMediaMessage: [{ kind: 'image', mediaId: '1' }], sendReaction: ['wamid', '👍'],
    sendInteractiveMessage: [{ bodyText: 'x', buttons: [{ id: '1', title: 'A' }] }],
    sendListMessage: [{ bodyText: 'x', buttonText: 'Pick', sections: [{ title: 'S', rows: [{ id: '1', title: 'A' }] }] }],
    sendTemplateMessage: [{ name: 't', language: 'en', components: [] }], sendFlowMessage: [{ flowId: '1', flowToken: 't', bodyText: 'x', cta: 'Go', screen: 'A' }],
    sendProductMessage: [{ type: 'product' }], sendCallPermissionRequest: ['x'], startCall: ['sdp'],
  };
  for (const [fn, args] of Object.entries(calls)) {
    await metaClient[fn]('pn', 'tok', uid('one'), ...args);
    const hidden = graph.at(-1).body;
    assert.equal(hidden.recipient, uid('one'), fn);
    assert.ok(!('to' in hidden), fn);
    await metaClient[fn]('pn', 'tok', '919000000001', ...args);
    const plain = graph.at(-1).body;
    assert.equal(plain.to, '919000000001', fn);
    assert.ok(!('recipient' in plain), fn);
  }
  await metaClient.setBlockedUsers('pn', 'tok', [uid('one'), '919000000001']);
  assert.deepEqual(graph.at(-1).body.block_users, [{ user_id: uid('one') }, { user: '+919000000001' }]);
  await metaClient.getCallPermission('pn', 'tok', uid('one'));
  assert.match(graph.at(-1).url, /call_permissions\?recipient=IN\./);
  await metaClient.getCallPermission('pn', 'tok', '919000000001');
  assert.match(graph.at(-1).url, /call_permissions\?user_wa_id=919000000001/);
});

test('AC3: a known customer who hides their number stays in the same chat', async () => {
  const phone = nextPhone();
  const first = await receive(a, { phone, userId: uid('known') });
  assert.equal(first.wa_user_id, uid('known'));
  const later = await receive(a, { userId: uid('known') });
  assert.equal(later.chat_id, first.chat_id);
  assert.equal(later.phone, phone);
  assert.equal(forwards.at(-1).payload.contact.wa_id, phone);
});

test('AC4: the number becomes visible: same contact, now with the number', async () => {
  const phone = nextPhone();
  const hidden = await receive(a, { userId: uid('reveal') });
  const shown = await receive(a, { phone, userId: uid('reveal') });
  assert.equal(shown.contact_id, hidden.contact_id);
  assert.equal(shown.chat_id, hidden.chat_id);
  assert.equal(shown.phone, phone);
  assert.equal(shown.chat_phone, phone);
  assert.equal(shown.wa_user_id, uid('reveal'));
});

test('AC4: the number already belongs to a saved contact: merged, saved name and running flow and sequence kept', async () => {
  const phone = nextPhone();
  const saved = await receive(a, { phone, name: 'Saved Name', text: 'old message' });
  const hidden = await receive(a, { userId: uid('merge'), name: 'Profile Name', text: 'hidden message' });
  assert.notEqual(hidden.contact_id, saved.contact_id);
  const { rows: [flow] } = await pool.query(`insert into automation_flows (client_id, name) values ($1, 'f') returning id`, [a.id]);
  const { rows: [node] } = await pool.query(`insert into flow_nodes (flow_id, client_id, type, config) values ($1, $2, 'send_text', '{}') returning id`, [flow.id, a.id]);
  await pool.query(`insert into contact_flow_state (client_id, contact_id, flow_id, current_node_id, status) values ($1, $2, $3, $4, 'active')`, [a.id, hidden.contact_id, flow.id, node.id]);
  const { rows: [seq] } = await pool.query(`insert into sequences (client_id, name) values ($1, 's') returning id`, [a.id]);
  await pool.query(`insert into sequence_enrolments (client_id, sequence_id, contact_id) values ($1, $2, $3)`, [a.id, seq.id, hidden.contact_id]);

  const shown = await receive(a, { phone, userId: uid('merge'), name: 'Profile Name', text: 'visible message' });
  assert.equal(shown.contact_id, saved.contact_id);
  assert.equal(shown.name, 'Saved Name');
  assert.equal(shown.wa_user_id, uid('merge'));
  const { rows } = await pool.query(`select body from messages where chat_id = $1 and direction = 'in'`, [shown.chat_id]);
  assert.deepEqual(rows.map((r) => r.body).sort(), ['hidden message', 'old message', 'visible message']);
  assert.equal((await pool.query('select 1 from contacts where id = $1', [hidden.contact_id])).rowCount, 0);
  assert.equal((await pool.query('select 1 from contact_flow_state where contact_id = $1', [saved.contact_id])).rowCount, 1);
  assert.equal((await pool.query('select 1 from sequence_enrolments where contact_id = $1', [saved.contact_id])).rowCount, 1);
});

test('AC4: the number belongs to a contact typed without 91', async () => {
  const phone = nextPhone();
  const { rows: [typed] } = await pool.query(`insert into contacts (client_id, name, phone) values ($1, 'Typed', $2) returning id`, [a.id, phone.slice(2)]);
  await receive(a, { userId: uid('typed') });
  const shown = await receive(a, { phone, userId: uid('typed') });
  assert.equal(shown.contact_id, typed.id);
  assert.equal(shown.phone, phone);
  assert.equal(shown.name, 'Typed');
});

test('AC5: a message with neither number nor ID is skipped, the others are saved', async () => {
  const id = `wamid.${SUITE}_batch`;
  const phone = nextPhone();
  const status = await deliver(a, 'messages', { messages: [
    { id: `${id}1`, timestamp: now(), type: 'text', text: { body: 'lost' } },
    { id: `${id}2`, timestamp: now(), type: 'text', text: { body: 'kept' }, from: phone },
  ] });
  assert.equal(status, 200);
  const { rows } = await pool.query('select body from messages where client_id = $1 and meta_message_id like $2', [a.id, `${id}%`]);
  assert.deepEqual(rows, [{ body: 'kept' }]);
});

test('AC6: phone replies and calls land in the hidden customer\'s chat', async () => {
  const got = await receive(a, { userId: uid('call') });
  assert.equal(await deliver(a, 'smb_message_echoes', { message_echoes: [{ id: `wamid.${SUITE}_echo`, to_user_id: uid('call'), timestamp: now(), type: 'text', text: { body: 'from my phone' } }] }), 200);
  const { rows: [echo] } = await pool.query('select chat_id from messages where client_id = $1 and meta_message_id = $2', [a.id, `wamid.${SUITE}_echo`]);
  assert.equal(echo.chat_id, got.chat_id);

  assert.equal(await deliver(a, 'calls', { contacts: [{ user_id: uid('call'), profile: { name: 'Caller' } }], calls: [{ id: `wacid.${SUITE}`, event: 'connect', direction: 'USER_INITIATED', timestamp: now(), session: { sdp: 'v=0' } }] }), 200);
  const { rows: [call] } = await pool.query('select chat_id, caller_phone, caller_name from whatsapp_calls where client_id = $1 and meta_call_id = $2', [a.id, `wacid.${SUITE}`]);
  assert.deepEqual(call, { chat_id: got.chat_id, caller_phone: null, caller_name: 'Caller' });
});

test('AC7: the Hub API sends to an ID, refuses one-time codes, and still refuses bad numbers', async () => {
  const key = (await (await api(a, '/api/api-keys', { app_name: 'Hidden test' })).json());
  const secret = key.key || key.apiKey || key.api_key;
  const got = await receive(a, { userId: uid('hub') });
  const ok = await api(a, '/api/v1/messages', { to: uid('hub'), type: 'text', body: 'hello' }, secret);
  assert.ok(ok.status < 300, await ok.text());
  assert.equal(graph.at(-1).body.recipient, uid('hub'));
  const { rows } = await pool.query(`select 1 from messages where chat_id = $1 and direction = 'out'`, [got.chat_id]);
  assert.equal(rows.length, 1);

  await pool.query(`insert into message_templates (client_id, name, category, language, body, status, approved_at) values ($1, 'otp', 'Authentication', 'en', '{{1}} is your code', 'approved', now())`, [a.id]);
  const sends = graph.length;
  const otp = await api(a, '/api/v1/messages', { to: uid('hub'), type: 'template', template: 'otp', params: { code: '123456' } }, secret);
  assert.equal((await otp.json()).error.code, 'phone_number_hidden');
  assert.ok(!graph.slice(sends).some((g) => /\/messages/.test(g.url)));

  const consent = await api(a, '/api/v1/contacts/consent', { phone: uid('hub'), status: 'opted_in', method: 'website_form' }, secret);
  assert.equal(consent.status, 200, await consent.text());
  const bad = await api(a, '/api/v1/messages', { to: 'undefined', type: 'text', body: 'x' }, secret);
  assert.equal((await bad.json()).error.code, 'invalid_phone');
});

test('AC8: a changed ID keeps the contact and chat', async () => {
  const before = await receive(a, { userId: uid('old') });
  const changed = await receive(a, { userId: uid('old'), extra: { type: 'system', text: undefined, system: { type: 'user_changed_user_id', user_id: uid('new'), previous_user_id: uid('old') } } });
  assert.equal(changed.contact_id, before.contact_id);
  const later = await receive(a, { userId: uid('new') });
  assert.equal(later.chat_id, before.chat_id);
  assert.equal(later.chat_phone, uid('new'));
});

test('AC9: the same ID in two accounts stays separate', async () => {
  const inA = await receive(a, { userId: uid('both') });
  const countA = await contactCount(a);
  const inB = await receive(b, { userId: uid('both') });
  assert.notEqual(inA.contact_id, inB.contact_id);
  assert.equal(await contactCount(a), countA);
});

test('two first messages at once make one contact', async () => {
  const both = await Promise.all([1, 2].map(() => receive(a, { userId: uid('race') })));
  assert.equal(both[0].contact_id, both[1].contact_id);
});

test('AC11: the ID is never used as a phone number', () => {
  const contact = { name: 'Asha', phone: uid('x') };
  assert.deepEqual(resolveParamValues({ p: { source: 'contact_field', field: 'phone' }, q: { source: 'contact_field', field: 'name' } }, contact), { p: '', q: 'Asha' });
  assert.equal(resolveParamValues({ p: { source: 'contact_field', field: 'phone' } }, { phone: '919000000001' }).p, '919000000001');
  assert.equal(normalizePhone(` ${uid('x')} `), uid('x'));
  assert.equal(normalizePhone('+91 98765.43210'), '919876543210');
});
