// Campaign recipient review, in the real wizard (AC4,
// build-docs/features/campaign-recipient-review.md).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4018;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const SUITE_PREFIX = '__test_suite__recipreviewui_';
const EMAIL = `test-suite-recipreviewui-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const TEMPLATE = `${SUITE_PREFIX}promo`;
const baseUrl = `http://localhost:${PORT}`;
let server, browser, page, clientId;
const c = {};
let seq = 0;

async function contact(name, lastInboundDaysAgo) {
  const phone = `9177${Date.now()}${seq++}`;
  const { rows } = await pool.query(
    "insert into contacts (client_id, name, phone, opt_in_status) values ($1, $2, $3, 'opted_in') returning id", [clientId, name, phone]
  );
  const id = rows[0].id;
  if (lastInboundDaysAgo !== null) {
    const chat = await pool.query(
      "insert into chats (client_id, contact_id, name, phone, last_inbound_at) values ($1, $2, $3, $4, now() - make_interval(days => $5)) returning id",
      [clientId, id, name, phone, lastInboundDaysAgo]
    );
    c[`${name}Chat`] = chat.rows[0].id;
  }
  return id;
}

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const reg = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${SUITE_PREFIX}client`, email: EMAIL, password: PASSWORD }),
  }).then((r) => r.json());
  clientId = reg.client?.id;
  assert.ok(clientId, 'test client must register');
  await pool.query(
    "insert into message_templates (client_id, name, language, category, status, body) values ($1, $2, 'en', 'Marketing', 'approved', 'Our new batch starts Monday.')",
    [clientId, TEMPLATE]
  );
  c.green = await contact('Green', 5);
  c.yellow = await contact('Yellow', null);
  c.red = await contact('Red', 20);
  await pool.query(
    "insert into messages (chat_id, client_id, direction, body, status, meta_error_code, sent_at) values ($1, $2, 'out', 'x', 'failed', 131049, now() - interval '3 days')",
    [c.RedChat, clientId]
  );

  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (err) => console.error('[pageerror]', err.message));
  // app.js calls localhost:4000 for its API from any other local port; send
  // those calls to this test's own server (another session may hold 4000).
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

const tick = (id) => `.campaign-recipient-tick[data-id="${id}"]`;
const summary = () => page.textContent('#campaign-recipients-summary');
const broadcasts = async () => (await pool.query('select id, title from broadcasts where client_id = $1', [clientId])).rows;

async function openReview(title) {
  await page.click('.nav-item[data-view="campaigns"]');
  await page.waitForTimeout(300);
  await page.click('#open-create-broadcast-modal');
  await page.waitForSelector('#modal-create-campaign.open');
  await page.fill('#new-campaign-name', title);
  await page.evaluate((name) => {
    const el = document.getElementById('new-campaign-template');
    el.value = name;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, TEMPLATE);
  for (let i = 0; i < 4; i++) await page.click('#campaign-wizard-next');
  await page.waitForFunction(() => /Sending to/.test(document.getElementById('campaign-recipients-summary').textContent), null, { timeout: 10000 });
}

test('AC4: Review lists every contact with "Sending to X of N"; red starts unticked', async () => {
  await openReview(`${SUITE_PREFIX}one`);
  assert.match(await summary(), /Sending to 2 of 3 contacts; 1 left out\./);
  assert.equal(await page.isChecked(tick(c.green)), true);
  assert.equal(await page.isChecked(tick(c.yellow)), true);
  assert.equal(await page.isChecked(tick(c.red)), false);
  const redRow = await page.textContent(`tr:has(${tick(c.red)})`);
  assert.match(redRow, /Unlikely/);
  assert.match(redRow, /held back/);
  assert.match(await page.textContent('[data-recipient-filter="red"]'), /Unlikely \(1\)/);
});

test('AC4: the filled Review step passes axe (WCAG 2.2 AA), light and dark', async () => {
  const AXE = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const violations = await page.evaluate(async () => {
      const r = await window.axe.run(document.querySelector('#modal-create-campaign .modal-box'),
        { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`);
    });
    assert.deepEqual(violations, [], theme);
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
});

test('AC4: unticking updates the count; the colour filter narrows the list', async () => {
  await page.uncheck(tick(c.yellow));
  assert.match(await summary(), /Sending to 1 of 3 contacts; 2 left out\./);
  await page.click('[data-recipient-filter="red"]');
  assert.equal(await page.$$eval('.campaign-recipient-tick', (els) => els.length), 1);
  await page.click('[data-recipient-filter=""]');
  assert.equal(await page.$$eval('.campaign-recipient-tick', (els) => els.length), 3);
  assert.equal(await page.isChecked(tick(c.yellow)), false, 'choice kept across filters');
});

test('AC4: Launch creates recipients without the unticked contacts', async () => {
  await page.click('#campaign-launch-btn');
  let rows = [];
  for (let i = 0; i < 25 && !rows.length; i++) { await page.waitForTimeout(200); rows = await broadcasts(); }
  assert.equal(rows.length, 1);
  const { rows: recips } = await pool.query('select contact_id from broadcast_recipients where broadcast_id = $1', [rows[0].id]);
  assert.deepEqual(recips.map((r) => r.contact_id), [c.green]);
  await pool.query("update broadcasts set status = 'Completed' where client_id = $1", [clientId]);
});

test('AC4: with every contact unticked, Launch is refused and nothing is created', async () => {
  await page.waitForFunction(() => !document.getElementById('modal-create-campaign').classList.contains('open'));
  await openReview(`${SUITE_PREFIX}two`);
  assert.match(await summary(), /Sending to 2 of 3/, 'a new campaign starts from the defaults again');
  // 2 of 3 ticked = a half-ticked box: the first click ticks everyone, the second unticks everyone.
  assert.equal(await page.$eval('#campaign-recipients-all', (el) => el.indeterminate), true);
  await page.click('#campaign-recipients-all');
  assert.match(await summary(), /Sending to 3 of 3 contacts\./);
  await page.click('#campaign-recipients-all');
  assert.match(await summary(), /Sending to 0 of 3/);
  await page.click('#campaign-launch-btn');
  await page.waitForSelector('.toast-error');
  assert.match(await page.textContent('.toast-error'), /Every contact is unticked/);
  await page.waitForTimeout(400);
  assert.equal((await broadcasts()).length, 1, 'no second campaign');
});
