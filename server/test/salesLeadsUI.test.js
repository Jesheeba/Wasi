// Admin > Leads in a real browser (build-docs/features/sales-leads.md, step 1).
// Served on 127.0.0.2 so admin/app.js calls this server and not localhost:4000.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4611;
const base = `http://127.0.0.2:${PORT}`;
process.env.ALLOWED_ORIGINS = base;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const RUN = String(Date.now()).slice(-6);
const NAME = `Test Lead UI ${RUN}`;
const PHONE = `98${RUN}11`;
const SHOTS = process.env.SHOTS_DIR;
let server, browser, session;

async function open(viewport = { width: 1440, height: 900 }, theme = 'light') {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  await ctx.addInitScript(([t, a, th]) => {
    localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', JSON.stringify(a)); localStorage.setItem('wasi-theme', th);
  }, [session.token, session.admin, theme]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${base}/admin/#leads`);
  await page.waitForSelector('#view-leads.active');
  await page.waitForFunction(() => document.getElementById('leads-tile-all').textContent !== '-');
  return page;
}
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
const drawerOpen = (page, on) => page.waitForFunction((v) => document.getElementById('lead-drawer').classList.contains('open') === v, on);
const card = (page, name) => page.locator('[data-lead-card]', { hasText: name });
const columnOf = (page, name) => card(page, name).evaluate((el) => el.closest('.lead-col').getAttribute('aria-label'));

before(async () => {
  server = createApp().listen(PORT, '127.0.0.2');
  await new Promise((r) => server.once('listening', r));
  session = await fetch(`${base}/api/admin/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  }).then((r) => r.json());
  assert.ok(session.token, 'admin login');
  await pool.query(
    `insert into sales_leads (name, business_name, phone, email, source, stage, follow_up_on) values
      ($1, 'Anbu Textiles', $2, null, 'referral', 'contacted', current_date - 1),
      ($3, null, null, $4, 'instagram', 'new', null)`,
    [`Test Lead Due ${RUN}`, `9197${RUN}22`, `Test Lead <b>x</b> ${RUN}`, `=cmd${RUN}@wasi.local`]
  );
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await pool.query("delete from sales_leads where name like 'Test Lead%'");
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('add, find, move, note, edit and delete a lead', async () => {
  const page = await open();
  await page.click('#leads-add-btn');
  await drawerOpen(page, true);
  await page.click('#lead-save-btn');
  await page.waitForSelector('#lead-drawer-error:has-text("Enter a name")');
  await page.fill('#lead-name', NAME);
  await page.fill('#lead-phone', PHONE);
  await page.fill('#lead-note', 'Met at the expo');
  await shot(page, 'add');
  await page.click('#lead-save-btn');
  await drawerOpen(page, false);
  assert.equal(await columnOf(page, NAME), 'New');

  // By the stage picker (keyboard and phones), then by dragging.
  await card(page, NAME).locator('select').selectOption('contacted');
  await page.waitForFunction((n) => [...document.querySelectorAll('[data-lead-drop="contacted"] [data-lead-card]')].some((c) => c.textContent.includes(n)), NAME);
  await page.locator('#leads-board').evaluate((b) => { b.scrollLeft = 600; });
  const from = await card(page, NAME).boundingBox();
  const to = await page.locator('[data-lead-drop="demo_done"]').boundingBox();
  await page.mouse.move(from.x + 100, from.y + 45);
  await page.mouse.down();
  await page.mouse.move(from.x + 115, from.y + 50, { steps: 4 });
  await page.mouse.move(to.x + 60, to.y + 30, { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction((n) => [...document.querySelectorAll('[data-lead-drop="demo_done"] [data-lead-card]')].some((c) => c.textContent.includes(n)), NAME);

  await card(page, NAME).locator('[data-lead-open]').click();
  await drawerOpen(page, true);
  assert.equal(await page.inputValue('#lead-phone'), `+91${PHONE}`);
  await page.fill('#lead-new-note', 'Wants <b>two</b> logins');
  await page.click('#lead-add-note-btn');
  await page.waitForSelector('#lead-timeline .is-note:has-text("Wants <b>two</b> logins")');
  assert.match(await page.textContent('#lead-timeline'), /Moved from Contacted to Demo done/);
  await page.fill('#lead-city', 'Madurai');
  await shot(page, 'drawer');
  await page.click('#lead-save-btn');
  await drawerOpen(page, false);
  await page.fill('#leads-search', 'madurai');
  assert.equal(await page.locator('[data-lead-card]').count(), 1);

  await card(page, NAME).locator('[data-lead-open]').click();
  await drawerOpen(page, true);
  await page.click('#lead-delete-btn');
  await page.waitForSelector('#confirm-modal.open');
  await page.click('#confirm-modal-action-btn');
  await drawerOpen(page, false);
  await page.waitForSelector('#leads-board:has-text("No leads match")');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('Lost asks for a reason; Cancel leaves the card where it was', async () => {
  const page = await open();
  const name = `Test Lead Due ${RUN}`;
  await card(page, name).locator('select').selectOption('lost');
  await page.waitForSelector('#confirm-modal.open');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('confirm-modal').classList.contains('open'));
  assert.equal(await columnOf(page, name), 'Contacted');
  assert.equal(await card(page, name).locator('select').inputValue(), 'contacted');
  // The same from inside the open card: the question must be on top of it.
  await card(page, name).locator('[data-lead-open]').click();
  await drawerOpen(page, true);
  await page.locator('#lead-stage-slot select').selectOption('lost');
  await page.fill('#lead-lost-reason', 'Chose someone else');
  await page.click('#confirm-modal-action-btn');
  await page.waitForSelector('#lead-stage-slot:has-text("Chose someone else")');
  await page.click('.close-modal-btn[data-close-lead]');
  assert.equal(await columnOf(page, name), 'Lost');
  await pool.query("update sales_leads set stage = 'contacted' where name = $1", [name]);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('tiles, list view and export show the filtered leads; text from a lead is never run', async () => {
  const page = await open();
  await page.click('[data-lead-tile="due"]');
  assert.match(await page.textContent('#leads-board'), new RegExp(`Test Lead Due ${RUN}`));
  assert.doesNotMatch(await page.textContent('#leads-board'), /<b>x<\/b>/);
  await page.click('[data-lead-tile="all"]');
  await shot(page, 'board');
  await page.click('[data-lead-mode="list"]');
  await page.fill('#leads-search', RUN);
  await page.waitForSelector('#leads-table-body tr');
  assert.match(await page.textContent('#leads-table-body'), /Test Lead <b>x<\/b>/);
  await shot(page, 'list');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#leads-export-btn')]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  assert.match(csv, new RegExp(`"'=cmd${RUN}@wasi.local"`));
  assert.equal(csv.trim().split('\r\n').length, 3, 'heading and the two leads shown');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('a failed load says so and can be tried again', async () => {
  const page = await open();
  await page.route('**/api/admin/sales-leads', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Internal server error"}' }));
  await page.click('#leads-refresh-btn');
  await page.waitForSelector('#leads-error button');
  assert.ok(await page.locator('[data-lead-card]').count() > 0, 'the leads already shown stay');
  await page.unroute('**/api/admin/sales-leads');
  await page.click('#leads-error button');
  await page.waitForSelector('#leads-error', { state: 'hidden' });
  await page.context().close();
});

test('phone and dark: nothing overflows the page', async () => {
  for (const [w, theme] of [[375, 'light'], [375, 'dark'], [1440, 'dark']]) {
    const page = await open({ width: w, height: 812 }, theme);
    for (const mode of ['list', 'board']) {
      await page.click(`[data-lead-mode="${mode}"]`);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(over <= 0, `${w}px ${theme} ${mode}: ${over}px too wide`);
      await shot(page, `${w}-${theme}-${mode}`);
    }
    await page.context().close();
  }
});
