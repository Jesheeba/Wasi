// Website redesign: signup, API reference, blog, templates, legal and account
// pages (build-docs/features/website-redesign.md, "Inner pages").
// No database needed: the pages are static, signup's calls are stubbed.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const manifest = JSON.parse(read('blog/dist/manifest.json'));
const POST = `/blog/${manifest.posts.find((p) => /24-hour/.test(p.title)).slug}`;
const READING = ['/developers', '/guides/instagram', '/blog', '/blog/category/templates', POST, '/whatsapp-templates', manifest.templates[3], '/marketing/privacy.html', '/marketing/terms.html', '/marketing/delete-account.html'];
const ACCOUNT = ['/marketing/signup.html', '/marketing/reset-password.html?token=x', '/marketing/verify-email.html', '/marketing/accept-team-invite.html?token=x', '/marketing/partner-action.html', '/marketing/book-demo.html'];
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

async function open(url, { width = 1440, height = 900, theme = 'light', stub, ...opts } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, ...opts });
  if (opts.javaScriptEnabled !== false) await ctx.addInitScript((t) => localStorage.setItem('wasi-theme', t), theme);
  await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort()); // fonts, Google
  if (stub) await stub(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + url, { waitUntil: 'load' });
  return { ctx, page, errors };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const client = { name: 'Meena Sarees', email: 'meena@example.com', status: 'pending_setup' };
const signupStub = async (ctx) => {
  await ctx.route('**/api/auth/register', (r) => r.fulfill({ json: { token: 'x', client } }));
  await ctx.route('**/api/auth/me', (r) => r.fulfill({ json: client }));
  await ctx.route('**/api/onboarding/config', (r) => r.fulfill({ json: { configured: true, appId: '1', configId: '2' } }));
  await ctx.route('**/api/auth/google/config', (r) => r.fulfill({ json: {} }));
};
async function toPlans(opts) {
  const o = await open('/marketing/signup.html', { stub: signupStub, ...opts });
  await o.page.fill('#businessName', client.name);
  await o.page.fill('#email', client.email);
  await o.page.fill('#password', 'longenough1');
  await o.page.click('#step1-submit');
  await o.page.waitForSelector('[data-step="2"]:not([hidden])');
  return o;
}

test('Frame: every reading page has the homepage header and footer, and none offers a free trial', async () => {
  const pick = (html) => [/<nav class="[^"]*site-nav[\s\S]*?<\/nav>|<header class="[^"]*site-nav[\s\S]*?<\/header>/, /<footer[\s\S]*?<\/footer>/]
    .map((re) => [...html.match(re)[0].matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace('/marketing/index.html', '').replace(/^#/, '/#').replace(/^\/?$/, '/')));
  const home = pick(await (await fetch(`${base}/marketing/index.html`)).text());
  for (const url of READING) {
    const html = await (await fetch(base + url)).text();
    assert.deepEqual(pick(html), home, url);
    if (!url.startsWith('/blog/')) assert.doesNotMatch(html, /start free trial/i, url);
  }
});

test('Frame: contents links all point at a part of the page', async () => {
  for (const url of READING) {
    const html = await (await fetch(base + url)).text();
    const toc = html.match(/<nav class="docs-toc"[\s\S]*?<\/nav>/);
    if (!toc) continue;
    for (const [, id] of toc[0].matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${id}"`), `${url}#${id}`);
  }
});

test('Frame: no page scrolls sideways or throws, from a small phone to a laptop', async () => {
  await Promise.all([320, 390, 768, 1440].map(async (width) => {
    for (const url of [...READING, ...ACCOUNT]) {
      const { ctx, page, errors } = await open(url, { width, height: 800 });
      assert.ok(await overflow(page) <= 0, `${url} at ${width}`);
      assert.deepEqual(errors, [], url);
      await ctx.close();
    }
  }));
});

test('Frame: without JavaScript the reference is complete and shows no dead controls', async () => {
  const { ctx, page } = await open('/developers', { javaScriptEnabled: false });
  assert.equal(await page.locator('#dv-send').isVisible(), false);
  assert.equal(await page.locator('#docs-find').isVisible(), false);
  assert.equal(await page.locator('#dv-msg').isVisible(), true);
  assert.ok(await page.locator('pre.docs-code').count() > 5);
  await ctx.close();
});

test('Reference: the sample Send shows the message, and sends no request', async () => {
  const { ctx, page } = await open('/developers');
  const calls = [];
  page.on('request', (r) => calls.push(r.url()));
  await page.click('#dv-send');
  await page.locator('#dv-msg').waitFor();
  assert.match(await page.textContent('#dv-state'), /201/);
  assert.deepEqual(calls.filter((u) => u.includes('/api/')), []);
  await ctx.close();
});

test('Reference: find narrows the contents, says when nothing matches, Escape clears it', async () => {
  const { ctx, page } = await open('/developers');
  const shown = () => page.locator('.docs-toc li:not([hidden]) a[href^="#"]:visible').count();
  const all = await shown();
  await page.fill('#docs-find', 'params_mismatch');
  const some = await shown();
  assert.ok(some > 0 && some < all, `${some} of ${all}`);
  await page.fill('#docs-find', 'zzzz');
  assert.match(await page.textContent('#docs-none'), /zzzz/);
  await page.press('#docs-find', 'Escape');
  assert.equal(await shown(), all);
  await ctx.close();
});

test('Reference: Copy puts the exact code on the clipboard', async () => {
  const { ctx, page } = await open('/developers', { permissions: ['clipboard-read', 'clipboard-write'] });
  const block = page.locator('.docs-block').first();
  await block.locator('.docs-copy').click();
  assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, ''), await block.locator('code').textContent());
  await ctx.close();
});

