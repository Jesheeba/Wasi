// Campaign recipient review (build-docs/features/campaign-recipient-review.md).
// Test names carry the acceptance-criterion number. Server side: the risk
// rule, the audience preview, and excluding contacts at creation.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { recipientRisk } = require('../src/utils/recipientRisk');

const SUITE_PREFIX = '__test_suite__recipreview_';
const PASSWORD = 'test-suite-password-12345';
const UTILITY = `${SUITE_PREFIX}utility`;
const MARKETING = `${SUITE_PREFIX}marketing`;
let server, baseUrl;
const A = {}; const B = {};
let seq = 0;

const authed = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
const ago = (days) => new Date(Date.now() - days * 86400000);

async function register(who) {
  const email = `test-suite-recipreview-${who}-${Date.now()}@wasi.local`;
  const r = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE_PREFIX}${who}`, email, password: PASSWORD }),
  }).then((x) => x.json());
  assert.ok(r.client?.id && r.token, 'register');
  return { id: r.client.id, token: r.token };
}

async function contact(clientId, name, { optIn = 'opted_in', tagId = null } = {}) {
  const phone = `9179${Date.now()}${seq++}`;
  const { rows } = await pool.query(
    'insert into contacts (client_id, name, phone, opt_in_status, tag_id) values ($1, $2, $3, $4, $5) returning id',
    [clientId, name, phone, optIn, tagId]
  );
  return rows[0].id;
}
async function chat(clientId, contactId, lastInbound) {
  const { rows } = await pool.query(
    'insert into chats (client_id, contact_id, name, phone, last_inbound_at) values ($1, $2, $3, $4, $5) returning id',
    [clientId, contactId, 'c', `9178${Date.now()}${seq++}`, lastInbound]
  );
  return rows[0].id;
}

async function preview(who, body) {
  const res = await fetch(`${baseUrl}/api/broadcasts/audience-preview`, { method: 'POST', headers: authed(who.token), body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function createBroadcast(who, body) {
  const res = await fetch(`${baseUrl}/api/broadcasts`, {
    method: 'POST', headers: authed(who.token),
    body: JSON.stringify({ title: `${SUITE_PREFIX}b${seq++}`, templateName: UTILITY, ...body }),
  });
  const json = await res.json();
  assert.equal(res.status, 201, JSON.stringify(json));
  // Keep it away from any runner: these rows only need to exist.
  await pool.query("update broadcasts set status = 'Completed' where id = $1", [json.id]);
  const { rows } = await pool.query('select contact_id from broadcast_recipients where broadcast_id = $1', [json.id]);
  return rows.map((r) => r.contact_id).sort();
}
const ids = (p) => p.body.contacts.map((c) => c.id).sort();
const byId = (p, id) => p.body.contacts.find((c) => c.id === id);

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  Object.assign(A, await register('a'));
  Object.assign(B, await register('b'));

  for (const [name, category] of [[UTILITY, 'Utility'], [MARKETING, 'Marketing']]) {
    await pool.query(
      "insert into message_templates (client_id, name, language, category, status, body) values ($1, $2, 'en', $3, 'approved', 'Plain text, no variables.')",
      [A.id, name, category]
    );
  }
  A.tag = (await pool.query("insert into tags (client_id, name) values ($1, 'T') returning id", [A.id])).rows[0].id;
  // green via contact_tags, yellow via contacts.tag_id, never replied, held back, opted out (untagged)
  A.green = await contact(A.id, 'Green');
  await pool.query('insert into contact_tags (contact_id, tag_id, client_id) values ($1, $2, $3)', [A.green, A.tag, A.id]);
  await chat(A.id, A.green, ago(10));
  A.yellow = await contact(A.id, 'Yellow', { tagId: A.tag });
  await chat(A.id, A.yellow, ago(40));
  A.never = await contact(A.id, 'Never', { tagId: A.tag });
  A.held = await contact(A.id, 'Held', { tagId: A.tag });
  const heldChat = await chat(A.id, A.held, ago(20));
  await pool.query(
    "insert into messages (chat_id, client_id, direction, body, status, meta_error_code, sent_at) values ($1, $2, 'out', 'x', 'failed', 131049, $3)",
    [heldChat, A.id, ago(5)]
  );
  A.out = await contact(A.id, 'Out', { optIn: 'opted_out' });
  A.list = (await pool.query("insert into contact_lists (client_id, name, source) values ($1, 'L', 'manual') returning id", [A.id])).rows[0].id;
  for (const c of [A.green, A.out]) await pool.query('insert into contact_list_members (contact_list_id, contact_id) values ($1, $2)', [A.list, c]);
  const seg = await fetch(`${baseUrl}/api/contact-segments`, {
    method: 'POST', headers: authed(A.token),
    body: JSON.stringify({ name: 'recent', filterJson: { combinator: 'AND', conditions: [{ field: 'last_reply', op: 'within_days', value: 30 }] } }),
  }).then((r) => r.json());
  A.segment = seg.id;
  assert.ok(A.segment, 'segment saved');

  B.tag = (await pool.query("insert into tags (client_id, name) values ($1, 'T') returning id", [B.id])).rows[0].id;
  B.contact = await contact(B.id, 'OtherClient', { tagId: B.tag });
  B.list = (await pool.query("insert into contact_lists (client_id, name, source) values ($1, 'L', 'manual') returning id", [B.id])).rows[0].id;
  await pool.query('insert into contact_list_members (contact_list_id, contact_id) values ($1, $2)', [B.list, B.contact]);
});

after(async () => {
  for (const c of [A.id, B.id]) if (c) await pool.query('delete from clients where id = $1', [c]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

// ---------- AC1: the colour rule ----------
test('AC1: replied 10 days ago is green; 40 days or never is yellow', () => {
  const now = Date.now();
  const opts = { marketing: false, now };
  assert.equal(recipientRisk({ opt_in_status: 'unknown', last_inbound_at: ago(10) }, opts).level, 'green');
  assert.equal(recipientRisk({ opt_in_status: 'unknown', last_inbound_at: ago(40) }, opts).level, 'yellow');
  assert.match(recipientRisk({ opt_in_status: 'unknown', last_inbound_at: null }, opts).reason, /never replied/);
});

test('AC1: opted out is red for Marketing, not for Utility', () => {
  const row = { opt_in_status: 'opted_out', last_inbound_at: ago(3) };
  assert.equal(recipientRisk(row, { marketing: true, attested: true }).level, 'red');
  assert.equal(recipientRisk(row, { marketing: false }).level, 'green');
});

test('AC1: Marketing to a not-opted-in contact is red only without the account attestation', () => {
  const row = { opt_in_status: 'unknown', last_inbound_at: ago(3) };
  assert.match(recipientRisk(row, { marketing: true, attested: false }).reason, /Not opted in/);
  assert.equal(recipientRisk(row, { marketing: true, attested: true }).level, 'green');
});

test('AC1: held back by Meta with no reply since is red for Marketing only; a later reply wins', () => {
  const held = { opt_in_status: 'opted_in', last_inbound_at: ago(20), held_back_at: ago(5) };
  assert.match(recipientRisk(held, { marketing: true, attested: true }).reason, /held back/);
  assert.equal(recipientRisk(held, { marketing: false }).level, 'green');
  const repliedAfter = { opt_in_status: 'opted_in', last_inbound_at: ago(2), held_back_at: ago(5) };
  assert.equal(recipientRisk(repliedAfter, { marketing: true, attested: true }).level, 'green');
});

// ---------- AC2: preview = real recipients ----------
test('AC2: tag preview lists exactly the contacts a broadcast to that tag creates, with colours', async () => {
  const p = await preview(A, { tag_id: A.tag, templateName: UTILITY });
  assert.equal(p.status, 200);
  assert.deepEqual(ids(p), [A.green, A.yellow, A.never, A.held].sort());
  assert.deepEqual(ids(p), await createBroadcast(A, { tag_id: A.tag }));
  assert.deepEqual(p.body.counts, { green: 2, yellow: 2, red: 0 }); // Utility: held-back does not count
  assert.equal(p.body.total, 4);
  assert.equal(p.body.truncated, false);
});

test('AC2: Marketing marks held-back and opted-out contacts red and lists red first', async () => {
  const p = await preview(A, { templateName: MARKETING });
  assert.deepEqual(p.body.counts, { green: 1, yellow: 2, red: 2 });
  assert.equal(byId(p, A.held).level, 'red');
  assert.equal(byId(p, A.out).level, 'red');
  assert.deepEqual(p.body.contacts.slice(0, 2).map((c) => c.level), ['red', 'red']);
});

test('AC2: list and segment previews match the recipients created for them', async () => {
  const list = await preview(A, { contact_list_id: A.list, templateName: UTILITY });
  assert.deepEqual(ids(list), [A.green, A.out].sort());
  assert.deepEqual(ids(list), await createBroadcast(A, { contact_list_id: A.list }));
  const seg = await preview(A, { segment_id: A.segment, templateName: UTILITY });
  assert.deepEqual(ids(seg), [A.green, A.held].sort());
  assert.deepEqual(ids(seg), await createBroadcast(A, { segment_id: A.segment }));
});

test("AC2: another client's contacts, list or segment never appear", async () => {
  const everyone = await preview(A, { templateName: UTILITY });
  assert.equal(everyone.body.total, 5);
  assert.ok(!ids(everyone).includes(B.contact));
  assert.equal((await preview(A, { contact_list_id: B.list, templateName: UTILITY })).body.total, 0);
  assert.equal((await preview(B, { segment_id: A.segment, templateName: UTILITY })).status, 404);
  assert.equal((await preview(A, { tag_id: A.tag, contact_list_id: A.list, templateName: UTILITY })).status, 400);
});

// ---------- AC3: excluding contacts ----------
test('AC3: excludeContactIds leaves those contacts out', async () => {
  assert.deepEqual(await createBroadcast(A, { tag_id: A.tag, excludeContactIds: [A.held, A.never] }), [A.green, A.yellow].sort());
});

test("AC3: excluding another client's or a non-audience contact changes nothing", async () => {
  assert.deepEqual(await createBroadcast(A, { tag_id: A.tag, excludeContactIds: [B.contact, A.out] }), [A.green, A.yellow, A.never, A.held].sort());
});

test('AC3: a bad excludeContactIds value is rejected', async () => {
  const res = await fetch(`${baseUrl}/api/broadcasts`, {
    method: 'POST', headers: authed(A.token),
    body: JSON.stringify({ title: `${SUITE_PREFIX}bad`, templateName: UTILITY, excludeContactIds: ['not-a-uuid'] }),
  });
  assert.equal(res.status, 400);
});
