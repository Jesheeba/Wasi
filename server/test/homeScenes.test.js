// Website redesign step 1: hero and flow story (build-docs/features/website-redesign.md).
// Test names carry the acceptance criterion (AC) or edge case they cover.
// No database needed: the page is static.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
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

async function open({ width = 1440, height = 900, theme = 'light', ...opts } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, ...opts });
  if (opts.javaScriptEnabled !== false) await ctx.addInitScript((t) => localStorage.setItem('wasi-theme', t), theme);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/marketing/index.html`, { waitUntil: 'load' });
  return { ctx, page, errors };
}
const settled = (page) => page.waitForSelector('html.hx-settled', { state: 'attached', timeout: 8000 });
const toStep = (page, share) => page.evaluate((k) => {
  const f = document.querySelector('.flow');
  window.scrollTo({ top: f.offsetTop + (f.offsetHeight - window.innerHeight) * k, behavior: 'instant' });
}, share);
const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
async function axe(page, selectors) {
  await page.evaluate(AXE);
  return page.evaluate((include) => window.axe.run({ include: include.map((s) => [s]) }, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
    .then((r) => r.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target}`))), selectors);
}

test('AC1: no free trial or no-card claim on the landing page or its pricing cards', () => {
  for (const f of ['marketing/index.html', 'marketing/plans.js']) assert.doesNotMatch(read(f), /free trial|no credit card/i, f);
});

test('AC2: scene code stays small (home.js and home.css under 10 KB gzipped together)', () => {
  const size = ['marketing/home.js', 'marketing/home.css'].reduce((n, f) => n + zlib.gzipSync(read(f)).length, 0);
  assert.ok(size < 10240, `${size} bytes`);
});

test('AC3: without JavaScript the finished page shows, and no dead controls', async () => {
  const { ctx, page } = await open({ javaScriptEnabled: false });
  assert.ok(await page.locator('[data-row="3"] b').isVisible());
  assert.ok(await page.locator('.flow-map .n4').isVisible());
  assert.equal(await page.locator('#hx-try').isVisible(), false);
  assert.equal(await page.locator('#hx-fly').isVisible(), false);
  await ctx.close();
});

test('AC3: reduced motion moves nothing, shows everything, and the demo still answers', async () => {
  const { ctx, page, errors } = await open({ reducedMotion: 'reduce' });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('motion')), false);
  assert.equal(await running(page), 0);
  assert.equal(await page.locator('.flow .off').count(), 0);
  await page.click('[data-say="fees"]');
  await page.click('#hx-ph-thread button:has-text("Weekend")');
  await page.waitForSelector('#hx-field:has-text("Preferred batch: Weekend")');
  assert.equal(await running(page), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('AC4: the opening settles within 5 seconds, then the page is still', async () => {
  const { ctx, page, errors } = await open();
  await page.waitForTimeout(5000);
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('hx-settled')));
  assert.equal(await running(page), 0);
  assert.equal(await page.locator('#hx-fly').isVisible(), false);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.land')].every((l) => getComputedStyle(l).opacity === '1')), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('AC4: the flow story follows the scroll both ways, and is never pinned on phones or short screens', async () => {
  const { ctx, page } = await open();
  await settled(page);
  for (const [share, step] of [[0.05, 1], [0.4, 2], [0.6, 3], [0.95, 4], [0.05, 1]]) {
    await toStep(page, share);
    await page.waitForFunction((n) => document.querySelector('.flow-steps .now')?.dataset.step === String(n), step);
    assert.equal(await page.locator('.flow-map .fnode:not(.off):not(.n5):not(.n6)').count(), step);
  }
  await ctx.close();
  for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 560 }]) {
    const small = await open(size);
    assert.equal(await small.page.evaluate(() => getComputedStyle(document.querySelector('.flow-pin')).position), 'static');
    assert.equal(await small.page.locator('.flow .ph .off').count(), 0);
    await small.ctx.close();
  }
});

