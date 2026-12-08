// Campaign variable check (build-docs/features/campaign-variable-check.md).
// Test names carry the acceptance-criterion number (AC1-AC4). The real case
// that prompted it: campaign test1.4 sent "Hi 919092766740, your appointment
// is scheduled for 919092766740" (both variables mapped to Contact Phone).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
process.env.ALLOWED_ORIGINS = 'http://localhost:4017';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { guessParamSource, paramMappingWarning } = require('../src/utils/templateParams');

const SUITE_PREFIX = '__test_suite__varcheck_';
const EMAIL = `test-suite-varcheck-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const TEMPLATE = `${SUITE_PREFIX}appointment_reminder`;
let server, browser, page, baseUrl, clientId, token;

const authed = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

// ---------- rules (no browser) ----------
test('AC1: defaults follow the variable name', () => {
  const attrs = [{ id: 'a1', name: 'Appointment time' }];
  assert.deepEqual(guessParamSource('customer_name'), { source: 'contact_field', field: 'name' });
  assert.deepEqual(guessParamSource('first_name'), { source: 'contact_field', field: 'name' });
  assert.deepEqual(guessParamSource('appointment_time'), { source: 'static' });
  assert.deepEqual(guessParamSource('appointment_time', attrs), { source: 'contact_attribute', attributeId: 'a1' });
  assert.deepEqual(guessParamSource('phone'), { source: 'contact_field', field: 'phone' });
  assert.deepEqual(guessParamSource('mobile_number'), { source: 'contact_field', field: 'phone' });
  assert.deepEqual(guessParamSource('business_name'), { source: 'static' });
  assert.deepEqual(guessParamSource('course_name'), { source: 'static' });
  assert.deepEqual(guessParamSource('amount'), { source: 'static' });
});

test('AC2: the test1.4 mapping warns twice, the correct mapping not at all', () => {
  const phone = { source: 'contact_field', field: 'phone' };
  assert.match(paramMappingWarning('customer_name', phone), /phone number/);
  assert.match(paramMappingWarning('appointment_time', phone), /phone number/);
  assert.equal(paramMappingWarning('customer_name', { source: 'contact_field', field: 'name' }), null);
  assert.equal(paramMappingWarning('appointment_time', { source: 'static', value: '10 Dec, 4 PM' }), null);
  assert.match(paramMappingWarning('appointment_time', { source: 'contact_field', field: 'name' }), /contact's name/);
  assert.match(paramMappingWarning('customer_name', { source: 'static', value: 'Priya' }), /same \{\{customer_name\}\}: "Priya"/);
  assert.equal(paramMappingWarning('phone', phone), null);
  assert.equal(paramMappingWarning('anything', { source: 'contact_attribute', attributeId: 'x' }), null);
});

// ---------- the real wizard ----------
before(async () => {
  server = createApp().listen(4017);
  await new Promise((r) => server.once('listening', r));
  baseUrl = 'http://localhost:4017';
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE_PREFIX}client`, email: EMAIL, password: PASSWORD }),
  }).then((r) => r.json());
  clientId = reg.client?.id;
  token = reg.token;
  assert.ok(clientId && token, 'test client must register');
  await pool.query(
    `insert into message_templates (client_id, name, language, category, status, body)
     values ($1, $2, 'en', 'Utility', 'approved', 'Hi {{customer_name}}, your appointment is scheduled for {{appointment_time}}. Please reply to confirm.')`,
    [clientId, TEMPLATE]
  );
  await fetch(`${baseUrl}/api/contacts`, { method: 'POST', headers: authed(token), body: JSON.stringify({ name: 'Priya', phone: `9170${Date.now()}`.slice(0, 12) }) });

  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (err) => console.error('[pageerror]', err.message));
  // app.js calls localhost:4000 for its API when served from any other local
  // port. Other sessions' UI tests often hold 4000, so this test keeps its own
  // port and redirects those calls to it.
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', baseUrl) });
    await route.fulfill({ response });
  });
  await page.goto(`${baseUrl}/index.html`);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none', null, { timeout: 10000 });
});

