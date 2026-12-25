// Excel (.xlsx) contact upload - build-docs/features/excel-import.md.
// AC numbers map to that doc. contacts.xlsx was written by a real Excel
// library (openpyxl); the edge cases are small hand-built workbooks.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { uploadToCsvText, UploadFileError } = require('../src/utils/spreadsheetText');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'contacts.xlsx'));

function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = zlib.deflateRawSync(Buffer.from(content));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(dir, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...central, end]);
}

function workbook(sheetData, extra = {}) {
  return zip({
    'xl/workbook.xml': '<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheetData}</sheetData></worksheet>`,
    ...extra,
  });
}

test('AC1: a real Excel file - first visible sheet, numbers, dates, quotes, line breaks, blank rows', () => {
  assert.equal(uploadToCsvText(FIXTURE), [
    '"Name","Phone","Birthday","Remark"',
    '"Meena","919812345678","1990-05-14","Said ""hi"", & <ok>"',
    '"கவிதா","98765 43210","","two\nlines"',
    '',
    '"Bad","12"',
  ].join('\n'));
});

test('AC1: shared strings, phonetic text, formulas, booleans, errors, exponents, gaps, prefixes', () => {
  const csv = uploadToCsvText(workbook(
    '<x:row r="2"><x:c r="A2" t="s"><x:v>0</x:v></x:c><x:c r="C2" t="inlineStr"><x:is><x:t>&#2965;&amp;_x000D_</x:t></x:is></x:c></x:row>'
    + '<x:row r="3"><x:c r="A3"><x:f>1+1</x:f><x:v>9.19876543210E11</x:v></x:c><x:c r="B3" t="b"><x:v>1</x:v></x:c><x:c r="C3" t="e"><x:v>#N/A</x:v></x:c><x:c r="D3" s="1"><x:v>44927.5</x:v></x:c></x:row>',
    {
      'xl/sharedStrings.xml': '<sst><si><r><t>Pho</t></r><r><t>ne</t></r><rPh><t>XX</t></rPh></si></sst>',
      'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellStyleXfs><xf numFmtId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    },
  ));
  assert.equal(csv, '"Phone","","க&"\n"919876543210","yes","","2023-01-01 12:00"');
});

test('AC2: a CSV passes through unchanged; an empty workbook is empty', () => {
  assert.equal(uploadToCsvText(Buffer.from('name,phone\nA,1')), 'name,phone\nA,1');
  assert.equal(uploadToCsvText(workbook('<row r="1"><c r="A1"/></row>')), '');
});

test('AC3: unreadable files get a message that says what to do, never a crash', () => {
  const fails = (buffer, pattern) => assert.throws(() => uploadToCsvText(buffer), (err) => err instanceof UploadFileError && pattern.test(err.message));
  fails(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), /older Excel file/);
  fails(Buffer.from('%PDF-1.7'), /PDF files cannot/);
  fails(zip({ 'word/document.xml': '<x/>' }), /could not be read/);
  fails(FIXTURE.subarray(0, FIXTURE.length - 200), /could not be read/);
  for (let i = 4; i < FIXTURE.length; i += 97) { // damage one byte at a time
    const damaged = Buffer.from(FIXTURE);
    damaged[i] ^= 0xff;
    try { uploadToCsvText(damaged); } catch (err) { assert.ok(err instanceof UploadFileError, `byte ${i}: ${err}`); }
  }
});

test('AC4: a small file cannot expand without limit or hang the server', () => {
  assert.throws(() => uploadToCsvText(workbook(' '.repeat(45 * 1024 * 1024))), /too large/);
  assert.throws(() => uploadToCsvText(workbook('<row r="1048576"><c r="A1"><v>1</v></c></row>')), /more than/);
  const started = Date.now();
  try { uploadToCsvText(workbook('<c '.repeat(1000000))); } catch { /* either answer is fine, only the time matters */ }
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});

let server;
let baseUrl;
let client;
before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://localhost:${server.address().port}`;
  client = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__excel', email: `test-suite-excel-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  assert.ok(client.token);
});
after(async () => {
  if (client?.client) await pool.query('delete from clients where id = $1', [client.client.id]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

function upload(url, buffer) {
  const form = new FormData();
  form.append('file', new Blob([buffer]), 'contacts.xlsx');
  return fetch(baseUrl + url, { method: 'POST', headers: { Authorization: `Bearer ${client.token}` }, body: form })
    .then(async (r) => ({ status: r.status, body: await r.json() }));
}

test('AC5: contacts preview and import, and campaign list import, all take the Excel file', async () => {
  const preview = await upload('/api/contacts/import/preview', FIXTURE);
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.columns.map((c) => c.header), ['Name', 'Phone', 'Birthday', 'Remark']);

  const imported = await upload('/api/contacts/import', FIXTURE);
  assert.equal(imported.body.importedCount, 2, JSON.stringify(imported.body));
  assert.ok(imported.body.errors.some((e) => e.row === 5 && /not a valid phone/.test(e.reason)), 'the row number matches Excel, blank row included');
  const { rows } = await pool.query('select name, phone from contacts where client_id = $1 order by phone', [client.client.id]);
  assert.deepEqual(rows, [{ name: 'Meena', phone: '919812345678' }, { name: 'கவிதா', phone: '919876543210' }]);

  const { rows: [list] } = await pool.query("insert into contact_lists (client_id, name) values ($1, 'L') returning id", [client.client.id]);
  const listed = await upload(`/api/contact-lists/${list.id}/import`, FIXTURE);
  assert.equal(listed.body.imported, 2, JSON.stringify(listed.body));
});

test('AC5: an unreadable file is a 400 with the reason on every import', async () => {
  for (const url of ['/api/contacts/import/preview', '/api/contacts/import']) {
    const res = await upload(url, Buffer.from('%PDF-1.7'));
    assert.equal(res.status, 400);
    assert.match(res.body.error, /PDF files cannot/);
  }
});
