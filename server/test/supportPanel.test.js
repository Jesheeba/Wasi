// pro-redesign-program phase 5: support access
// (build-docs/features/pro-redesign-program.md). Test names carry the
// acceptance criterion or edge case they cover. Uses :4000 like every UI
// suite; run serially, against a LOCAL Postgres (the DB guard refuses the
// shared one).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
// The support number must come from the Wasi Demo Client's own WABA, so the
// billing override is cleared for this file (the route reads env per request).
delete process.env.PAYMENT_REMINDER_WABA_ID;
delete process.env.SUPPORT_WHATSAPP_NUMBER;
delete process.env.SUPPORT_HOURS;
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const authTokensRepo = require('../src/repositories/authTokensRepo');
const { encrypt } = require('../src/utils/encryption');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const BASE = `http://localhost:${PORT}`;
const DEMO_ID = process.env.DEV_CLIENT_ID || '00000000-0000-0000-0000-000000000001';
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
const json = { 'Content-Type': 'application/json' };
let server, browser, owner;
const clients = [];
const wabaIds = [];

const api = (token, p, opts = {}) => fetch(`${BASE}${p}`, { ...opts, headers: { ...json, Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });

async function login(email) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForFunction(() => location.hash === '#home');
  return { ctx, page };
}

async function openPanel(page) {
  await page.click('#support-panel-btn');
  await page.waitForSelector('#modal-support.open');
}

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-support-${stamp}@wasi.local`;
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: json,
    body: JSON.stringify({ businessName: '__test_suite__support', email, password: PASSWORD }),
  }).then((r) => r.json());
  clients.push(reg.client.id);
  owner = { email, token: reg.token, id: reg.client.id };
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  for (const id of wabaIds) await pool.query('delete from wabas where id = $1', [id]);
  for (const id of clients) await pool.query('delete from clients where id = $1', [id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1: a ticket raised from the panel on any page reaches admin Tickets with the page name', async () => {
  const { ctx, page } = await login(owner.email);
  await page.evaluate(() => { location.hash = 'campaigns'; });
  await page.waitForSelector('#view-campaigns', { state: 'visible' });
  await openPanel(page);
  assert.equal(await page.textContent('#support-current-page'), 'Campaigns');
  await page.click('#support-message-btn');
  await page.waitForSelector('#modal-create-ticket.open');
  assert.match(await page.textContent('#new-ticket-page'), /Campaigns/, 'the person sees the page goes with it');
  await page.fill('#new-ticket-subject', 'Campaign will not launch');
  await page.fill('#new-ticket-message', 'Launch stays disabled.');
  await page.click('#create-ticket-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-create-ticket').classList.contains('open'));
  const { rows } = await pool.query('select page from support_tickets where client_id = $1 and subject = $2', [owner.id, 'Campaign will not launch']);
  assert.equal(rows[0]?.page, 'Campaigns');
  // My tickets inside the panel (still open underneath) shows it with its status.
  await page.waitForFunction(() => document.querySelector('#support-my-tickets')?.textContent.includes('Campaign will not launch'));
  assert.match(await page.textContent('#support-my-tickets'), /open/);
  await ctx.close();

  const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const admin = await adminCtx.newPage();
  const adminLogin = await fetch(`${BASE}/api/admin/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }) }).then((r) => r.json());
  assert.ok(adminLogin.token, `admin signed in: ${JSON.stringify(adminLogin)}`);
  await admin.goto(`${BASE}/admin/`);
  await admin.evaluate(([t, a]) => { localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', JSON.stringify(a)); }, [adminLogin.token, adminLogin.admin]);
  await admin.goto(`${BASE}/admin/#tickets`);
  await admin.reload();
  await admin.waitForSelector('#view-tickets', { state: 'visible' });
  await admin.fill('#tickets-search', 'Campaign will not launch');
  await admin.waitForFunction(() => document.getElementById('tickets-table-body').textContent.includes('From the Campaigns page'));
  await adminCtx.close();
});

test('AC1: the server validates the page and keeps it optional', async () => {
  const bad = await api(owner.token, '/api/support-tickets', { method: 'POST', body: JSON.stringify({ subject: 'x', message: 'y', page: 'p'.repeat(61) }) });
  assert.equal(bad.status, 400);
  const blank = await api(owner.token, '/api/support-tickets', { method: 'POST', body: JSON.stringify({ subject: '   ', message: 'y' }) });
  assert.equal(blank.status, 400, 'a whitespace-only subject is not a subject');
  const plain = await api(owner.token, '/api/support-tickets', { method: 'POST', body: JSON.stringify({ subject: 'No page', message: 'y' }) });
  assert.equal(plain.status, 201);
  assert.equal((await plain.json()).page, null);
});

test('Edge: an Agent can raise a ticket and read the support contact', async () => {
  const created = await api(owner.token, '/api/team-members', {
    method: 'POST', body: JSON.stringify({ name: '__test_suite__support Agent', email: `test-suite-support-agent-${stamp}@wasi.local`, role: 'Agent' }),
  }).then((r) => r.json());
  const invite = await authTokensRepo.create('team_member', created.id, 'team_invite', 60);
  const accepted = await fetch(`${BASE}/api/auth/team/accept-invite`, { method: 'POST', headers: json, body: JSON.stringify({ token: invite, password: PASSWORD }) }).then((r) => r.json());
  assert.ok(accepted.token, 'agent signed in');
  const res = await api(accepted.token, '/api/support-tickets', { method: 'POST', body: JSON.stringify({ subject: 'From an agent', message: 'Help', page: 'Chats' }) });
  assert.equal(res.status, 201);
  assert.equal((await api(accepted.token, '/api/support-tickets/contact')).status, 200);
});

