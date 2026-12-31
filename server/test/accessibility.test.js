// pro-redesign-program phase 8: accessibility pass, WCAG 2.2 AA
// (build-docs/features/pro-redesign-program.md). AC1 axe finds no A/AA
// violation on any CRM, admin or site page, in light and dark; AC2 nor in any
// CRM or admin dialog; AC3 keyboard: skip link first, nav works with Enter and
// Space, focus is visible, the password toggle says what it does.
// Uses :4000 like every UI suite; run serially against a LOCAL Postgres.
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
const AXE = read('node_modules/axe-core/axe.min.js');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'test-suite-password-12345';
const json = { 'Content-Type': 'application/json' };
const SITE = ['index', 'signup', 'developers', 'privacy', 'terms', 'delete-account', 'reset-password', 'verify-email', 'accept-team-invite', 'partner-action', 'book-demo', 'instagram-guide'];
const views = (f) => [...new Set([...read(f).matchAll(/class="nav-item[^"]*"[^>]*data-view="([a-z-]+)"/g)].map((m) => m[1]))];
let server, browser, owner, adminLogin;

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-a11y-${Date.now()}@wasi.local`;
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: json, body: JSON.stringify({ businessName: '__test_suite__a11y', email, password: PASSWORD }),
  }).then((r) => r.json());
  owner = { email, id: reg.client.id };
  // A tagged contact, so tag badges and a filled table are scanned too.
  const auth = { ...json, Authorization: `Bearer ${reg.token}` };
  const tag = await fetch(`${BASE}/api/tags`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'VIP' }) }).then((r) => r.json());
  await fetch(`${BASE}/api/contacts`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Asha', phone: `9198${Date.now()}`.slice(0, 12), tag_id: tag.id }) });
  adminLogin = await fetch(`${BASE}/api/admin/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }) }).then((r) => r.json());
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  if (owner) {
    await pool.query("delete from audit_log where actor_id::text = $1 or target like $1 || '%'", [owner.id]).catch(() => {});
    await pool.query('delete from clients where id = $1', [owner.id]);
  }
  await new Promise((r) => server.close(r));
  await pool.end();
});

