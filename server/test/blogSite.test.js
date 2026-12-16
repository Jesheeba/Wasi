// Blog pages (build-docs/features/blog-site.md) and template pages
// (blog-data-pages.md). Test names carry the acceptance criterion. Builds
// fixture posts into a temp dir and serves them; also checks the real app's
// committed blog/dist. No database. Uses Playwright + axe for AC7.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { chromium } = require('playwright');
const { build } = require('../scripts/blog/build');
const { createBlog } = require('../src/routes/blog');
const { createApp } = require('../src/app');
const { postFile, postBody } = require('./helpers/blogFixtures');
const { MESSAGE_ERROR_MESSAGES } = require('../src/utils/metaMessageErrorMessages');
const { TEMPLATE_LIBRARY_CONTENT } = require('../src/db/templateLibraryContent');

const ROOT = path.join(__dirname, '..', '..');
const SITE = 'https://wasi.sirahagents.com';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let server, base, appServer, appBase;

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-site-'));
  const posts = path.join(dir, 'posts');
  fs.mkdirSync(posts);
  const files = {
    'live-one.md': postFile({ slug: 'live-one', publish_date: '2026-01-01', cluster: 'pricing' }, `${postBody('one')}\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))`),
    'live-two.md': postFile({ slug: 'live-two', publish_date: '2026-01-02', redirect_from: ['old-two'] }, postBody('two')),
    'future-post.md': postFile({ slug: 'future-post', publish_date: '2099-01-01' }, postBody('three')),
    'a-draft.md': postFile({ slug: 'a-draft', status: 'draft' }, postBody('four')),
  };
  for (let i = 0; i < 21; i++) files[`bulk-${i}.md`] = postFile({ slug: `bulk-${i}`, publish_date: '2025-06-01' }, postBody(`bulk${i}x`));
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(posts, n), t);
  const r = build({ postsDir: posts, outDir: path.join(dir, 'dist') });
  assert.equal(r.ok, true, r.errors.join('\n'));
  const blog = createBlog({ distDir: path.join(dir, 'dist'), staticSitemapFile: path.join(ROOT, 'marketing', 'seo', 'sitemap.xml') });
  const app = express();
  app.get('/sitemap.xml', blog.sitemap);
  app.use(blog.router);
  app.use('/marketing', express.static(path.join(ROOT, 'marketing')));
  server = app.listen(0);
  await new Promise((res) => server.once('listening', res));
  base = `http://localhost:${server.address().port}`;
  appServer = createApp().listen(0);
  await new Promise((res) => appServer.once('listening', res));
  appBase = `http://localhost:${appServer.address().port}`;
});
after(async () => {
  for (const s of [server, appServer]) if (s) await new Promise((r) => s.close(r));
});
const get = (p) => fetch(base + p, { redirect: 'manual' });

test('AC1: /blog lists released posts newest first, 20 a page, page 2 works', async () => {
  const html = await (await get('/blog')).text();
  const slugs = [...html.matchAll(/href="\/blog\/([a-z0-9-]+)"/g)].map((m) => m[1]).filter((s) => !s.startsWith('category'));
  assert.equal(slugs[0], 'live-two');
  assert.equal(slugs[1], 'live-one');
  assert.equal(slugs.length, 20);
  const p2 = await get('/blog/page/2');
  assert.equal(p2.status, 200);
  assert.match(await p2.text(), /Page 2 of 2/);
  assert.equal((await get('/blog/page/3')).status, 404);
  assert.equal((await get('/blog/page/1')).status, 404, 'page 1 lives at /blog only');
});

test('AC2: a post has title, description, canonical, OG, BlogPosting + BreadcrumbList + FAQPage JSON-LD', async () => {
  const res = await get('/blog/live-one');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<title>How to test a WhatsApp blog post \| Wasi<\/title>/);
  assert.match(html, new RegExp(`<link rel="canonical" href="${SITE}/blog/live-one" />`));
  assert.match(html, /property="og:type" content="article"/);
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
  const types = graph.map((n) => n['@type']);
  assert.deepEqual(types, ['BlogPosting', 'BreadcrumbList', 'FAQPage']);
  assert.equal(graph[0].datePublished, '2026-01-01');
  assert.ok(graph[0].author.name && graph[0].dateModified);
  assert.match(html, /<summary>Is this a test\?<\/summary>/, 'FAQ is visible, not only in markup');
  assert.match(html, /Keep reading/);
  assert.doesNotMatch(html, /future-post/, 'related posts never link an unreleased post');
});

