// Recently engaged audience (build-docs/features/recently-engaged-segment.md).
// Test names carry the acceptance-criterion number (AC1-AC7) from that doc.
// Needs a local database (dbSafety refuses the shared production DB).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { compileFilter, InvalidConditionError } = require('../src/utils/segmentFilter');
const { segmentFilterSchema } = require('../src/utils/validate');

const SUITE_PREFIX = '__test_suite__engagedsegment_';
const PASSWORD = 'test-suite-password-12345';
let server, baseUrl, token, clientId, otherToken, otherClientId;
const contacts = {};

const authed = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
const lastReply = (days) => ({ combinator: 'AND', conditions: [{ field: 'last_reply', op: 'within_days', value: days }] });

async function register(suffix) {
  const r = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE_PREFIX}${suffix}`, email: `test-suite-engaged-${suffix}-${Date.now()}@wasi.local`, password: PASSWORD }),
  }).then((x) => x.json());
  return { token: r.token, id: r.client?.id };
}

let phoneSeq = 0;
// A contact plus a chat whose customer last wrote `daysAgo` days ago (null = never wrote).
async function contactWithChat(cId, tkn, name, daysAgo) {
  const phone = `91700${Date.now()}${phoneSeq++}`;
  const contact = await fetch(`${baseUrl}/api/contacts`, { method: 'POST', headers: authed(tkn), body: JSON.stringify({ name, phone }) }).then((r) => r.json());
  await pool.query(
    `insert into chats (client_id, contact_id, name, phone, last_inbound_at)
     values ($1, $2, $3, $4, case when $5::int is null then null else now() - make_interval(days => $5::int) end)`,
    [cId, contact.id, name, phone, daysAgo]
  );
  return contact;
}

async function preview(tkn, filterJson) {
  const res = await fetch(`${baseUrl}/api/contact-segments/preview`, { method: 'POST', headers: authed(tkn), body: JSON.stringify({ filterJson }) });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  ({ token, id: clientId } = await register('main'));
  ({ token: otherToken, id: otherClientId } = await register('other'));
  assert.ok(clientId && otherClientId, 'test clients must register');

  contacts.recent = await contactWithChat(clientId, token, 'Recent', 2);      // in 7/30/90
  contacts.month = await contactWithChat(clientId, token, 'Month', 20);       // in 30/90
  contacts.old = await contactWithChat(clientId, token, 'Old', 200);          // in none
  contacts.never = await contactWithChat(clientId, token, 'Never', null);     // never wrote
  contacts.noChat = await fetch(`${baseUrl}/api/contacts`, { method: 'POST', headers: authed(token), body: JSON.stringify({ name: 'NoChat', phone: `91701${Date.now()}` }) }).then((r) => r.json());
  // Second chat for "Old" that is recent: any qualifying chat counts.
  await pool.query(`insert into chats (client_id, contact_id, name, phone, last_inbound_at) values ($1, $2, 'Old2', $3, now() - interval '60 days')`,
    [clientId, contacts.old.id, `91702${Date.now()}`]);
  // Another client's recent chat must never count.
  await contactWithChat(otherClientId, otherToken, 'OtherRecent', 1);
});

after(async () => {
  await pool.query('delete from clients where id = any($1::uuid[])', [[clientId, otherClientId].filter(Boolean)]);
  await pool.query(`delete from audit_log where target like $1 or target like $2`, [`${clientId}%`, `${otherClientId}%`]).catch(() => {});
  server?.close();
  await pool.end();
});

test('AC1: last_reply accepts whole days 1-365 only', () => {
  assert.equal(segmentFilterSchema.safeParse(lastReply(1)).success, true);
  assert.equal(segmentFilterSchema.safeParse(lastReply(365)).success, true);
  for (const bad of [0, 366, 2.5, '30', -1, null]) {
    assert.equal(segmentFilterSchema.safeParse(lastReply(bad)).success, false, `value ${bad} must be rejected`);
  }
  assert.equal(segmentFilterSchema.safeParse({ combinator: 'AND', conditions: [{ field: 'last_reply', op: 'eq', value: 30 }] }).success, false);
});

test('AC1: compileFilter binds the day count as a parameter and rejects bad input even without the schema', () => {
  const { sql, params } = compileFilter(lastReply(30), { paramOffset: 1 });
  assert.deepEqual(params, [30]);
  assert.match(sql, /make_interval\(days => \$2::int\)/);
  assert.match(sql, /ch\.client_id = contacts\.client_id/);
  assert.throws(() => compileFilter(lastReply(0)), InvalidConditionError);
  assert.throws(() => compileFilter({ combinator: 'AND', conditions: [{ field: 'last_reply', op: 'gt', value: 5 }] }), InvalidConditionError);
});

test('AC2 + AC6: preview counts contacts with a chat inside the window, this client only', async () => {
  assert.equal((await preview(token, lastReply(7))).body.matchingCount, 1);   // Recent
  assert.equal((await preview(token, lastReply(30))).body.matchingCount, 2);  // Recent, Month
  assert.equal((await preview(token, lastReply(90))).body.matchingCount, 3);  // + Old via its second chat
  assert.equal((await preview(token, lastReply(365))).body.matchingCount, 3); // Never and NoChat never match
  assert.equal((await preview(otherToken, lastReply(7))).body.matchingCount, 1);
});

test('AC3: combines with a tag through AND and OR', async () => {
  const tag = await fetch(`${baseUrl}/api/tags`, { method: 'POST', headers: authed(token), body: JSON.stringify({ name: `${SUITE_PREFIX}VIP` }) }).then((r) => r.json());
  for (const c of [contacts.month, contacts.never]) {
    await fetch(`${baseUrl}/api/contacts/${c.id}/tags`, { method: 'POST', headers: authed(token), body: JSON.stringify({ tagId: tag.id }) });
  }
  const conds = [{ field: 'tag', op: 'eq', value: tag.id }, { field: 'last_reply', op: 'within_days', value: 30 }];
  assert.equal((await preview(token, { combinator: 'AND', conditions: conds })).body.matchingCount, 1); // Month
  assert.equal((await preview(token, { combinator: 'OR', conditions: conds })).body.matchingCount, 3);  // Recent, Month, Never
});

test('AC4: a last_reply segment saves and lists like any other segment', async () => {
  const res = await fetch(`${baseUrl}/api/contact-segments`, { method: 'POST', headers: authed(token), body: JSON.stringify({ name: 'Replied in last 30 days', filterJson: lastReply(30) }) });
  assert.equal(res.status, 201);
  const list = await fetch(`${baseUrl}/api/contact-segments`, { headers: authed(token) }).then((r) => r.json());
  const saved = list.find((s) => s.name === 'Replied in last 30 days');
  assert.deepEqual(saved.filter_json, lastReply(30));
  const bad = await fetch(`${baseUrl}/api/contact-segments`, { method: 'POST', headers: authed(token), body: JSON.stringify({ name: 'bad', filterJson: lastReply(0) }) });
  assert.equal(bad.status, 400);
});

test('AC5: resolving the segment for a broadcast audience selects only matching contacts', async () => {
  const { sql, params } = compileFilter(lastReply(30), { paramOffset: 1 });
  const { rows } = await pool.query(`select id from contacts where client_id = $1 and ${sql}`, [clientId, ...params]);
  assert.deepEqual(rows.map((r) => r.id).sort(), [contacts.recent.id, contacts.month.id].sort());
});

test('AC7: existing condition types still compile unchanged', () => {
  const { sql, params } = compileFilter({ combinator: 'AND', conditions: [{ field: 'opt_in_status', op: 'eq', value: 'opted_in' }] });
  assert.equal(sql, '(contacts.opt_in_status = $1)');
  assert.deepEqual(params, ['opted_in']);
});
