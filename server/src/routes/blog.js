// Public blog and template pages (build-docs/features/blog-site.md). Serves
// what server/scripts/blog/build.js wrote to blog/dist. A post goes live on
// its publish_date (India time), so a week of posts can be deployed at once
// and released day by day. blog/dist sits outside marketing/, so the
// /marketing static mount can never serve a post before its date.
const fs = require('fs');
const path = require('path');
const express = require('express');
const { SITE, CLUSTERS, SLUG_RE, todayIST, esc, renderIndex, renderRelated } = require('../utils/blogPost');

const PER_PAGE = 20;
const CACHE = 'public, max-age=300';

function createBlog({ distDir: dir, staticSitemapFile, now = () => new Date() }) {
  const distDir = path.resolve(dir); // res.sendFile needs an absolute path
  let manifest;
  function load() {
    if (manifest === undefined) {
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8'));
      } catch (err) {
        console.error('[blog] manifest unreadable:', err.message);
        manifest = null;
      }
    }
    return manifest;
  }
  const released = () => {
    const today = todayIST(now());
    return (load()?.posts || []).filter((p) => p.publish_date <= today);
  };
  const unavailable = (res) => res.status(503).type('text/plain').send('The blog is temporarily unavailable.');

  const router = express.Router();

  function sendIndex(req, res, cluster) {
    if (!load()) return unavailable(res);
    if (cluster && !CLUSTERS[cluster]) return res.status(404).type('text/plain').send('Not found');
    const live = released();
    const all = live.filter((p) => !cluster || p.cluster === cluster);
    // A topic with no released posts is a thin page: 404 until its first post is out.
    if (cluster && !all.length) return res.status(404).type('text/plain').send('Not found');
    const pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
    const page = req.params.n === undefined ? 1 : Number(req.params.n);
    if (!Number.isInteger(page) || page < 1 || page > pages || req.params.n === '1') return res.status(404).type('text/plain').send('Not found');
    res.set('Cache-Control', CACHE).type('html').send(renderIndex({ entries: all.slice((page - 1) * PER_PAGE, page * PER_PAGE), page, pages, cluster, clusters: [...new Set(live.map((p) => p.cluster))] }));
  }

  router.get('/blog', (req, res) => sendIndex(req, res));
  router.get('/blog/page/:n', (req, res) => sendIndex(req, res));
  router.get('/blog/category/:cluster', (req, res) => sendIndex(req, res, req.params.cluster));
  router.get('/blog/category/:cluster/page/:n', (req, res) => sendIndex(req, res, req.params.cluster));

  router.get('/blog/rss.xml', (req, res) => {
    if (!load()) return unavailable(res);
    const items = released().slice(0, 50).map((p) => `<item><title>${esc(p.title)}</title><link>${SITE}/blog/${p.slug}</link><guid>${SITE}/blog/${p.slug}</guid><pubDate>${new Date(`${p.publish_date}T03:30:00Z`).toUTCString()}</pubDate><description>${esc(p.description)}</description></item>`).join('');
    res.set('Cache-Control', CACHE).type('application/rss+xml').send(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Wasi blog</title><link>${SITE}/blog</link><description>WhatsApp Business guides for Indian businesses</description>${items}</channel></rss>`);
  });

  router.get('/blog/:slug', (req, res) => {
    if (!load()) return unavailable(res);
    const slug = req.params.slug;
    if (!SLUG_RE.test(slug)) return res.status(404).type('text/plain').send('Not found');
    const live = released();
    const post = live.find((p) => p.slug === slug);
    if (!post) {
      const moved = live.find((p) => p.redirect_from.includes(slug));
      if (moved) return res.redirect(301, `/blog/${moved.slug}`);
      return res.status(404).type('text/plain').send('Not found');
    }
    let html;
    try { html = fs.readFileSync(path.join(distDir, 'posts', `${slug}.html`), 'utf8'); } catch { return res.status(404).type('text/plain').send('Not found'); }
    const others = live.filter((p) => p.slug !== slug);
    const related = [...others.filter((p) => p.cluster === post.cluster), ...others.filter((p) => p.cluster !== post.cluster)].slice(0, 3);
    res.set('Cache-Control', CACHE).type('html').send(html.replace('<!--RELATED-->', renderRelated(related)));
  });

  router.get(['/whatsapp-templates', '/whatsapp-templates/:industry/:useCase'], (req, res) => {
    if (!load()) return unavailable(res);
    const p = req.path.replace(/\/$/, '');
    if (!load().templates.includes(p)) return res.status(404).type('text/plain').send('Not found');
    const file = path.join(distDir, 'templates', `${p.replace('/whatsapp-templates', '') || '/index'}.html`);
    res.set('Cache-Control', CACHE).sendFile(file);
  });

  // The static sitemap (marketing/seo/sitemap.xml) plus every released post,
  // the blog index, topic pages that have posts, and the template pages.
  function sitemap(req, res) {
    const base = fs.readFileSync(staticSitemapFile, 'utf8');
    const m = load();
    const live = released();
    const url = (loc, lastmod, freq, prio) => `  <url><loc>${SITE}${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>${freq}</changefreq><priority>${prio}</priority></url>`;
    const extra = m ? [
      url('/blog', live[0]?.publish_date, 'daily', '0.8'),
      ...[...new Set(live.map((p) => p.cluster))].map((c) => url(`/blog/category/${c}`, null, 'weekly', '0.5')),
      ...live.map((p) => url(`/blog/${p.slug}`, p.updated_on, 'monthly', '0.7')),
      ...m.templates.map((t) => url(t, null, 'monthly', t === '/whatsapp-templates' ? '0.7' : '0.5')),
    ] : [];
    res.type('application/xml').send(base.replace('</urlset>', `${extra.join('\n')}\n</urlset>`));
  }

  return { router, sitemap, reload: () => { manifest = undefined; } };
}

module.exports = { createBlog };
