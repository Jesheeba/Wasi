// Pages from the Template Library (build-docs/features/blog-data-pages.md):
// one page per curated template plus an index. Built from
// server/src/db/templateLibraryContent.js, the same data the in-app library
// uses, so the site and the app never disagree.
const { TEMPLATE_LIBRARY_CONTENT } = require('../db/templateLibraryContent');
const { SITE, esc, slugify, head, header, FOOTER, ctaBand } = require('./blogPost');

const CATEGORY_NOTES = {
  Marketing: {
    what: 'Meta treats this as a Marketing template: it promotes, re-engages or asks for something the customer did not just request.',
    tips: [
      'Send it only to contacts who opted in to hear from you on WhatsApp, and honour STOP replies at once.',
      'Marketing templates are the most expensive category and Meta may hold some back for people who receive many marketing messages (error 131049). Send to recently engaged contacts first.',
      'Keep one clear call to action, and tell people how to stop receiving these messages.',
    ],
  },
  Utility: {
    what: 'Meta treats this as a Utility template: it is about a transaction or request the customer already made (an order, a booking, an account).',
    tips: [
      'Keep it strictly transactional. Adding an offer or upsell makes Meta re-classify it as Marketing.',
      'Fill every variable with real order or booking data; vague wording is a common rejection reason.',
      'Since 1 October 2026 Meta charges for Utility messages even inside the 24-hour customer service window (in India, ₹0.115 per message at the time of writing, December 2026).',
    ],
  },
  Authentication: {
    what: 'Meta treats this as an Authentication template: it delivers a one-time code. Meta writes the wording itself; you choose the code expiry and whether to add a security note.',
    tips: [
      'You cannot write a custom body. In Wasi you pick Authentication as the category and set the expiry; Meta generates the text.',
      'Do not put an OTP in a Utility or Marketing template. Meta rejects it as the wrong category.',
      'Codes should expire quickly (5-10 minutes) and never be reused.',
    ],
  },
};

const industrySlug = (t) => slugify(t.industry === 'General/Other' ? 'general' : t.industry);
const industryName = (g) => (g === 'General/Other' ? 'Any business' : g);
const groupId = (g) => slugify(g === 'General/Other' ? 'general' : g);
const pagePath = (t) => `/whatsapp-templates/${industrySlug(t)}/${slugify(t.use_case)}`;
const filled = (text, samples) => String(text || '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k) => (samples && samples[k] ? samples[k] : m));
const human = (k) => k.replace(/_/g, ' ');

function bubble(t) {
  const s = t.sample_values || {};
  const buttons = (t.buttons || []).map((b) => `<span class="tpl-btn">${esc(b.text)}</span>`).join('');
  return `<div class="tpl-preview" role="img" aria-label="WhatsApp preview of the ${esc(t.title)} template">
              <div class="tpl-bubble">
                ${t.header && t.header.text ? `<p class="tpl-header">${esc(filled(t.header.text, s))}</p>` : ''}
                <p>${esc(filled(t.body, s))}</p>
                ${t.footer ? `<p class="tpl-footer">${esc(t.footer)}</p>` : ''}
              </div>
              ${buttons ? `<div class="tpl-buttons">${buttons}</div>` : ''}
            </div>`;
}

function templatePage(t, all) {
  const url = SITE + pagePath(t);
  const notes = CATEGORY_NOTES[t.category];
  const vars = Object.entries(t.sample_values || {});
  const related = all.filter((x) => x !== t && x.industry === t.industry).slice(0, 6);
  const title = `${t.title} WhatsApp template (${t.category}) - ${t.industry === 'General/Other' ? 'any business' : t.industry}`;
  const description = `Copy-ready ${t.category.toLowerCase()} WhatsApp template for ${t.title.toLowerCase()}, with a preview, what each variable means and how to get it approved by Meta.`.slice(0, 160);
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', name: title, description, url, inLanguage: 'en-IN', isPartOf: { '@type': 'WebSite', name: 'Wasi', url: SITE } },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'WhatsApp templates', item: `${SITE}/whatsapp-templates` },
        { '@type': 'ListItem', position: 2, name: t.title, item: url },
      ] },
    ],
  };
  return `${head({ title: `${title} | Wasi`, description, canonical: url, jsonLd })}
${header('tpl-main')}
  <main id="tpl-main" tabindex="-1">
    <header class="mast post night">
      <div class="wide">
        <nav class="blog-breadcrumb" aria-label="Breadcrumb"><ol><li><a href="/whatsapp-templates">WhatsApp templates</a></li><li><a href="/whatsapp-templates#${industrySlug(t)}">${esc(industryName(t.industry))}</a></li></ol></nav>
        <h1>${esc(t.title)} WhatsApp template</h1>
        <p class="mast-lede">${esc(description)}</p>
        <p class="mast-meta"><span class="tpl-chip">${esc(t.category)}</span></p>
      </div>
    </header>
    <div class="sheet">
      <div class="wide">
        <div class="tpl-layout">
          <div class="post-body">
            <h2 id="template-text">Template text</h2>
            <pre class="tpl-code"><code>${t.header && t.header.text ? `Header: ${esc(t.header.text)}\n\n` : ''}${esc(t.body)}${t.footer ? `\n\nFooter: ${esc(t.footer)}` : ''}${(t.buttons || []).length ? `\n\nButtons: ${t.buttons.map((b) => `${esc(b.text)} (${esc(b.type.replace('_', ' ').toLowerCase())})`).join(', ')}` : ''}</code></pre>
            ${vars.length ? `<h2 id="variables">What each variable means</h2>
            <div class="table-wrap" role="region" aria-label="Variables" tabindex="0"><table><thead><tr><th scope="col">Variable</th><th scope="col">Fill it with</th><th scope="col">Example</th></tr></thead><tbody>
            ${vars.map(([k, v]) => `<tr><td><code>{{${esc(k)}}}</code></td><td>The ${esc(human(k))}</td><td>${esc(v)}</td></tr>`).join('')}
            </tbody></table></div>
            <p>Wasi uses named variables like <code>{{${esc(vars[0][0])}}}</code> instead of numbers, so you can see at a glance what goes where. When you launch a campaign, Wasi suggests the contact field that matches each name and shows the finished message for one contact before anything is sent.</p>` : ''}
            <h2 id="category">Why it is a ${esc(t.category)} template</h2>
            <p>${esc(notes.what)}</p>
            <h2 id="approval">How to get it approved</h2>
            <ul>${notes.tips.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
            ${(t.buttons || []).some((b) => b.url && b.url.includes('example.com')) ? '<p>Replace the example link with your own page before you submit it. Meta reviews the link too.</p>' : ''}
            <h2 id="use-in-wasi">Use it in Wasi</h2>
            <p>Open <strong>Templates &gt; Template Library</strong> in Wasi, pick <em>${esc(t.title)}</em> and press <strong>Use this Template</strong>. The create form opens prefilled; adjust the wording to your business and submit it to Meta from there. Wasi flags common rejection reasons while you type.</p>
            <p>New to templates? Read <a href="/blog">the Wasi blog</a> for guides on categories, approval and campaigns.</p>
          </div>
          <aside class="tpl-side" aria-label="Preview">${bubble(t)}</aside>
        </div>
        ${related.length ? `<section class="blog-related" aria-labelledby="more-tpl"><h2 id="more-tpl">More templates: ${esc(industryName(t.industry))}</h2>
          <ul class="tpl-list">${related.map((x) => `<li><a href="${pagePath(x)}">${esc(x.title)}</a> <span class="tpl-chip">${esc(x.category)}</span></li>`).join('')}</ul></section>` : ''}
        ${ctaBand()}
      </div>
    </div>
  </main>
${FOOTER}
</body>
</html>
`;
}