async function axe(page, scope) {
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
  return page.evaluate(async ([tags, sel]) => {
    const r = await window.axe.run(sel ? document.querySelector(sel) : document, { runOnly: { type: 'tag', values: tags } });
    return r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`);
  }, [TAGS, scope]);
}

async function crmPage(theme, viewport = { width: 1360, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('wasi-theme', t); localStorage.setItem('wasi_preview_ctwa', '1'); }, theme);
  await page.reload();
  return { ctx, page };
}
async function signIn(page) {
  await page.fill('#login-email', owner.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForTimeout(800);
}
async function adminPage(theme) {
  assert.ok(adminLogin.token, 'admin signed in');
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/admin/`);
  await page.evaluate(([t, a, th]) => {
    localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', JSON.stringify(a)); localStorage.setItem('wasi-theme', th);
  }, [adminLogin.token, adminLogin.admin, theme]);
  await page.reload();
  await page.waitForSelector('#app-shell', { state: 'visible' });
  return { ctx, page };
}

// Opens every dialog in turn (class "open" is all the app's own openModal
// adds) and scans just that dialog.
async function dialogs(page, label) {
  await page.addScriptTag({ content: AXE });
  return page.evaluate(async ([tags, label]) => {
    const out = [];
    for (const m of document.querySelectorAll('.modal-overlay[id]')) {
      m.classList.add('open');
      await new Promise((r) => setTimeout(r, 200));
      const r = await window.axe.run(m, { runOnly: { type: 'tag', values: tags } });
      for (const v of r.violations) out.push(`${label} #${m.id} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`);
      m.classList.remove('open');
    }
    return out;
  }, [TAGS, label]);
}

// ---- AC1: every page, both themes --------------------------------------------
for (const theme of ['light', 'dark']) {
  test(`AC1: CRM sign-in and every CRM page pass axe (${theme})`, async () => {
    const { ctx, page } = await crmPage(theme);
    const problems = (await axe(page)).map((v) => `login: ${v}`);
    await signIn(page);
    for (const v of views('index.html')) {
      await page.evaluate((h) => { location.hash = h; }, v);
      await page.waitForTimeout(600);
      for (const p of await axe(page)) problems.push(`${v}: ${p}`);
    }
    assert.deepEqual(problems, []);
    await ctx.close();
  });

  test(`AC1: every admin page passes axe (${theme})`, async () => {
    const { ctx, page } = await adminPage(theme);
    const problems = [];
    for (const v of views('admin/index.html')) {
      await page.evaluate((h) => { location.hash = h; }, v);
      await page.waitForTimeout(600);
      for (const p of await axe(page)) problems.push(`${v}: ${p}`);
    }
    assert.deepEqual(problems, []);
    await ctx.close();
  });

  test(`AC1: every site page passes axe (${theme})`, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/marketing/index.html`);
    await page.evaluate((t) => localStorage.setItem('wasi-theme', t), theme);
    const problems = [];
    for (const p of SITE) {
      await page.goto(`${BASE}/marketing/${p}.html`);
      await page.waitForTimeout(300);
      for (const v of await axe(page)) problems.push(`${p}: ${v}`);
    }
    assert.deepEqual(problems, []);
    await ctx.close();
  });

  // ---- AC2: every dialog ------------------------------------------------------
  test(`AC2: every CRM and admin dialog passes axe (${theme})`, async () => {
    let { ctx, page } = await crmPage(theme);
    await signIn(page);
    const problems = await dialogs(page, 'crm');
    await ctx.close();
    ({ ctx, page } = await adminPage(theme));
    problems.push(...await dialogs(page, 'admin'));
    assert.deepEqual(problems, []);
    await ctx.close();
  });
}

// ---- AC3: keyboard ---------------------------------------------------------------
test('AC3: the first Tab stop is a skip link that moves focus to the main content (CRM, admin, site)', async () => {
  const check = async (page, target) => {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'skip-link');
    assert.ok(await page.evaluate(() => document.activeElement.getBoundingClientRect().top >= 0), 'skip link shows when focused');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.id), target);
  };
  let { ctx, page } = await crmPage('light');
  await signIn(page);
  await page.evaluate(() => document.activeElement.blur());
  await check(page, 'main');
  await ctx.close();
  ({ ctx, page } = await adminPage('light'));
  await check(page, 'main-content');
  await ctx.close();
  ctx = await browser.newContext();
  page = await ctx.newPage();
  for (const [p, target] of [['index', 'main'], ['privacy', 'main'], ['signup', 'main'], ['developers', 'docs-main']]) {
    await page.goto(`${BASE}/marketing/${p}.html`);
    await check(page, target);
  }
  await ctx.close();
});

test('AC3: sidebar nav opens a page with Enter and with Space, and keyboard focus is visible', async () => {
  const { ctx, page } = await crmPage('light');
  await signIn(page);
  await page.focus('.nav-item[data-view="contacts"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#view-contacts.active', { timeout: 5000 });
  await page.focus('.nav-item[data-view="template"]');
  await page.keyboard.press('Space');
  await page.waitForSelector('#view-template.active', { timeout: 5000 });
  // Keyboard focus (focus-visible) draws an outline or a ring.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const ring = await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement);
    return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
  });
  assert.ok(ring, 'focused nav item shows a focus indicator');
  await ctx.close();
});

test('AC3: the password toggle has a name and reports its state', async () => {
  const { ctx, page } = await crmPage('light');
  const btn = '#toggle-pwd-btn';
  assert.equal(await page.getAttribute(btn, 'aria-label'), 'Show password');
  assert.equal(await page.getAttribute(btn, 'aria-pressed'), 'false');
  await page.click(btn);
  assert.equal(await page.getAttribute('#login-password', 'type'), 'text');
  assert.equal(await page.getAttribute(btn, 'aria-label'), 'Hide password');
  assert.equal(await page.getAttribute(btn, 'aria-pressed'), 'true');
  await ctx.close();
});