test('AC4: the header stays in view all the way down the page', async () => {
  const { ctx, page } = await open();
  await toStep(page, 0.5);
  assert.equal(await page.evaluate(() => document.querySelector('.site-nav').getBoundingClientRect().top), 0);
  await ctx.close();
});

test('AC5: axe finds nothing in the scenes, light and dark, while moving and after', async () => {
  await Promise.all(['light', 'dark'].map(async (theme) => {
    const { ctx, page } = await open({ theme });
    assert.deepEqual(await axe(page, ['.hx']), [], `${theme} opening`);
    await settled(page);
    await page.click('[data-say="person"]');
    await page.waitForSelector('.row .flag');
    await page.waitForTimeout(500);
    assert.deepEqual(await axe(page, ['.hx', '.facts']), [], `${theme} needs a person`);
    await page.click('[data-say="stop"]');
    await page.waitForSelector('.row .flag.stop');
    await page.waitForTimeout(500);
    assert.deepEqual(await axe(page, ['.hx']), [], `${theme} opted out`);
    await toStep(page, 0.95);
    await page.waitForTimeout(1200);
    assert.deepEqual(await axe(page, ['.flow']), [], `${theme} flow`);
    await ctx.close();
  }));
});

test('AC6: nothing is cut off sideways at 320, 390, 768, 1024, 1366 and 1920', async () => {
  const problems = [];
  await Promise.all([[320, 640], [390, 844], [768, 1024], [1024, 700], [1366, 680], [1920, 1080]].map(async ([width, height]) => {
    const { ctx, page } = await open({ width, height });
    await settled(page);
    const cut = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      return [...document.querySelectorAll('.hx *, .facts *, .flow *')].filter((el) => {
        if (el.closest('.hx-bg')) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > w + 1 || r.left < -1) && el.checkVisibility();
      }).map((el) => el.className || el.tagName).slice(0, 4);
    });
    if (cut.length) problems.push(`${width}: ${cut}`);
    await ctx.close();
  }));
  assert.deepEqual(problems, []);
});

test('AC7: the demo says it is sample data, and makes no network request', async () => {
  const { ctx, page } = await open();
  await settled(page);
  assert.match(await page.locator('.hx .mock-caption').textContent(), /Sample data/);
  const calls = [];
  page.on('request', (r) => calls.push(r.url()));
  for (const name of ['fees', 'person', 'stop']) { await page.click(`[data-say="${name}"]`); await page.waitForTimeout(900); }
  assert.deepEqual(calls, []);
  await ctx.close();
});

test('Try it: a person is flagged, then a teammate answers and the flag clears (also with reduced motion)', async () => {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const { ctx, page } = await open({ reducedMotion });
    await settled(page);
    await page.click('[data-say="person"]');
    await page.waitForSelector('.row .flag:has-text("Needs a person")');
    await page.waitForSelector('#hx-ph-thread .msg:has-text("Divya here")');
    assert.equal(await page.locator('.row .flag').count(), 0);
    assert.match(await page.locator('#hx-status').textContent(), /Divya/);
    await ctx.close();
  }
});

test('Try it: on a phone and a short laptop, the reply is on screen after a tap', async () => {
  for (const size of [{ width: 390, height: 844 }, { width: 1366, height: 680 }]) {
    const { ctx, page } = await open(size);
    await settled(page);
    await page.click('[data-say="fees"]');
    const button = page.locator('#hx-ph-thread button').last();
    await button.waitFor();
    await page.waitForTimeout(1200);
    assert.ok(await button.evaluate((b) => { const r = b.getBoundingClientRect(); return r.top > 68 && r.bottom <= window.innerHeight; }), `${size.width}`);
    await ctx.close();
  }
});

