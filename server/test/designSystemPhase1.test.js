// pro-redesign-program phase 1: brand previews, component library, /design/
// style guide (build-docs/features/pro-redesign-program.md). Test names carry
// the phase-1 acceptance criterion. No database: static pages only.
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

// ---- token cascade, reproduced from breakpoints.css --------------------------
const bp = read('breakpoints.css');
function block(selector) {
  const start = bp.indexOf(`${selector} {`);
  assert.ok(start >= 0, `missing ${selector}`);
  return bp.slice(start, bp.indexOf('\n}', start));
}
function tokens(text) {
  const out = {};
  for (const m of text.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
const baseLight = tokens(bp.slice(bp.indexOf('/* ---- Shared design tokens'), bp.indexOf('html[data-theme="dark"] {')));
// The brand section adds a second :root block (display font, button craft)
// and a second generic dark block; both belong to the same cascade layers.
function buttonDarkBlock() {
  const start = bp.search(/html\[data-theme="dark"\] \{\s*--btn-primary-top/);
  assert.ok(start >= 0, 'dark button-token block');
  return bp.slice(start, bp.indexOf('\n}', start));
}
const brandRoot = bp.search(/:root \{\s*--font-display/);
assert.ok(brandRoot >= 0, 'brand :root block');
Object.assign(baseLight, tokens(bp.slice(brandRoot, bp.indexOf('\n}', brandRoot))));
const genericDark = { ...tokens(block('html[data-theme="dark"]')), ...tokens(buttonDarkBlock()) };
// Same order as the cascade: base -> generic dark -> brand -> brand dark.
function effective(brand, theme) {
  let t = { ...baseLight };
  if (theme === 'dark') t = { ...t, ...genericDark };
  if (brand !== 'classic') {
    t = { ...t, ...tokens(block(`html[data-brand="${brand}"]`)) };
    if (theme === 'dark') t = { ...t, ...tokens(block(`html[data-brand="${brand}"][data-theme="dark"]`)) };
  }
  return t;
}
function hex(t, name) {
  let v = t[name];
  for (let i = 0; i < 5 && /^var\(/.test(v); i++) v = t[v.match(/var\((--[a-z0-9-]+)/)[1]];
  return v;
}
function rgba(v, under) {
  if (v.startsWith('#')) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).concat(1);
  const m = v.match(/[\d.]+/g).map(Number);
  const a = m[3] === undefined ? 1 : m[3];
  return m.slice(0, 3).map((c, i) => c * a + under[i] * (1 - a)).concat(1);
}
function lum(c) {
  return c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(t, fg, bg) {
  const card = rgba(hex(t, '--bg-card'), [255, 255, 255]);
  const b = rgba(hex(t, bg), card);
  const f = rgba(hex(t, fg), b);
  const [x, y] = [lum(f), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const TEXT_PAIRS = [
  ['--text', '--bg-card'], ['--text', '--bg-app'], ['--text-muted', '--bg-card'], ['--text-muted', '--bg-app'],
  ['--on-brand', '--brand-strong'], ['--on-brand', '--btn-primary-top'], ['--brand-dark', '--brand-soft'],
  ['--accent-gold', '--accent-gold-soft'], ['--inverse-text', '--inverse-bg'],
];
for (const brand of ['emerald', 'graphite', 'calm']) {
  for (const theme of ['light', 'dark']) {
    test(`AC contrast: ${brand} ${theme} - every text pair >= 4.5:1, accent >= 3:1`, () => {
      const t = effective(brand, theme);
      for (const [fg, bg] of TEXT_PAIRS) {
        const r = contrast(t, fg, bg);
        assert.ok(r >= 4.5, `${fg} on ${bg} = ${r.toFixed(2)}`);
      }
      const accent = contrast(t, '--brand', '--bg-card');
      assert.ok(accent >= 3, `--brand on --bg-card = ${accent.toFixed(2)} (graphics need 3:1)`);
    });
  }
}

test('AC brands: each preview defines the same token set in light and dark', () => {
  for (const brand of ['emerald', 'graphite', 'calm']) {
    const light = Object.keys(tokens(block(`html[data-brand="${brand}"]`)));
    const dark = new Set(Object.keys(tokens(block(`html[data-brand="${brand}"][data-theme="dark"]`))));
    // Aliases and the display font are theme-independent.
    const independent = new Set(['--font-display', '--color-primary-50', '--color-dark', '--color-heading']);
    const missing = light.filter((k) => !independent.has(k) && !dark.has(k));
    assert.deepEqual(missing, [], `${brand} dark lacks ${missing.join(', ')}`);
  }
});

// ---- head script -----------------------------------------------------------------
const themeScript = (html) => (html.match(/<script>\s*\/\* Theme: light[\s\S]*?<\/script>/) || [])[0];
test('AC preview: CRM, admin and the style guide share one identical theme + brand script', () => {
  const copies = ['index.html', 'admin/index.html', 'design/index.html'].map((f) => themeScript(read(f)));
  for (const c of copies) assert.ok(c && c.includes("localStorage.getItem('wasi-brand')"));
  assert.equal(copies[1].replace(/\r/g, ''), copies[0].replace(/\r/g, ''), 'admin drifted');
  assert.equal(copies[2].replace(/\r/g, ''), copies[0].replace(/\r/g, ''), 'design drifted');
});

test('AC preview: brand applies before first paint, persists, and the CRM reads it; bad values fall back to Signature', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(base + '/design/');
  assert.equal(await page.getAttribute('html', 'data-brand'), 'emerald', 'default is Signature');
  await page.click('[data-brand-option="classic"]');
  assert.equal(await page.getAttribute('html', 'data-brand'), 'classic');
  await page.click('[data-brand-option="emerald"]');
  assert.equal(await page.getAttribute('html', 'data-brand'), 'emerald');
  assert.equal(await page.getAttribute('[data-brand-option="emerald"]', 'aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(247, 249, 247)', 'Wasi green-tinted canvas');
  // The CRM wears Calm in place of Signature (calm-theme, 2026-12-30); the
  // other previews still reach it.
  await page.goto(base + '/app');
  assert.equal(await page.getAttribute('html', 'data-brand'), 'calm', 'CRM shows Calm where Signature is chosen');
  await page.evaluate(() => localStorage.setItem('wasi-brand', 'graphite'));
  await page.reload();
  assert.equal(await page.getAttribute('html', 'data-brand'), 'graphite', 'CRM uses the previewed brand');
  await page.evaluate(() => localStorage.setItem('wasi-brand', 'neon'));
  await page.reload();
  assert.equal(await page.getAttribute('html', 'data-brand'), 'calm', 'bad value falls back to the default');
  await ctx.close();
});

// ---- style guide --------------------------------------------------------------------
test('AC guide: /design/ is served, shipped in the image, and shows every section', async () => {
  assert.match(read('server/src/app.js'), /app\.use\('\/design', express\.static/);
  assert.match(read('Dockerfile'), /^COPY design \.\/design/m);
  const res = await fetch(base + '/design/');
  assert.equal(res.status, 200);
  const html = await res.text();
  for (const id of ['brand', 'type', 'buttons', 'forms', 'labels', 'cards', 'tables', 'detail', 'feedback', 'overlays', 'progress']) {
    assert.match(html, new RegExp(`<section class="ds-section" id="${id}"`), id);
  }
  assert.match(html, /<meta name="robots" content="noindex"/);
  for (const f of ['design.css', 'design.js']) assert.equal((await fetch(`${base}/design/${f}`)).status, 200, f);
});

test('AC guide: every new component class is defined and demonstrated', () => {
  const ds = read('design-system.css');
  const guide = read('design/index.html');
  const classes = ['icon-btn', 'field', 'field-error', 'input-group', 'choice', 'segmented', 'tag', 'badge-gold',
    'badge-status', 'avatar-stack', 'card-header', 'card-footer', 'stat-delta', 'desc-list', 'th-sort', 'table-sticky',
    'breadcrumb', 'banner', 'progress', 'stepper', 'btn-lg'];
  for (const c of classes) {
    assert.match(ds, new RegExp(`\\.${c}\\b`), `${c} defined`);
    assert.match(guide, new RegExp(`class="[^"]*\\b${c}\\b`), `${c} shown in the guide`);
  }
});

for (const brand of ['classic', 'emerald', 'graphite']) {
  test(`AC guide: ${brand} renders with no errors in light and dark; swatches pass for new brands`, async () => {
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext();
      await ctx.addInitScript(([b, t]) => { localStorage.setItem('wasi-brand', b); localStorage.setItem('wasi-theme', t); }, [brand, theme]);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(base + '/design/');
      await page.waitForSelector('.ds-swatch');
      assert.deepEqual(errors, [], `${brand}/${theme}`);
      if (brand !== 'classic') {
        const failing = await page.$$eval('.ds-swatch-meta', (els) => els.map((e) => e.textContent).filter((t) => /below/.test(t)));
        assert.deepEqual(failing, [], `${brand}/${theme} swatches below their minimum`);
      }
      await ctx.close();
    }
  });
}

test('AC guide: dialog opens, closes on Escape and returns focus; menu toggles aria-expanded', async () => {
  const page = await browser.newPage();
  await page.goto(base + '/design/');
  await page.click('[data-open="ds-dialog"]');
  await page.waitForSelector('#ds-dialog.open');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('ds-dialog').classList.contains('open'));
  assert.equal(await page.evaluate(() => document.activeElement.dataset.open), 'ds-dialog', 'focus returned');
  await page.click('#ds-menu-btn');
  assert.equal(await page.getAttribute('#ds-menu-btn', 'aria-expanded'), 'true');
  await page.close();
});

test('AC credit: Astryx MIT notice is kept', () => {
  const n = read('THIRD_PARTY_NOTICES.md');
  assert.match(n, /Astryx/);
  assert.match(n, /MIT License/);
  assert.match(n, /Copyright \(c\) 2026 Meta Platforms, Inc\./);
});

// ---- premium direction (owner, 2026-12-01: "the buttons must be worked on") ----
test('AC premium: primary button text passes 4.5:1 on both gradient stops, every brand and theme', () => {
  for (const brand of ['classic', 'emerald', 'graphite', 'calm']) {
    for (const theme of ['light', 'dark']) {
      const t = effective(brand, theme);
      for (const stop of ['--brand-strong', '--btn-primary-top']) {
        const r = contrast(t, '--on-brand', stop);
        assert.ok(r >= 4.5, `${brand}/${theme} --on-brand on ${stop} = ${r.toFixed(2)}`);
      }
    }
  }
});

test('AC premium: every button has the six designed states', () => {
  const ds = read('design-system.css');
  for (const sel of ['.btn-primary:hover', '.btn-primary:active', '.btn-primary:focus-visible', '.btn-primary:disabled',
    '.btn-primary[aria-busy="true"]::after', '.btn-secondary:hover', '.btn-secondary:active', '.btn-ghost:active',
    '.btn-danger:hover', '.btn-danger:active']) {
    assert.ok(ds.includes(sel), sel);
  }
  assert.match(ds, /prefers-reduced-motion: reduce\) \{\s*\.btn-primary, \.btn-secondary, \.btn-ghost, \.btn-danger \{ transition: none; \}/);
});

test('AC premium: a loading button keeps its size and shows a spinner; focus ring is offset', async () => {
  const page = await browser.newPage();
  await page.goto(base + '/design/');
  const btn = page.locator('#buttons .btn-primary').first();
  const before = await btn.boundingBox();
  await btn.evaluate((b) => b.setAttribute('aria-busy', 'true'));
  const after = await btn.boundingBox();
  assert.equal(Math.round(after.width), Math.round(before.width), 'width kept');
  assert.equal(await btn.evaluate((b) => getComputedStyle(b, '::after').animationName), 'ds-spin');
  await btn.evaluate((b) => b.removeAttribute('aria-busy'));
  await page.keyboard.press('Tab');
  await btn.focus();
  const outline = await btn.evaluate((b) => { const s = getComputedStyle(b); return [s.outlineStyle, s.outlineOffset]; });
  assert.deepEqual(outline, ['solid', '2px']);
  await page.close();
});

test('AC premium: Signature sidebar text passes on the emerald sidebar, gold marks the active page', () => {
  const ds = read('design-system.css');
  const side = ds.slice(ds.indexOf('html[data-brand="emerald"] .sidebar {'), ds.indexOf('}', ds.indexOf('html[data-brand="emerald"] .sidebar {')));
  const t = { ...effective('emerald', 'light'), ...tokens(side) };
  for (const fg of ['--text', '--text-muted', '--text-faint']) {
    const r = contrast({ ...t, '--bg-card': t['--bg-sidebar'] }, fg, '--bg-sidebar');
    assert.ok(r >= 4.5, `sidebar ${fg} = ${r.toFixed(2)}`);
  }
  assert.match(ds, /html\[data-brand="emerald"\] \.nav-item\.active::before \{ background: var\(--gold\); \}/);
  assert.match(read('index.css'), /Instrument\+Serif/);
  assert.match(read('flow-editor/index.html'), /localStorage\.getItem\('wasi-brand'\)/);
});

test('AC field error: the "!" icon shows only with a message, never under an empty field (signup)', async () => {
  const page = await browser.newPage();
  await page.goto(base + '/marketing/signup.html');
  const err = page.locator('.field-error[data-error-for="email"]');
  assert.equal(await err.evaluate((e) => getComputedStyle(e, '::before').content), 'none', 'empty error draws no icon');
  await err.evaluate((e) => { e.textContent = 'Enter a valid email.'; });
  assert.equal(await err.evaluate((e) => getComputedStyle(e, '::before').content), '"!"', 'a real error keeps its icon');
  await page.close();
});
