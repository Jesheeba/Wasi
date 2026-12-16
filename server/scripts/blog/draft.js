#!/usr/bin/env node
// Drafts one blog post with Claude (build-docs/features/blog-drafting.md).
//   node server/scripts/blog/draft.js <topic-id> [--overwrite-draft]
// Reads the topic row (build-docs/blog/topic-map.csv), the style guide and the
// facts sheet, and writes blog/posts/<slug>.md as status "draft" with every
// figure or policy claim listed in claims_to_check. Never overwrites a ready
// post. No customer data is sent: only the topic, the guides and the facts.
// Credentials: `ant auth login` or ANTHROPIC_API_KEY.
const fs = require('fs');
const path = require('path');
const { parsePost, todayIST } = require('../../src/utils/blogPost');

const REPO = path.join(__dirname, '..', '..', '..');
const DOCS = path.join(REPO, 'build-docs', 'blog');
const MODEL = 'claude-opus-5-5';

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [headerRow, ...data] = rows.filter((r) => r.some((x) => x.trim()));
  return data.map((r) => Object.fromEntries(headerRow.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}

function buildPrompt(topic, styleGuide, facts) {
  return `Write one blog post for the Wasi blog (https://wasi.sirahagents.com/blog). Wasi is a WhatsApp Business CRM for Indian businesses, built on Meta's official WhatsApp Cloud API.

TOPIC
- Title idea: ${topic.title}
- Primary search phrase: ${topic.primary_keyword}
- Search intent: ${topic.intent}
- Reader: ${topic.reader}
- Wasi feature to connect naturally (once, never forced): ${topic.wasi_feature}
- Cluster: ${topic.cluster}

STYLE GUIDE (follow exactly)
${styleGuide}

FACTS SHEET (the only allowed source for platform facts, prices and Wasi product facts)
${facts}

RULES
- State no number, price, date, limit or policy that is not in the facts sheet. If the post needs one that is missing, leave it out.
- No invented statistics, customer names, testimonials or quotes.
- List every number, price, date, limit or policy claim you made in claims_to_check, each as a short sentence.
- 1,200-2,000 words. At least 4 "## " sections, no "# " heading.

OUTPUT: only the file, starting with a line "---", then one JSON object with these keys, then a line "---", then the Markdown body:
{"title": "<=65 chars, contains the search phrase", "description": "120-155 chars", "slug": "lowercase-hyphenated", "cluster": "${topic.cluster}", "primary_keyword": "${topic.primary_keyword}", "author": "Wasi Team", "publish_date": "${todayIST()}", "status": "draft", "sources": [{"title": "...", "url": "https://..."}], "claims_to_check": ["..."], "faq": [{"q": "...", "a": "..."}]}`;
}

async function draft(topicId, { overwrite = false, client } = {}) {
  const topics = parseCsv(fs.readFileSync(path.join(DOCS, 'topic-map.csv'), 'utf8'));
  const topic = topics.find((t) => t.id === String(topicId));
  if (!topic) throw new Error(`No topic with id ${topicId} in topic-map.csv`);
  const styleGuide = fs.readFileSync(path.join(DOCS, 'style-guide.md'), 'utf8');
  const facts = fs.readFileSync(path.join(DOCS, 'facts.md'), 'utf8');

  if (!client) {
    const Anthropic = require('@anthropic-ai/sdk');
    client = new Anthropic();
  }
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    output_config: { effort: 'high' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    messages: [{ role: 'user', content: buildPrompt(topic, styleGuide, facts) }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('The model declined this topic; pick another or rephrase it.');
  if (msg.stop_reason === 'max_tokens') throw new Error('Draft was cut off (max_tokens).');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();

  const postsDir = path.join(REPO, 'blog', 'posts');
  fs.mkdirSync(postsDir, { recursive: true });
  let meta;
  try {
    ({ meta } = parsePost(text));
  } catch (e) {
    const bad = path.join(postsDir, `topic-${topic.id}.rejected.md`);
    fs.writeFileSync(bad, text);
    throw new Error(`Model output was not a valid post (${e.message}); saved to ${bad}`);
  }
  const file = path.join(postsDir, `${meta.slug}.md`);
  if (fs.existsSync(file)) {
    const existing = parsePost(fs.readFileSync(file, 'utf8')).meta;
    if (existing.status === 'ready') throw new Error(`${meta.slug}.md is a ready post; it is never overwritten.`);
    if (!overwrite) throw new Error(`${meta.slug}.md already exists; pass --overwrite-draft to replace the draft.`);
  }
  fs.writeFileSync(file, `${text}\n`);
  const u = msg.usage || {};
  fs.appendFileSync(path.join(DOCS, 'draft-log.csv'), `${new Date().toISOString()},${topic.id},${meta.slug},${MODEL},${u.input_tokens || 0},${u.output_tokens || 0}\n`);
  return { file, slug: meta.slug, usage: u };
}

if (require.main === module) {
  const id = process.argv[2];
  if (!id) { console.error('usage: draft.js <topic-id> [--overwrite-draft]'); process.exit(1); }
  draft(id, { overwrite: process.argv.includes('--overwrite-draft') })
    .then((r) => console.log(`Draft written: ${r.file} (in ${r.usage.input_tokens}, out ${r.usage.output_tokens} tokens)`))
    .catch((e) => {
      if (e && e.constructor && /Authentication/.test(e.constructor.name)) console.error('No Claude credentials: run `ant auth login` or set ANTHROPIC_API_KEY.');
      else console.error(e.message);
      process.exit(1);
    });
}

module.exports = { draft, parseCsv, buildPrompt };