after(async () => {
  await browser?.close();
  if (clientId) await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

const setSelect = (selector, value) => page.evaluate(({ selector, value }) => {
  const el = document.querySelector(selector);
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, { selector, value });
const row = (param) => `#new-campaign-param-mappings .param-map-row[data-param="${param}"]`;
const broadcastCount = async () => (await pool.query('select count(*)::int n from broadcasts where client_id = $1', [clientId])).rows[0].n;

async function openWizardOnContent(title) {
  await page.click('.nav-item[data-view="campaigns"]');
  await page.waitForTimeout(300);
  await page.click('#open-create-broadcast-modal');
  await page.waitForSelector('#modal-create-campaign.open');
  await page.fill('#new-campaign-name', title);
  await setSelect('#new-campaign-template', TEMPLATE);
  await page.click('#campaign-wizard-next'); // -> Template
  await page.click('#campaign-wizard-next'); // -> Content
}

test('AC1 (UI): the Content step preselects Contact Name and an empty Static Value', async () => {
  await openWizardOnContent(`${SUITE_PREFIX}one`);
  assert.equal(await page.$eval(`${row('customer_name')} .param-map-source`, (s) => s.value), 'contact_field:name');
  assert.equal(await page.$eval(`${row('appointment_time')} .param-map-source`, (s) => s.value), 'static');
  assert.ok(await page.$eval(`${row('appointment_time')} .param-map-static-value`, (i) => i.style.display !== 'none'), 'static value box is shown');
  assert.equal(await page.textContent(`${row('customer_name')} .param-map-warning`), '');
});

test('AC2 + AC3: Contact Phone on both shows warnings and the real example message on Review', async () => {
  await setSelect(`${row('customer_name')} .param-map-source`, 'contact_field:phone');
  await setSelect(`${row('appointment_time')} .param-map-source`, 'contact_field:phone');
  assert.match(await page.textContent(`${row('customer_name')} .param-map-warning`), /phone number/);
  assert.match(await page.textContent(`${row('appointment_time')} .param-map-warning`), /phone number/);

  await page.click('#campaign-wizard-next'); // -> Schedule
  await page.click('#campaign-wizard-next'); // -> Review
  const review = await page.textContent('#campaign-review');
  assert.match(review, /Example message \(for Priya\)/);
  assert.match(review, /Hi 9170\d+, your appointment is scheduled for 9170\d+\./);
  const alerts = await page.$$eval('#campaign-review-warnings .alert-warning', (els) => els.length);
  assert.equal(alerts, 2);
});

test('AC4: Launch with warnings asks first; Cancel sends nothing', async () => {
  const before = await broadcastCount();
  await page.click('#campaign-launch-btn');
  await page.waitForSelector('#modal-confirm.open');
  assert.match(await page.textContent('#modal-confirm-title'), /Check the message variables/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-confirm').classList.contains('open'));
  await page.waitForTimeout(400);
  assert.equal(await broadcastCount(), before, 'nothing launched after Cancel');
});

test('AC4: confirming "Send anyway" launches', async () => {
  const before = await broadcastCount();
  await page.click('#campaign-launch-btn');
  await page.waitForSelector('#modal-confirm.open');
  await page.click('#modal-confirm-action-btn');
  for (let i = 0; i < 20 && (await broadcastCount()) === before; i++) await page.waitForTimeout(200);
  assert.equal(await broadcastCount(), before + 1);
});

test('AC4: a correct mapping launches with no extra step and saves the right sources', async () => {
  await page.evaluate(() => document.getElementById('modal-create-campaign')?.classList.remove('open'));
  await openWizardOnContent(`${SUITE_PREFIX}two`);
  await page.fill(`${row('appointment_time')} .param-map-static-value`, '10 Dec, 4:00 PM');
  await page.click('#campaign-wizard-next');
  await page.click('#campaign-wizard-next');
  assert.match(await page.textContent('#campaign-review'), /Hi Priya, your appointment is scheduled for 10 Dec, 4:00 PM\./);
  assert.equal(await page.$$eval('#campaign-review-warnings .alert-warning', (els) => els.length), 0);
  const before = await broadcastCount();
  await page.click('#campaign-launch-btn');
  for (let i = 0; i < 20 && (await broadcastCount()) === before; i++) await page.waitForTimeout(200);
  assert.equal(await page.$eval('#modal-confirm', (m) => m.classList.contains('open')), false, 'no confirm for a clean mapping');
  const { rows: [b] } = await pool.query('select param_mappings from broadcasts where client_id = $1 and title = $2', [clientId, `${SUITE_PREFIX}two`]);
  assert.deepEqual(b.param_mappings, {
    customer_name: { source: 'contact_field', field: 'name' },
    appointment_time: { source: 'static', value: '10 Dec, 4:00 PM' },
  });
});
