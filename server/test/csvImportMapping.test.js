// CSV import window (build-docs/features/csv-import-mapping.md): column
// guesses, the mapping import (name/phone/tags/fields, tag for everyone,
// update existing on/off) and the Contacts page window. LOCAL Postgres only;
// :4000 like every UI suite. Nothing is sent to Meta.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const authTokensRepo = require('../src/repositories/authTokensRepo');
const { previewCsv } = require('../src/utils/csvContacts');

const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'test-suite-password-12345';
const stamp = Date.now();
let server, browser, owner, agentToken, agentMemberId;
let n = 0;
const phone = () => `9176${String(stamp).slice(-6)}${String(++n).padStart(2, '0')}`;

async function api(token, method, url, body) {
  const res = await fetch(`${BASE}${url}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
async function upload(token, url, csv, fields = {}) {
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'contacts.csv');
  for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  const res = await fetch(`${BASE}${url}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  return { status: res.status, data: await res.json() };
}
const contactCount = async () => (await pool.query('select count(*)::int as n from contacts where client_id = $1', [owner.id])).rows[0].n;
const fieldValue = async (contactPhone, attrName) => (await pool.query(
  `select v.value from contact_attribute_values v join contacts c on c.id = v.contact_id
   join contact_attributes a on a.id = v.attribute_id
   where c.client_id = $1 and c.phone = $2 and a.name = $3`, [owner.id, contactPhone, attrName])).rows[0]?.value;
const contactTags = async (contactPhone) => (await pool.query(
  `select t.name from contact_tags ct join tags t on t.id = ct.tag_id join contacts c on c.id = ct.contact_id
   where c.client_id = $1 and c.phone = $2 order by t.name`, [owner.id, contactPhone])).rows.map((r) => r.name);

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const r = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__cmap', email: `test-suite-cmap-${stamp}@wasi.local`, password: PASSWORD }),
  }).then((x) => x.json());
  owner = { token: r.token, id: r.client.id };
  const member = (await api(owner.token, 'POST', '/api/team-members', {
    name: '__test_suite__cmap_agent', email: `test-suite-cmap-agent-${stamp}@wasi.local`, role: 'Agent',
  })).data;
  agentMemberId = member.id;
  const invite = await authTokensRepo.create('team_member', member.id, 'team_invite', 60);
  agentToken = (await fetch(`${BASE}/api/auth/team/accept-invite`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invite, password: PASSWORD }),
  }).then((x) => x.json())).token;
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from auth_tokens where subject_id = $1', [agentMemberId]).catch(() => {});
  await pool.query('delete from audit_log where actor_id = $1 or target like $2', [owner.id, `${owner.id}%`]).catch(() => {});
  await pool.query("delete from clients where name like '__test_suite__cmap%'");
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 previewCsv guesses name, phone, tags, new fields and skips serial numbers, links and long text', () => {
  const p = previewCsv([
    'S.No,Lead Date,Full Name,Mobile,WhatsApp Link,Email,City,Tags,Course (as entered),Notes',
    `1,2026-12-01,Asha,9876500001,https://wa.me/919876500001,a@x.in,Madurai,Video,Premiere Pro,"${'long text '.repeat(10)}"`,
  ].join('\n'));
  assert.equal(p.rowCount, 1);
  assert.deepEqual(p.columns.map((c) => c.guess), ['skip', 'skip', 'name', 'phone', 'skip', 'new', 'new', 'tags', 'new', 'skip']);
  assert.deepEqual(p.columns.filter((c) => c.guess === 'new').map((c) => c.fieldName), ['email', 'city', 'course']);
});

test('AC2 /import/preview points a column at an existing contact field with the same name', async () => {
  const attr = (await api(owner.token, 'POST', '/api/contact-attributes', { name: 'city', type: 'text' })).data;
  const r = await upload(owner.token, '/api/contacts/import/preview', 'Name,Phone,City\nA,9876500002,Chennai\n');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.columns[2], { index: 2, header: 'City', samples: ['Chennai'], guess: 'field', fieldName: 'city', attributeId: attr.id });
});

