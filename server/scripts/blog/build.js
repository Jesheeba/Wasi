#!/usr/bin/env node
// Builds the blog (build-docs/features/blog-site.md): checks every post in
// blog/posts, renders the ready ones and the template pages into blog/dist,
// and writes blog/dist/manifest.json. Run locally; the output is committed
// (no build step on deploy). Exits 1, writing nothing, if any check fails.
//   node server/scripts/blog/build.js [--posts <dir>] [--out <dir>]
const fs = require('fs');
const path = require('path');
const { parsePost, checkPost, checkAll, renderPost, readMinutes } = require('../../src/utils/blogPost');
const { buildTemplatePages } = require('../../src/utils/blogTemplatePages');

const REPO = path.join(__dirname, '..', '..', '..');

function build({ postsDir = path.join(REPO, 'blog', 'posts'), outDir = path.join(REPO, 'blog', 'dist'), templates = true } = {}) {
  const errors = [];
  const warnings = [];
  const posts = [];
  const files = fs.existsSync(postsDir) ? fs.readdirSync(postsDir).filter((f) => f.endsWith('.md') && !f.endsWith('.rejected.md')).sort() : [];
  for (const file of files) {
    try {
      const { meta, body } = parsePost(fs.readFileSync(path.join(postsDir, file), 'utf8'));
      if (meta.slug && `${meta.slug}.md` !== file) errors.push(`${file}: file name must be <slug>.md (${meta.slug}.md)`);
      const issues = checkPost(meta, body).map((i) => `${file}: ${i}`);
      (meta.status === 'ready' ? errors : warnings).push(...issues);
      posts.push({ file, meta, body });
    } catch (e) {
      errors.push(`${file}: ${e.message}`);
    }
  }
  const templatePages = templates ? buildTemplatePages() : [];
  errors.push(...checkAll(posts, { extraPaths: templatePages.map((p) => p.path) }));
  if (errors.length) return { ok: false, errors, warnings };

  // Empty the folder rather than delete it: on Windows a folder another process has open
  // cannot be removed (EPERM), but its contents usually can.
  if (fs.existsSync(outDir)) {
    for (const name of fs.readdirSync(outDir)) fs.rmSync(path.join(outDir, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  fs.mkdirSync(path.join(outDir, 'posts'), { recursive: true });
  const ready = posts.filter((p) => p.meta.status === 'ready');
  for (const p of ready) fs.writeFileSync(path.join(outDir, 'posts', `${p.meta.slug}.html`), renderPost(p.meta, p.body));
  for (const t of templatePages) {
    const file = path.join(outDir, 'templates', `${t.path.replace('/whatsapp-templates', '') || '/index'}.html`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, t.html);
  }
  const manifest = {
    posts: ready.map(({ meta, body }) => ({
      slug: meta.slug,
      title: meta.title,
      description: meta.description,
      cluster: meta.cluster,
      primary_keyword: meta.primary_keyword,
      publish_date: meta.publish_date,
      updated_on: meta.updated_on || meta.publish_date,
      read_minutes: readMinutes(body),
      redirect_from: meta.redirect_from || [],
    })).sort((a, b) => (b.publish_date.localeCompare(a.publish_date) || a.slug.localeCompare(b.slug))),
    templates: templatePages.map((t) => t.path),
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { ok: true, errors, warnings, built: ready.length, drafts: posts.length - ready.length, templates: templatePages.length };
}

if (require.main === module) {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? path.resolve(process.argv[i + 1]) : undefined; };
  const r = build({ postsDir: arg('--posts'), outDir: arg('--out') });
  for (const w of r.warnings) console.warn(`draft: ${w}`);
  if (!r.ok) {
    for (const e of r.errors) console.error(`error: ${e}`);
    console.error(`\nBuild refused: ${r.errors.length} problem(s). Nothing was written.`);
    process.exit(1);
  }
  console.log(`Built ${r.built} post(s), ${r.templates} template page(s); ${r.drafts} draft(s) skipped.`);
}

module.exports = { build };
