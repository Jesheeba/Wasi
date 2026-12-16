// Blog draft script (build-docs/features/blog-drafting.md), with the Claude
// SDK stubbed: no real model call, no network. Writes only into blog/posts
// under a unique slug and removes it afterwards.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { draft, parseCsv, buildPrompt } = require('../scripts/blog/draft');
const { parsePost } = require('../src/utils/blogPost');
const { postFile, postBody } = require('./helpers/blogFixtures');

const POSTS = path.join(__dirname, '..', '..', 'blog', 'posts');
const topics = parseCsv(fs.readFileSync(path.join(__dirname, '..', '..', 'build-docs', 'blog', 'topic-map.csv'), 'utf8'));
const created = [];
const LOG = path.join(__dirname, '..', '..', 'build-docs', 'blog', 'draft-log.csv');
const logBefore = fs.existsSync(LOG) ? fs.readFileSync(LOG) : null;
after(() => {
  for (const f of created) fs.rmSync(f, { force: true });
  if (logBefore === null) fs.rmSync(LOG, { force: true }); else fs.writeFileSync(LOG, logBefore);
});

const stub = (text, stop = 'end_turn', capture = {}) => ({
  beta: { messages: { stream(params) { capture.params = params; return { finalMessage: async () => ({ stop_reason: stop, content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 20 } }) }; } } },
});

test('topic map parses: every row has an id, a cluster and a unique primary keyword', () => {
  assert.ok(topics.length >= 100);
  const kws = topics.map((t) => t.primary_keyword.toLowerCase());
  assert.equal(new Set(kws).size, kws.length);
  assert.ok(topics.every((t) => t.id && t.cluster && t.title));
});

test('AC1: a draft is written with status draft and claims_to_check listed; request uses Opus 5.5, high effort, no temperature', async () => {
  const slug = `zz-test-draft-${Date.now()}`;
  const capture = {};
  const text = postFile({ slug, status: 'draft', reviewed_by: undefined, claims_to_check: ['Meta charges per message'] }, postBody(slug));
  const r = await draft(topics[0].id, { client: stub(text, 'end_turn', capture) });
  created.push(r.file);
  const { meta } = parsePost(fs.readFileSync(r.file, 'utf8'));
  assert.equal(meta.status, 'draft');
  assert.deepEqual(meta.claims_to_check, ['Meta charges per message']);
  assert.equal(capture.params.model, 'claude-opus-5-5');
  assert.equal(capture.params.output_config.effort, 'high');
  assert.equal(capture.params.temperature, undefined);
  assert.match(capture.params.messages[0].content, new RegExp(topics[0].primary_keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('AC6: a ready post is never overwritten; an existing draft needs --overwrite-draft', async () => {
  const slug = `zz-test-ready-${Date.now()}`;
  const file = path.join(POSTS, `${slug}.md`);
  fs.mkdirSync(POSTS, { recursive: true });
  fs.writeFileSync(file, postFile({ slug }, postBody(slug)));
  created.push(file);
  const text = postFile({ slug, status: 'draft' }, postBody(slug));
  await assert.rejects(draft(topics[0].id, { client: stub(text), overwrite: true }), /never overwritten/);
  fs.writeFileSync(file, postFile({ slug, status: 'draft' }, postBody(slug)));
  await assert.rejects(draft(topics[0].id, { client: stub(text) }), /--overwrite-draft/);
  await draft(topics[0].id, { client: stub(text), overwrite: true });
});

test('refusal, truncation and malformed output write no post', async () => {
  await assert.rejects(draft(topics[0].id, { client: stub('x', 'refusal') }), /declined/);
  await assert.rejects(draft(topics[0].id, { client: stub('x', 'max_tokens') }), /cut off/);
  await assert.rejects(draft(topics[0].id, { client: stub('not a post') }), /not a valid post/);
  const rejected = path.join(POSTS, `topic-${topics[0].id}.rejected.md`);
  assert.ok(fs.existsSync(rejected));
  created.push(rejected);
});

test('unknown topic id is a clear error', async () => {
  await assert.rejects(draft('no-such-id', { client: stub('x') }), /No topic/);
});

test('the prompt forbids invented figures and carries the facts sheet', () => {
  const p = buildPrompt(topics[0], 'STYLE', 'FACTS-SHEET');
  assert.match(p, /FACTS-SHEET/);
  assert.match(p, /No invented statistics/);
  assert.match(p, /claims_to_check/);
});
