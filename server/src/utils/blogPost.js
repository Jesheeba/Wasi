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
    const text = m[1].replace(/[*`]/g, '').trim(); // underscores belong to names such as whatsapp_business_management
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

const CSS_VERSION = '20261226a';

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
  <link rel="stylesheet" href="/marketing/site.css?v=${CSS_VERSION}" />
  <link rel="stylesheet" href="/marketing/pages.css?v=${CSS_VERSION}" />
  ${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
</head>`;
}

// The header and footer are the homepage's own, so the site has one of each.
let chromeCache;
function siteChrome() {
  if (!chromeCache) {
    const html = fs.readFileSync(path.join(REPO_ROOT, 'marketing', 'index.html'), 'utf8').replace(/\r/g, '');
    const part = (open, close) => html.slice(html.indexOf(open), html.indexOf(close, html.indexOf(open)) + close.length)
      .replace(/href="#/g, 'href="/#').replace(/href="\/marketing\/index\.html"/g, 'href="/"');
    chromeCache = {
      header: part('<header class="site-nav">', '</header>').replace('class="site-nav"', 'class="site-nav over"').replace('<a href="/blog">', '<a href="/blog" aria-current="page">'),
      footer: part('<footer class="site-footer">', '</footer>').replace(/<h4>/g, '<h2 class="footer-heading">').replace(/<\/h4>/g, '</h2>'),
    };
  }
  return chromeCache;
}

function header(mainId) {
  return `<body>
  <a class="skip-link" href="#${mainId}">Skip to main content</a>
  ${siteChrome().header}`;
}

const FOOTER = `
  ${siteChrome().footer}
  <script src="/marketing/marketing.js" defer></script>
  <script src="/marketing/pages.js?v=${CSS_VERSION}" defer></script>`;

function ctaBand() {
  return `<section class="cta-band blog-cta" aria-labelledby="cta-title">
          <h2 id="cta-title">Put this into practice on WhatsApp</h2>
          <p>Wasi gives your team a shared WhatsApp inbox, campaigns, templates and chatbot flows on Meta's official API.</p>
          <div class="hero-cta-row"><a href="/marketing/signup.html?utm_source=blog" class="btn btn-primary">Get started</a></div>
        </section>`;
}

const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const readMinutes = (body) => Math.max(1, Math.round(wordCount(body) / 220));

// The card is a message: the title is the bubble, the reading time the reply.
function card(e, level = 'h2') {
  return `<article class="blog-card">
            <div class="cover t-${esc(e.cluster)}">
              <${level} class="blog-card-title"><a href="/blog/${esc(e.slug)}">${esc(e.title)}</a></${level}>
              <span class="cover-reply">${e.read_minutes} min read <svg viewBox="0 0 18 11" aria-hidden="true"><path d="M1 6l3.5 3.5L12 1.5M7 8.5l1.5 1L16.5 1.5"/></svg></span>
            </div>
            <p class="blog-card-desc">${esc(e.description)}</p>
            <p class="blog-card-meta"><b>${esc(CLUSTERS[e.cluster] || e.cluster)}</b> · <time datetime="${esc(e.updated_on || e.publish_date)}">${fmtDate(e.updated_on || e.publish_date)}</time></p>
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
  <div class="read-bar" aria-hidden="true"></div>
  <header class="mast post night">
    <div class="wide">
      <nav class="blog-breadcrumb" aria-label="Breadcrumb">
        <ol><li><a href="/blog">Blog</a></li><li><a href="/blog/category/${esc(meta.cluster)}">${esc(CLUSTERS[meta.cluster])}</a></li></ol>
      </nav>
      <h1>${esc(meta.title)}</h1>
      <p class="mast-lede">${esc(meta.description)}</p>
      <p class="mast-meta">By ${esc(meta.author)} · Updated <time datetime="${esc(updated)}">${fmtDate(updated)}</time> · ${readMinutes(body)} min read</p>
    </div>
  </header>
  <div class="sheet">
    <div class="wide">
      <div class="docs-layout">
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
        </main>
      </div>
      <!--RELATED-->
      ${ctaBand()}
    </div>
  </div>
${FOOTER}
</body>
</html>
`;
}

function renderRelated(entries) {
  if (!entries.length) return '';
  return `<section class="blog-related" aria-labelledby="related-title">
            <h2 id="related-title">Keep reading</h2>
            <div class="blog-grid">${entries.map((e) => card(e, 'h3')).join('')}</div>
          </section>`;
}

function renderIndex({ entries, page, pages, cluster, clusters = Object.keys(CLUSTERS) }) {
  const base = cluster ? `/blog/category/${cluster}` : '/blog';
  const canonical = SITE + (page > 1 ? `${base}/page/${page}` : base);
  const title = cluster ? `${CLUSTERS[cluster]} - WhatsApp guides | Wasi blog` : 'Wasi blog - WhatsApp Business guides for Indian businesses';
  const description = cluster
    ? `Guides on ${CLUSTERS[cluster].toLowerCase()} for businesses using WhatsApp in India, from the Wasi team.`
    : 'Practical guides on the WhatsApp Business API, templates, campaigns, chatbots and pricing for Indian businesses, from the Wasi team.';
  const lead = page === 1 && entries.length > 1 ? entries[0] : null;
  const link = (n) => (n > 1 ? `${base}/page/${n}` : base);
  return `${head({ title, description, canonical, jsonLd: { '@context': 'https://schema.org', '@type': 'Blog', name: 'Wasi blog', url: `${SITE}/blog`, publisher: { '@type': 'Organization', name: 'Wasi', url: SITE } } })}
${header('blog-main')}
  <main id="blog-main" tabindex="-1">
    <header class="mast night">
      <div class="wide">
        <h1>${cluster ? esc(CLUSTERS[cluster]) : 'WhatsApp Business, explained for <span class="accent">Indian businesses.</span>'}</h1>
        <p class="mast-lede">${esc(description)}</p>
        <nav class="chips row" aria-label="Topics">
          <a href="/blog"${cluster ? '' : ' aria-current="page"'}>All</a>
          ${Object.entries(CLUSTERS).filter(([k]) => clusters.includes(k)).map(([k, v]) => `<a href="/blog/category/${k}"${cluster === k ? ' aria-current="page"' : ''}>${esc(v)}</a>`).join('\n          ')}
        </nav>
      </div>
    </header>
    <div class="sheet">
      <div class="wide">
        ${lead ? `<div class="blog-first">${card(lead)}</div>` : ''}
        ${entries.length ? `<div class="blog-grid">${(lead ? entries.slice(1) : entries).map((e) => card(e)).join('')}</div>` : '<p class="blog-empty">No posts here yet.</p>'}
        ${pages > 1 ? `<nav class="blog-pager" aria-label="Pages">
          ${page > 1 ? `<a href="${link(page - 1)}" rel="prev">Newer posts</a>` : '<span></span>'}
          <span>Page ${page} of ${pages}</span>
          ${page < pages ? `<a href="${link(page + 1)}" rel="next">Older posts</a>` : '<span></span>'}
        </nav>` : ''}
      </div>
    </div>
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
