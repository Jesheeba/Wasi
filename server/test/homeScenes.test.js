// Website redesign: the homepage (build-docs/features/website-redesign.md).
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
  // SwiftShader: real WebGL without a graphics card.
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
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
// Playwright's own scroll-into-view fights the pinned scenes; go there first.
const settled = (page) => toStep(page, 0, '#hx-stage')
  .then(() => page.waitForFunction(() => !document.documentElement.classList.contains('motion') || Number(document.getElementById('hx-scene').style.getPropertyValue('--lift')) === 0)) // the window lies flat
  .then(() => page.waitForTimeout(300));
const toStep = (page, share, selector = '.flow') => page.evaluate(([k, sel]) => {
  const r = document.querySelector(sel).getBoundingClientRect();
  window.scrollTo({ top: window.scrollY + r.top + (r.height - window.innerHeight) * k - (sel === '#hx-stage' ? 90 : 0), behavior: 'instant' });
}, [share, selector]);
const running = (page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
async function axe(page, selectors) {
  // Finished states only: a message half way through its fade has no fair contrast.
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running' || x.effect.getComputedTiming().endTime === Infinity));
  await page.evaluate(AXE);
  return page.evaluate((include) => window.axe.run({ include: include.map((s) => [s]) }, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
    .then((r) => r.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target}`))), selectors);
}

test('AC1: no free trial or no-card claim on the landing page or its pricing cards', () => {
  for (const f of ['marketing/index.html', 'marketing/plans.js']) assert.doesNotMatch(read(f), /free trial|no credit card/i, f);
});

test('AC2: homepage code stays small (home.js, home.css, site.css and bubbles.js under 30 KB gzipped together, no 3D library)', () => {
  const size = ['marketing/home.js', 'marketing/home.css', 'marketing/site.css', 'marketing/bubbles.js'].reduce((n, f) => n + zlib.gzipSync(read(f)).length, 0);
  assert.ok(size < 30 * 1024, `${size} bytes`);
  assert.doesNotMatch(read('marketing/index.html'), /three(\.module)?(\.min)?\.js|gsap|unpkg/);
});

test('AC3: without JavaScript the finished page shows, and no dead controls', async () => {
  const { ctx, page } = await open({ javaScriptEnabled: false });
  assert.ok(await page.locator('[data-row="3"] b').isVisible());
  assert.ok(await page.locator('.flow-map .n4').isVisible());
  assert.equal(await page.locator('#hx-try').isVisible(), false);
  assert.ok(await page.locator('.open-still').isVisible(), 'still background');
  assert.equal(await page.locator('#motion-btn').isVisible(), false);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.rv')].every((e) => getComputedStyle(e).opacity === '1')), true);
  await ctx.close();
});

test('AC3: reduced motion moves nothing, shows everything, and the demo still answers', async () => {
  const { ctx, page, errors } = await open({ reducedMotion: 'reduce' });
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('motion')), false);
  assert.equal(await running(page), 0);
  assert.equal(await page.locator('.flow .off, .ig .off, .say .dim').count(), 0);
  assert.equal(await page.locator('#motion-btn').isVisible(), false);
  await toStep(page, 0, '#hx-stage');
  await page.click('[data-say="fees"]');
  await page.click('#hx-ph-thread button:has-text("Weekend")');
  await page.waitForSelector('#hx-field:has-text("Preferred batch: Weekend")');
  assert.equal(await running(page), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('AC4: motion that keeps going has a pause button, and pausing really stops it', async () => {
  const { ctx, page, errors } = await open();
  await page.waitForSelector('html.gl', { state: 'attached' });
  await page.waitForTimeout(3500); // opening finished
  const frames = () => page.evaluate(() => new Promise((done) => {
    const c = document.getElementById('open-gl'); const shot = () => { const x = document.createElement('canvas'); x.width = 96; x.height = 60; x.getContext('2d').drawImage(c, 0, 0, 96, 60); return x.toDataURL(); };
    requestAnimationFrame(() => { const a = shot(); setTimeout(() => requestAnimationFrame(() => done(a === shot())), 700); });
  }));
  await page.click('#motion-btn');
  assert.equal(await page.getAttribute('#motion-btn', 'aria-pressed'), 'true');
  await page.waitForTimeout(400);
  assert.equal(await frames(), true, 'still after pause');
  assert.equal(await running(page), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Opening: scrolling clears the headline, builds the mark, and scrolling back returns it', async () => {
  const { ctx, page } = await open();
  await page.waitForSelector('html.gl', { state: 'attached' });
  await toStep(page, 0.5, '#open');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('open-copy')).visibility === 'hidden' && Number(document.getElementById('open-second').style.opacity) > 0.9);
  await toStep(page, 0, '#open');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('open-copy')).visibility === 'visible' && Number(document.getElementById('open-second').style.opacity) === 0);
  assert.ok(await page.locator('.open-copy a[href="/marketing/signup.html"]').isVisible());
  await ctx.close();
});

test('Edge: without WebGL, or with data saver on, a still background shows and the page is not stretched', async () => {
  for (const mode of ['no webgl', 'data saver']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript((m) => {
      if (m === 'data saver') Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
      else { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function f(t, ...a) { return t === 'webgl2' ? null : get.call(this, t, ...a); }; }
    }, mode);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/marketing/index.html`);
    await page.waitForTimeout(1500);
    assert.ok(await page.locator('.open-still').isVisible(), mode);
    assert.ok(await page.locator('.open-copy h1').isVisible(), mode);
    assert.ok(await page.evaluate(() => document.getElementById('open').offsetHeight <= window.innerHeight + 1), mode);
    assert.deepEqual(errors, [], mode);
    await ctx.close();
  }
});

