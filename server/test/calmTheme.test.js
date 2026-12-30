// Calm theme: login and Home only (build-docs/features/calm-theme.md).
// Test names carry the acceptance criterion they cover. Uses :4000 like every
// UI suite; run serially, against a LOCAL Postgres.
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

const BASE = `http://localhost:${PORT}`;
const EMAIL = `test-suite-calm-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
const PLAY = 'https://play.google.com/store/apps/details?id=in.sirahdigital.wasi';
const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
let server, browser, clientId;

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__calm', email: EMAIL, password: PASSWORD }),
  }).then((r) => r.json());
  clientId = reg.client.id;
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

// chats: list of [needs a person?]; every chat is open and unassigned.
async function setChats(needs) {
  await pool.query('delete from chats where client_id = $1', [clientId]);
  for (const [i, n] of needs.entries()) {
    await pool.query('insert into chats (client_id, name, ai_handover_reason) values ($1, $2, $3)', [clientId, `Calm ${i}`, n ? 'question' : null]);
  }
}
async function home(options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 }, ...options });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForFunction(() => location.hash === '#home' && document.querySelector('#home-attention > *'));
  return { ctx, page };
}
const leaf = (page, side) => page.$eval(`.now-leaf.${side}`, (e) => ({ n: e.querySelector('b').textContent, text: e.querySelector('span').textContent, zero: e.classList.contains('is-zero') }));
const tip = (page) => page.$eval('#login-meadow path:nth-child(2)', (p) => p.getAttribute('d'));

test('AC4: login and Home use the design system: same colours and typefaces as every other page, no palette of their own', async () => {
  await setChats([]);
  const { ctx, page } = await home();
  const names = ['--bg-app', '--bg-card', '--text', '--text-muted', '--border', '--border-strong', '--brand', '--brand-strong', '--btn-primary-top', '--font-display'];
  const wrong = await page.evaluate((list) => {
    const root = getComputedStyle(document.documentElement);
    return ['#auth-view', '#view-home'].flatMap((sel) => list.filter((n) => getComputedStyle(document.querySelector(sel)).getPropertyValue(n) !== root.getPropertyValue(n)).map((n) => `${sel} ${n}`));
  }, names);
  assert.deepEqual(wrong, []);
  assert.equal(await page.getAttribute('html', 'data-brand'), 'emerald');
  await ctx.close();
  // Only tokens in the login and Home rules, never a literal colour.
  const rules = (file, re) => read(file).replace(/\r/g, '').split('\n').filter((l) => re.test(l) && /#[0-9A-Fa-f]{3,8}\b(?!-)/.test(l.replace(/url\([^)]*\)|#[a-z]+-[a-z-]+/g, '')));
  assert.deepEqual(rules('index.css', /^\s*\.(login|meadow)/), []);
  assert.deepEqual(rules('design-system.css', /^\s*\.(home-|now-|app-card|attention-|setup-)/), []);
});

test('login-meadow.js is served and copied into the production image', async () => {
  assert.equal((await fetch(`${BASE}/login-meadow.js`)).status, 200);
  assert.match(read('Dockerfile'), /COPY [^\n]*login-meadow\.js/);
});

test('AC1: login fits every width, in both themes, with the owner and the team form', async () => {
  for (const theme of ['light', 'dark']) {
    for (const width of [320, 375, 768, 1366, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 768 } });
      await page.addInitScript((t) => localStorage.setItem('wasi-theme', t), theme);
      await page.goto(`${BASE}/app`);
      const over = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(await over() <= 0, `owner ${theme} ${width}`);
      await page.click('#show-team-login-link');
      assert.ok(await page.isVisible('#team-login-tenant-slug'), `team form ${theme} ${width}`);
      assert.equal(await page.isVisible('#login-email'), false);
      assert.ok(await over() <= 0, `team ${theme} ${width}`);
      await page.click('#show-owner-login-link');
      assert.ok(await page.isVisible('#login-email'));
      await page.close();
    }
  }
});

test('AC1: the plants move, pause on request, and the choice is remembered', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${BASE}/app`);
  const still = await tip(page);
  await page.waitForFunction((d) => { const p = document.querySelector('#login-meadow path:nth-child(2)'); return p.getAttribute('d') !== d; }, still);
  await page.click('#login-motion-btn');
  assert.equal(await page.getAttribute('#login-motion-btn', 'aria-label'), 'Play the moving plants');
  const paused = await tip(page);
  await page.waitForTimeout(300);
  assert.equal(await tip(page), paused, 'paused');
  await page.reload();
  await page.waitForTimeout(400);
  assert.equal(await page.getAttribute('html', 'data-login-motion'), 'off', 'still paused after a reload');
  await page.close();
});

