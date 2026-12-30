// pro-redesign-program phase 6: all screens on one system
// (build-docs/features/pro-redesign-program.md). AC1 no inline colour styles
// (and the dark-mode [style*] safety net is gone), AC2 every view checked in
// both themes and at 375px. Uses :4000 like every UI suite; run serially,
// against a LOCAL Postgres (the DB guard refuses the shared one).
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
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'test-suite-password-12345';
const json = { 'Content-Type': 'application/json' };
let server, browser, owner, adminLogin;

const styles = (src) => [...src.matchAll(/\sstyle="([^"]*)"/g)].map((m) => m[1]);
const COLOUR = /(^|;|\s)(color|background(-color)?|border(-[a-z]+)?(-color)?)\s*:/i;

// ---- AC1: static ------------------------------------------------------------
test('AC1: index.html keeps inline style only for JS-toggled display:none state', () => {
  const left = styles(read('index.html')).filter((s) => !/^display:\s*none;?$/.test(s.trim()));
  assert.deepEqual(left, []);
});

test('AC1: no inline colour in the CRM and admin markup or render code', () => {
  // The only colours allowed inline are user data: a tag's own chosen
  // colours and the colour-picker swatch.
  const allowed = [/tag\.bg|t\.bg/, /^background:\$\{c\}$/];
  for (const file of ['index.html', 'app.js', 'admin/index.html', 'admin/app.js']) {
    const bad = styles(read(file)).filter((s) => COLOUR.test(s) && !allowed.some((re) => re.test(s)));
    assert.deepEqual(bad, [], `${file}: ${bad.join(' | ')}`);
  }
  for (const file of ['app.js', 'admin/app.js']) {
    const runtime = read(file).split('\n').filter((l) => /\.style\.(color|background|backgroundColor|borderColor)\s*=|style\.cssText/.test(l));
    assert.deepEqual(runtime, [], `${file} sets colour at runtime: ${runtime.join(' | ')}`);
  }
});