test('Campaign: numbers add up, and tapping one explains those people', async () => {
  const { ctx, page } = await open();
  await toStep(page, 0.5, '#campaigns');
  await page.waitForFunction(() => document.querySelector('[data-key="seen"] b').textContent === '408');
  const n = await page.locator('.camp-keys b').allTextContents();
  assert.equal(n.reduce((a, b) => a + Number(b), 0), 600);
  await page.click('[data-key="fail"]');
  assert.match(await page.locator('#camp-why').textContent(), /not on WhatsApp/);
  assert.equal(await page.getAttribute('[data-key="fail"]', 'aria-pressed'), 'true');
  await page.click('[data-key="fail"]');
  assert.match(await page.locator('#camp-why').textContent(), /Sample campaign/);
  await ctx.close();
});

test('Instagram: comment, public reply, text-only DM, and buttons only after they answer', async () => {
  const { ctx, page } = await open();
  const shown = () => page.evaluate(() => ({ reply: !document.querySelector('.post .re').classList.contains('off'), dm: !document.querySelector('.dm').classList.contains('off'), buttons: !document.querySelector('.dm-btns').classList.contains('off') }));
  for (const [share, want] of [[0.1, [false, false, false]], [0.4, [true, false, false]], [0.6, [true, true, false]], [0.95, [true, true, true]]]) {
    await toStep(page, share, '#instagram');
    await page.waitForTimeout(200);
    assert.deepEqual(Object.values(await shown()), want, String(share));
  }
  await ctx.close();
});