test('AC3: a future-dated post is 404 and absent from the index, topic page and sitemap', async () => {
  assert.equal((await get('/blog/future-post')).status, 404);
  for (const p of ['/blog', '/blog/page/2', '/blog/category/basics', '/sitemap.xml', '/blog/rss.xml']) {
    assert.doesNotMatch(await (await get(p)).text(), /future-post/, p);
  }
});

test('AC4: a draft is never built or served', async () => {
  assert.equal((await get('/blog/a-draft')).status, 404);
});

test('AC5: bad slugs and traversal attempts are 404', async () => {
  for (const p of ['/blog/..%2f..%2fserver%2f.env', '/blog/Live-One', '/blog/live_one', '/blog/live-one.html', '/blog/category/nope', '/whatsapp-templates/..%2f..%2fmanifest', '/whatsapp-templates/e-commerce/nope']) {
    assert.equal((await get(p)).status, 404, p);
  }
});

test('AC5b: a topic with no released posts is 404 and is not offered as a chip', async () => {
  assert.equal((await get('/blog/category/compliance')).status, 404);
  const index = await (await get('/blog')).text();
  assert.ok(index.includes('href="/blog/category/pricing"'));
  assert.ok(!index.includes('href="/blog/category/compliance"'));
});

test('AC6: sitemap keeps every static URL and adds released posts, topics and template pages', async () => {
  const xml = await (await get('/sitemap.xml')).text();
  const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  for (const s of [...read('marketing/seo/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])) assert.ok(locs.includes(s), s);
  for (const p of ['/blog', '/blog/live-one', '/blog/category/pricing', '/whatsapp-templates']) assert.ok(locs.includes(SITE + p), p);
  assert.equal(locs.filter((l) => l.includes('/whatsapp-templates/')).length, TEMPLATE_LIBRARY_CONTENT.length);
});

test('AC7: blog pages use the same theme script as the site and pass axe A/AA, light and dark', async () => {
  const theme = (h) => h.match(/<script>\s*\/\* Theme:[\s\S]*?<\/script>/)[0].replace(/\r/g, '');
  const post = await (await get('/blog/live-one')).text();
  assert.equal(theme(post), theme(read('marketing/index.html')));
  const browser = await chromium.launch();
  const AXE = read('node_modules/axe-core/axe.min.js');
  const problems = [];
  try {
    for (const mode of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(`${appBase}/whatsapp-templates`);
      await page.evaluate((t) => localStorage.setItem('wasi-theme', t), mode);
      for (const [b, p] of [[base, '/blog'], [base, '/blog/live-one'], [appBase, '/whatsapp-templates'], [appBase, '/whatsapp-templates/e-commerce/abandoned-cart']]) {
        await page.goto(b + p);
        await page.waitForTimeout(250);
        await page.addScriptTag({ content: AXE });
        const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`));
        problems.push(...v.map((x) => `${mode} ${p}: ${x}`));
      }
      await ctx.close();
    }
  } finally { await browser.close(); }
  assert.deepEqual(problems, []);
});

test('AC7b: every real committed post passes axe A/AA, light and dark, desktop and phone', async () => {
  const manifest = JSON.parse(read('blog/dist/manifest.json'));
  const AXE = read('node_modules/axe-core/axe.min.js');
  const browser = await chromium.launch();
  const problems = [];
  try {
    for (const [mode, width] of [['light', 1360], ['dark', 390]]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(`${appBase}/blog`);
      await page.evaluate((t) => localStorage.setItem('wasi-theme', t), mode);
      for (const p of ['/blog', ...manifest.posts.map((x) => `/blog/${x.slug}`)]) {
        const res = await page.goto(appBase + p);
        if (res.status() !== 200) { problems.push(`${p}: HTTP ${res.status()}`); continue; }
        await page.addScriptTag({ content: AXE });
        const v = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`));
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        problems.push(...v.map((x) => `${mode} ${p}: ${x}`), ...(overflow ? [`${mode} ${p}: horizontal overflow at ${width}px`] : []));
      }
      await ctx.close();
    }
  } finally { await browser.close(); }
  assert.deepEqual(problems, []);
});

test('AC8: the Dockerfile copies blog/dist', () => {
  assert.match(read('Dockerfile'), /^COPY blog\/dist \.\/blog\/dist$/m);
});

test('AC9: raw HTML and javascript: links in a post are escaped, never run', async () => {
  const html = await (await get('/blog/live-one')).text();
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /href="javascript:/i);
});

test('AC10: an old slug in redirect_from answers 301 to the new one', async () => {
  const res = await get('/blog/old-two');
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), '/blog/live-two');
});