test('AC3 a mapping import reads renamed columns, creates new fields, saves values and tags everyone', async () => {
  const [p1, p2] = [phone(), phone()];
  const city = (await api(owner.token, 'GET', '/api/contact-attributes')).data.find((a) => a.name === 'city');
  const r = await upload(owner.token, '/api/contacts/import', `Student,Mobile,Town,Course,Batch\nRavi,${p1},Salem,Premiere,Dec\nMeena,${p2},,After Effects,Jan\n`, {
    mapping: { phone: 1, name: 0, tags: 4, fields: [{ col: 2, attributeId: city.id }, { col: 3, newName: 'course' }] },
    tagAll: 'Video Leads',
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.importedCount, 2);
  assert.equal(r.data.added, 2);
  assert.equal(r.data.updated, 0);
  assert.deepEqual(r.data.fieldsCreated, ['course']);
  assert.equal(r.data.fieldValuesSet, 3, 'empty Town cell for Meena is not saved');
  const { rows: [ravi] } = await pool.query('select name from contacts where client_id = $1 and phone = $2', [owner.id, p1]);
  assert.equal(ravi.name, 'Ravi');
  assert.equal(await fieldValue(p1, 'city'), 'Salem');
  assert.equal(await fieldValue(p2, 'city'), undefined);
  assert.equal(await fieldValue(p2, 'course'), 'After Effects');
  assert.deepEqual(await contactTags(p1), ['Dec', 'Video Leads']);
  assert.deepEqual(await contactTags(p2), ['Jan', 'Video Leads']);
});

test('AC4 update existing off keeps names and field values; on replaces them; empty cells never erase', async () => {
  const p = phone();
  const city = (await api(owner.token, 'GET', '/api/contact-attributes')).data.find((a) => a.name === 'city');
  const mapping = { phone: 1, name: 0, fields: [{ col: 2, attributeId: city.id }] };
  await upload(owner.token, '/api/contacts/import', `Name,Phone,City\nOld Name,${p},Trichy\n`, { mapping });

  const off = await upload(owner.token, '/api/contacts/import', `Name,Phone,City\nNew Name,${p},Erode\n`, { mapping });
  assert.equal(off.data.updated, 1);
  assert.equal(off.data.fieldValuesSet, 0);
  assert.equal((await pool.query('select name from contacts where client_id = $1 and phone = $2', [owner.id, p])).rows[0].name, 'Old Name');
  assert.equal(await fieldValue(p, 'city'), 'Trichy');

  const on = await upload(owner.token, '/api/contacts/import', `Name,Phone,City\nNew Name,${p},Erode\n`, { mapping, updateExisting: 'true' });
  assert.equal(on.data.namesUpdated, 1);
  assert.equal(await fieldValue(p, 'city'), 'Erode');

  await upload(owner.token, '/api/contacts/import', `Name,Phone,City\nNew Name,${p},\n`, { mapping, updateExisting: 'true' });
  assert.equal(await fieldValue(p, 'city'), 'Erode');
});

test('AC5 a value that does not fit its field type is reported, the contact still imports', async () => {
  const fees = (await api(owner.token, 'POST', '/api/contact-attributes', { name: 'fees', type: 'number' })).data;
  const p = phone();
  const r = await upload(owner.token, '/api/contacts/import', `Name,Phone,Fees\nKavi,${p},five thousand\n`, {
    mapping: { phone: 1, name: 0, fields: [{ col: 2, attributeId: fees.id }] },
  });
  assert.equal(r.data.importedCount, 1);
  assert.equal(r.data.failedCount, 0);
  assert.deepEqual(r.data.errors, [{ row: 2, type: 'field_value', reason: '"five thousand" (Kavi) is not a valid number for the field "fees", so it was not saved.' }]);
});

test('AC6 a field that no longer exists, a missing phone column or bad JSON is refused before anything is written', async () => {
  const before = await contactCount();
  const gone = await upload(owner.token, '/api/contacts/import', `Name,Phone,X\nA,${phone()},1\n`, {
    mapping: { phone: 1, fields: [{ col: 2, attributeId: '00000000-0000-4000-8000-000000000000' }] },
  });
  assert.equal(gone.status, 400);
  const noPhone = await upload(owner.token, '/api/contacts/import', `Name,Phone\nA,${phone()}\n`, { mapping: { name: 0 } });
  assert.equal(noPhone.status, 400);
  const badJson = await upload(owner.token, '/api/contacts/import', `Name,Phone\nA,${phone()}\n`, { mapping: '{not json' });
  assert.equal(badJson.status, 400);
  assert.equal(await contactCount(), before);
});

test('AC7 an Agent can fill existing fields but not create a new one', async () => {
  const before = await contactCount();
  const denied = await upload(agentToken, '/api/contacts/import', `Name,Phone,Branch\nA,${phone()},Madurai\n`, {
    mapping: { phone: 1, name: 0, fields: [{ col: 2, newName: 'branch' }] },
  });
  assert.equal(denied.status, 403);
  assert.equal(await contactCount(), before);
  assert.equal((await pool.query("select 1 from contact_attributes where client_id = $1 and name = 'branch'", [owner.id])).rowCount, 0);
  const p = phone();
  const ok = await upload(agentToken, '/api/contacts/import', `Name,Phone,City\nA,${p},Madurai\n`, {
    mapping: { phone: 1, name: 0, fields: [{ col: 2, newName: 'City' }] },
  });
  assert.equal(ok.status, 200, 'a "new" name matching an existing field uses that field');
  assert.equal(await fieldValue(p, 'city'), 'Madurai');
});

test('AC9 an unreadable "????" name keeps the existing name, is listed, and is not a rejected row', async () => {
  const [p1, p2] = [phone(), phone()];
  await api(owner.token, 'POST', '/api/contacts', { name: 'Indu', phone: p1 });
  const r = await upload(owner.token, '/api/contacts/import', `Name,Phone\n???? ?????,${p1}\n?????,${p2}\n`, {
    mapping: { phone: 1, name: 0 }, updateExisting: 'true',
  });
  assert.equal(r.data.importedCount, 2);
  assert.equal(r.data.failedCount, 0);
  assert.deepEqual(r.data.errors.map((e) => e.type), ['unreadable_name', 'unreadable_name']);
  const names = (await pool.query('select phone, name from contacts where client_id = $1 and phone = any($2)', [owner.id, [p1, p2]])).rows;
  assert.deepEqual(Object.fromEntries(names.map((c) => [c.phone, c.name])), { [p1]: 'Indu', [p2]: p2 });
});

test('UI AC8: the window shows guesses, imports with a new field and a tag, and remembers the choices', async () => {
  const p = phone();
  const file = path.join(os.tmpdir(), `cmap-${stamp}.csv`);
  fs.writeFileSync(file, `Serial,Student Name,Mobile Number,Qualification,Referral Code\n1,Divya,${p},B.Sc,R1\n`);
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, owner.token);
  await page.goto(`${BASE}/app#contacts`);
  await page.reload();
  await page.waitForSelector('#contacts-select-all');

  await page.setInputFiles('#import-contacts-csv-file', file);
  await page.waitForSelector('#modal-import-contacts-csv.open');
  const selects = page.locator('#import-csv-map-body select');
  assert.deepEqual(await selects.evaluateAll((s) => s.map((x) => x.value)), ['skip', 'name', 'phone', 'new', 'skip']);
  assert.equal(await page.locator('#import-csv-map-body tr').nth(3).locator('input').inputValue(), 'qualification');
  // Two phone columns is refused in the window, nothing sent.
  await selects.nth(4).selectOption('phone');
  await page.click('#import-csv-confirm-btn');
  assert.match(await page.locator('#import-csv-map-error').innerText(), /Only one column can be "Phone number"/);
  assert.ok(await page.locator('#modal-import-contacts-csv.open').count());
  await selects.nth(4).selectOption('new');
  await page.locator('#import-csv-map-body tr').nth(4).locator('input').fill('referral');
  await page.fill('#import-csv-tag-all', 'Walk-in');
  await page.click('#import-csv-confirm-btn');
  const status = page.locator('#import-contacts-csv-status');
  await status.filter({ hasText: 'Imported 1 contact (1 new).' }).waitFor();
  const text = await status.innerText();
  assert.match(text, /Everyone in the file tagged "Walk-in"\./);
  assert.match(text, /New contact fields: qualification, referral\./);
  assert.match(text, /2 field values saved\./);
  assert.equal(await fieldValue(p, 'referral'), 'R1');
  assert.deepEqual(await contactTags(p), ['Walk-in']);

  // Same headers again: the choices come back, now pointing at the new fields' names.
  await page.setInputFiles('#import-contacts-csv-file', file);
  await page.waitForSelector('#modal-import-contacts-csv.open');
  assert.equal(await selects.nth(4).inputValue(), 'new');
  assert.equal(await page.locator('#import-csv-map-body tr').nth(4).locator('input').inputValue(), 'referral');
  assert.equal(await page.isChecked('#import-csv-update-existing'), true);
  assert.equal(await page.inputValue('#import-csv-tag-all'), '');
  await page.close();
  fs.unlinkSync(file);
});

