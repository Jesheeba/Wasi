// pro-redesign-program phase 3: Home, Analytics > Message, campaign outcome,
// admin Statistics on the chart kit, Wasi inbox colours
// (build-docs/features/chart-placement.md). Uses :4000 like every UI suite
// (app.js assumes same origin); run serially, against a LOCAL Postgres.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const authTokensRepo = require('../src/repositories/authTokensRepo');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const EMAIL = `test-suite-home-${stamp}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
let server, browser, token, clientId;
const json = { 'Content-Type': 'application/json' };

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: json,
    body: JSON.stringify({ businessName: '__test_suite__home_client', email: EMAIL, password: PASSWORD }),
  }).then((r) => r.json());
  token = reg.token; clientId = reg.client.id;

  // 25 sent in the last few days: 20 seen, 3 delivered, 1 on the way, 1 failed
  // (number not on WhatsApp); 3 from customers; two open, unassigned chats.
  const chats = [];
  for (const n of ['A', 'B']) {
    const { rows: [c] } = await pool.query(`insert into chats (client_id, name) values ($1, $2) returning id`, [clientId, `Home ${n}`]);
    chats.push(c.id);
  }
  const add = (status, dir = 'out', code = null, hoursAgo = 30) => pool.query(
    `insert into messages (chat_id, client_id, direction, body, status, meta_error_code, sent_at)
     values ($1, $2, $3, 'x', $4, $5, now() - make_interval(hours => $6))`, [chats[0], clientId, dir, status, code, hoursAgo]);
  for (let i = 0; i < 20; i++) await add('read', 'out', null, 30 + i);
  for (let i = 0; i < 3; i++) await add('delivered');
  await add('sent');
  await add('failed', 'out', 131026);
  for (let i = 0; i < 3; i++) await add('delivered', 'in');
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

async function loggedInPage() {
  const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
  const calls = [];
  page.on('request', (r) => { if (r.url().includes('/api/analytics/')) calls.push(r.url()); });
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  return { page, calls };
}

test('owner lands on Home; Home is the first nav item', async () => {
  const { page } = await loggedInPage();
  await page.waitForFunction(() => location.hash === '#home');
  assert.equal(await page.$eval('.sidebar-nav .nav-item', (el) => el.dataset.view), 'home');
  assert.ok(await page.isVisible('#view-home'));
  await page.close();
});

