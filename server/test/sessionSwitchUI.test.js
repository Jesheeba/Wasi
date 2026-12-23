// build-docs/features/session-switch-and-loading.md (AC1-AC6).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
process.env.ALLOWED_ORIGINS = 'http://localhost:4000';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { signTeamMemberToken } = require('../src/utils/auth');

const BASE = 'http://localhost:4000';
const PASSWORD = 'test-suite-password-12345';
const STAMP = Date.now();
const A = { name: '__test_suite__switch_a', email: `test-suite-switch-a-${STAMP}@wasi.local` };
const B = { name: '__test_suite__switch_b', email: `test-suite-switch-b-${STAMP}@wasi.local` };
const IG = `ig_of_a_${STAMP}`;
let server, browser;

before(async () => {
  server = createApp().listen(4000);
  await new Promise((resolve) => server.once('listening', resolve));
  for (const c of [A, B]) {
    const body = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessName: c.name, email: c.email, password: PASSWORD }),
    }).then((r) => r.json());
    c.id = body.client.id;
  }
  await pool.query('update clients set instagram_enabled = true where id = any($1)', [[A.id, B.id]]);
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, $3, 'x')", [A.id, String(STAMP), IG]);
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await pool.query('delete from clients where id = any($1)', [[A.id, B.id].filter(Boolean)]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function newContext() {
  const ctx = await browser.newContext();
  ctx.setDefaultTimeout(15_000);
  return ctx;
}
async function login(page, c) {
  await page.waitForSelector('#login-email', { state: 'visible' });
  await page.fill('#login-email', c.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
}
async function open(page, c, hash = '') {
  await page.goto(`${BASE}/app${hash}`);
  await login(page, c);
  await ready(page);
}
const ready = (page) => page.waitForFunction(() => !document.documentElement.classList.contains('booting')
  && document.getElementById('app-shell').style.display === 'flex');
async function logout(page) {
  await page.click('#user-profile-item');
  await page.waitForSelector('#modal-confirm.open');
  await page.click('#modal-confirm-action-btn');
}
// Records, frame by frame, whether the login page was ever on screen.
const watchLogin = (page) => page.addInitScript(() => {
  window.loginSeen = false;
  const look = () => {
    const el = document.getElementById('auth-view');
    if (el && getComputedStyle(el).display !== 'none') window.loginSeen = true;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
});

test('AC1 logout then another account: nothing of the first account is in the page, even while loading', async () => {
  const ctx = await newContext();
  const page = await ctx.newPage();
  await open(page, A);
  await page.click('.nav-item[data-view="instagram"]');
  await page.waitForFunction((n) => document.getElementById('ig-connect').textContent.includes(n), IG);
  await logout(page);

  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route((u) => u.pathname.startsWith('/api/') && !u.pathname.startsWith('/api/auth/'), async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  await login(page, B);
  await page.waitForFunction((n) => document.getElementById('user-profile-item').textContent.includes(n), B.name);
  assert.equal(await page.locator('#boot-view').isVisible(), true, 'loading screen while B loads');
  assert.equal(await page.locator('#app-shell').isVisible(), false);
  assert.ok(!(await page.content()).includes(IG), "A's Instagram account must be gone from the page");
  release();
  await ready(page);
  await page.click('.nav-item[data-view="instagram"]');
  await page.waitForSelector('#view-instagram.active');
  await page.waitForLoadState('networkidle').catch(() => {});
  assert.ok(!(await page.content()).includes(IG));
  await ctx.close();
});

test('AC2 refresh shows the loading screen, never the login page, and returns to the same page', async () => {
  const ctx = await newContext();
  const page = await ctx.newPage();
  await open(page, A);
  await page.click('.nav-item[data-view="contacts"]');
  await watchLogin(page);
  await page.route('**/api/auth/me', async (route) => { await new Promise((r) => setTimeout(r, 700)); await route.continue(); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#boot-loading', { state: 'visible' });
  if (process.env.SHOTS) {
    await page.screenshot({ path: path.join(process.env.SHOTS, 'boot.png') });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.screenshot({ path: path.join(process.env.SHOTS, 'boot-dark.png') });
  }
  await ready(page);
  assert.equal(await page.evaluate(() => window.loginSeen), false, 'the login page must never be shown');
  assert.equal(await page.evaluate(() => location.hash), '#contacts');
  assert.equal(await page.locator('#view-contacts').isVisible(), true);
  assert.equal(await page.locator('#boot-view').isVisible(), false);
  await ctx.close();
});

test('AC3 no login or an expired login: the login page', async () => {
  const ctx = await newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  assert.equal(await page.locator('#login-email').isVisible(), true);
  assert.equal(await page.locator('#boot-view').isVisible(), false);
  await page.evaluate(() => localStorage.setItem('client_token', 'not.a.token'));
  await page.reload();
  await page.waitForSelector('#login-email', { state: 'visible' });
  assert.equal(await page.evaluate(() => localStorage.getItem('client_token')), null);

  // Expiring during use: back to the login page with the reason, once.
  await login(page, A);
  await ready(page);
  await page.evaluate(() => localStorage.setItem('client_token', localStorage.getItem('client_token').replace(/.{6}$/, 'AAAAAA')));
  // Not page.click: a background request may already have ended the session.
  await page.evaluate(() => document.querySelector('.nav-item[data-view="contacts"]').click()).catch(() => {});
  await page.waitForSelector('#login-email', { state: 'visible' });
  await page.waitForFunction(() => /Session expired/.test(document.getElementById('toast-container').textContent));
  await ctx.close();
});

test('AC4 server unreachable on refresh: Try again, login kept', async () => {
  const ctx = await newContext();
  const page = await ctx.newPage();
  await open(page, A);
  await page.route('**/api/auth/me', (route) => route.abort());
  await page.reload();
  await page.waitForSelector('#boot-error', { state: 'visible' });
  assert.equal(await page.locator('#boot-loading').isVisible(), false);
  assert.equal(await page.locator('#login-email').isVisible(), false);
  await page.unroute('**/api/auth/me');
  await page.click('#boot-retry-btn');
  await ready(page);
  await ctx.close();
});

test('AC5 account changed in another tab: login page with the reason, does not open the other account', async () => {
  const ctx = await newContext();
  const first = await ctx.newPage();
  await open(first, A);
  const second = await ctx.newPage();
  await second.goto(`${BASE}/app`);
  await ready(second);
  const toast = (page, text) => page.waitForFunction((t) => document.getElementById('toast-container').textContent.includes(t), text);

  // B's login replaces A's directly.
  const { token } = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: B.email, password: PASSWORD }),
  }).then((r) => r.json());
  await second.evaluate((t) => localStorage.setItem('client_token', t), token);
  await first.waitForSelector('#login-email', { state: 'visible' });
  await toast(first, 'different account');
  assert.equal(await first.locator('#app-shell').isVisible(), false);
  assert.ok(!(await first.content()).includes(B.name), "B's account must not open by itself");

  // A plain logout elsewhere says so.
  await first.reload();
  await ready(first);
  await second.evaluate(() => localStorage.removeItem('client_token'));
  await first.waitForSelector('#login-email', { state: 'visible' });
  await toast(first, 'signed out on another tab');
  await ctx.close();
});

test('AC6 suspended account still gets its block screen on refresh', async () => {
  const ctx = await newContext();
  const page = await ctx.newPage();
  await open(page, B);
  await pool.query("update clients set status = 'suspended' where id = $1", [B.id]);
  await page.reload();
  await page.waitForSelector('#suspended-view', { state: 'visible' });
  assert.equal(await page.locator('#boot-view').isVisible(), false);
  await page.click('#suspended-view-logout-btn');
  await page.waitForSelector('#login-email', { state: 'visible' });
  await pool.query("update clients set status = 'active' where id = $1", [B.id]);
  await ctx.close();
});

test('AC2 a staff login resumes the same way, with its own name and role', async () => {
  const { rows: [member] } = await pool.query(
    "insert into team_members (client_id, name, email, role, status) values ($1, 'Asha Staff', $2, 'Agent', 'active') returning *",
    [A.id, `test-suite-switch-staff-${STAMP}@wasi.local`]
  );
  const ctx = await newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => {
    localStorage.setItem('client_token', t);
    localStorage.setItem('actor_type', 'team_member');
  }, signTeamMemberToken(member));
  await watchLogin(page);
  await page.goto(`${BASE}/app#chat`);
  await page.reload();
  await ready(page);
  assert.equal(await page.evaluate(() => window.loginSeen), false);
  assert.match(await page.textContent('#user-profile-item'), /Asha Staff \(Agent\)/);
  assert.equal(await page.evaluate(() => location.hash), '#chat');
  await logout(page);
  await page.waitForSelector('#login-email', { state: 'visible' });
  assert.equal(await page.evaluate(() => localStorage.getItem('actor_type')), null);
  await ctx.close();
});
