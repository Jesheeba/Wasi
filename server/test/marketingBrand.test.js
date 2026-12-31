// pro-redesign-program phase 7: marketing site and signup on the same brand
// (build-docs/features/pro-redesign-program.md). AC1 one token system (no
// hardcoded colour outside marketing.css's token block, no Poppins), AC2 the
// CRM's theme script + toggle on every page, AC3 dark has no white surface and
// every page fits 375px, AC4 text contrast in both themes, AC5 Google's button
// follows the theme. No database needed: the pages are static.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PAGES = ['index', 'signup', 'developers', 'privacy', 'terms', 'delete-account', 'reset-password', 'verify-email', 'accept-team-invite', 'partner-action', 'book-demo', 'instagram-guide'];
const themeScript = (html) => (html.match(/<script>\s*\/\* Theme: light[\s\S]*?<\/script>/) || [])[0];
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

// ---- AC1: one token system ----------------------------------------------------
test('AC1: marketing.css has no hardcoded colour outside its token block', () => {
  const css = read('marketing/marketing.css');
  const darkStart = css.indexOf('html[data-theme="dark"] {');
  assert.ok(css.indexOf(':root {') >= 0 && darkStart > 0, 'token blocks present');
  const rest = css.slice(css.indexOf('}', darkStart) + 1);
  assert.deepEqual(rest.match(/#[0-9A-Fa-f]{3,8}\b/g) || [], []);
  // The palette maps onto the shared brand tokens instead of its own greens.
  assert.match(css, /--color-primary: var\(--brand\);/);
  assert.match(css, /--text-main: var\(--text\);/);
});

test('AC1: no Poppins; headlines use the display serif at its one weight', () => {
  for (const p of PAGES) assert.doesNotMatch(read(`marketing/${p}.html`), /Poppins/, p);
  const css = read('marketing/marketing.css');
  assert.doesNotMatch(css, /Poppins/);
  assert.match(css, /\.hero-copy h1, \.section-head h2[\s\S]*?font-family: var\(--font-display\); font-weight: 400;/);
  for (const p of PAGES) assert.match(read(`marketing/${p}.html`), /family=Inter[^"]*Instrument\+Serif/, p);
});

test('AC1: the 11 unreferenced .webp screenshots are gone', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'marketing/img')), false);
});

// ---- AC2: theme script + toggle ---------------------------------------------------
test('AC2: every page carries the CRM theme script, before the first stylesheet, and one toggle', () => {
  const crm = themeScript(read('index.html')).replace(/\r/g, '');
  for (const p of PAGES) {
    const html = read(`marketing/${p}.html`);
    const s = themeScript(html);
    assert.ok(s, `${p}: script present`);
    assert.equal(s.replace(/\r/g, ''), crm, `${p}: drifted from the CRM copy`);
    assert.ok(html.indexOf(s) < html.indexOf('<link rel="stylesheet"'), `${p}: script runs before CSS`);
    assert.equal((html.match(/class="theme-icon-btn"[^>]*data-theme-toggle/g) || []).length, 1, `${p}: one toggle`);
  }
});

test('AC2: the toggle switches the site, and the choice carries into the CRM', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${base}/marketing/index.html`);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.brand), 'emerald', 'Signature brand');
  await page.click('.site-nav [data-theme-toggle]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.equal(await page.evaluate(() => localStorage.getItem('wasi-theme')), 'dark');
  await page.goto(`${base}/app`);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'CRM reads the same key');
  await ctx.close();
});

// ---- AC3: dark sweep + phone fit ----------------------------------------------------
function whiteInDark() {
  const out = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('img, svg, iframe, [hidden]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    const m = getComputedStyle(el).backgroundColor.match(/rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/);
    if (!m) continue;
    const [rr, g, b, a = 1] = m.slice(1).map((v) => (v === undefined ? 1 : Number(v)));
    if (a > 0.6 && rr > 225 && g > 225 && b > 225) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`);
  }
  return out.slice(0, 6);
}

async function themedPage(viewport, theme) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await page.goto(`${base}/marketing/index.html`);
  await page.evaluate((t) => localStorage.setItem('wasi-theme', t), theme);
  return { ctx, page };
}