test('Home numbers and sentences come from the same data, in plain words', async () => {
  const { page } = await loggedInPage();
  await page.waitForFunction(() => /You sent/.test(document.getElementById('home-answer-sent').textContent));
  const api = await fetch(`${BASE}/api/analytics/daily?days=30`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
  const sentence = await page.textContent('#home-answer-sent');
  const chartTotal = await page.$$eval('#home-chart-sent .chart-table tbody tr', (rows) =>
    rows.reduce((sum, r) => sum + (Number(r.children[1].textContent.replace(/,/g, '')) || 0), 0));
  assert.equal(api.totals.current.sent, 25);
  assert.match(sentence, /You sent 25 messages in the last 30 days\./);
  assert.equal(chartTotal, api.totals.current.sent, 'the sentence and the chart add up to the same number');
  await page.close();
});

test('journey wording follows the real share (92% delivered is "9 in 10", not "almost all")', async () => {
  const { page } = await loggedInPage();
  await page.waitForFunction(() => /seen/.test(document.getElementById('home-answer-journey').textContent));
  const journey = await page.textContent('#home-answer-journey');
  const tiles = await page.$$eval('#home-kpis .stat-tile', (ts) => Object.fromEntries(ts.map((t) => [t.querySelector('.stat-tile-label').textContent, t.querySelector('.stat-tile-value').textContent])));
  assert.equal(journey, '9 in 10 were delivered, and 8 in 10 were seen.');
  assert.equal(tiles['Messages sent'], '25');
  assert.equal(tiles['Delivered ✓✓'], '9 in 10');
  assert.equal(tiles['Seen (blue ticks)'], '8 in 10');
  assert.equal(tiles['Messages from customers'], '3');
  const problem = await page.textContent('#home-chart-journey .chart-journey-problem');
  assert.match(problem, /1 could not be delivered/);
  await page.close();
});

test('the period buttons re-scope every number (7 / 30 / 90 days)', async () => {
  const { page, calls } = await loggedInPage();
  await page.waitForFunction(() => /You sent/.test(document.getElementById('home-answer-sent').textContent));
  await page.click('[data-overview-days="home"] [data-days="7"]');
  await page.waitForFunction(() => /last 7 days/.test(document.getElementById('home-answer-sent').textContent));
  assert.equal(await page.getAttribute('[data-overview-days="home"] [data-days="7"]', 'aria-pressed'), 'true');
  assert.ok(calls.some((u) => u.includes('days=7')));
  await page.close();
});

test('"Needs you now" counts open unassigned chats and opens that queue', async () => {
  const { page } = await loggedInPage();
  // A big leaf instead of a row since calm-theme (2026-12-30).
  await page.waitForSelector('#home-attention .now-leaf');
  assert.match(await page.textContent('#home-attention .now-leaf.is-left'), /2 chats waiting to be picked up/);
  await page.click('#home-attention .now-leaf.is-left');
  await page.waitForFunction(() => location.hash === '#chat');
  assert.equal(await page.getAttribute('.queue-tab-btn[data-queue-filter="unassigned"]', 'class').then((c) => /active/.test(c)), true);
  await page.close();
});

test('Analytics > Message explains failures in plain words', async () => {
  const f = await fetch(`${BASE}/api/analytics/failures?days=30`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
  assert.equal(f.total, 1);
  assert.doesNotMatch(f.reasons[0].reason, /131026/, 'no raw error code');
  const { page } = await loggedInPage();
  await page.evaluate(() => { location.hash = 'analytics'; });
  await page.waitForFunction(() => /could not be delivered/.test(document.getElementById('rep-answer-failures').textContent));
  assert.match(await page.textContent('#rep-answer-failures'), /^1 message could not be delivered\. The most common reason: /);
  assert.equal((await fetch(`${BASE}/api/analytics/failures?days=12`, { headers: { Authorization: `Bearer ${token}` } })).status, 400);
  await page.close();
});

test('an Agent sees only their own work on Home - no business figures are even requested', async () => {
  const created = await fetch(`${BASE}/api/team-members`, {
    method: 'POST', headers: { ...json, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: '__test_suite__home Agent', email: `test-suite-home-agent-${stamp}@wasi.local`, role: 'Agent' }),
  }).then((r) => r.json());
  const invite = await authTokensRepo.create('team_member', created.id, 'team_invite', 60);
  const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
  const calls = [];
  page.on('request', (r) => { if (r.url().includes('/api/analytics/')) calls.push(r.url()); });
  await page.goto(`${BASE}/marketing/accept-team-invite.html?token=${invite}`);
  await page.fill('#new-password', PASSWORD);
  await page.click('#invite-submit');
  await page.click('#invite-success a'); // the page shows a success card instead of redirecting
  await page.waitForURL(/\/app/, { timeout: 8000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = 'home'; });
  await page.waitForSelector('#home-attention > *');
  assert.equal(await page.isVisible('[data-overview="home"]'), false, 'business figures hidden');
  assert.equal(await page.isVisible('#home-campaigns'), false);
  assert.ok(await page.isVisible('#home-attention'));
  assert.deepEqual(calls, [], 'no analytics request from an Agent');
  await page.close();
});

test('campaign detail answers in one line and draws only non-empty parts', async () => {
  const page = (await loggedInPage()).page;
  const out = await page.evaluate(() => {
    const el = document.getElementById('broadcast-detail-outcome');
    window.WasiCharts.mount(el, 'segmented', { parts: [
      { name: 'Saw it', value: 6, color: '--chart-ord-3' }, { name: 'Did not reach', value: 0, color: '--chart-fail' },
    ].filter((p) => p.value > 0) });
    return el.querySelectorAll('.chart-seg-part').length;
  });
  assert.equal(out, 1);
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
  assert.match(src, /\.filter\(\(part\) => part\.value > 0\)/);
  assert.match(src, /'Nobody has been sent this campaign yet\.'/);
  await page.close();
});

test('admin Statistics draws every India-time day with the kit (no Chart.js)', async () => {
  const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
  await page.goto(`${BASE}/admin/`);
  await page.fill('#login-email', ADMIN_EMAIL);
  await page.fill('#login-password', ADMIN_PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = 'statistics'; });
  await page.waitForSelector('#chart-message-volume .chart-table tbody tr', { state: 'attached', timeout: 10000 });
  const out = await page.evaluate(() => ({
    rows: document.querySelectorAll('#chart-message-volume .chart-table tbody tr').length,
    chartJs: !!window.Chart,
    curved: [...document.querySelectorAll('#chart-message-volume path')].some((p) => /[CQS]/.test(p.getAttribute('d') || '')),
  }));
  assert.equal(out.rows, 31, '30 days back plus today, empty days included as zero');
  assert.equal(out.chartJs, false);
  assert.equal(out.curved, false, 'straight segments only');
  await page.close();
});

test('the inbox uses Wasi colours; WhatsApp colours are kept for customer previews only', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'index.css'), 'utf8');
  const out = css.slice(css.indexOf('.msg-out {'), css.indexOf('}', css.indexOf('.msg-out {')));
  assert.match(out, /background: var\(--chat-bubble-out\)/);
  assert.doesNotMatch(out, /--wa-bubble-out/);
  const area = css.slice(css.indexOf('background-color: var(--chat-wallpaper)') - 400, css.indexOf('background-color: var(--chat-wallpaper)') + 50);
  assert.ok(area.length > 50, 'chat area uses --chat-wallpaper');
  const ds = fs.readFileSync(path.join(__dirname, '..', '..', 'design-system.css'), 'utf8');
  assert.match(ds, /\.wa-preview \{ background: var\(--wa-wallpaper\)/, 'previews stay WhatsApp-faithful');
});