test('AC1: with reduced motion the plants stand still and there is no pause button', async () => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  const a = await tip(page);
  await page.waitForTimeout(500);
  assert.equal(await tip(page), a);
  assert.equal(await page.isVisible('#login-motion-btn'), false);
  await ctx.close();
});

test('AC1: the animation stops once signed in', async () => {
  await setChats([]);
  const { ctx, page } = await home();
  await page.waitForFunction(() => document.documentElement.dataset.loginMotion === 'off');
  const a = await tip(page);
  await page.waitForTimeout(300);
  assert.equal(await tip(page), a);
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

test('AC2: a chat that needs a person is counted once, and each leaf opens its queue', async () => {
  await setChats([true, true, true, false, false]);
  const { ctx, page } = await home();
  assert.deepEqual(await leaf(page, 'is-left'), { n: '2', text: 'chats waiting to be picked up', zero: false });
  assert.deepEqual(await leaf(page, 'is-right'), { n: '3', text: 'chats need a person', zero: false });
  await page.click('.now-leaf.is-right');
  await page.waitForFunction(() => location.hash === '#chat');
  assert.match(await page.getAttribute('.queue-tab-btn[data-queue-filter="needs-person"]', 'class'), /active/);
  await ctx.close();
});

test('AC2: one chat reads as one, and an empty leaf turns pale', async () => {
  await setChats([true]);
  const { ctx, page } = await home();
  assert.deepEqual(await leaf(page, 'is-right'), { n: '1', text: 'chat needs a person', zero: false });
  assert.deepEqual(await leaf(page, 'is-left'), { n: '0', text: 'chats waiting to be picked up', zero: true });
  await ctx.close();
});

test('AC2: nothing waiting says so', async () => {
  await setChats([]);
  const { ctx, page } = await home();
  assert.match(await page.textContent('#home-attention'), /You’re all caught up/);
  assert.equal(await page.locator('.now-leaf').count(), 0);
  await ctx.close();
});

test('AC1a: the Google Play card is on Home in a browser, never on login, never inside the Android app', async () => {
  const { ctx, page } = await home();
  assert.equal(await page.getAttribute('#home-app-card a', 'href'), PLAY);
  assert.ok(await page.isVisible('#home-app-card'));
  assert.equal(await page.locator('#auth-view a[href*="play.google"]').count(), 0);
  await ctx.close();
  const app = await home({ userAgent: 'Mozilla/5.0 (Linux; Android 14) WasiAndroidApp' });
  assert.equal(await app.page.isVisible('#home-app-card'), false);
  await app.ctx.close();
});

test('AC2: setup shows the next step only, and the whole list on request', async () => {
  const { ctx, page } = await home();
  await page.waitForSelector('#home-setup:not([hidden])');
  const shown = () => page.locator('#home-setup-list .setup-item:visible').count();
  assert.equal(await shown(), 1);
  await page.click('#home-setup-all');
  assert.equal(await shown(), 6);
  assert.equal(await page.getAttribute('#home-setup-all', 'aria-expanded'), 'true');
  await page.click('#home-setup-all');
  assert.equal(await shown(), 1);
  await ctx.close();
});

test('AC2: number tiles style a number as a number (words only are the quiet style)', async () => {
  const { ctx, page } = await home();
  await page.waitForSelector('#home-kpis .stat-tile-value');
  const wrong = await page.$$eval('#home-kpis .stat-tile-value', (els) => els.filter((e) => /\d/.test(e.textContent) === e.classList.contains('is-text')).map((e) => e.textContent));
  assert.deepEqual(wrong, []);
  await ctx.close();
});

test('AC3: Home never scrolls sideways, with and without waiting chats', async () => {
  await setChats([true, false]);
  for (const width of [320, 375, 768, 1024, 1440]) {
    const { ctx, page } = await home({ viewport: { width, height: 900 } });
    await page.waitForTimeout(400);
    assert.ok(await page.$eval('#view-home', (v) => v.scrollWidth - v.clientWidth) <= 1, `${width}`);
    await ctx.close();
  }
});
