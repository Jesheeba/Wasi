// Contacts page: a phone typed with spaces is found, and every import note is
// readable in a dialog (fix for build-docs/features/phone-duplicates.md
// follow-up, 2026-12-14). LOCAL Postgres only; :4000 like every UI suite.
// Nothing is sent to Meta.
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

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
let server, browser, owner;

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const r = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__csearch', email: `test-suite-csearch-${stamp}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((x) => x.json());
  owner = { token: r.token, id: r.client.id };
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target like $2', [owner.id, `${owner.id}%`]).catch(() => {});
  await pool.query("delete from clients where name like '__test_suite__csearch%'");
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('a multi-line message CSV imports cleanly, rejected rows are listed with name and reason, phone search ignores spaces', async () => {
  const file = path.join(os.tmpdir(), `csearch-${stamp}.csv`);
  fs.writeFileSync(file, [
    'S.No,Name,Phone,Tags,Message',
    '1,Aakash kummar,7305426819,AI Textile,"Hi Aakash\r\n\r\nOffer valid till Dec 31"',
    '2,Bad Row,12,AI Textile,"one\r\ntwo"',
    '3,No Phone,,AI Textile,x',
    '4,Aakash again,73054 26819,AI Textile,y',
  ].join('\r\n'));

  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, owner.token);
  await page.goto(`${BASE}/app#contacts`);
  await page.reload();
  await page.waitForSelector('#contacts-select-all');

  await page.setInputFiles('#import-contacts-csv-file', file);
  await page.waitForSelector('#modal-import-contacts-csv.open');
  // The window guessed each column; serial number and message are left out.
  assert.equal(await page.locator('#modal-import-contacts-csv-filename').innerText(), `csearch-${stamp}.csv · 4 rows`);
  assert.deepEqual(await page.locator('#import-csv-map-body select').evaluateAll((s) => s.map((x) => x.value)), ['skip', 'name', 'phone', 'tags', 'skip']);
  await page.click('#import-csv-confirm-btn');
  const status = page.locator('#import-contacts-csv-status');
  await status.filter({ hasText: 'Imported 1 contact (1 new), 3 rejected.' }).waitFor();
  assert.match(await status.innerText(), /1 number had 91 added/);
  // A popup opens by itself, listing every rejected row with the person's name.
  await page.waitForSelector('#modal-error-dialog.open');
  assert.equal(await page.locator('#modal-error-dialog-title').innerText(), '3 rows were not imported');
  const reasons = [
    'Row 3: "12" (Bad Row) is not a valid phone number (expected 10-15 digits, optionally with +/spaces/hyphens).',
    'Row 4: Missing phone number (No Phone).',
    'Row 5: Duplicate: "73054 26819" (Aakash again) is already on an earlier row of this file, so this row was skipped.',
  ];
  assert.deepEqual(await page.locator('#modal-error-dialog-body li').allInnerTexts(), reasons);
  await page.locator('#modal-error-dialog .close-modal-btn').first().click();
  await page.waitForFunction(() => !document.getElementById('modal-error-dialog').classList.contains('open'));
  // The page keeps a link that reopens the popup.
  await status.locator('.link-btn', { hasText: 'See why 3 rows were not imported' }).click();
  await page.waitForSelector('#modal-error-dialog.open');
  assert.equal(await page.locator('#modal-error-dialog-body li').count(), 3);
  await page.locator('#modal-error-dialog .close-modal-btn').first().click();
  await page.waitForFunction(() => !document.getElementById('modal-error-dialog').classList.contains('open'));

  await page.fill('#contact-search', '73054 26819');
  await page.locator('#contacts-table-body tr', { hasText: 'Aakash kummar' }).waitFor();
  await page.fill('#contact-search', '+91-73054-26819');
  await page.locator('#contacts-table-body tr', { hasText: 'Aakash kummar' }).waitFor();
  await page.fill('#contact-search', '99999 99999');
  await page.locator('#contacts-table-body', { hasText: 'No contacts match' }).waitFor();
  await page.close();
  fs.unlinkSync(file);
});

test('a clean import opens no popup; a large rejection list shows every row in the popup', async () => {
  const file = path.join(os.tmpdir(), `csearch-many-${stamp}.csv`);
  fs.writeFileSync(file, ['name,phone', ...Array.from({ length: 25 }, (_, i) => `Bad ${i + 1},12`)].join('\n'));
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
  const status = page.locator('#import-contacts-csv-status');
  await status.filter({ hasText: '25 rejected' }).waitFor();
  await page.waitForSelector('#modal-error-dialog.open');
  const items = await page.locator('#modal-error-dialog-body li').allInnerTexts();
  assert.equal(items.length, 25);
  assert.ok(items[24].includes('(Bad 25)'), items[24]);
  await page.locator('#modal-error-dialog .close-modal-btn').first().click();
  await page.waitForFunction(() => !document.getElementById('modal-error-dialog').classList.contains('open'));

  const clean = path.join(os.tmpdir(), `csearch-clean-${stamp}.csv`);
  fs.writeFileSync(clean, 'name,phone\nClean One,9876500011\n');
  await page.setInputFiles('#import-contacts-csv-file', clean);
  await page.waitForSelector('#modal-import-contacts-csv.open');
  await page.click('#import-csv-confirm-btn');
  await status.filter({ hasText: 'Imported 1 contact (1 new).' }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#modal-error-dialog.open').count(), 0);
  assert.equal(await status.locator('.link-btn').count(), 0);
  fs.unlinkSync(clean);
  await page.close();
  fs.unlinkSync(file);
});

test('"Update contacts already in Wasi" is ticked by default and replaces a WhatsApp name; the summary says so', async () => {
  const phone = `9198${String(stamp).slice(-8)}`;
  await pool.query("insert into contacts (client_id, name, phone, wa_id) values ($1, 'Harini💖', $2, $2)", [owner.id, phone]);
  const file = path.join(os.tmpdir(), `csearch-names-${stamp}.csv`);
  fs.writeFileSync(file, `name,phone\nHarini Ravi,${phone}\n`);
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, owner.token);
  await page.goto(`${BASE}/app#contacts`);
  await page.reload();
  await page.waitForSelector('#contacts-select-all');
  await page.setInputFiles('#import-contacts-csv-file', file);
  await page.waitForSelector('#modal-import-contacts-csv.open');
  assert.equal(await page.isChecked('#import-csv-update-existing'), true);
  await page.click('#import-csv-confirm-btn');
  await page.locator('#import-contacts-csv-status').filter({ hasText: '1 name updated from the file.' }).waitFor();
  await page.locator('#contacts-table-body tr', { hasText: 'Harini Ravi' }).waitFor();
  const { rows: [c] } = await pool.query('select name from contacts where client_id = $1 and phone = $2', [owner.id, phone]);
  assert.equal(c.name, 'Harini Ravi');
  await page.close();
  fs.unlinkSync(file);
});
