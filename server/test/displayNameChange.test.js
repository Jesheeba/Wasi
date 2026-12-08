// Display name change (build-docs/features/display-name-change.md). Test
// names start with the acceptance criterion they cover (AC1-AC6). Meta is
// faked by stubbing global.fetch for graph.facebook.com; local test DB,
// disposable client deleted in after().
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');
const authTokensRepo = require('../src/repositories/authTokensRepo');

const PREFIX = '__test_suite__dn_';
const EMAIL = `test-suite-dn-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const WABA_ID = `${PREFIX}waba_${Date.now()}`;
const PHONE_ID = `${PREFIX}phone_${Date.now()}`;
const DISPLAY_PHONE = '+91 73395 00001';
let server, base, token, clientId, wabaRowId;
const teamIds = [];
const realFetch = global.fetch;

// Fake Meta state for this one number.
let meta;
let calls;
let failRegister;
let failPin;

function metaPath(u) { return new URL(u).pathname.replace(/^\/v[\d.]+/, ''); }

before(async () => {
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, opts);
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : null;
    const p = metaPath(u);
    calls.push({ method, path: p, body });
    const reply = (status, json) => new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
    if (p === `/${PHONE_ID}/register` && method === 'POST') {
      return failRegister ? reply(400, { error: { message: 'Register refused (test)' } }) : reply(200, { success: true });
    }
    if (p === `/${PHONE_ID}` && method === 'POST' && body?.pin) {
      return failPin ? reply(400, { error: { message: 'PIN retired (test)' } }) : reply(200, { success: true });
    }
    if (p === `/${PHONE_ID}` && method === 'POST' && body?.new_display_name) {
      meta.new_display_name = body.new_display_name;
      meta.new_name_status = 'PENDING_REVIEW';
      return reply(200, { success: true });
    }
    if (p === `/${PHONE_ID}` && method === 'GET') return reply(200, { id: PHONE_ID, ...meta });
    return reply(404, { error: { message: `unexpected ${method} ${p}` } });
  };
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  const reg = await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${PREFIX}client`, email: EMAIL, password: PASSWORD }),
  }).then((r) => r.json());
  token = reg.token;
  clientId = reg.client.id;
  wabaRowId = (await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, display_phone_number, status, access_token_encrypted, registration_is_on_biz_app)
     values ($1, $2, $3, $4, 'connected', $5, false) returning id`,
    [clientId, WABA_ID, PHONE_ID, DISPLAY_PHONE, encrypt('fake-token')]
  )).rows[0].id;
});

after(async () => {
  global.fetch = realFetch;
  await new Promise((r) => server.close(r));
  if (teamIds.length) await pool.query('delete from auth_tokens where subject_id = any($1::uuid[])', [teamIds]).catch(() => {});
  if (clientId) {
    await pool.query('delete from audit_log where target like $1', [`${clientId}%`]);
    await pool.query('delete from audit_log where target like $1', [`${WABA_ID}%`]);
    await pool.query('delete from clients where id = $1', [clientId]);
  }
  await pool.end();
});

beforeEach(async () => {
  meta = { verified_name: 'Sirah Test Co', name_status: 'APPROVED', is_on_biz_app: false };
  calls = [];
  failRegister = false;
  failPin = false;
  await pool.query(
    `update wabas set display_name = null, display_name_requested = null, display_name_decision = null, display_name_rejection_reason = null,
       display_name_decided_at = null, display_name_reregistered_at = null, display_name_error = null where id = $1`,
    [wabaRowId]
  );
});

const api = (p, opts = {}, t = token) => realFetch(`${base}${p}`, { ...opts, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' } });
const wabaRow = async () => (await pool.query('select * from wabas where id = $1', [wabaRowId])).rows[0];
const registerCalls = () => calls.filter((c) => c.path === `/${PHONE_ID}/register`);

async function postNameWebhook(value) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA_ID, changes: [{ field: 'phone_number_name_update', value }] }] });
  const signature = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex');
  const res = await realFetch(`${base}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }, body });
  assert.equal(res.status, 200);
}

async function waitFor(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('condition not met in time');
}

