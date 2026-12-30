// Login and Home (build-docs/features/login-home-dark-green.md, which replaced calm-theme.md).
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
const tile = (page, kind) => page.$eval(`.now-tile.${kind}`, (e) => ({ n: e.querySelector('b').textContent, text: e.querySelector('span').textContent, zero: e.classList.contains('is-zero') }));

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
  assert.deepEqual(rules('index.css', /^\s*\.login/), []);
  assert.deepEqual(rules('design-system.css', /^\s*\.(home-|now-|app-card|attention-|setup-)/), []);
});

test('AC1: no plants and no leaves left: markup, styles, script and image list', () => {
  for (const f of ['index.html', 'index.css', 'design-system.css', 'app.js', 'Dockerfile', 'server/src/app.js']) assert.doesNotMatch(read(f), /meadow|now-leaf|setup-sprig/, f);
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

test('AC1: the 3D scene is behind the form, never over the logo or headline; it pauses on request and remembers it', async () => {
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((t) => localStorage.setItem('wasi-theme', t), theme);
    await page.goto(`${BASE}/app`);
    await page.waitForSelector('#auth-view.has-scene');
    const look = () => page.evaluate(() => {
      const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
      const at = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return document.elementFromPoint(b.left + 5, b.top + b.height / 2).closest(sel) !== null; };
      return { line: r('.login-line'), form: r('.login-frame'), clear: at('.login-line') && at('.login-brand') && at('#login-email') };
    });
    const wide = await look();
    assert.ok(wide.line.r <= wide.form.l && wide.clear, 'headline beside the form, nothing on top');
    await page.click('#login-motion-btn');
    assert.equal(await page.getAttribute('#login-motion-btn', 'aria-pressed'), 'true');
    await page.reload();
    await page.waitForSelector('#login-motion-btn[aria-pressed="true"]');
    await page.setViewportSize({ width: 375, height: 812 });
    const phone = await look();
    assert.ok(phone.line.b <= phone.form.t && phone.clear, 'headline above the form');
    assert.ok(await page.$eval('#login-form button[type="submit"]', (b) => b.getBoundingClientRect().bottom < 812), 'Log in is on the first screen');
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('AC1: with reduced motion the scene stands still with no pause button; without WebGL the doodles show', async () => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.waitForSelector('#auth-view.has-scene');
  assert.equal(await page.isVisible('#login-motion-btn'), false);
  await ctx.close();
  const plain = await browser.newPage();
  await plain.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await plain.goto(`${BASE}/app`);
  await plain.waitForTimeout(500);
  assert.match(await plain.$eval('#auth-view', (e) => getComputedStyle(e, '::before').maskImage), /doodle-tile/);
  assert.equal(await plain.isVisible('#login-motion-btn'), false);
  assert.ok(await plain.isVisible('#login-email'));
  await plain.close();
});

test('AC2: next in line lists who needs a person first, four at most, and a name opens that chat', async () => {
  await setChats([false, false, true, false, false, false]);
  const { ctx, page } = await home();
  const rows = await page.$$eval('.now-chat', (els) => els.map((e) => [e.querySelector('.now-chat-name').textContent, e.querySelector('.now-chat-why').textContent]));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], ['Calm 2', 'Needs a person']);
  assert.ok(rows.slice(1).every((r) => r[1] === 'Waiting to be picked up'));
  await page.click('.now-chat');
  await page.waitForFunction(() => location.hash === '#chat' && /Calm 2/.test(document.querySelector('.chat-header')?.textContent || ''));
  await ctx.close();
});

test('AC2: a chat that needs a person is counted once, and each tile opens its queue', async () => {
  await setChats([true, true, true, false, false]);
  const { ctx, page } = await home();
  assert.deepEqual(await tile(page, 'is-waiting'), { n: '2', text: 'chats waiting to be picked up', zero: false });
  assert.deepEqual(await tile(page, 'is-person'), { n: '3', text: 'chats need a person', zero: false });
  await page.click('.now-tile.is-person');
  await page.waitForFunction(() => location.hash === '#chat');
  assert.match(await page.getAttribute('.queue-tab-btn[data-queue-filter="needs-person"]', 'class'), /active/);
  await ctx.close();
});

test('AC2: one chat reads as one, and an empty tile goes quiet', async () => {
  await setChats([true]);
  const { ctx, page } = await home();
  assert.deepEqual(await tile(page, 'is-person'), { n: '1', text: 'chat needs a person', zero: false });
  assert.deepEqual(await tile(page, 'is-waiting'), { n: '0', text: 'chats waiting to be picked up', zero: true });
  await ctx.close();
});

test('AC2: nothing waiting says so', async () => {
  await setChats([]);
  const { ctx, page } = await home();
  assert.match(await page.textContent('#home-attention'), /You’re all caught up/);
  assert.equal(await page.locator('.now-tile').count(), 0);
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