test('AC1: claims the product does not support are gone from the homepage, its data and llms.txt', () => {
  for (const f of ['marketing/index.html', 'marketing/seo/llms.txt']) {
    assert.doesNotMatch(read(f), /schedule (and|your)|chat history.*carry|per-conversation|no human|2 minutes|two minutes|any time from account settings|right agent|flow completion|"Web, Android"/i, f);
  }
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
    assert.deepEqual(await small.page.evaluate(() => ['.flow-pin', '.ig-pin'].map((q) => getComputedStyle(document.querySelector(q)).position)), ['static', 'static']);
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

test('AC5: axe finds nothing on the whole page, light and dark, at the top and with every scene played', async () => {
  await Promise.all(['light', 'dark'].map(async (theme) => {
    const { ctx, page } = await open({ theme });
    assert.deepEqual(await axe(page, ['body']), [], `${theme} opening`);
    await settled(page);
    await page.click('[data-say="person"]');
    await page.waitForSelector('.row .flag');
    await page.waitForTimeout(500);
    assert.deepEqual(await axe(page, ['.hx']), [], `${theme} needs a person`);
    await page.click('[data-say="stop"]');
    await page.waitForSelector('.row .flag.stop');
    await page.waitForTimeout(500);
    assert.deepEqual(await axe(page, ['.hx']), [], `${theme} opted out`);
    await page.click('[data-ch="ig"]');
    assert.deepEqual(await axe(page, ['.hx']), [], `${theme} Instagram post`);
    await page.click('[data-say="comment"]'); await page.waitForSelector('.ig-pop');
    assert.deepEqual(await axe(page, ['.hx']), [], `${theme} Instagram comments`);
    await page.click('[data-say="open"]'); await page.click('[data-say="yes"]');
    await page.waitForSelector('#hx-ph-thread .opts button');
    assert.deepEqual(await axe(page, ['.hx']), [], `${theme} Instagram DM`);
    for (const sel of ['.say', '.flow', '#instagram', '#campaigns', '#features', '#explainer', '#developers', '#how-it-works', '#pricing', '#faq', '#end']) {
      await toStep(page, sel === '.flow' || sel === '#instagram' ? 0.95 : 0.5, sel); await page.waitForTimeout(250);
    }
    await page.waitForTimeout(2200);
    // Measure finished sections, not ones still fading in on a busy computer.
    await page.waitForFunction(() => [...document.querySelectorAll('.rv.in')].every((el) => getComputedStyle(el).opacity === '1'));
    assert.deepEqual(await axe(page, ['body']), [], `${theme} all played`);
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
      return [...document.querySelectorAll('main *, footer *')].filter((el) => {
        if (el.closest('.open-still, .post-art, .term pre, .open-copy, .flow-map')) return false; // cropped or scrollable on purpose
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
    assert.ok(await page.locator('#hx-try').evaluate((b) => b.getBoundingClientRect().bottom <= window.innerHeight), `${size.width} buttons`);
    await page.click('[data-say="fees"]');
    const button = page.locator('#hx-ph-thread button').last();
    await button.waitFor();
    await page.waitForTimeout(1200);
    assert.ok(await button.evaluate((b) => { const r = b.getBoundingClientRect(); return r.top > 68 && r.bottom <= window.innerHeight; }), `${size.width}`);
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
    await page.waitForSelector(mode === 'missing' ? 'html.js-missing' : 'html.gl', { state: 'attached' });
    await page.waitForTimeout(2600);
    const cls = await page.evaluate(() => window.cls);
    assert.ok(cls <= 0.02, `${size.width} ${mode}: ${cls}`);
    assert.ok(await page.locator('.open-copy h1').isVisible(), `${size.width} ${mode}`);
    assert.ok(await page.locator('[data-row="2"] b').isVisible());
    await ctx.close();
  })));
});

test('Try it: nothing else can be sent while the bot answers, and a choice can be made once', async () => {
  const { ctx, page } = await open();
  await settled(page);
  await page.click('[data-say="fees"]');
  assert.equal(await page.locator('.hx .ph button:not([aria-disabled])').count(), 0, 'locked');
  await page.evaluate(() => document.querySelector('[data-say="stop"]').click());
  await page.click('#hx-ph-thread button:has-text("Weekday")');
  assert.equal(await page.locator('#hx-ph-thread .msg:has-text("STOP")').count(), 0);
  assert.equal(await page.locator('#hx-ph-thread button:not([aria-disabled])').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Weekday', 'focus stays on the choice');
  await page.waitForSelector('#hx-field:has-text("Weekday")');
  assert.deepEqual(await page.locator('#hx-try button').allTextContents(), ['Can I talk to someone?', 'STOP', 'Start again'], 'only what makes sense next');
  await page.click('[data-say="again"]');
  assert.equal(await page.locator('#hx-ph-thread .msg').count(), 4);
  assert.equal(await page.locator('#hx-field').isVisible(), false);
  await ctx.close();
});

test('Try it on Instagram: comment, public reply, text-only DM, answer, then buttons, for every business', async () => {
  const { ctx, page, errors } = await open();
  await settled(page);
  await page.click('[data-ch="ig"]');
  assert.equal(await page.locator('.win-nav.on').textContent(), 'Instagram2');
  for (const [biz, handle, word, pick] of [['coaching', 'brightline.coaching', 'Fees?', 'Weekend'], ['clinic', 'nalam.clinic', 'Time?', 'Before 11'], ['shop', 'thari.sarees', 'Price?', 'Maroon'], ['salon', 'farah.salon', 'Rate?', 'Sunday']]) {
    await page.selectOption('#hx-biz', biz);
    assert.deepEqual(await page.locator('#hx-try button').allTextContents(), [word]);
    await page.click('[data-say="comment"]');
    await page.waitForSelector(`#hx-ph-thread .ig-row.re:has-text("${handle}")`);
    await page.click('[data-say="open"]');
    assert.equal(await page.locator('#hx-ph-thread .msg').count(), 1);
    assert.equal(await page.locator('#hx-ph-thread button').count(), 0, 'the first DM is text only');
    await page.click('[data-say="yes"]');
    await page.click(`#hx-ph-thread button:has-text("${pick}")`);
    await page.waitForSelector('#hx-win-thread .msg.b:nth-last-child(1):has-text("Bot flow")');
    assert.match(await page.locator('#hx-win-thread').textContent(), /Your rule is on[\s\S]*Commented[\s\S]*replied under the post[\s\S]*Comment rule[\s\S]*Bot flow/);
    assert.equal(await page.locator('#hx-field').isVisible(), false, 'Instagram flows do not save a field on their own');
  }
  await page.click('[data-ch="wa"]');
  assert.match(await page.locator('#hx-ph-thread').textContent(), /Are you open on Monday/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Try it: what can be tapped looks like it, and says a reply will come', async () => {
  const { ctx, page } = await open({ width: 390, height: 844 });
  await settled(page);
  const looks = (sel) => page.locator(sel).evaluate((b) => { const a = getComputedStyle(b, '::after'); return { h: b.getBoundingClientRect().height, send: a.content, w: parseFloat(a.width), bg: a.backgroundColor, runs: a.animationName === 'none' ? 0 : Number(a.animationIterationCount) }; });
  const label = () => page.locator('#hx-try-label').textContent();
  assert.match(await label(), /get a reply/);
  await page.locator('#hx-try').scrollIntoViewIfNeeded(); await page.waitForSelector('#hx-try.go');
  for (const name of ['fees', 'person', 'stop']) { const x = await looks(`[data-say="${name}"]`); assert.ok(x.h >= 44 && x.w >= 30 && x.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify(x)); }
  assert.equal((await looks('[data-say="fees"]')).runs, 4, 'the hint pulses a few times, then stops');
  await page.click('[data-say="fees"]');
  assert.equal(await label(), 'Sending…');
  await page.waitForSelector('#hx-ph-thread .opts button');
  assert.equal((await looks('[data-say="person"]')).runs, 0, 'the pulse moves to the choice buttons');
  await page.click('[data-ch="ig"]');
  assert.match(await label(), /Tap Post and get a reply/);
  assert.equal((await looks('[data-say="comment"]')).send, '"Post"');
  await page.click('[data-say="comment"]'); await page.waitForSelector('.ig-pop');
  assert.equal((await looks('.ig-pop')).send, '"Open"');
  // The pop-up comes into view by itself when the phone's top is behind the header.
  await page.click('[data-ch="wa"]'); await page.click('[data-ch="ig"]');
  await page.evaluate(() => { const r = document.querySelector('.hx .ph').getBoundingClientRect(); scrollTo({ top: scrollY + r.top + 40, behavior: 'instant' }); });
  await page.evaluate(() => document.querySelector('[data-say="comment"]').click()); await page.waitForSelector('.ig-pop');
  await page.waitForFunction(() => document.querySelector('.ig-pop').getBoundingClientRect().top >= document.querySelector('.site-nav').getBoundingClientRect().bottom - 1, null, { timeout: 4000 });
  await page.click('.ig-pop');
  assert.equal((await looks('[data-say="yes"]')).send, '"Send"');
  await ctx.close();
});

test('Try it: works from the keyboard', async () => {
  const { ctx, page, errors } = await open();
  await page.focus('[data-say="fees"]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement.textContent === 'Weekday'); // focus moves to what can be tapped next
  await page.keyboard.press('Enter');
  await page.waitForSelector('#hx-field:has-text("Weekday")');
  await page.click('[data-ch="ig"]');
  await page.focus('[data-say="comment"]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement.dataset.say === 'open'); // the pop-up
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement.dataset.say === 'yes');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Pick your business: each one changes the customer, the messages and the answers, and its fee question can be finished', async () => {
  const { ctx, page, errors } = await open();
  await settled(page);
  for (const [biz, shop, first, ask, pick, saved] of [
    ['clinic', 'Nalam Clinic', 'Lakshmi', 'Is the doctor in on Saturday?', 'After 11', 'Visit time: After 11'],
    ['shop', 'Thari Sarees', 'Kavitha', 'Price of the cotton saree?', 'Maroon', 'Colour: Maroon'],
    ['salon', 'Farah Salon', 'Nisha', 'Hair spa rate?', 'Sunday', 'Preferred day: Sunday'],
    ['coaching', 'Brightline Coaching', 'Meera', 'What are the fees?', 'Weekend', 'Preferred batch: Weekend'],
  ]) {
    await page.selectOption('#hx-biz', biz);
    assert.match(await page.locator('.hx .ph-head').textContent(), new RegExp(first));
    assert.equal(await page.locator('[data-say="fees"]').textContent(), ask);
    assert.match(await page.locator('#hx-scene .ph').textContent(), new RegExp(shop));
    assert.match(await page.locator('#hx-row').textContent(), new RegExp(first));
    await page.click('[data-say="fees"]');
    await page.click(`#hx-ph-thread button:has-text("${pick}")`);
    await page.waitForSelector(`#hx-field:has-text("${saved}")`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Pick your business: changing it in the middle of a chat, by keyboard, leaves nothing of the old one', async () => {
  const { ctx, page } = await open({ reducedMotion: 'reduce' });
  await settled(page);
  await page.click('[data-say="person"]');
  await page.focus('#hx-biz');
  await page.keyboard.type('Salon');
  assert.equal(await page.locator('#hx-biz').inputValue(), 'salon');
  await page.waitForTimeout(3500); // longer than the old chat would have needed
  const scene = await page.locator('#hx-scene').textContent();
  assert.doesNotMatch(scene, /Meera|Divya|Brightline|teacher/);
  assert.match(scene, /Farah Salon/);
  assert.equal(await page.locator('.row .flag').count(), 0);
  await ctx.close();
});

test('Content: the missed chats, who to message before and after a campaign, and both bills are on the page', async () => {
  const { ctx, page } = await open({ javaScriptEnabled: false });
  assert.match(await page.locator('#missed').textContent(), /No reply[\s\S]*I thought you did/);
  assert.match(await page.locator('.camp-more').textContent(), /Likely[\s\S]*Unsure[\s\S]*Unlikely/);
  const bills = page.locator('.bills');
  assert.match(await bills.textContent(), /From Wasi[\s\S]*From Meta/);
  assert.match(await bills.locator('a').getAttribute('href'), /^https:\/\/([a-z]+\.)*(facebook|whatsapp)\.com\//);
  assert.match(await page.locator('.open-price').textContent(), /₹800 a month \+ GST/);
  assert.doesNotMatch(await page.locator('body').textContent(), /—/);
  // Wasi's payment links go to Wasi's own Razorpay account today, so nothing here may suggest shops collect money.
  for (const f of ['marketing/index.html', 'marketing/home.js', 'marketing/bubbles.js']) assert.doesNotMatch(read(f), /\bUPI\b|\bCOD\b|cash on delivery|paid just now|Paid, please|collect payment|payment link/i, f);
  await ctx.close();
});
