// Blog posts (build-docs/features/blog-site.md, blog-drafting.md): parse,
// check and render. Pure functions, shared by the build script
// (server/scripts/blog/build.js), the /blog routes and the tests.
// A post file is JSON front matter between two `---` lines, then Markdown.
const fs = require('fs');
const path = require('path');

const SITE = 'https://wasi.sirahagents.com';
const REPO_ROOT = path.join(__dirname, '..', '..', '..');
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CLUSTERS = {
  basics: 'WhatsApp API basics',
  pricing: 'Pricing',
  templates: 'Templates',
  campaigns: 'Campaigns',
  automation: 'Automation',
  industry: 'Industry playbooks',
  integrations: 'Integrations',
  compliance: 'Compliance',
  instagram: 'Instagram',
  comparisons: 'Comparisons',
};
// Filler a top blog never uses (build-docs/blog/style-guide.md).
const BANNED_PHRASES = [
  "in today's fast-paced", 'in today’s fast-paced', 'in the digital age', 'game-changer', 'game changer',
  'unlock the power', 'look no further', 'delve into', 'revolutionize', 'in conclusion,',
  'it is important to note', 'without further ado', 'elevate your',
];
const MIN_WORDS = 700;
const DUPLICATE_LIMIT = 0.25;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const slugify = (s) => String(s).toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const todayIST = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const plainText = (md) => md.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`|[\]()-]/g, ' ');
const wordCount = (md) => plainText(md).split(/\s+/).filter(Boolean).length;

function parsePost(text) {
  const m = String(text).replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) throw new Error('missing front matter (JSON between two --- lines)');
  let meta;
  try { meta = JSON.parse(m[1]); } catch (e) { throw new Error(`front matter is not valid JSON: ${e.message}`); }
  return { meta, body: m[2].trim() };
}

// Only http(s), mailto, site-relative and in-page links survive; raw HTML is
// shown as text, never run (a model draft could contain a <script>).
function safeHref(href) {
  const h = String(href || '').trim();
  return /^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(h) ? h : null;
}

function markdown() {
  // Loaded here, not at the top: marked is a devDependency used only by the build
  // script. Production installs with --omit=dev and the server must still start.
  const { Marked } = require('marked');
  const md = new Marked({ gfm: true });
  md.use({
    renderer: {
      html({ text }) { return esc(text); },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        return `<h${depth} id="${slugify(inner)}">${inner}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const safe = safeHref(href);
        if (!safe) return inner;
        const external = /^https?:\/\//i.test(safe) && !safe.startsWith(SITE);
        return `<a href="${esc(safe)}"${title ? ` title="${esc(title)}"` : ''}${external ? ' rel="noopener" target="_blank"' : ''}>${inner}</a>`;
      },
      code({ text }) {
        return `<pre tabindex="0"><code>${esc(text)}</code></pre>\n`;
      },
      // A reader's checklist ("- [ ]") is not a form: draw a box, not an unlabelled input.
      checkbox({ checked }) { return `<span class="task-box" aria-hidden="true">${checked ? '&#9745;' : '&#9744;'}</span> `; },
      image({ href, title, text }) {
        const safe = safeHref(href);
        return safe ? `<img src="${esc(safe)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy" />` : '';
      },
    },
  });
  return md;
}

// A wide table scrolls inside a labelled, keyboard-focusable region (WCAG).
const wrapTables = (html) => html.replace(/<table>/g, '<div class="table-wrap" role="region" aria-label="Table" tabindex="0"><table>').replace(/<\/table>/g, '</table></div>');