test('Instagram guide: every picture loads, and Copy puts the sample text on the clipboard', async () => {
  const { ctx, page } = await open('/guides/instagram', { permissions: ['clipboard-read', 'clipboard-write'] });
  const pics = await page.locator('main img').evaluateAll((all) => Promise.all(all.map(async (i) => { i.loading = 'eager'; await i.decode().catch(() => {}); return [i.getAttribute('src'), i.naturalWidth > 0, i.alt.length > 10]; })));
  assert.equal(pics.length, 13);
  assert.deepEqual(pics.filter(([, ok, alt]) => !ok || !alt), []);
  const row = page.locator('#sample-link .guide-fields > div', { hasText: 'Words in the comment' });
  await row.getByRole('button').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'demo');
  await ctx.close();
});

test('Reading: the contents list marks the part being read, also after a jump', async () => {
  const { ctx, page } = await open('/marketing/privacy.html');
  const id = await page.evaluate(() => { const a = [...document.querySelectorAll('.docs-toc a')][4]; const el = document.getElementById(a.hash.slice(1)); scrollTo({ top: el.getBoundingClientRect().top + scrollY - 120, behavior: 'instant' }); return a.hash; });
  await page.waitForFunction((h) => document.querySelector('.docs-toc a[aria-current]')?.hash === h, id);
  assert.equal(await page.locator('.docs-toc a[aria-current]').count(), 1);
  await ctx.close();
});

test('Signup: the side shows the typed business name, as text', async () => {
  const { ctx, page } = await open('/marketing/signup.html');
  await page.fill('#businessName', '<b>Meena</b>');
  assert.equal(await page.textContent('#su-name'), '<b>Meena</b>');
  assert.match(await page.textContent('#su-hello'), /<b>Meena<\/b>/);
  await page.fill('#businessName', '');
  assert.equal(await page.textContent('#su-name'), 'Your business');
  await ctx.close();
});

test('Signup: the bill beside the plans adds up, and plans can be picked from the keyboard', async () => {
  const { ctx, page, errors } = await toPlans();
  const plans = await page.evaluate(() => WasiPlans.plans.map((p) => ({ id: p.id, total: `₹${WasiPlans.total(p).toLocaleString('en-IN')}` })));
  await page.locator('.plan-option').first().focus();
  for (let i = 0; i < plans.length; i++) {
    if (i) await page.keyboard.press('ArrowDown');
    else await page.keyboard.press('Enter');
    await page.waitForFunction((id) => document.getElementById('su-plan').textContent === id, plans[i].id);
    assert.equal(await page.textContent('#su-sums .sum dd'), plans[i].total);
    assert.equal(await page.locator('.plan-option[aria-checked="true"]').getAttribute('data-plan'), plans[i].id);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Signup: connect and done steps fit a small phone, and the side follows the step', async () => {
  const { ctx, page } = await toPlans({ width: 320, height: 700 });
  assert.ok(await overflow(page) <= 0, 'plans');
  await page.evaluate(() => document.getElementById('step2-next-btn').click());
  await page.locator('#fb-connect-btn').waitFor();
  assert.ok(await overflow(page) <= 0, 'connect');
  assert.match(await page.textContent('#su-title'), /Meta’s own login/);
  await page.click('#step3-skip-link');
  await page.locator('#done-summary .row').first().waitFor();
  assert.ok(await overflow(page) <= 0, 'done');
  await ctx.close();
});

test('Motion: with reduced motion nothing animates on the inner pages', async () => {
  for (const url of ['/developers', '/blog', POST, '/marketing/signup.html']) {
    const { ctx, page } = await open(url, { reducedMotion: 'reduce' });
    assert.equal(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length), 0, url);
    await ctx.close();
  }
});

test('Access: signup plan, connect and done steps pass axe in light and dark', async () => {
  await Promise.all(['light', 'dark'].map(async (theme) => {
    const { ctx, page } = await toPlans({ theme, reducedMotion: 'reduce' });
    await page.evaluate(AXE);
    const check = async (step) => assert.deepEqual(await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
      .then((r) => r.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target}`)))), [], `${theme} ${step}`);
    await check('plan');
    await page.evaluate(() => document.getElementById('step2-next-btn').click());
    await page.locator('#fb-connect-btn').waitFor();
    await check('connect');
    await page.click('#step3-skip-link');
    await page.locator('#done-summary .row').first().waitFor();
    await check('done');
    await ctx.close();
  }));
});
