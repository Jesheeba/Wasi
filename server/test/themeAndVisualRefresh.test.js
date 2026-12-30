// Astryx-inspired visual refresh + dark mode
// (build-docs/features/astryx-inspired-redesign.md). Test names carry the
// acceptance criterion (AC1-AC5) they cover.
//
// No database: only static pages are loaded (createApp() on an ephemeral
// port, no API call that touches the DB), so this is safe to run anywhere.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let server, base, browser;

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((r) => server.close(r));
});

// ---- token helpers ---------------------------------------------------
function block(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `missing ${selector} block`);
  return css.slice(start, css.indexOf('\n}', start));
}
function tokens(text) {
  const out = {};
  for (const m of text.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const bp = read('breakpoints.css');
const light = tokens(bp.slice(bp.indexOf('/* ---- Shared design tokens'), bp.indexOf('html[data-theme="dark"] {')));
const dark = { ...light, ...tokens(block(bp, 'html[data-theme="dark"]')) };

// ---- AC2: contrast ------------------------------------------------------
test('AC2: primary button text passes 4.5:1 in light and dark', () => {
  assert.ok(contrast(light['--brand-strong'], light['--on-brand']) >= 4.5, 'light primary');
  assert.ok(contrast(dark['--brand-strong'], dark['--on-brand']) >= 4.5, 'dark primary');
});

test('AC2: body and secondary text pass 4.5:1 on cards in both themes', () => {
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    assert.ok(contrast(t['--text'], t['--bg-card']) >= 4.5, `${name} --text`);
    assert.ok(contrast(t['--text-muted'], t['--bg-card']) >= 4.5, `${name} --text-muted`);
    assert.ok(contrast(t['--text-muted'], t['--bg-app']) >= 4.5, `${name} --text-muted on app`);
  }
});

// ---- AC4: dark mode completeness -----------------------------------------
test('AC4: every colour token in the light set has a dark value', () => {
  const darkOwn = tokens(block(bp, 'html[data-theme="dark"]'));
  const isColour = (v) => /^#|^rgba?\(/.test(v);
  const layout = new Set(['--focus-ring']);
  const missing = Object.entries(light)
    .filter(([k, v]) => isColour(v) && !layout.has(k) && !k.startsWith('--danger-solid') && !(k in darkOwn))
    .map(([k]) => k);
  assert.deepEqual(missing, [], `tokens with no dark value: ${missing.join(', ')}`);
});

test('AC4: app stylesheets name no literal white surface (dark mode would show a white block)', () => {
  // Allowed: the QR code (must stay white) and the toggle-switch knob.
  const allowed = [/\.wa-qr-img/, /\.wasi-toggle input::before/];
  for (const file of ['index.css', 'admin/admin.css', 'design-system.css']) {
    // Lines that are [style*="..."] attribute selectors (the dark-mode safety
    // net) only match text, they declare nothing.
    const offenders = read(file).split(/\r?\n/).filter((l) =>
      !/\[style\*=/.test(l) &&
      /background(-color)?:\s*(#fff\b|#ffffff\b|white\b)/i.test(l) && !allowed.some((re) => re.test(l)));
    assert.deepEqual(offenders, [], `${file}: ${offenders.join(' | ')}`);
  }
});

// ---- AC1: component system ---------------------------------------------------
test('AC1: buttons and inputs share one control height; table headers are sentence case', () => {
  const ds = read('design-system.css');
  assert.match(ds, /\.btn-primary, \.btn-secondary, \.btn-ghost, \.btn-danger \{[^}]*height: var\(--h-md\)/);
  assert.match(block(ds, '.form-input'), /height: var\(--h-md\)/);
  assert.match(block(ds, '.data-table th'), /text-transform: none/);
  assert.equal(light['--h-md'], '36px');
});

// Updated 2026-12-01 (pro-redesign-program premium direction): cards keep
// the hairline edge; depth comes from --shadow-card, which is none in Classic
// and only a whisper in Signature, never a heavy shadow.
test('AC1: cards use a hairline edge; depth only through --shadow-card (none in Classic)', () => {
  const ds = read('design-system.css');
  const cards = ds.slice(ds.indexOf('.table-card, .stat-card'), ds.indexOf('.card {'));
  assert.match(cards, /border: 1px solid var\(--border\)/);
  assert.match(cards, /box-shadow: var\(--shadow-card\)/);
  assert.equal(light['--shadow-card'], 'none');
});

// ---- AC3: theme switch -----------------------------------------------------
const themeScript = (html) => (html.match(/<script>\s*\/\* Theme: light[\s\S]*?<\/script>/) || [])[0];

test('AC3: CRM and admin carry the identical theme script, before the first stylesheet', () => {
  const crm = read('index.html');
  const adm = read('admin/index.html');
  const a = themeScript(crm), b = themeScript(adm);
  assert.ok(a && b, 'script present in both');
  assert.equal(a.replace(/\r/g, ''), b.replace(/\r/g, ''), 'the two copies drifted');
  assert.ok(crm.indexOf(a) < crm.indexOf('<link rel="stylesheet"'), 'CRM: script runs before CSS (no flash)');
  assert.ok(adm.indexOf(b) < adm.indexOf('<link rel="stylesheet"'), 'admin: script runs before CSS (no flash)');
  // The CRM's login page has its own toggle since calm-theme (2026-12-30).
  for (const [html, toggles] of [[crm, 2], [adm, 1]]) {
    // One icon button in the sidebar header (top corner), not a row in the sidebar footer.
    const header = html.slice(html.indexOf('<div class="sidebar-header">'), html.indexOf('<nav class="sidebar-nav"'));
    assert.match(header, /<button type="button" class="theme-icon-btn"[^>]*data-theme-toggle[^>]*aria-label=/);
    for (const icon of ["ti-light", "ti-dark", "ti-system"]) assert.ok(header.includes(icon), icon);
    assert.equal((html.match(/data-theme-toggle/g) || []).length, toggles + 2, "toggle buttons (+ two selectors in the script)");
  }
});

for (const [surface, url, canvas] of [['CRM', '/app', 'rgb(16, 22, 18)'], ['admin', '/admin/', 'rgb(14, 21, 16)']]) {
  test(`AC3: ${surface} defaults to light, cycles Light -> Dark -> System, and persists across reload`, async () => {
    const ctx = await browser.newContext({ colorScheme: 'dark' });
    const page = await ctx.newPage();
    await page.goto(base + url);
    assert.equal(await page.getAttribute('html', 'data-theme'), 'light', 'default is light even with a dark OS');

    const clickToggle = () => page.evaluate(() => document.querySelector('[data-theme-toggle]').click());
    await clickToggle();
    assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
    assert.equal(await page.evaluate(() => localStorage.getItem('wasi-theme')), 'dark');
    assert.equal(await page.getAttribute('[data-theme-toggle]', 'title'), 'Theme: Dark');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.theme-icon-btn .ti-dark')).display), 'block', 'moon icon shown');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.theme-icon-btn .ti-light')).display), 'none');
    assert.equal(await page.getAttribute('[data-theme-toggle]', 'aria-label'), 'Theme: Dark. Switch theme');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(bg, canvas, 'dark canvas applied (Calm in the CRM, Signature in admin)');

    await clickToggle(); // System follows the OS (dark here)
    assert.equal(await page.getAttribute('html', 'data-theme-pref'), 'system');
    assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');

    await clickToggle(); // back to Light
    assert.equal(await page.evaluate(() => localStorage.getItem('wasi-theme')), 'light');

    await page.evaluate(() => localStorage.setItem('wasi-theme', 'dark'));
    await page.reload();
    assert.equal(await page.getAttribute('html', 'data-theme'), 'dark', 'persists across reload');
    await ctx.close();
  });
}