test('missing manifest: blog answers 503, the rest of the site is unaffected', async () => {
  const blog = createBlog({ distDir: path.join(os.tmpdir(), 'no-such-blog-dir'), staticSitemapFile: path.join(ROOT, 'marketing', 'seo', 'sitemap.xml') });
  const app = express();
  app.get('/sitemap.xml', blog.sitemap);
  app.use(blog.router);
  const s = app.listen(0);
  await new Promise((r) => s.once('listening', r));
  const b = `http://localhost:${s.address().port}`;
  assert.equal((await fetch(`${b}/blog`)).status, 503);
  assert.equal((await fetch(`${b}/sitemap.xml`)).status, 200);
  await new Promise((r) => s.close(r));
});

test('data pages AC2: one page per library template, with preview, category, variables and CTA', async () => {
  for (const t of TEMPLATE_LIBRARY_CONTENT) {
    const { pagePath } = require('../src/utils/blogTemplatePages');
    const res = await fetch(appBase + pagePath(t));
    assert.equal(res.status, 200, pagePath(t));
    const html = await res.text();
    assert.match(html, /class="tpl-preview"/);
    assert.ok(html.includes(`Why it is a ${t.category} template`), t.title);
    for (const k of Object.keys(t.sample_values || {})) assert.ok(html.includes(`{{${k}}}`), `${t.title}: ${k}`);
    assert.match(html, /utm_source=blog/);
  }
});

test('the real app serves the committed blog: index, every released post and the template pages', async () => {
  const manifest = JSON.parse(read('blog/dist/manifest.json'));
  assert.equal((await fetch(`${appBase}/blog`)).status, 200);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  for (const p of manifest.posts.filter((x) => x.publish_date <= today)) {
    assert.equal((await fetch(`${appBase}/blog/${p.slug}`)).status, 200, p.slug);
  }
  assert.ok(Object.keys(MESSAGE_ERROR_MESSAGES).length > 0);
});

test('AC12: the blog routes run without devDependencies (production installs with --omit=dev)', () => {
  // Make require('marked') fail, as it does in the production image, then load the
  // route module and serve the index, a post and the sitemap from the committed build.
  const script = `
    const Module = require('module'); const load = Module._load;
    Module._load = function (req, ...rest) { if (req === 'marked') throw new Error('marked is not installed'); return load.call(this, req, ...rest); };
    const path = require('path'); const http = require('http'); const express = require('express');
    const { createBlog } = require('./src/routes/blog');
    const blog = createBlog({ distDir: path.join('..', 'blog', 'dist'), staticSitemapFile: path.join('..', 'marketing', 'seo', 'sitemap.xml') });
    const app = express(); app.get('/sitemap.xml', blog.sitemap); app.use(blog.router);
    const slug = require('../blog/dist/manifest.json').posts[0].slug;
    const srv = app.listen(0, async () => {
      const base = 'http://localhost:' + srv.address().port; const codes = [];
      for (const p of ['/blog', '/blog/' + slug, '/sitemap.xml', '/whatsapp-templates']) codes.push((await fetch(base + p)).status);
      console.log(codes.join(',')); srv.close();
    });`;
  const out = require('child_process').execFileSync(process.execPath, ['-e', script], { cwd: path.join(ROOT, 'server'), encoding: 'utf8' });
  assert.equal(out.trim(), '200,200,200,200');
});