test('AC1: the dark-mode [style*=...] safety net is gone', () => {
  for (const file of ['design-system.css', 'index.css', 'admin/admin.css', 'breakpoints.css']) {
    assert.doesNotMatch(read(file), /\[style\*=/, file);
  }
});

test('AC1: every class the converted markup uses is defined', () => {
  const css = ['design-system.css', 'index.css', 'breakpoints.css', 'admin/admin.css'].map(read).join('\n');
  const used = new Set();
  for (const file of ['index.html', 'app.js', 'admin/app.js']) {
    for (const m of read(file).matchAll(/class="([^"$]*)"/g)) m[1].split(/\s+/).forEach((c) => c && used.add(c));
  }
  const phase6 = ['view-pad', 'text-muted', 'text-faint', 'text-danger', 'text-warning', 'text-success', 'text-body',
    'fs-caption', 'fs-label', 'note', 'label-block', 'check-row', 'statement-box', 'dialog-body', 'actions-end',
    'wordmark', 'login-link', 'login-links', 'avatar-sm', 'sk-title', 'sk-line', 'pick-row', 'pick-empty', 'edge-row',
    'issue-box', 'flow-node-card', 'stacked-row', 'list-box', 'or-divider', 'btn-xs', 'link-btn'];
  for (const c of phase6) {
    assert.ok(used.has(c) || /sk-title|flow-node-card/.test(c), `${c} is used`);
    assert.match(css, new RegExp(`\\.${c}\\b`), `.${c} is defined`);
  }
});

// ---- AC2: browser sweep -------------------------------------------------------
before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-onesys-${Date.now()}@wasi.local`;
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: json,
    body: JSON.stringify({ businessName: '__test_suite__onesys', email, password: PASSWORD }),
  }).then((r) => r.json());
  owner = { email, id: reg.client.id };
  adminLogin = await fetch(`${BASE}/api/admin/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }) }).then((r) => r.json());
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  if (owner) await pool.query('delete from clients where id = $1', [owner.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

// A visible element painted (near-)white in dark mode is the exact failure
// the safety net used to hide. Images, the QR code and colour inputs are
// meant to be light.
function whiteInDark() {
  const out = [];
  const root = document.querySelector('.view-container.active, .admin-view.active') || document.body;
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest('img, svg, video, canvas, .wa-qr-img, input[type="color"], [hidden]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    const m = getComputedStyle(el).backgroundColor.match(/rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/);
    if (!m) continue;
    const [rr, g, b, a = 1] = m.slice(1).map((v) => (v === undefined ? 1 : Number(v)));
    if (a > 0.6 && rr > 225 && g > 225 && b > 225) out.push(`${el.tagName.toLowerCase()}#${el.id}.${[...el.classList].join('.')}`);
  }
  return out.slice(0, 8);
}

async function sweep(page, views, selectorFor) {
  const problems = [];
  for (const v of views) {
    await page.evaluate((h) => { location.hash = h; }, v);
    await page.waitForSelector(selectorFor(v), { state: 'visible', timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
    const white = await page.evaluate(whiteInDark);
    if (white.length) problems.push(`${v}: white in dark -> ${white.join(', ')}`);
  }
  return problems;
}

async function overflow(page, views) {
  const problems = [];
  for (const v of views) {
    await page.evaluate((h) => { location.hash = h; }, v);
    await page.waitForTimeout(450);
    // Views scroll inside their own container, so the document never grows:
    // measure the active view and the panes around it too. A table inside
    // its own scroll wrapper is fine; the page itself must not scroll sideways.
    const over = await page.evaluate(() => {
      const view = document.querySelector('.view-container.active, .admin-view.active');
      const boxes = [document.documentElement, view, view?.parentElement, view?.parentElement?.parentElement].filter(Boolean);
      return Math.max(...boxes.map((el) => el.scrollWidth - el.clientWidth));
    });
    if (over > 1) problems.push(`${v}: ${over}px wider than the phone`);
  }
  return problems;
}

async function crmPage(viewport, theme) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('wasi-theme', t); localStorage.setItem('wasi_preview_ctwa', '1'); }, theme);
  await page.reload();
  await page.fill('#login-email', owner.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForTimeout(800);
  return { ctx, page };
}

const crmViews = () => [...new Set([...read('index.html').matchAll(/class="nav-item[^"]*"[^>]*data-view="([a-z-]+)"/g)].map((m) => m[1]))];
const adminViews = () => [...new Set([...read('admin/index.html').matchAll(/class="nav-item[^"]*"[^>]*data-view="([a-z-]+)"/g)].map((m) => m[1]))];

test('AC2: every CRM page in dark mode has no white surface', async () => {
  const { ctx, page } = await crmPage({ width: 1360, height: 900 }, 'dark');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  const problems = await sweep(page, crmViews(), (v) => `#view-${v}`);
  assert.deepEqual(problems, []);
  await ctx.close();
});

test('AC2: every CRM page fits a 375px phone (no sideways scroll), light and dark', async () => {
  for (const theme of ['light', 'dark']) {
    const { ctx, page } = await crmPage({ width: 375, height: 812 }, theme);
    assert.deepEqual(await overflow(page, crmViews()), [], theme);
    await ctx.close();
  }
});

test('AC2: every admin page in dark mode has no white surface and fits 375px', async () => {
  assert.ok(adminLogin.token, 'admin signed in');
  for (const [vp, check] of [[{ width: 1360, height: 900 }, 'dark'], [{ width: 375, height: 812 }, 'phone']]) {
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/admin/`);
    await page.evaluate(([t, a]) => {
      localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', JSON.stringify(a)); localStorage.setItem('wasi-theme', 'dark');
    }, [adminLogin.token, adminLogin.admin]);
    await page.reload();
    await page.waitForSelector('#app-shell', { state: 'visible' });
    const problems = check === 'dark'
      ? await sweep(page, adminViews(), (v) => `#view-${v}`)
      : await overflow(page, adminViews());
    assert.deepEqual(problems, [], check);
    await ctx.close();
  }
});

// ---- Stage C review fixes -------------------------------------------------------
test('review: on a phone the Analytics title clears the menu button, and empty Payments/Forms follow the empty pattern', async () => {
  const { ctx, page } = await crmPage({ width: 375, height: 812 }, 'light');
  const overlaps = async (sel) => page.evaluate((s) => {
    const a = document.querySelector('.mobile-sidebar-toggle').getBoundingClientRect();
    const b = document.querySelector(s).getBoundingClientRect();
    return !(b.left >= a.right || b.right <= a.left || b.top >= a.bottom || b.bottom <= a.top);
  }, sel);
  await page.evaluate(() => { location.hash = 'analytics'; });
  await page.waitForSelector('#view-analytics .page-title', { state: 'visible' });
  assert.equal(await overlaps('#view-analytics .page-title'), false, 'Analytics title is under the menu button');

  for (const [view, btn, opens] of [['payments', '#payments-empty-new', '#modal-create-payment.open'], ['whatsapp-flows', '#wa-forms-empty-new', null]]) {
    await page.evaluate((h) => { location.hash = h; }, view);
    await page.waitForSelector(`#view-${view} .empty-state .empty-icon`, { timeout: 8000 });
    assert.ok(await page.isVisible(btn), `${view}: empty state has its one action`);
    if (opens) {
      await page.click(btn);
      await page.waitForSelector(opens, { timeout: 5000 });
    }
  }
  await ctx.close();
});