test('Edge: no connected support number hides the WhatsApp link; hours only when configured', async () => {
  const none = await api(owner.token, '/api/support-tickets/contact').then((r) => r.json());
  assert.deepEqual(none, { whatsapp: null, hours: null }, 'the demo account has no connected number here');
  const { ctx, page } = await login(owner.email);
  await openPanel(page);
  await page.waitForTimeout(400);
  assert.equal(await page.$eval('#support-whatsapp', (a) => a.hidden), true);
  assert.equal(await page.$eval('#support-hours', (p) => p.hidden), true);
  assert.equal(await page.$eval('#support-whatsapp', (a) => getComputedStyle(a).display), 'none');
  await ctx.close();
});

test('Edge: the WhatsApp link is the Wasi Demo Client\'s connected number', async () => {
  const { rows: [w] } = await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted, display_phone_number, created_at)
     values ($1, $2, $3, 'connected', $4, '+91 90000 11111', now() + interval '1 second') returning id`,
    [DEMO_ID, `support-test-${stamp}`, `support-pn-${stamp}`, encrypt('fake-token')]);
  wabaIds.push(w.id);
  process.env.SUPPORT_HOURS = 'Mon-Sat, 9:00 am to 6:00 pm IST';
  try {
    const body = await api(owner.token, '/api/support-tickets/contact').then((r) => r.json());
    assert.deepEqual(body, { whatsapp: '+91 90000 11111', hours: 'Mon-Sat, 9:00 am to 6:00 pm IST' });
    assert.deepEqual(Object.keys(body).sort(), ['hours', 'whatsapp'], 'nothing else about the WABA leaves the server');
    const { ctx, page } = await login(owner.email);
    await openPanel(page);
    await page.waitForSelector('#support-whatsapp:not([hidden])');
    assert.equal(await page.getAttribute('#support-whatsapp', 'href'), 'https://wa.me/919000011111');
    assert.match(await page.textContent('#support-whatsapp'), /\+91 90000 11111/);
    assert.match(await page.textContent('#support-hours'), /Mon-Sat/);
    await ctx.close();
    process.env.SUPPORT_WHATSAPP_NUMBER = '+91 98888 77777';
    assert.equal((await api(owner.token, '/api/support-tickets/contact').then((r) => r.json())).whatsapp, '+91 98888 77777', 'an explicit number wins');
  } finally {
    delete process.env.SUPPORT_HOURS;
    delete process.env.SUPPORT_WHATSAPP_NUMBER;
  }
});

test('Edge: a ticket that fails to send (offline) keeps the text and says why in the form', async () => {
  const { ctx, page } = await login(owner.email);
  await openPanel(page);
  await page.click('#support-message-btn');
  await page.waitForSelector('#modal-create-ticket.open');
  await page.route('**/api/support-tickets', (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue()));
  await page.fill('#new-ticket-subject', 'Offline ticket');
  await page.fill('#new-ticket-message', 'Typed while offline');
  await page.click('#create-ticket-form button[type="submit"]');
  await page.waitForSelector('#new-ticket-error:not([hidden])');
  assert.equal(await page.inputValue('#new-ticket-subject'), 'Offline ticket');
  assert.equal(await page.inputValue('#new-ticket-message'), 'Typed while offline');
  assert.ok(await page.$eval('#modal-create-ticket', (m) => m.classList.contains('open')), 'the form stays open');
  assert.equal(await page.getAttribute('#new-ticket-error', 'role'), 'alert');
  await ctx.close();
});

test('AC2: help search finds articles and opens them', async () => {
  const { ctx, page } = await login(owner.email);
  await openPanel(page);
  await page.fill('#support-search', 'campaign');
  const titles = await page.$$eval('#support-search-results .support-result-title', (els) => els.map((e) => e.textContent));
  assert.ok(titles.includes('Campaigns'), `found: ${titles.join(', ')}`);
  assert.match(await page.textContent('#support-search-status'), /help article/);
  await page.fill('#support-search', 'zzqqxx nothing');
  assert.equal(await page.$$eval('#support-search-results li', (l) => l.length), 0);
  assert.match(await page.textContent('#support-search-status'), /No help article matches/);
  await page.fill('#support-search', 'template');
  await page.click('#support-search-results .support-result >> nth=0');
  await page.waitForSelector('#modal-page-help.open');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-page-help').classList.contains('open'));
  assert.ok(await page.$eval('#modal-support', (m) => m.classList.contains('open')), 'back to the panel');
  // A search term is nothing to lose: Escape closes the panel without a discard prompt.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-support').classList.contains('open'));
  assert.equal(await page.$$eval('.modal-overlay.open', (m) => m.length), 0);
  await ctx.close();
});

test('AC3: keyboard and screen reader: named button, dialog, focus in and back, Escape', async () => {
  const { ctx, page } = await login(owner.email);
  assert.equal(await page.getAttribute('#support-panel-btn', 'aria-label'), 'Help and support');
  await page.focus('#support-panel-btn');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#modal-support.open');
  const box = await page.$eval('#modal-support .modal-box', (b) => ({ role: b.getAttribute('role'), modal: b.getAttribute('aria-modal'), label: document.getElementById(b.getAttribute('aria-labelledby'))?.textContent }));
  assert.deepEqual(box, { role: 'dialog', modal: 'true', label: 'Help and support' });
  await page.waitForFunction(() => document.getElementById('modal-support').contains(document.activeElement));
  assert.equal(await page.getAttribute('#support-search-status', 'aria-live'), 'polite');
  assert.equal(await page.$eval('#support-search', (i) => i.labels[0]?.textContent), 'Search help');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement?.id === 'support-panel-btn');
  await ctx.close();
});
