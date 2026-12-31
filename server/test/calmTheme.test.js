// Login and Home (build-docs/features/login-one-page.md and login-home-dark-green.md).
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
  assert.deepEqual(rules('design-system.css', /^\s*[.#](login|google-login)/), []);
  assert.deepEqual(rules('design-system.css', /^\s*\.(home-|now-|app-card|attention-|setup-)/), []);
});

test('AC1: no plants and no leaves left: markup, styles, script and image list', () => {
  for (const f of ['index.html', 'index.css', 'design-system.css', 'app.js', 'Dockerfile', 'server/src/app.js']) assert.doesNotMatch(read(f), /meadow|now-leaf|setup-sprig/, f);
});

const FITS = [[320, 640], [375, 812], [390, 664], [768, 1024], [1024, 768], [1366, 633], [1440, 900]];
const loginPage = async (url, theme, [width, height]) => {
  const page = await browser.newPage({ viewport: { width, height } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript((t) => localStorage.setItem('wasi-theme', t), theme);
  await page.goto(`${BASE}${url}`);
  await page.waitForSelector('.login-card');
  return page;
};
const spill = (page) => page.evaluate(async () => {
  await Promise.all(document.querySelector('.login').getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))); // the form slides in
  const card = document.querySelector('.login-side').getBoundingClientRect();
  const out = [...document.querySelectorAll('.login-view:not([hidden]) :is(h1, p, input, button, a)')].filter((e) => e.checkVisibility()).filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > card.bottom + 1 || r.right > card.right + 1 || r.left < card.left - 1; }).map((e) => e.id || e.textContent.trim());
  return { side: document.documentElement.scrollWidth - innerWidth, down: document.documentElement.scrollHeight - innerHeight, out };
});

test('L1: every login fits its card and its screen, in both themes, at every size', async () => {
  for (const theme of ['light', 'dark']) {
    for (const size of FITS) {
      const page = await loginPage('/app', theme, size);
      for (const go of [null, '#tab-team', '#tab-owner', '#forgot-password-link']) {
        if (go) await page.click(go);
        const r = await spill(page);
        assert.ok(r.side <= 0 && r.down <= 8, `${go} ${theme} ${size} ${JSON.stringify(r)}`);
        assert.deepEqual(r.out, [], `${go} ${theme} ${size}`);
      }
      assert.deepEqual(page.errors, []);
      await page.close();
      for (const url of ['/admin/index.html', '/marketing/reset-password.html?token=x', '/marketing/accept-team-invite.html?token=x']) {
        const other = await loginPage(url, theme, size);
        const r = await spill(other);
        assert.ok(r.side <= 0 && r.down <= 8, `${url} ${theme} ${size} ${JSON.stringify(r)}`);
        assert.deepEqual(r.out, [], `${url} ${size}`);
        await other.close();
      }
    }
  }
});

test('L2: tabs switch owner and team by click and by arrow key; one form at a time, the heading does not jump', async () => {
  const page = await loginPage('/app', 'light', [1440, 900]);
  const top = () => page.$eval('.login-view:not([hidden]) h1', (e) => e.getBoundingClientRect().top);
  await page.waitForTimeout(500);
  const before = await top();
  await page.click('#tab-team');
  await page.waitForTimeout(700);
  assert.equal(await top(), before);
  assert.deepEqual([await page.isVisible('#team-login-tenant-slug'), await page.isVisible('#login-email')], [true, false]);
  assert.equal(await page.getAttribute('#tab-team', 'aria-selected'), 'true');
  await page.keyboard.press('ArrowUp');
  assert.deepEqual([await page.isVisible('#team-login-tenant-slug'), await page.isVisible('#login-email')], [false, true]);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-owner');
  await page.close();
});

test('L3: a wrong password is said on the card and cleared on typing; a team login works and shows its errors there too', async () => {
  const page = await loginPage('/app', 'light', [1440, 900]);
  await page.fill('#login-email', EMAIL);
  await page.fill('#login-password', 'not-the-password');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#owner-login-card .is-bad');
  assert.equal(await page.getAttribute('#login-password', 'aria-invalid'), 'true');
  await page.type('#login-password', 'x');
  assert.equal(await page.textContent('#owner-login-card .login-sub'), 'Log in to your Wasi account.');
  assert.equal(await page.getAttribute('#login-password', 'aria-invalid'), null);
  await page.click('#tab-team');
  await page.fill('#team-login-tenant-slug', 'nobody');
  await page.fill('#team-login-email', EMAIL);
  await page.fill('#team-login-password', 'x');
  await page.click('#toggle-team-pwd-btn');
  assert.equal(await page.getAttribute('#team-login-password', 'type'), 'text');
  await page.click('#team-login-form button[type="submit"]');
  await page.waitForSelector('#team-login-card .is-bad');
  await page.close();
});

test('L4: forgot password without a connection says so and keeps the email', async () => {
  const page = await loginPage('/app', 'light', [1440, 900]);
  await page.click('#forgot-password-link');
  await page.fill('#forgot-email', EMAIL);
  await page.route('**/api/auth/forgot-password', (r) => r.abort());
  await page.click('#forgot-form button[type="submit"]');
  await page.waitForSelector('#forgot-card .is-bad');
  assert.match(await page.textContent('#forgot-card .login-sub'), /Could not reach the server/);
  assert.equal(await page.inputValue('#forgot-email'), EMAIL);
  await page.close();
});

test('L5: the admin login keeps its own address: no tab or link to it on the public page, and no tabs on it', async () => {
  const html = read('index.html');
  const login = html.slice(html.indexOf('id="auth-view"'), html.indexOf('SUSPENDED-ACCOUNT'));
  assert.doesNotMatch(login, /admin\//i);
  const page = await loginPage('/admin/index.html', 'light', [1440, 900]);
  assert.equal(await page.locator('.login-tab').count(), 0);
  await page.fill('#login-password', 'x');
  await page.click('#toggle-password-btn');
  assert.equal(await page.getAttribute('#login-password', 'type'), 'text');
  assert.equal(await page.getAttribute('#toggle-password-btn', 'aria-pressed'), 'true');
  await page.close();
});

test('L6: the doodles lie on the green around the card, never behind the form', async () => {
  for (const url of ['/app', '/admin/index.html', '/marketing/reset-password.html?token=x', '/marketing/accept-team-invite.html?token=x']) {
    const page = await loginPage(url, 'light', [1440, 900]);
    const r = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.login'), '::before'); return { mask: s.maskImage || s.webkitMaskImage, z: s.zIndex, sheet: getComputedStyle(document.querySelector('.login-side')).backgroundColor }; });
    assert.match(r.mask, /doodle-tile/, url);
    assert.equal(r.z, '-1');
    assert.match(r.sheet, /^rgb\(/, 'the sheet is solid');
    await page.close();
  }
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
