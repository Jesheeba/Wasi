// One contact per WhatsApp number (build-docs/features/phone-duplicates.md).
// Real DB (LOCAL Postgres), disposable test client, ephemeral port, no Meta call.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { withIndiaCode, parseContactsCsv } = require('../src/utils/csvContacts');
const contactsRepo = require('../src/repositories/contactsRepo');
const chatsRepo = require('../src/repositories/chatsRepo');
const { findPairs, mergeContacts } = require('../src/services/contactMerge');

let server, baseUrl, token, clientId;
const stamp = String(Date.now()).slice(-6);
const num = (k) => `9${stamp}${String(k).padStart(3, '0')}`; // 10 digits, starts with 9
const auth = () => ({ Authorization: `Bearer ${token}` });
const json = async (method, path, body) => {
  const r = await fetch(`${baseUrl}${path}`, { method, headers: { ...auth(), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const contactByPhone = (phone) => pool.query('select * from contacts where client_id = $1 and phone = $2', [clientId, phone]).then((r) => r.rows[0]);
const insertContact = (name, phone, extra = {}) => pool.query(
  `insert into contacts (client_id, name, phone, opt_in_status, tag_id, wa_id) values ($1, $2, $3, $4, $5, $6) returning *`,
  [clientId, name, phone, extra.opt || 'unknown', extra.tagId || null, extra.waId || null]
).then((r) => r.rows[0]);

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  const r = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__phonedup', email: `test-suite-phonedup-${stamp}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((x) => x.json());
  token = r.token; clientId = r.client.id;
});

after(async () => {
  await pool.query("delete from clients where name = '__test_suite__phonedup'");
  server.close();
  await pool.end();
});

test('withIndiaCode: typed Indian numbers get 91, numbers with + or 00 keep their code', () => {
  assert.equal(withIndiaCode('9876543210'), '919876543210');
  assert.equal(withIndiaCode('09876543210'), '919876543210');
  assert.equal(withIndiaCode('98765 43210'), '919876543210');
  assert.equal(withIndiaCode('+91 98765-43210'), '919876543210');
  assert.equal(withIndiaCode('919876543210'), '919876543210');
  assert.equal(withIndiaCode('+6591234567'), '6591234567');
  assert.equal(withIndiaCode('0065 9123 4567'), '6591234567');
  assert.equal(withIndiaCode('97412345678'), '97412345678');
  assert.equal(withIndiaCode('12345'), '12345');
});

test('AC1 CSV: 10-digit and 0-prefixed become 91..., same person in one file deduped, +65 kept, count reported', async () => {
  const parsed = parseContactsCsv(`name,phone\nA,${num(1)}\nA again,0${num(1)}\nSG,+6591234567\n`);
  assert.deepEqual(parsed.validRows.map((r) => r.phone), [`91${num(1)}`, '6591234567']);
  assert.equal(parsed.codeAdded, 1);
  assert.match(parsed.errors[0].reason, /Duplicate/);

  const form = new FormData();
  form.append('file', new Blob([`name,phone\nCSV One,${num(2)}\nCSV Two,+65 9123 4568\n`], { type: 'text/csv' }), 'c.csv');
  const res = await fetch(`${baseUrl}/api/contacts/import`, { method: 'POST', headers: auth(), body: form }).then((r) => r.json());
  assert.equal(res.importedCount, 2);
  assert.equal(res.codeAdded, 1);
  assert.ok(await contactByPhone(`91${num(2)}`));
  assert.ok(await contactByPhone('6591234568'));
});

test('AC2 Add Contact saves the full number, refuses junk, and a typed duplicate is caught', async () => {
  const added = await json('POST', '/api/contacts', { name: 'Typed', phone: `${num(3).slice(0, 5)} ${num(3).slice(5)}` });
  assert.equal(added.status, 201);
  assert.equal(added.data.phone, `91${num(3)}`);
  assert.equal((await json('POST', '/api/contacts', { name: 'Junk', phone: 'abc' })).status, 400);
  assert.equal((await json('POST', '/api/contacts', { name: 'Again', phone: `+91${num(3)}` })).status, 409);
  const edited = await json('PATCH', `/api/contacts/${added.data.id}`, { phone: `0${num(4)}` });
  assert.equal(edited.data.phone, `91${num(4)}`);
});

test('AC3 a full 91XXXXXXXXXX number reuses the contact typed as XXXXXXXXXX; never a +65 contact that came from WhatsApp', async () => {
  const saved = await insertContact('Saved Name', num(5));
  const chat = await chatsRepo.findOrCreateByContact(pool, clientId, saved);
  const viaWhatsApp = await contactsRepo.upsertByPhone(pool, clientId, { phone: `91${num(5)}`, name: 'WA Profile', wa_id: `91${num(5)}` });
  assert.equal(viaWhatsApp.id, saved.id);
  assert.equal(viaWhatsApp.phone, `91${num(5)}`);
  assert.equal(viaWhatsApp.name, 'Saved Name');
  assert.equal((await pool.query('select phone from chats where id = $1', [chat.id])).rows[0].phone, `91${num(5)}`);

  // Lead Ads / WooCommerce / Hub API (no wa_id) reuse the typed contact too.
  const typedLead = await insertContact('Lead typed', num(6));
  const lead = await contactsRepo.upsertByPhone(pool, clientId, { phone: `91${num(6)}`, name: 'Lead' });
  assert.equal(lead.id, typedLead.id);
  assert.equal(lead.phone, `91${num(6)}`);

  // A contact that came from WhatsApp as +65 9123 0000 is a different person from Indian 91 6591230000.
  const sg = await insertContact('Singapore', '6591230000', { waId: '6591230000' });
  const indian = await contactsRepo.upsertByPhone(pool, clientId, { phone: '916591230000', name: 'x', wa_id: '916591230000' });
  assert.notEqual(indian.id, sg.id);
  assert.equal((await contactByPhone('6591230000'))?.id, sg.id, 'the WhatsApp-confirmed +65 contact keeps its number');
  // The same digits typed by hand (no wa_id) are an Indian number missing 91, so they are adopted.
  const typed = await insertContact('Typed 65', '6591230001');
  assert.equal((await contactsRepo.upsertByPhone(pool, clientId, { phone: '916591230001', name: 'x', wa_id: '916591230001' })).id, typed.id);
});

test('AC4 merge folds the short copy into the 91 contact: tags, fields, lists, consent, chat history, saved name', async () => {
  const tag = (await json('POST', '/api/tags', { name: `Course ${stamp}` })).data;
  const attr = (await json('POST', '/api/contact-attributes', { name: `course_${stamp}`, type: 'text' })).data;
  const list = (await json('POST', '/api/contact-lists', { name: `List ${stamp}` })).data;
  const drop = await insertContact('Priya (saved)', num(7), { opt: 'opted_out', tagId: tag.id });
  const keep = await insertContact(`91${num(7)}`, `91${num(7)}`);
  await pool.query('insert into contact_tags (client_id, contact_id, tag_id) values ($1, $2, $3)', [clientId, drop.id, tag.id]);
  await pool.query('insert into contact_attribute_values (client_id, contact_id, attribute_id, value) values ($1, $2, $3, $4)', [clientId, drop.id, attr.id, 'Python']);
  await pool.query('insert into contact_list_members (contact_list_id, contact_id) values ($1, $2)', [list.id, drop.id]);
  await pool.query(`insert into consent_events (client_id, contact_id, event, source) values ($1, $2, 'opted_out', 'test')`, [clientId, drop.id]);
  const dropChat = await chatsRepo.create(pool, clientId, { name: drop.name, phone: drop.phone, contact_id: drop.id, unread_count: 1 });
  const keepChat = await chatsRepo.create(pool, clientId, { name: keep.name, phone: keep.phone, contact_id: keep.id, unread_count: 2 });
  await pool.query(`insert into messages (client_id, chat_id, direction, body, status) values ($1, $2, 'out', 'campaign', 'read'), ($1, $3, 'in', 'hi', 'delivered')`, [clientId, dropChat.id, keepChat.id]);
  await pool.query('insert into chat_notes (client_id, chat_id, body) values ($1, $2, $3)', [clientId, dropChat.id, 'note']);

  const pairs = (await findPairs(pool)).filter((p) => p.client_id === clientId);
  assert.deepEqual(pairs.map((p) => [p.drop_id, p.keep_id]), [[drop.id, keep.id]]);

  // AC5 dry run: merge then roll back leaves everything as it was.
  const db = await pool.connect();
  try {
    await db.query('begin');
    await mergeContacts(db, clientId, drop.id, keep.id);
    await db.query('rollback');
    assert.ok(await contactByPhone(num(7)), 'rolled back');
    await db.query('begin');
    const moved = await mergeContacts(db, clientId, drop.id, keep.id);
    await db.query('commit');
    assert.deepEqual(moved, { tags: 1, fields: 1, lists: 1, consentEvents: 1, messages: 1 });
  } finally { db.release(); }

  assert.equal(await contactByPhone(num(7)), undefined, 'short copy deleted');
  const kept = await contactByPhone(`91${num(7)}`);
  assert.equal(kept.name, 'Priya (saved)');
  assert.equal(kept.opt_in_status, 'opted_out', 'opt-out wins');
  assert.equal(kept.tag_id, tag.id);
  const one = async (sql) => (await pool.query(sql, [kept.id])).rowCount;
  assert.equal(await one('select 1 from contact_tags where contact_id = $1'), 1);
  assert.equal(await one('select 1 from contact_attribute_values where contact_id = $1'), 1);
  assert.equal(await one('select 1 from contact_list_members where contact_id = $1'), 1);
  assert.equal(await one('select 1 from consent_events where contact_id = $1'), 1);
  const chats = (await pool.query('select * from chats where contact_id = $1', [kept.id])).rows;
  assert.deepEqual(chats.map((c) => c.id), [keepChat.id], 'one chat left');
  assert.equal(chats[0].unread_count, 3);
  assert.equal((await pool.query('select count(*)::int n from messages where chat_id = $1', [keepChat.id])).rows[0].n, 2);
  assert.equal((await pool.query('select count(*)::int n from chat_notes where chat_id = $1', [keepChat.id])).rows[0].n, 1);
  assert.equal((await findPairs(pool)).filter((p) => p.client_id === clientId).length, 0, 'AC5 re-run finds nothing');
});

test('AC4 merge when only the short copy has a chat: the chat is handed over with the full number', async () => {
  const drop = await insertContact('Only short chat', num(8));
  const keep = await insertContact('WA', `91${num(8)}`);
  const dropChat = await chatsRepo.create(pool, clientId, { name: drop.name, phone: drop.phone, contact_id: drop.id, unread_count: 0 });
  const db = await pool.connect();
  try {
    await db.query('begin');
    await mergeContacts(db, clientId, drop.id, keep.id);
    await db.query('commit');
  } finally { db.release(); }
  const chat = (await pool.query('select * from chats where id = $1', [dropChat.id])).rows[0];
  assert.equal(chat.contact_id, keep.id);
  assert.equal(chat.phone, `91${num(8)}`);
});

// Import fills names (2026-12-14, Fortune Innovatives: 230 leads already in
// Wasi under only their number, because their CRM's API sends carry no name).
const importCsv = async (csv, replaceNames) => {
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'n.csv');
  if (replaceNames) form.append('replaceNames', 'true');
  return fetch(`${baseUrl}/api/contacts/import`, { method: 'POST', headers: auth(), body: form }).then((r) => r.json());
};

test('import: a contact named only by its number takes the name from the file; real names are kept', async () => {
  await insertContact(`91${num(20)}`, `91${num(20)}`);            // created by an API send, no name
  await insertContact('Harini💖', `91${num(21)}`, { waId: `91${num(21)}` }); // WhatsApp profile name
  await insertContact(`91${num(22)}`, `91${num(22)}`);            // file row has no name
  const res = await importCsv(`name,phone\nPriya,${num(20)}\nHarini,${num(21)}\n,${num(22)}\n  Ravi Kumar  ,${num(23)}\n`);
  assert.equal(res.importedCount, 4);
  assert.equal(res.namesUpdated, 1);
  assert.equal((await contactByPhone(`91${num(20)}`)).name, 'Priya');
  assert.equal((await contactByPhone(`91${num(21)}`)).name, 'Harini💖');
  assert.equal((await contactByPhone(`91${num(22)}`)).name, `91${num(22)}`);
  assert.equal((await contactByPhone(`91${num(23)}`)).name, 'Ravi Kumar'); // new contact, spaces trimmed
});

test('import with "replace names": every existing name takes the file name, a row with no name changes nothing', async () => {
  await insertContact('Never Give Up 🤩', `91${num(24)}`, { waId: `91${num(24)}` });
  await insertContact('Kept Name', `91${num(25)}`);
  const res = await importCsv(`name,phone\nNazini,${num(24)}\n,${num(25)}\n`, true);
  assert.equal(res.namesUpdated, 1);
  assert.equal((await contactByPhone(`91${num(24)}`)).name, 'Nazini');
  assert.equal((await contactByPhone(`91${num(25)}`)).name, 'Kept Name');
});

test('list import also fills a name that is only the number, and keeps a real one', async () => {
  await insertContact(`91${num(26)}`, `91${num(26)}`);
  await insertContact('Real Name', `91${num(27)}`);
  const list = await json('POST', '/api/contact-lists', { name: `__names_${stamp}` });
  const form = new FormData();
  form.append('file', new Blob([`name,phone\nFilled,${num(26)}\nOther,${num(27)}\n`], { type: 'text/csv' }), 'l.csv');
  const res = await fetch(`${baseUrl}/api/contact-lists/${(list.data || list).id}/import`, { method: 'POST', headers: auth(), body: form });
  assert.ok(res.ok, await res.clone().text());
  assert.equal((await contactByPhone(`91${num(26)}`)).name, 'Filled');
  assert.equal((await contactByPhone(`91${num(27)}`)).name, 'Real Name');
});