test('AC3: every marketing page in dark has no white surface', async () => {
  const { ctx, page } = await themedPage({ width: 1360, height: 900 }, 'dark');
  const problems = [];
  for (const p of PAGES) {
    await page.goto(`${base}/marketing/${p}.html`);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', p);
    const white = await page.evaluate(whiteInDark);
    if (white.length) problems.push(`${p}: ${white.join(', ')}`);
  }
  assert.deepEqual(problems, []);
  await ctx.close();
});

test('AC3: every marketing page fits a 375px phone, light and dark', async () => {
  for (const theme of ['light', 'dark']) {
    const { ctx, page } = await themedPage({ width: 375, height: 812 }, theme);
    const problems = [];
    for (const p of PAGES) {
      await page.goto(`${base}/marketing/${p}.html`);
      await page.waitForTimeout(250);
      // body has overflow-x:hidden, so the page never scrolls sideways: a too
      // wide element is clipped instead. Flag anything past the right edge
      // unless it sits in its own scroll box (tables, code blocks) or is
      // decoration (pointer-events:none, e.g. the hero leaves).
      const cut = await page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        const clipped = (el) => {
          for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
            if (/auto|scroll/.test(getComputedStyle(n).overflowX)) return true;
          }
          return false;
        };
        return [...document.body.querySelectorAll('*')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.right > w + 1 && el.checkVisibility?.() && getComputedStyle(el).pointerEvents !== 'none' && !clipped(el);
        }).map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`).slice(0, 4);
      });
      if (cut.length) problems.push(`${p}: ${cut.join(', ')}`);
    }
    assert.deepEqual(problems, [], theme);
    await ctx.close();
  }
});

// ---- AC4: contrast ------------------------------------------------------------
function contrastReport(selectors) {
  const parse = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
  const over = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
  const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const bgOf = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c.a > 0) layers.push(c);
      if (c.a === 1) break;
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const l of layers.reverse()) bg = over(l, bg);
    return bg;
  };
  const out = [];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const fg = parse(getComputedStyle(el).color);
    const bg = bgOf(el);
    const [a, b] = [lum(over(fg, bg)), lum(bg)].sort((x, y) => y - x);
    out.push([sel, Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100]);
  }
  return out;
}

test('AC4: body and muted text pass 4.5:1 in both themes', async () => {
  const checks = {
    index: ['.hero-copy .lede', '.hero-meta', '.section-head p', '.feature-card p', '.step-card p', '.price-card .price-note', '.footer-col a', '.footer-bottom', '.faq-item summary', '.mock-caption'],
    signup: ['.panel-sub', '.form-label', '.wizard-foot', '.step-indicator .step-dot'],
    developers: ['.docs-section p', '.docs-toc a', '.docs-code code'],
    privacy: ['.legal-prose p', '.page-lede'],
  };
  for (const theme of ['light', 'dark']) {
    const { ctx, page } = await themedPage({ width: 1360, height: 900 }, theme);
    const low = [];
    for (const [p, sels] of Object.entries(checks)) {
      await page.goto(`${base}/marketing/${p}.html`);
      for (const [sel, ratio] of await page.evaluate(contrastReport, sels)) if (ratio < 4.5) low.push(`${p} ${sel} ${ratio}`);
    }
    assert.deepEqual(low, [], theme);
    await ctx.close();
  }
});

// ---- AC5: Google's button follows the theme -------------------------------------
test('AC5: signup draws Google\'s button dark in dark mode and redraws it on a theme change', async () => {
  const { ctx, page } = await themedPage({ width: 1360, height: 900 }, 'dark');
  await page.route('**/api/auth/google/config', (r) => r.fulfill({ json: { clientId: 'test-client.apps.googleusercontent.com' } }));
  await page.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({
    contentType: 'application/javascript',
    body: 'window.__gsi=[];window.google={accounts:{id:{initialize(){},renderButton(el,o){window.__gsi.push(o.theme);el.textContent="G";}}}};',
  }));
  await page.goto(`${base}/marketing/signup.html`);
  await page.waitForFunction(() => (window.__gsi || []).length > 0, null, { timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => window.__gsi), ['filled_black']);
  await page.click('.wizard-nav [data-theme-toggle]'); // dark -> system (OS light in headless)
  await page.waitForFunction(() => window.__gsi.length > 1);
  assert.equal(await page.evaluate(() => window.__gsi.at(-1)), 'outline');
  await ctx.close();
});
