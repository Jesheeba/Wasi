// SEO + AEO (build-docs/features/seo-aeo.md). Test names carry the acceptance
// criterion. No database: static files and the page heads.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createApp } = require('../src/app');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SITE = 'https://wasi.sirahagents.com';
const unescape = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();

let server, base;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => { if (server) await new Promise((r) => server.close(r)); });

test('AC1: robots.txt is served, allows the site, points at the sitemap, keeps app/api out', async () => {
  const res = await fetch(base + '/robots.txt');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/plain/);
  const body = await res.text();
  assert.match(body, /^User-agent: \*$/m);
  assert.match(body, /^Allow: \/$/m);
  assert.match(body, /^Disallow: \/api\/$/m);
  assert.match(body, /^Disallow: \/admin\/$/m);
  assert.match(body, new RegExp(`^Sitemap: ${SITE}/sitemap.xml$`, 'm'));
  assert.doesNotMatch(body, /^Disallow: \/$/m, 'must never block the whole site');
});

test('AC2: sitemap.xml lists the public pages, each of which is served (200)', async () => {
  const res = await fetch(base + '/sitemap.xml');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /xml/);
  const locs = [...(await res.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.includes(`${SITE}/`) && locs.includes(`${SITE}/developers`));
  for (const loc of locs) {
    assert.ok(loc.startsWith(SITE), loc);
    const r = await fetch(base + loc.slice(SITE.length));
    assert.equal(r.status, 200, loc);
  }
});

test('AC3: llms.txt is served and states the product, pricing and the WebAssembly disambiguation', async () => {
  const res = await fetch(base + '/llms.txt');
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /^# Wasi$/m);
  assert.match(body, /WhatsApp CRM/);
  assert.match(body, /Rs 2,999/);
  assert.match(body, /WebAssembly/);
});

test('AC4: IndexNow key file is served and matches its file name', async () => {
  const key = read('marketing/seo/indexnow-key.txt').trim();
  assert.match(key, /^[a-f0-9]{32}$/);
  const res = await fetch(`${base}/${key}.txt`);
  assert.equal(res.status, 200);
  assert.equal((await res.text()).trim(), key);
});

test('AC4b: Google Search Console ownership files are served with the exact text Google checks; others 404', async () => {
  for (const name of ['googleaf8086af7d959fad', 'google8e3af917605c766e']) {
    const res = await fetch(`${base}/${name}.html`);
    assert.equal(res.status, 200, name);
    assert.equal(await res.text(), `google-site-verification: ${name}.html`);
  }
  assert.equal((await fetch(`${base}/google0000000000000000.html`)).status, 404);
});

test('AC5: landing page has canonical, Open Graph, Twitter card and a served OG image', async () => {
  const html = read('marketing/index.html');
  assert.match(html, new RegExp(`<link rel="canonical" href="${SITE}/" />`));
  for (const p of ['og:title', 'og:description', 'og:image', 'og:url']) assert.match(html, new RegExp(`property="${p}"`), p);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  const img = await fetch(base + '/img/og-wasi.png');
  assert.equal(img.status, 200);
  assert.match(img.headers.get('content-type'), /image\/png/);
});

test('AC6: JSON-LD parses, has Organization/WebSite/SoftwareApplication/FAQPage, prices match plans.js', () => {
  const html = read('marketing/index.html');
  const m = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(m, 'structured data block present');
  const graph = JSON.parse(m[1])['@graph'];
  const byType = Object.fromEntries(graph.map((n) => [n['@type'], n]));
  for (const t of ['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage']) assert.ok(byType[t], t);
  const plans = read('marketing/plans.js');
  const realPrices = [...plans.matchAll(/id: '([^']+)',[^}]*?price: (\d+)/g)].map((x) => `${x[1]}:${x[2]}`).sort();
  const ldPrices = byType.SoftwareApplication.offers.map((o) => `${o.name}:${o.price}`).sort();
  assert.deepEqual(ldPrices, realPrices);
});

test('AC7: FAQPage structured data matches the visible FAQ word for word', () => {
  const html = read('marketing/index.html');
  const visible = [...html.matchAll(/<summary>(.*?)<span class="chev">[\s\S]*?<\/summary>\s*<p>([\s\S]*?)<\/p>/g)]
    .map((x) => [unescape(x[1]), unescape(x[2])]);
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/)[1])['@graph'];
  const faq = graph.find((n) => n['@type'] === 'FAQPage').mainEntity.map((q) => [q.name, q.acceptedAnswer.text]);
  assert.ok(visible.length >= 5);
  assert.deepEqual(faq, visible);
});

test('AC8: public pages carry a canonical URL; private pages, the app and admin are noindex', () => {
  for (const f of ['marketing/index.html', 'marketing/developers.html', 'marketing/signup.html', 'marketing/privacy.html', 'marketing/terms.html', 'marketing/delete-account.html', 'marketing/book-demo.html', 'marketing/instagram-guide.html']) {
    const html = read(f);
    assert.match(html, new RegExp(`<link rel="canonical" href="${SITE}/`), f);
    assert.doesNotMatch(html, /name="robots" content="noindex/, f);
  }
  for (const f of ['index.html', 'admin/index.html', 'marketing/reset-password.html', 'marketing/verify-email.html', 'marketing/accept-team-invite.html', 'marketing/partner-action.html', 'marketing/landing.html']) {
    assert.match(read(f), /<meta name="robots" content="noindex/, f);
  }
});