test('UI AC10: unreadable "????" names are listed in the popup, not counted as rejected', async () => {
  const p = phone();
  const file = path.join(os.tmpdir(), `cmap-q-${stamp}.csv`);
  fs.writeFileSync(file, `Name,Phone\n???? ?????,${p}\n`);
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, owner.token);
  await page.goto(`${BASE}/app#contacts`);
  await page.reload();
  await page.waitForSelector('#contacts-select-all');
  await page.setInputFiles('#import-contacts-csv-file', file);
  await page.waitForSelector('#modal-import-contacts-csv.open');
  await page.click('#import-csv-confirm-btn');
  await page.locator('#import-contacts-csv-status').filter({ hasText: 'Imported 1 contact (1 new).' }).waitFor();
  await page.waitForSelector('#modal-error-dialog.open');
  assert.equal(await page.locator('#modal-error-dialog-title').innerText(), '1 name could not be read');
  assert.match((await page.locator('#modal-error-dialog-body li').allInnerTexts())[0], /^Row 2: The name "\?\?\?\? \?\?\?\?\?" .* not saved as UTF-8/);
  assert.equal((await pool.query('select name from contacts where client_id = $1 and phone = $2', [owner.id, p])).rows[0].name, p);
  await page.close();
  fs.unlinkSync(file);
});

test('UI Excel: an .xlsx opens the same window with its columns and imports (excel-import.md AC6)', async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, owner.token);
  await page.goto(`${BASE}/app#contacts`);
  await page.reload();
  await page.waitForSelector('#contacts-select-all');
  assert.equal(await page.getAttribute('#import-contacts-csv-file', 'accept'), '.csv,.xlsx');
  await page.setInputFiles('#import-contacts-csv-file', path.join(__dirname, 'fixtures', 'contacts.xlsx'));
  await page.waitForSelector('#modal-import-contacts-csv.open');
  assert.match(await page.locator('#import-csv-map-body').innerText(), /Birthday[\s\S]*1990-05-14/);
  await page.click('#import-csv-confirm-btn');
  await page.locator('#import-contacts-csv-status').filter({ hasText: 'Imported 2 contacts' }).waitFor();
  await page.close();
});