async function teamMemberToken(role) {
  const created = await api('/api/team-members', {
    method: 'POST', body: JSON.stringify({ name: `${PREFIX}${role}`, email: `${PREFIX}${role}-${Date.now()}@wasi.local`, role }),
  }).then((r) => r.json());
  teamIds.push(created.id);
  const invite = await authTokensRepo.create('team_member', created.id, 'team_invite', 60);
  const res = await realFetch(`${base}/api/auth/team/accept-invite`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invite, password: PASSWORD }),
  });
  assert.equal(res.status, 200);
  return (await res.json()).token;
}

test('AC1 the live Meta name is returned and saved, replacing the placeholder', async () => {
  const res = await api('/api/whatsapp-tools/display-name');
  assert.equal(res.status, 200);
  const st = await res.json();
  assert.equal(st.name, 'Sirah Test Co');
  assert.equal(st.editable, true);
  assert.equal((await wabaRow()).display_name, 'Sirah Test Co');
});

test('AC2 a new name is sent to Meta and shows as pending', async () => {
  const res = await api('/api/whatsapp-tools/display-name', { method: 'POST', body: JSON.stringify({ name: '  Sirah   Digital ' }) });
  assert.equal(res.status, 200);
  const st = await res.json();
  assert.equal(st.pendingName, 'Sirah Digital');
  assert.equal(st.pendingStatus, 'PENDING_REVIEW');
  assert.deepEqual(calls.find((c) => c.method === 'POST').body, { new_display_name: 'Sirah Digital' });
  const row = await wabaRow();
  assert.equal(row.display_name_requested, 'Sirah Digital');
  assert.equal(row.display_name_decision, 'PENDING');
});

test('AC2 the current name, a too-short name, or emoji are refused without a Meta request', async () => {
  for (const name of ['sirah test co', 'ab', 'Sirah 🚀']) {
    const res = await api('/api/whatsapp-tools/display-name', { method: 'POST', body: JSON.stringify({ name }) });
    assert.equal(res.status, 400, name);
  }
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0);
});

test('AC2 Meta refusing the name is shown with Meta\'s reason', async () => {
  const saved = global.fetch;
  global.fetch = async (url, opts = {}) => (String(url).includes('graph.facebook.com') && opts.method === 'POST'
    ? new Response(JSON.stringify({ error: { message: 'x', error_user_msg: 'Limit of 10 changes reached' } }), { status: 400 })
    : saved(url, opts));
  try {
    const res = await api('/api/whatsapp-tools/display-name', { method: 'POST', body: JSON.stringify({ name: 'Sirah Digital' }) });
    assert.equal(res.status, 502);
    assert.match((await res.json()).detail, /Limit of 10/);
    assert.equal((await wabaRow()).display_name_requested, null);
  } finally { global.fetch = saved; }
});

test('AC3 a WhatsApp Business app number cannot be changed here and is never re-registered', async () => {
  meta.is_on_biz_app = true;
  const st = await (await api('/api/whatsapp-tools/display-name')).json();
  assert.equal(st.editable, false);
  const res = await api('/api/whatsapp-tools/display-name', { method: 'POST', body: JSON.stringify({ name: 'Sirah Digital' }) });
  assert.equal(res.status, 409);
  // Even an approval requested earlier must not reach /register.
  await pool.query(`update wabas set display_name_requested = 'Sirah Digital', display_name_decision = 'PENDING' where id = $1`, [wabaRowId]);
  await postNameWebhook({ display_phone_number: '917339500001', decision: 'APPROVED', requested_verified_name: 'Sirah Digital', rejection_reason: 'NONE' });
  await waitFor(async () => Boolean((await wabaRow()).display_name_error));
  assert.equal(registerCalls().length, 0);
  assert.equal(calls.filter((c) => c.body?.pin).length, 0);
  const after = await (await api('/api/whatsapp-tools/display-name')).json();
  assert.equal(after.needsFinish, false, 'no finish button for app numbers');
});

test('AC4 approval of a name requested from Wasi re-registers the number once, with a fresh PIN', async () => {
  await pool.query(`update wabas set display_name_requested = 'Sirah Digital', display_name_decision = 'PENDING' where id = $1`, [wabaRowId]);
  meta.verified_name = 'Sirah Digital';
  const value = { display_phone_number: '917339500001', decision: 'APPROVED', requested_verified_name: 'Sirah Digital', rejection_reason: 'NONE' };
  await postNameWebhook(value);
  await waitFor(async () => Boolean((await wabaRow()).display_name_reregistered_at));
  const pinCall = calls.find((c) => c.body?.pin);
  assert.match(pinCall.body.pin, /^\d{6}$/);
  assert.equal(registerCalls().length, 1);
  assert.equal(registerCalls()[0].body.pin, pinCall.body.pin);
  const row = await wabaRow();
  assert.equal(row.display_name, 'Sirah Digital');
  assert.equal(row.display_name_rejection_reason, null, '"NONE" is stored as no reason');
  // Meta redelivers: no second re-registration.
  await postNameWebhook(value);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(registerCalls().length, 1);
});