function indexPage(all) {
  const url = `${SITE}/whatsapp-templates`;
  const groups = [...new Set(all.map((t) => t.industry))];
  const title = 'WhatsApp template library: ready-to-use message templates';
  const description = `${all.length} WhatsApp Business message templates for e-commerce, healthcare and any business, with previews, variables and approval tips.`;
  return `${head({ title: `${title} | Wasi`, description, canonical: url, jsonLd: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: title, description, url } })}
${header('tpl-main')}
  <main id="tpl-main" tabindex="-1">
    <header class="mast night">
      <div class="wide">
        <h1>WhatsApp templates you can <span class="accent">use today.</span></h1>
        <p class="mast-lede">${esc(description)} Each one is written to pass Meta's review and can be opened prefilled in Wasi.</p>
        <nav class="chips" aria-label="Kinds of business">${groups.map((g) => `<a href="#${groupId(g)}">${esc(industryName(g))}</a>`).join('')}</nav>
      </div>
    </header>
    <div class="sheet">
      <div class="wide">
        ${groups.map((g) => `<section class="tpl-group" aria-labelledby="${groupId(g)}">
          <h2 id="${groupId(g)}">${esc(industryName(g))}</h2>
          <div class="blog-grid">${all.filter((t) => t.industry === g).map((t) => `<article class="blog-card tpl-card">
            ${bubble(t)}
            <h3><a href="${pagePath(t)}">${esc(t.title)}</a></h3>
            <p class="blog-card-meta">${esc(t.category)}</p>
          </article>`).join('')}</div>
        </section>`).join('\n        ')}
        ${ctaBand()}
      </div>
    </div>
  </main>
${FOOTER}
</body>
</html>
`;
}

function buildTemplatePages(all = TEMPLATE_LIBRARY_CONTENT) {
  const pages = all.map((t) => ({ path: pagePath(t), html: templatePage(t, all) }));
  pages.unshift({ path: '/whatsapp-templates', html: indexPage(all) });
  return pages;
}

module.exports = { buildTemplatePages, pagePath };