test('Opening: every message lands inside its own row or menu item', async () => {
  for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
    const ctx = await browser.newContext({ viewport: size });
    // Hold every flying message the moment it starts, however busy the machine is.
    await ctx.addInitScript(() => {
      window.flights = [];
      const { animate } = Element.prototype;
      Element.prototype.animate = function held(...args) {
        const run = animate.apply(this, args);
        if (this.parentNode.id === 'hx-fly') { run.pause(); window.flights.push({ b: this, run }); }
        return run;
      };
    });
    const page = await ctx.newPage();
    await page.goto(`${base}/marketing/index.html`);
    await page.waitForFunction(() => window.flights.length > 0);
    await page.waitForTimeout(900); // the window has finished flattening
    const { count, misses } = await page.evaluate(() => {
      const out = [];
      window.flights.forEach(({ b, run }) => {
        run.currentTime = run.effect.getComputedTiming().endTime - 0.01;
        const r = b.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
        const t = (b.dataset.to === 'ig' ? document.getElementById('hx-ig') : document.querySelector(`[data-row="${b.dataset.to}"]`)).getBoundingClientRect();
        if (x < t.left || x > t.right || Math.abs(y - (t.top + t.height / 2)) > 4) out.push(`${b.textContent} ${Math.round(x)},${Math.round(y)}`);
      });
      return { count: window.flights.length, misses: out };
    });
    assert.ok(count >= 4, `${size.width}: ${count} messages flew`);
    assert.deepEqual(misses, [], `${size.width}`);
    await ctx.close();
  }
});

test('AC2: loading shifts the layout by no more than 0.02, even when home.js is slow or missing', async () => {
  const sizes = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];
  await Promise.all(sizes.flatMap((size) => ['normal', 'slow', 'missing'].map(async (mode) => {
    const ctx = await browser.newContext({ viewport: size });
    await ctx.addInitScript(() => {
      window.cls = 0;
      new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.cls += e.value; })).observe({ type: 'layout-shift', buffered: true });
    });
    const page = await ctx.newPage();
    await page.route('**/home.js*', async (r) => { if (mode === 'missing') return r.abort(); if (mode === 'slow') await new Promise((x) => setTimeout(x, 1200)); return r.continue(); });
    await page.goto(`${base}/marketing/index.html`, { waitUntil: 'load' });
    await page.waitForSelector(mode === 'missing' ? 'html.js-missing' : 'html.hx-settled', { state: 'attached' });
    await page.waitForTimeout(600);
    const cls = await page.evaluate(() => window.cls);
    assert.ok(cls <= 0.02, `${size.width} ${mode}: ${cls}`);
    assert.equal(await page.locator('#hx-fly').isVisible(), false, `${size.width} ${mode}: page ends complete`);
    assert.ok(await page.locator('[data-row="2"] b').isVisible());
    await ctx.close();
  })));
});

test('Try it: switching quickly never mixes two chats, and a choice can be made once', async () => {
  const { ctx, page } = await open();
  await settled(page);
  await page.click('[data-say="fees"]');
  await page.click('[data-say="stop"]');
  await page.waitForTimeout(1800);
  assert.equal(await page.locator('#hx-ph-thread .msg:has-text("What are the fees?")').count(), 0);
  assert.equal(await page.locator('#hx-ph-thread .msg:has-text("1,800")').count(), 0);
  assert.equal(await page.locator('#hx-ph-thread button').count(), 0);
  await page.click('[data-say="fees"]');
  await page.click('#hx-ph-thread button:has-text("Weekday")');
  assert.equal(await page.locator('#hx-ph-thread button:not([aria-disabled])').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Weekday', 'focus stays on the choice');
  await page.waitForSelector('#hx-field:has-text("Weekday")');
  await ctx.close();
});

test('Try it: works from the keyboard before the opening has finished', async () => {
  const { ctx, page, errors } = await open();
  await page.focus('[data-say="fees"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#hx-ph-thread button');
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('#hx-fly').isVisible(), false);
  assert.equal(await page.locator('#hx-row').getAttribute('style'), null);
  assert.deepEqual(errors, []);
  await ctx.close();
});
