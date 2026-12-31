// inbox-shared-location-contacts.md: AC1-AC5. Real webhook, local database.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
process.env.META_APP_SECRET = process.env.META_APP_SECRET || 'test-suite-secret';
process.env.PHONE_CHAT_CLIENT_IDS = '*';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const { encrypt } = require('../src/utils/encryption');
const { sharedContent } = require('../src/utils/sharedMessage');
const aiAgentRunner = require('../src/services/aiAgentRunner');
const flowEngine = require('../src/services/flowEngine');
const webhookDeliveriesRepo = require('../src/repositories/webhookDeliveriesRepo');
const forwardRunner = require('../src/services/forwardRunner');

const SUITE = '__test_suite__shared_';
const WABA_ID = `${SUITE}waba_${Date.now()}`;
const PHONE = '919000000071';
const PLACE = { latitude: 12.9249, longitude: 80.1, name: 'Tambaram office', address: '1 Main Road' };
const CARD = { name: { formatted_name: 'Ravi Kumar' }, org: { company: 'RK Bricks' }, phones: [{ phone: '+91 90000 00072', type: 'CELL' }], emails: [{ email: 'ravi@example.com' }] };
let server, baseUrl, clientId, token;
const bodies = [], forwards = [];
const originals = {
  ai: aiAgentRunner.enqueueIfEligible, evaluate: flowEngine.evaluate, enqueue: webhookDeliveriesRepo.enqueue, attempt: forwardRunner.attemptImmediately,
};

async function deliver(field, value, id) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA_ID, changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: `${SUITE}pn` }, ...value } }] }] });
  const signature = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
  const res = await fetch(`${baseUrl}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }, body });
  assert.equal(res.status, 200);
  return (await pool.query('select * from messages where client_id = $1 and meta_message_id = $2', [clientId, id])).rows[0];
}
const wamid = (tag) => `wamid.${SUITE}${tag}_${Date.now()}`;
const receive = (msg) => deliver('messages', { contacts: [{ wa_id: PHONE, profile: { name: 'Asha' } }], messages: [{ from: PHONE, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] }, msg.id);

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  const reg = await fetch(`${baseUrl}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: SUITE, email: `test-suite-shared-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }) }).then((r) => r.json());
  clientId = reg.client.id; token = reg.token;
  await wabasRepo.upsertForClient(clientId, { waba_id: WABA_ID, phone_number_id: `${SUITE}pn`, status: 'connected',
    access_token_encrypted: encrypt('t'), forward_to_url: 'https://crm.example/hook', forward_secret: 's', forward_events: ['message.received'] });
  aiAgentRunner.enqueueIfEligible = async () => {};
  flowEngine.evaluate = async (db, c, contact, chat, msg, body) => { bodies.push(body); return { handled: false, how: null }; };
  webhookDeliveriesRepo.enqueue = async (db, row) => { forwards.push(JSON.stringify(row)); return { id: 'x' }; };
  forwardRunner.attemptImmediately = () => {};
});

after(async () => {
  aiAgentRunner.enqueueIfEligible = originals.ai;
  flowEngine.evaluate = originals.evaluate;
  webhookDeliveriesRepo.enqueue = originals.enqueue;
  forwardRunner.attemptImmediately = originals.attempt;
  await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1: a location is stored and returned to the inbox', async () => {
  const m = await receive({ id: wamid('loc'), type: 'location', location: PLACE });
  assert.deepEqual(m.shared, { kind: 'location', ...PLACE });
  const list = await fetch(`${baseUrl}/api/chats/${m.chat_id}/messages`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
  assert.deepEqual(list.find((x) => x.id === m.id).shared, m.shared);
});

test('AC2: contact cards are stored with name, company, numbers and emails', async () => {
  const m = await receive({ id: wamid('card'), type: 'contacts', contacts: [CARD, { name: { first_name: 'Mala' }, phones: [{ wa_id: '919000000073' }] }] });
  assert.deepEqual(m.shared, { kind: 'contacts', more: 0, contacts: [
    { name: 'Ravi Kumar', company: 'RK Bricks', phones: ['+91 90000 00072'], emails: ['ravi@example.com'] },
    { name: 'Mala', company: null, phones: ['919000000073'], emails: [] },
  ] });
});

test('AC3: rules, flows and connected apps get exactly what they got before', async () => {
  assert.deepEqual(bodies.slice(0, 2), ['[location]', '[contacts]']);
  assert.equal(forwards.length, 2);
  for (const f of forwards) assert.doesNotMatch(f, /"shared"|Tambaram|Ravi/);
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const key = await fetch(`${baseUrl}/api/api-keys`, { method: 'POST', headers: auth, body: JSON.stringify({ app_name: 'crm' }) }).then((r) => r.json());
  const [chat] = await fetch(`${baseUrl}/api/chats`, { headers: auth }).then((r) => r.json());
  const res = await fetch(`${baseUrl}/api/v1/conversations/${chat.id}/messages`, { headers: { Authorization: `Bearer ${key.key || key.api_key || key.apiKey}` } });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /\[location\]/);
  assert.doesNotMatch(text, /"shared"|Tambaram|Ravi/);
});

test('AC4: bad or missing details never lose the message', async () => {
  const bad = [
    { type: 'location', location: { latitude: 91, longitude: 0 } }, { type: 'location', location: { latitude: 'x', longitude: 1 } }, { type: 'location' },
    { type: 'contacts', contacts: [null, {}, { phones: 'x' }] }, { type: 'contacts' }, { type: 'text', text: { body: 'hi' } }, null,
  ];
  for (const b of bad) assert.equal(sharedContent(b), null);
  assert.equal(sharedContent({ type: 'location', location: { latitude: 0, longitude: '0' } }).longitude, 0);
  const many = sharedContent({ type: 'contacts', contacts: Array.from({ length: 25 }, () => CARD) });
  assert.deepEqual([many.contacts.length, many.more], [20, 5]);
  const m = await receive({ id: wamid('bad'), type: 'location', location: { latitude: 999, longitude: 0 } });
  assert.equal(m.body, '[location]');
  assert.equal(m.shared, null);
});

test('AC5: a second copy fills an unsupported message, and a location sent from the business phone is kept', async () => {
  const id = wamid('late');
  assert.equal((await receive({ id, type: 'unsupported', errors: [{ code: 131060 }] })).shared, null);
  assert.equal((await receive({ id, type: 'location', location: PLACE })).shared.name, 'Tambaram office');
  const echoId = wamid('echo');
  const echo = await deliver('smb_message_echoes', { message_echoes: [{ id: echoId, from: '919000000099', to: PHONE, timestamp: String(Math.floor(Date.now() / 1000)), type: 'location', location: PLACE }] }, echoId);
  assert.equal(echo.direction, 'out');
  assert.equal(echo.shared.kind, 'location');
});