test('AC3: dark applies before first paint (no light flash)', async () => {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    localStorage.setItem('wasi-theme', 'dark');
    // Record the theme the moment the first stylesheet is parsed.
    document.addEventListener('readystatechange', () => {
      if (!window.__firstTheme) window.__firstTheme = document.documentElement.getAttribute('data-theme');
    });
  });
  const page = await ctx.newPage();
  await page.goto(base + '/app');
  assert.equal(await page.evaluate(() => window.__firstTheme), 'dark');
  await ctx.close();
});

test('AC3: blocked or invalid storage falls back to light without errors', async () => {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '/admin/');
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  await page.evaluate(() => document.querySelector('[data-theme-toggle]').click());
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark', 'still switches for the session');
  assert.deepEqual(errors.filter((m) => /theme/i.test(m)), []);
  await ctx.close();

  const ctx2 = await browser.newContext();
  await ctx2.addInitScript(() => localStorage.setItem('wasi-theme', 'purple'));
  const page2 = await ctx2.newPage();
  await page2.goto(base + '/app');
  assert.equal(await page2.getAttribute('html', 'data-theme'), 'light');
  await ctx2.close();
});

test('AC3: flow editor follows the same stored theme', () => {
  const html = read('flow-editor/index.html');
  assert.match(html, /localStorage\.getItem\('wasi-theme'\)/);
  assert.match(read('flow-editor/src/App.jsx'), /colorMode=\{document\.documentElement\.dataset\.theme === 'dark'/);
});

// ---- AC5: no server changes ---------------------------------------------------
// Updated 2026-12-01 (phase 3): admin charts moved from Chart.js to the shared
// charts.js kit, which reads every colour from the theme tokens.
test('AC5: admin charts use the token-driven kit, not Chart.js', () => {
  const adminJs = read('admin/app.js');
  assert.match(adminJs, /window\.WasiCharts\.mount\(/);
  assert.doesNotMatch(adminJs, /new Chart\(|Chart\.defaults/);
  assert.doesNotMatch(read('admin/index.html'), /chart\.js@/);
});