test('AC4 a rejection is stored with its reason and nothing is re-registered', async () => {
  await pool.query(`update wabas set display_name_requested = 'SIRAH!!', display_name_decision = 'PENDING' where id = $1`, [wabaRowId]);
  await postNameWebhook({ display_phone_number: '917339500001', decision: 'REJECTED', requested_verified_name: 'SIRAH!!', rejection_reason: 'NAME_FORMAT_UNACCEPTABLE' });
  const st = await (await api('/api/whatsapp-tools/display-name')).json();
  assert.equal(st.decision, 'REJECTED');
  assert.equal(st.rejectionReason, 'NAME_FORMAT_UNACCEPTABLE');
  assert.equal(registerCalls().length, 0);
});

test('AC4 a webhook for another number, or an approval not requested from Wasi, is not auto-finished', async () => {
  await postNameWebhook({ display_phone_number: '910000000000', decision: 'APPROVED', requested_verified_name: 'Other', rejection_reason: 'NONE' });
  assert.equal((await wabaRow()).display_name_decision, null, 'other number ignored');
  await postNameWebhook({ display_phone_number: '917339500001', decision: 'APPROVED', requested_verified_name: 'Changed In Manager', rejection_reason: 'NONE' });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(registerCalls().length, 0);
  const st = await (await api('/api/whatsapp-tools/display-name')).json();
  assert.equal(st.needsFinish, true, 'offered as a button instead');
  assert.ok(st.finishBy);
});

test('AC5 Manager and Agent cannot change the name; Manager can see it, Agent cannot', async () => {
  const manager = await teamMemberToken('Manager');
  const agent = await teamMemberToken('Agent');
  assert.equal((await api('/api/whatsapp-tools/display-name', {}, manager)).status, 200);
  assert.equal((await api('/api/whatsapp-tools/display-name', { method: 'POST', body: JSON.stringify({ name: 'Sirah Digital' }) }, manager)).status, 403);
  assert.equal((await api('/api/whatsapp-tools/display-name/finish', { method: 'POST' }, manager)).status, 403);
  assert.equal((await api('/api/whatsapp-tools/display-name', {}, agent)).status, 403);
  const admin = await teamMemberToken('Admin');
  const res = await api('/api/whatsapp-tools/display-name', { method: 'POST', body: JSON.stringify({ name: 'Sirah Digital' }) }, admin);
  assert.equal(res.status, 200);
});

test('AC6 a failed re-registration is kept visible and can be retried from the button', async () => {
  await pool.query(`update wabas set display_name_requested = 'Sirah Digital', display_name_decision = 'PENDING' where id = $1`, [wabaRowId]);
  failRegister = true;
  failPin = true;
  await postNameWebhook({ display_phone_number: '917339500001', decision: 'APPROVED', requested_verified_name: 'Sirah Digital', rejection_reason: 'NONE' });
  await waitFor(async () => Boolean((await wabaRow()).display_name_error));
  let st = await (await api('/api/whatsapp-tools/display-name')).json();
  assert.equal(st.needsFinish, true);
  assert.match(st.error, /Register refused.*PIN retired/);
  const days = (new Date(st.finishBy) - Date.now()) / 86400000;
  assert.ok(days > 13.9 && days <= 14, 'finish-by is 14 days after approval');

  failRegister = false;
  meta.verified_name = 'Sirah Digital';
  const res = await api('/api/whatsapp-tools/display-name/finish', { method: 'POST' });
  assert.equal(res.status, 200);
  st = await res.json();
  assert.equal(st.needsFinish, false);
  assert.equal(st.error, null);
  assert.equal(registerCalls().length, 2);
  // Nothing left to finish now.
  assert.equal((await api('/api/whatsapp-tools/display-name/finish', { method: 'POST' })).status, 409);
});
