// template-category-change.md, notifications: the client's Home and the admin
// Dashboard say when Meta changed, or will change, a template's category.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
const BASE = `http://localhost:${PORT}`;
process.env.ALLOWED_ORIGINS = BASE;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const stamp = Date.now();
const EMAIL = `test-suite-catnotify-${stamp}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
let server, browser, clientId, token, adminToken, startCount;
const json = { 'Content-Type': 'application/json' };
const adminGet = (path) => fetch(BASE + path, { headers: { Authorization: `Bearer ${adminToken}` } }).then((r) => r.json());
const count = async () => (await adminGet('/api/admin/overview')).templateCategoryChanges;

// daysAgo: when it changed. upcoming: [category, days from now or null].
async function template(name, category, { previous = null, daysAgo = null, upcoming = [null, null], orphaned = false } = {}) {
  await pool.query(
    `insert into message_templates (client_id, name, category, status, body, previous_category, category_changed_at, upcoming_category, upcoming_category_at, orphaned_at)
     values ($1,$2,$3,'approved','Body text',$4, now() - $5::numeric * interval '1 day', $6, now() + $7::numeric * interval '1 day', case when $8 then now() end)`,
    [clientId, name, category, previous, daysAgo, upcoming[0], upcoming[1], orphaned]);
}
async function home(role = 'owner') {
  const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
  page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${BASE}/index.html`);
  await page.evaluate(([t, r]) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', r); }, [token, role]);
  await page.goto(`${BASE}/index.html#home`); await page.reload();
  await page.waitForFunction(() => getComputedStyle(document.getElementById('app-shell')).display !== 'none' && !document.documentElement.classList.contains('booting'));
  return page;
}
const news = (page) => page.locator('#home-attention .attention-text').filter({ hasText: 'Meta ' });

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r, j) => { server.once('listening', r); server.once('error', j); });
  const reg = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: json, body: JSON.stringify({ businessName: '__test_suite__catnotify', email: EMAIL, password: PASSWORD }) }).then((r) => r.json());
  clientId = reg.client.id; token = reg.token;
  adminToken = (await fetch(`${BASE}/api/admin/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }) }).then((r) => r.json())).token;
  assert.ok(adminToken, 'admin login');
  startCount = await count();
  await template('order_update', 'Utility', { upcoming: ['Marketing', 1] });
  await template('shipping_note', 'Marketing', { previous: 'Utility', daysAgo: 2 });
  await template('old_change', 'Marketing', { previous: 'Utility', daysAgo: 20 });
  await template('never_changed', 'Utility');
  await template('gone_from_meta', 'Marketing', { previous: 'Utility', daysAgo: 1, orphaned: true });
  await template('missed_notice', 'Utility', { upcoming: ['Marketing', -5] });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (clientId) await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC9: admin overview counts changes of the last 7 days and announced ones only', async () => {
  assert.equal(await count() - startCount, 2);
});

test('AC10: admin list holds every change, announced first, and nothing else; other filters unchanged', async () => {
  const mine = (rows) => rows.filter((t) => t.client_id === clientId).map((t) => t.name);
  const changed = mine(await adminGet('/api/admin/templates?categoryChanged=true'));
  assert.deepEqual(changed.slice(0, 2).sort(), ['missed_notice', 'order_update']);
  assert.deepEqual(changed.slice(2), ['shipping_note', 'old_change']);
  assert.equal(mine(await adminGet('/api/admin/templates')).length, 6);
  assert.equal(mine(await adminGet('/api/admin/templates?status=pending')).length, 0);
});

test('AC11: Home names each template and the date, and opens the filtered list', async () => {
  const page = await home();
  await news(page).first().waitFor();
  const lines = (await news(page).allInnerTexts()).sort();
  assert.equal(lines.length, 2, lines.join(' | '));
  assert.match(lines[0], /^Meta changed the template "shipping_note" to Marketing on \d+ \w+\. Each message may cost more\.$/);
  assert.match(lines[1], /^Meta is changing the template "order_update" to Marketing on \d+ \w+\. Each message may cost more\.$/);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-home.png` });
  await page.getByRole('button', { name: 'See template' }).first().click();
  await page.locator('#view-template').waitFor({ state: 'visible' });
  assert.equal(await page.inputValue('#template-category-filter'), 'changed');
  await page.locator('#view-template').getByText('order_update').first().waitFor();
  assert.equal(await page.locator('#view-template').getByText('never_changed').count(), 0);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('AC12: more than three become one line', async () => {
  await template('extra_1', 'Utility', { previous: 'Marketing', daysAgo: 1 });
  await template('extra_2', 'Marketing', { previous: 'Utility', daysAgo: 1 });
  const page = await home();
  await news(page).first().waitFor();
  assert.deepEqual(await news(page).allInnerTexts(), ['Meta changed or is changing the category of 4 templates. Some may cost more.']);
  await page.close();
});

test('AC13: admin Dashboard tile opens the list of changes across clients', async () => {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/admin/index.html`);
  await page.fill('input[type="email"]', ADMIN_EMAIL); await page.fill('input[type="password"]', ADMIN_PASSWORD);
  await page.locator('input[type="password"]').first().press('Enter');
  const tile = page.locator('.kpi-tile', { hasText: 'Template Category Changes' });
  await tile.waitFor();
  assert.equal(await tile.locator('.kpi-value').innerText(), String(startCount + 4));
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-admin.png` });
  await tile.click();
  const row = page.locator('#templates-review-table-body tr', { hasText: 'order_update' });
  await row.waitFor();
  assert.match(await row.innerText(), /Meta will change it to Marketing on/);
  assert.match(await page.locator('#templates-review-table-body tr', { hasText: 'missed_notice' }).innerText(), /Meta planned to change it to Marketing on/);
  assert.match(await page.locator('#templates-review-table-body tr', { hasText: 'shipping_note' }).innerText(), /Was Utility until/);
  assert.equal(await page.locator('#templates-review-table-body tr', { hasText: 'never_changed' }).count(), 0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-list.png` });
  assert.deepEqual(errors, []);
  await page.close();
});
