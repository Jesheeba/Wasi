// pro-redesign-program phase 4: first-time guidance
// (build-docs/features/pro-redesign-program.md). Test names carry the
// acceptance criterion they cover (AC1 checklist, AC2 empty states, AC3 page
// help, AC4 tour). Uses :4000 like every UI suite; run serially, against a
// LOCAL Postgres (the DB guard refuses the shared one).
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
const { HELP, TOUR } = require('../../help-content.js');

const BASE = `http://localhost:${PORT}`;
const ROOT = path.join(__dirname, '..', '..');
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
const json = { 'Content-Type': 'application/json' };
let server, browser;
const clients = [];

async function register(tag) {
  const email = `test-suite-guide-${tag}-${stamp}@wasi.local`;
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: json,
    body: JSON.stringify({ businessName: `__test_suite__guide_${tag}`, email, password: PASSWORD }),
  }).then((r) => r.json());
  clients.push(reg.client.id);
  return { email, token: reg.token, id: reg.client.id };
}
const setup = (token) => fetch(`${BASE}/api/analytics/setup`, { headers: { Authorization: `Bearer ${token}` } });

async function login(email, { clearGuide = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  const calls = [];
  page.on('request', (r) => { if (r.url().includes('/api/analytics/setup')) calls.push(r.url()); });
  await page.goto(`${BASE}/app`);
  if (clearGuide) await page.evaluate(() => Object.keys(localStorage).filter((k) => /^wasi-(tour-done|setup-hidden)/.test(k)).forEach((k) => localStorage.removeItem(k)));
  await page.fill('#login-email', email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForFunction(() => location.hash === '#home');
  return { ctx, page, calls };
}

let fresh;
before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  fresh = await register('fresh');
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  for (const id of clients) await pool.query('delete from clients where id = $1', [id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1: a fresh account sees the checklist with nothing ticked, WhatsApp first', async () => {
  const body = await setup(fresh.token).then((r) => r.json());
  assert.deepEqual(body, { whatsapp: false, template: false, contacts: false, message: false, team: false, consent: false, instagram: false, ig_rule: false, ig_reply: false });
  const { ctx, page } = await login(fresh.email);
  await page.waitForSelector('#home-setup:not([hidden]) .setup-item');
  assert.equal(await page.textContent('#home-setup-progress'), '0 of 6 done');
  const items = await page.$$eval('.setup-item', (els) => els.map((e) => ({ label: e.querySelector('.setup-label').textContent, next: e.classList.contains('is-next'), done: e.classList.contains('is-done') })));
  assert.equal(items.length, 6);
  assert.equal(items[0].label, 'To do: Connect your WhatsApp number');
  assert.ok(items[0].next, 'the first unfinished step is the one next action');
  assert.equal(items.filter((i) => i.next).length, 1);
  await page.click('.setup-item.is-next button');
  await page.waitForFunction(() => location.hash === '#settings');
  assert.ok(await page.isVisible('#sec-view-whatsapp'), 'Connect opens Settings > WhatsApp');
  await ctx.close();
});

test('AC1: steps tick themselves from real account state, per account only', async () => {
  const other = await register('other');
  await fetch(`${BASE}/api/contacts`, { method: 'POST', headers: { ...json, Authorization: `Bearer ${other.token}` }, body: JSON.stringify({ name: 'Guide Test', phone: `9198${String(stamp).slice(-8)}` }) });
  await fetch(`${BASE}/api/team-members`, { method: 'POST', headers: { ...json, Authorization: `Bearer ${other.token}` }, body: JSON.stringify({ name: 'Guide Mate', email: `test-suite-guide-mate-${stamp}@wasi.local`, role: 'Manager' }) });
  const { rows: [chat] } = await pool.query('insert into chats (client_id, name) values ($1, $2) returning id', [other.id, 'Guide chat']);
  await pool.query(`insert into messages (chat_id, client_id, direction, body, status, sent_at) values ($1, $2, 'out', 'x', 'failed', now())`, [chat.id, other.id]);
  let s = await setup(other.token).then((r) => r.json());
  assert.equal(s.contacts, true);
  assert.equal(s.team, true);
  assert.equal(s.message, false, 'a failed send is not a sent message');
  await pool.query(`insert into messages (chat_id, client_id, direction, body, status, sent_at) values ($1, $2, 'out', 'x', 'delivered', now())`, [chat.id, other.id]);
  s = await setup(other.token).then((r) => r.json());
  assert.equal(s.message, true);
  assert.equal((await setup(fresh.token).then((r) => r.json())).contacts, false, "another account's contacts never tick this one");
});

test('AC1: the checklist can be hidden, stays hidden, and comes back from page help', async () => {
  const { ctx, page } = await login(fresh.email);
  await page.waitForSelector('#home-setup:not([hidden])');
  await page.click('#home-setup-dismiss');
  assert.equal(await page.$eval('#home-setup', (e) => e.hidden), true);
  await page.reload();
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForTimeout(800);
  assert.equal(await page.$eval('#home-setup', (e) => e.hidden), true, 'still hidden after reload');
  await page.click('#view-home .page-help-btn');
  await page.waitForSelector('#modal-page-help.open');
  await page.click('#page-help-setup');
  await page.waitForSelector('#home-setup:not([hidden]) .setup-item');
  await ctx.close();
});

test('AC1: an Agent gets no checklist and the server refuses them the setup status', async () => {
  const created = await fetch(`${BASE}/api/team-members`, {
    method: 'POST', headers: { ...json, Authorization: `Bearer ${fresh.token}` },
    body: JSON.stringify({ name: '__test_suite__guide Agent', email: `test-suite-guide-agent-${stamp}@wasi.local`, role: 'Agent' }),
  }).then((r) => r.json());
  const invite = await authTokensRepo.create('team_member', created.id, 'team_invite', 60);
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  const calls = [];
  page.on('request', (r) => { if (r.url().includes('/api/analytics/setup')) calls.push(r.url()); });
  await page.goto(`${BASE}/marketing/accept-team-invite.html?token=${invite}`);
  await page.fill('#new-password', PASSWORD);
  await page.click('#invite-submit');
  await page.click('#invite-success a'); // the page shows a success card instead of redirecting
  await page.waitForURL(/\/app/, { timeout: 8000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = 'home'; });
  await page.waitForSelector('#home-attention > *');
  assert.equal(await page.$eval('#home-setup', (e) => e.hidden), true);
  assert.deepEqual(calls, [], 'no setup request from an Agent');
  const token = await page.evaluate(() => localStorage.getItem('client_token'));
  assert.equal((await setup(token)).status, 403);
  await page.click('#home-tour-start');
  assert.doesNotMatch(await page.textContent('#tour-step'), /of 5/, 'the checklist step is skipped for an Agent');
  await ctx.close();
});

test('AC2: every list page has a guided empty state (what, why, one next action)', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const why = (src.match(/class="empty-why"/g) || []).length;
  assert.ok(why >= 8, `${why} empty states explain why`);
  const { ctx, page } = await login(fresh.email);
  await page.evaluate(() => { location.hash = 'contacts'; });
  await page.waitForSelector('#view-contacts .empty-state .empty-why');
  assert.ok(await page.isVisible('#contacts-empty-add'), 'one next action');
  await page.evaluate(() => { location.hash = 'support'; });
  await page.waitForSelector('#tickets-list .empty-why');
  await page.click('#tickets-empty-create');
  await page.waitForSelector('#modal-create-ticket.open');
  await ctx.close();
});

test('AC3: every page in the menu has help, opened from a "?" beside its title', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const views = [...new Set([...html.matchAll(/class="nav-item[^"]*"[^>]*data-view="([a-z-]+)"/g)].map((m) => m[1]))];
  assert.ok(views.length >= 15);
  for (const v of views) {
    assert.ok(HELP[v], `help text for ${v}`);
    assert.ok(HELP[v].title && HELP[v].intro, `${v} has a title and intro`);
  }
  const { ctx, page } = await login(fresh.email);
  const buttons = await page.$$eval('.page-help-btn', (bs) => [...new Set(bs.map((b) => b.dataset.help))]);
  for (const v of views) assert.ok(buttons.includes(v), `a ? button for ${v}`);
  await page.evaluate(() => { location.hash = 'campaigns'; });
  await page.click('#view-campaigns .page-help-btn');
  await page.waitForSelector('#modal-page-help.open');
  assert.equal(await page.textContent('#page-help-title'), 'Campaigns');
  assert.equal(await page.$eval('#modal-page-help .modal-box', (b) => b.getAttribute('role')), 'dialog');
  assert.equal(await page.$$eval('#page-help-body ol li', (l) => l.length), HELP.campaigns.steps.length);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-page-help').classList.contains('open'));
  const fn = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const open = fn.slice(fn.indexOf('function openPageHelp'), fn.indexOf('function openPageHelp') + 1400);
  assert.doesNotMatch(open, /innerHTML/, 'help text is written with textContent only');
  await ctx.close();
});

test('AC4: the tour is offered, keyboard driven, and once skipped never comes back', async () => {
  const { ctx, page } = await login(fresh.email);
  await page.waitForSelector('#home-tour-invite:not([hidden])');
  assert.equal(await page.$eval('#modal-tour', (e) => e.classList.contains('open')), false, 'never opens on its own');
  await page.click('#home-tour-start');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'tour-next');
  assert.equal(await page.textContent('#tour-step'), `Step 1 of ${TOUR.length}`);
  await page.keyboard.press('Enter');
  assert.equal(await page.textContent('#tour-step'), `Step 2 of ${TOUR.length}`);
  assert.equal(await page.$eval('#tour-spotlight', (e) => e.hidden), false, 'the menu is highlighted');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-tour').classList.contains('open'));
  assert.equal(await page.$eval('#home-tour-invite', (e) => e.hidden), true);
  await page.reload();
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForTimeout(800);
  assert.equal(await page.$eval('#home-tour-invite', (e) => e.hidden), true, 'not offered again after reload');
  await page.click('#view-home .page-help-btn');
  await page.click('#page-help-tour');
  await page.waitForSelector('#modal-tour.open');
  for (let i = 0; i < TOUR.length; i++) await page.click('#tour-next');
  await page.waitForFunction(() => !document.getElementById('modal-tour').classList.contains('open'));
  await ctx.close();
});

test('AC4: "No thanks" also ends the offer; a phone shows the tour without a hidden highlight', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.evaluate(() => Object.keys(localStorage).filter((k) => /^wasi-tour-done/.test(k)).forEach((k) => localStorage.removeItem(k)));
  await page.fill('#login-email', fresh.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#home-tour-invite:not([hidden])');
  await page.click('#home-tour-start');
  await page.click('#tour-next'); // step 2 points at the sidebar, off screen on a phone
  assert.equal(await page.$eval('#tour-spotlight', (e) => e.hidden), true);
  assert.equal(await page.$eval('#modal-tour', (e) => e.classList.contains('no-spot')), true);
  await page.click('#tour-skip');
  await page.evaluate(() => Object.keys(localStorage).filter((k) => /^wasi-tour-done/.test(k)).forEach((k) => localStorage.removeItem(k)));
  await page.reload();
  await page.waitForSelector('#home-tour-invite:not([hidden])');
  await page.click('#home-tour-decline');
  assert.equal(await page.$eval('#home-tour-invite', (e) => e.hidden), true);
  await ctx.close();
});

test('help-content.js is served and copied into the production image', async () => {
  const r = await fetch(`${BASE}/help-content.js`);
  assert.equal(r.status, 200);
  assert.match(fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8'), /COPY [^\n]*help-content\.js/);
});