function headings(body) {
  return [...body.matchAll(/^##\s+(.+)$/gm)].map((m) => {
    const text = m[1].replace(/[*_`]/g, '').trim();
    return { text, id: slugify(markdown().parseInline(m[1])) };
  });
}

function shingles(md, n = 5) {
  const words = plainText(md).toLowerCase().split(/\s+/).filter(Boolean);
  const set = new Set();
  for (let i = 0; i + n <= words.length; i++) set.add(words.slice(i, i + n).join(' '));
  return set;
}
function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const s of a) if (b.has(s)) both++;
  return both / (a.size + b.size - both);
}

// Issues for one post on its own. Empty array = fine.
function checkPost(meta, body) {
  const issues = [];
  const need = (k) => { if (meta[k] === undefined || meta[k] === null || meta[k] === '') issues.push(`missing ${k}`); };
  ['title', 'description', 'slug', 'cluster', 'primary_keyword', 'author', 'publish_date', 'status'].forEach(need);
  if (meta.title && meta.title.length > 70) issues.push('title over 70 characters');
  if (meta.description && (meta.description.length < 50 || meta.description.length > 160)) issues.push('description must be 50-160 characters');
  if (meta.slug && !SLUG_RE.test(meta.slug)) issues.push('slug must be lowercase letters, digits and hyphens');
  if (meta.cluster && !CLUSTERS[meta.cluster]) issues.push(`unknown cluster ${meta.cluster}`);
  if (meta.publish_date && !DATE_RE.test(meta.publish_date)) issues.push('publish_date must be YYYY-MM-DD');
  if (meta.updated_on && !DATE_RE.test(meta.updated_on)) issues.push('updated_on must be YYYY-MM-DD');
  if (meta.status && !['draft', 'ready'].includes(meta.status)) issues.push('status must be draft or ready');
  if (!Array.isArray(meta.sources) || !meta.sources.length) issues.push('needs at least one source');
  else meta.sources.forEach((s, i) => { if (!s || !s.title || !/^https:\/\//.test(s.url || '')) issues.push(`source ${i + 1} needs a title and an https url`); });
  if (!Array.isArray(meta.claims_to_check)) issues.push('claims_to_check must be a list (empty when checked)');
  if (meta.faq !== undefined && (!Array.isArray(meta.faq) || meta.faq.some((f) => !f || !f.q || !f.a))) issues.push('faq items need q and a');
  if (meta.redirect_from !== undefined && (!Array.isArray(meta.redirect_from) || meta.redirect_from.some((s) => !SLUG_RE.test(s)))) issues.push('redirect_from must be a list of slugs');
  if (/^#\s/m.test(body)) issues.push('no # heading in the body (the title is the only h1)');
  if (headings(body).length < 3) issues.push('needs at least 3 ## sections');
  const lower = body.toLowerCase();
  for (const p of BANNED_PHRASES) if (lower.includes(p)) issues.push(`banned phrase: "${p}"`);
  if (meta.status === 'ready') {
    if (!meta.reviewed_by) issues.push('ready post needs reviewed_by');
    if (!meta.reviewed_on || !DATE_RE.test(meta.reviewed_on)) issues.push('ready post needs reviewed_on (YYYY-MM-DD)');
    if (Array.isArray(meta.claims_to_check) && meta.claims_to_check.length) issues.push('ready post still has claims_to_check');
    if (wordCount(body) < MIN_WORDS) issues.push(`under ${MIN_WORDS} words`);
  }
  return issues;
}

// Issues across all posts: unique slug/keyword, near-duplicates, internal links.
function checkAll(posts, { extraPaths = [] } = {}) {
  const issues = [];
  const seen = { slug: new Map(), primary_keyword: new Map() };
  for (const p of posts) {
    for (const k of ['slug', 'primary_keyword']) {
      const v = String(p.meta[k] || '').toLowerCase();
      if (!v) continue;
      if (seen[k].has(v)) issues.push(`${p.file}: duplicate ${k} "${v}" (also ${seen[k].get(v)})`);
      else seen[k].set(v, p.file);
    }
  }
  const sh = posts.map((p) => shingles(p.body));
  for (let i = 0; i < posts.length; i++) {
    for (let j = i + 1; j < posts.length; j++) {
      const o = overlap(sh[i], sh[j]);
      if (o >= DUPLICATE_LIMIT) issues.push(`${posts[i].file}: too similar to ${posts[j].file} (${o.toFixed(2)})`);
    }
  }
  const ready = new Set(posts.filter((p) => p.meta.status === 'ready').map((p) => `/blog/${p.meta.slug}`));
  const known = new Set([...ready, ...extraPaths]);
  for (const p of posts.filter((x) => x.meta.status === 'ready')) {
    for (const m of p.body.matchAll(/\]\((\/(?:blog|whatsapp-templates)[^)#\s]*)/g)) {
      const target = m[1].replace(/\/$/, '');
      if (target !== '/blog' && target !== '/whatsapp-templates' && !known.has(target)) issues.push(`${p.file}: broken internal link ${m[1]}`);
    }
  }
  return issues;
}

// ---- page shell --------------------------------------------------------------
let themeScriptCache;
function themeScript() {
  if (!themeScriptCache) {
    const html = fs.readFileSync(path.join(REPO_ROOT, 'marketing', 'index.html'), 'utf8');
    themeScriptCache = html.match(/<script>\s*\/\* Theme:[\s\S]*?<\/script>/)[0];
  }
  return themeScriptCache;
}

const LOGO = '<svg viewBox="0 0 40 28" fill="none" aria-hidden="true"><path d="M3 5c0-2 1.4-3.5 3.5-3.5C14 1.5 19 8 19 15c0 6-3 11-8 11C6 26 3 19 3 5z" fill="#4AC959"/><path d="M37 5c0-2-1.4-3.5-3.5-3.5C26 1.5 21 8 21 15c0 6 3 11 8 11 5 0 8-7 8-21z" fill="#2E9E3B"/></svg>';
const CSS_VERSION = '20261216b';

function head({ title, description, canonical, ogType = 'website', jsonLd, noindex = false }) {
  return `<!DOCTYPE html>
<html lang="en-IN">
<head>
  <meta charset="UTF-8" />
  <link rel="icon" type="image/svg+xml" href="/img/wasi-mark.svg" />
  <link rel="icon" type="image/png" sizes="32x32" href="/img/favicon-32.png" />
  <link rel="apple-touch-icon" href="/img/apple-touch-icon.png" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  ${noindex ? '<meta name="robots" content="noindex, follow" />' : ''}
  <link rel="canonical" href="${esc(canonical)}" />
  <link rel="alternate" type="application/rss+xml" title="Wasi blog" href="${SITE}/blog/rss.xml" />
  <meta property="og:type" content="${ogType}" />
  <meta property="og:site_name" content="Wasi" />
  <meta property="og:url" content="${esc(canonical)}" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:image" content="${SITE}/img/og-wasi.png" />
  <meta name="twitter:card" content="summary_large_image" />
  ${themeScript()}
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Instrument+Serif:ital@0;1&display=swap" />
  <link rel="stylesheet" href="/breakpoints.css" />
  <link rel="stylesheet" href="/marketing/marketing.css?v=${CSS_VERSION}" />
  <link rel="stylesheet" href="/design-system.css" />
  ${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
</head>`;
}

function header(mainId) {
  return `<body>
  <a class="skip-link" href="#${mainId}">Skip to main content</a>
  <header class="site-nav">
    <div class="container">
      <a href="/" class="nav-logo" aria-label="Wasi home">${LOGO}<span>Wasi</span></a>
      <nav class="nav-links" id="nav-links" aria-label="Primary">
        <a href="/#features">Features</a>
        <a href="/#pricing">Pricing</a>
        <a href="/blog" aria-current="page">Blog</a>
        <a href="/developers">API docs</a>
        <a href="/app" class="nav-login-mobile">Log in</a>
      </nav>
      <div class="nav-actions">
        <button type="button" class="theme-icon-btn" id="theme-toggle-btn" data-theme-toggle aria-label="Theme: Light. Switch theme" title="Theme: Light">
          <svg class="ti ti-light" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
          <svg class="ti ti-dark" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
          <svg class="ti ti-system" viewBox="0 0 24 24" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
        </button>
        <a href="/app" class="btn btn-secondary">Log in</a>
        <a href="/marketing/signup.html" class="btn btn-primary">Get started</a>
      </div>
      <button class="nav-toggle" id="nav-toggle" aria-label="Toggle menu" aria-expanded="false" aria-controls="nav-links"><span></span></button>
    </div>
  </header>`;
}

const FOOTER = `
  <footer class="site-footer">
    <div class="container">
      <div class="footer-grid">
        <div class="footer-col footer-brand">
          <a href="/" class="nav-logo" aria-label="Wasi home">${LOGO}<span>Wasi</span></a>
          <p>WhatsApp CRM and automation for businesses that talk to customers on WhatsApp.</p>
        </div>
        <div class="footer-col">
          <h2 class="footer-heading">Product</h2>
          <ul>
            <li><a href="/#features">Features</a></li>
            <li><a href="/#pricing">Pricing</a></li>
            <li><a href="/whatsapp-templates">Template library</a></li>
            <li><a href="/developers">API docs</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h2 class="footer-heading">Learn</h2>
          <ul>
            <li><a href="/blog">Blog</a></li>
            <li><a href="mailto:support@sirahdigital.in">Contact support</a></li>
            <li><a href="/app">Log in</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h2 class="footer-heading">Legal</h2>
          <ul>
            <li><a href="/marketing/privacy.html">Privacy Policy</a></li>
            <li><a href="/marketing/terms.html">Terms of Service</a></li>
          </ul>
        </div>
      </div>
      <div class="footer-bottom">
        <span>© 2026 Wasi. All rights reserved.</span>
        <span>Built on the official Meta WhatsApp Cloud API.</span>
      </div>
    </div>
  </footer>
  <script src="/marketing/marketing.js" defer></script>`;

function ctaBand() {
  return `<section class="cta-band blog-cta" aria-labelledby="cta-title">
          <h2 id="cta-title">Put this into practice on WhatsApp</h2>
          <p>Wasi gives your team a shared WhatsApp inbox, campaigns, templates and chatbot flows on Meta's official API.</p>
          <div class="hero-cta-row"><a href="/marketing/signup.html?utm_source=blog" class="btn btn-primary">Get started</a></div>
        </section>`;
}

const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const readMinutes = (body) => Math.max(1, Math.round(wordCount(body) / 220));

function card(e) {
  return `<article class="blog-card">
            <p class="blog-card-cluster">${esc(CLUSTERS[e.cluster] || e.cluster)}</p>
            <h2 class="blog-card-title"><a href="/blog/${esc(e.slug)}">${esc(e.title)}</a></h2>
            <p class="blog-card-desc">${esc(e.description)}</p>
            <p class="blog-card-meta"><time datetime="${esc(e.updated_on || e.publish_date)}">${fmtDate(e.updated_on || e.publish_date)}</time> · ${e.read_minutes} min read</p>
          </article>`;
}

// Full post page. Related posts are filled in at request time (only released
// posts may be linked), at the <!--RELATED--> marker.
function renderPost(meta, body) {
  const url = `${SITE}/blog/${meta.slug}`;
  const updated = meta.updated_on || meta.publish_date;
  const toc = headings(body);
  const faq = Array.isArray(meta.faq) ? meta.faq : [];
  const md = markdown();
  const graph = [
    {
      '@type': 'BlogPosting',
      headline: meta.title,
      description: meta.description,
      mainEntityOfPage: url,
      url,
      datePublished: meta.publish_date,
      dateModified: updated,
      inLanguage: 'en-IN',
      keywords: meta.primary_keyword,
      articleSection: CLUSTERS[meta.cluster],
      wordCount: wordCount(body),
      image: `${SITE}/img/og-wasi.png`,
      author: { '@type': 'Organization', name: meta.author, url: SITE },
      publisher: { '@type': 'Organization', name: 'Wasi', url: SITE, logo: { '@type': 'ImageObject', url: `${SITE}/img/apple-touch-icon.png` } },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Blog', item: `${SITE}/blog` },
        { '@type': 'ListItem', position: 2, name: CLUSTERS[meta.cluster], item: `${SITE}/blog/category/${meta.cluster}` },
        { '@type': 'ListItem', position: 3, name: meta.title, item: url },
      ],
    },
  ];
  if (faq.length) {
    graph.push({ '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
  }
  const tocItems = [...toc, ...(faq.length ? [{ id: 'faq', text: 'Frequently asked questions' }] : []), { id: 'sources', text: 'Sources' }];
  return `${head({ title: `${meta.title} | Wasi`, description: meta.description, canonical: url, ogType: 'article', jsonLd: { '@context': 'https://schema.org', '@graph': graph } })}
${header('post-main')}
  <div class="section-tight">
    <div class="container blog-post-wrap">
      <nav class="blog-breadcrumb" aria-label="Breadcrumb">
        <ol><li><a href="/blog">Blog</a></li><li><a href="/blog/category/${esc(meta.cluster)}">${esc(CLUSTERS[meta.cluster])}</a></li></ol>
      </nav>
      <header class="blog-post-head">
        <h1>${esc(meta.title)}</h1>
        <p class="blog-post-lede">${esc(meta.description)}</p>
        <p class="blog-post-meta">By ${esc(meta.author)} · Updated <time datetime="${esc(updated)}">${fmtDate(updated)}</time> · ${readMinutes(body)} min read</p>
      </header>
      <div class="docs-layout blog-layout">
        <nav class="docs-toc" aria-label="On this page">
          <p class="docs-toc-title">On this page</p>
          <ul>${tocItems.map((h) => `<li><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`).join('')}</ul>
        </nav>
        <main class="blog-article" id="post-main" tabindex="-1">
          <article class="post-body">
${wrapTables(md.parse(body))}
          </article>
          ${faq.length ? `<section class="post-body blog-faq" aria-labelledby="faq">
            <h2 id="faq">Frequently asked questions</h2>
            ${faq.map((f) => `<details class="faq-item"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('\n            ')}
          </section>` : ''}
          <section class="post-body blog-sources" aria-labelledby="sources">
            <h2 id="sources">Sources</h2>
            <ul>${meta.sources.map((s) => `<li><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.title)}</a></li>`).join('')}</ul>
            <p class="blog-checked">Facts checked on ${fmtDate(meta.reviewed_on || updated)}. WhatsApp rules and prices change; tell us at <a href="mailto:support@sirahdigital.in">support@sirahdigital.in</a> if something here is out of date.</p>
          </section>
          ${ctaBand()}
          <!--RELATED-->
        </main>
      </div>
    </div>
  </div>
${FOOTER}
  <script>
    (function () {
      if (!('IntersectionObserver' in window)) return;
      var links = {};
      document.querySelectorAll('.docs-toc a[href^="#"]').forEach(function (a) { links[a.getAttribute('href').slice(1)] = a; });
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting || !links[e.target.id]) return;
          Object.keys(links).forEach(function (k) { links[k].removeAttribute('aria-current'); });
          links[e.target.id].setAttribute('aria-current', 'true');
        });
      }, { rootMargin: '-10% 0px -80% 0px' });
      document.querySelectorAll('.blog-article h2[id]').forEach(function (h) { observer.observe(h); });
    })();
  </script>
</body>
</html>
`;
}

function renderRelated(entries) {
  if (!entries.length) return '';
  return `<section class="blog-related" aria-labelledby="related-title">
            <h2 id="related-title">Keep reading</h2>
            <div class="blog-grid">${entries.map(card).join('')}</div>
          </section>`;
}

function renderIndex({ entries, page, pages, cluster, clusters = Object.keys(CLUSTERS) }) {
  const base = cluster ? `/blog/category/${cluster}` : '/blog';
  const canonical = SITE + (page > 1 ? `${base}/page/${page}` : base);
  const title = cluster ? `${CLUSTERS[cluster]} - WhatsApp guides | Wasi blog` : 'Wasi blog - WhatsApp Business guides for Indian businesses';
  const description = cluster
    ? `Guides on ${CLUSTERS[cluster].toLowerCase()} for businesses using WhatsApp in India, from the Wasi team.`
    : 'Practical guides on the WhatsApp Business API, templates, campaigns, chatbots and pricing for Indian businesses, from the Wasi team.';
  const link = (n) => (n > 1 ? `${base}/page/${n}` : base);
  return `${head({ title, description, canonical, jsonLd: { '@context': 'https://schema.org', '@type': 'Blog', name: 'Wasi blog', url: `${SITE}/blog`, publisher: { '@type': 'Organization', name: 'Wasi', url: SITE } } })}
${header('blog-main')}
  <main id="blog-main" tabindex="-1">
    <section class="section-tight">
      <div class="container">
        <header class="blog-index-head">
          <p class="hero-kicker">Wasi blog</p>
          <h1>${cluster ? esc(CLUSTERS[cluster]) : 'WhatsApp Business, explained for <span class="accent">Indian businesses</span>'}</h1>
          <p class="blog-post-lede">${esc(description)}</p>
        </header>
        <nav class="blog-clusters" aria-label="Topics">
          <a href="/blog"${cluster ? '' : ' aria-current="page"'}>All</a>
          ${Object.entries(CLUSTERS).filter(([k]) => clusters.includes(k)).map(([k, v]) => `<a href="/blog/category/${k}"${cluster === k ? ' aria-current="page"' : ''}>${esc(v)}</a>`).join('\n          ')}
        </nav>
        ${entries.length ? `<div class="blog-grid">${entries.map(card).join('')}</div>` : '<p class="blog-empty">No posts here yet. New guides are published every day.</p>'}
        ${pages > 1 ? `<nav class="blog-pager" aria-label="Pages">
          ${page > 1 ? `<a href="${link(page - 1)}" rel="prev">Newer posts</a>` : '<span></span>'}
          <span>Page ${page} of ${pages}</span>
          ${page < pages ? `<a href="${link(page + 1)}" rel="next">Older posts</a>` : '<span></span>'}
        </nav>` : ''}
      </div>
    </section>
  </main>
${FOOTER}
</body>
</html>
`;
}

module.exports = {
  SITE, CLUSTERS, BANNED_PHRASES, MIN_WORDS, DUPLICATE_LIMIT, SLUG_RE,
  esc, slugify, todayIST, wordCount, readMinutes, parsePost, checkPost, checkAll,
  shingles, overlap, headings, markdown, head, header, FOOTER, ctaBand,
  renderPost, renderRelated, renderIndex, card, fmtDate, wrapTables,
};
