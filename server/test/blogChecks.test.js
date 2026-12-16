// Blog publish checks (build-docs/features/blog-drafting.md). Test names carry
// the acceptance criterion. No database, no network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parsePost, checkPost } = require('../src/utils/blogPost');
const { build } = require('../scripts/blog/build');
const { postFile, postBody } = require('./helpers/blogFixtures');

function run(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-'));
  const posts = path.join(dir, 'posts');
  fs.mkdirSync(posts);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(posts, name), text);
  return build({ postsDir: posts, outDir: path.join(dir, 'dist'), templates: false });
}
const issues = (meta, body) => { const p = parsePost(postFile(meta, body)); return checkPost(p.meta, p.body); };

test('valid ready post builds', () => {
  const r = run({ 'test-post.md': postFile() });
  assert.deepEqual(r.errors, []);
  assert.equal(r.built, 1);
});

test('AC2: ready post without reviewer, without sources, or with claims_to_check is refused', () => {
  assert.ok(issues({ reviewed_by: '' }).includes('ready post needs reviewed_by'));
  assert.ok(issues({ sources: [] }).includes('needs at least one source'));
  assert.ok(issues({ claims_to_check: ['Meta charges X'] }).includes('ready post still has claims_to_check'));
  assert.ok(issues({ sources: [{ title: 'x', url: 'http://insecure' }] }).some((i) => /https url/.test(i)));
  const r = run({ 'test-post.md': postFile({ claims_to_check: ['unverified'] }) });
  assert.equal(r.ok, false);
});

test('AC2: drafts may be incomplete and are skipped, not built', () => {
  const r = run({ 'test-post.md': postFile({ status: 'draft', reviewed_by: '', claims_to_check: ['x'] }) });
  assert.equal(r.ok, true);
  assert.equal(r.built, 0);
  assert.equal(r.drafts, 1);
});

test('AC3: duplicate slug and duplicate primary keyword are refused', () => {
  const a = postFile({ slug: 'one', primary_keyword: 'same phrase' }, postBody('one'));
  const b = postFile({ slug: 'two', primary_keyword: 'Same Phrase' }, postBody('two'));
  const r = run({ 'one.md': a, 'two.md': b });
  assert.ok(r.errors.some((e) => /duplicate primary_keyword/.test(e)), r.errors.join('\n'));
});

test('AC4: a near-duplicate post is refused', () => {
  const body = postBody('same');
  const r = run({ 'one.md': postFile({ slug: 'one' }, body), 'two.md': postFile({ slug: 'two' }, `${body}\n\nOne extra line.`) });
  assert.ok(r.errors.some((e) => /too similar/.test(e)), r.errors.join('\n'));
});

test('AC5: a broken internal link is refused; a link to a ready post is fine', () => {
  const linking = postFile({ slug: 'one' }, `${postBody('one')}\n\nSee [two](/blog/two) and [missing](/blog/missing).`);
  const r = run({ 'one.md': linking, 'two.md': postFile({ slug: 'two' }, postBody('two')) });
  assert.deepEqual(r.errors.filter((e) => /broken internal link/.test(e)), ['one.md: broken internal link /blog/missing']);
});

test('front matter, headings, length, banned phrases and file name are checked', () => {
  assert.throws(() => parsePost('no front matter'), /front matter/);
  assert.ok(issues({}, `# H1\n\n${postBody()}`).some((i) => /no # heading/.test(i)));
  assert.ok(issues({}, 'Short.\n\n## a\n\nx\n\n## b\n\ny\n\n## c\n\nz').some((i) => /under 700 words/.test(i)));
  assert.ok(issues({}, `${postBody()}\n\nThis is a game-changer.`).some((i) => /banned phrase/.test(i)));
  assert.ok(issues({ slug: 'Bad Slug' }).some((i) => /slug/.test(i)));
  assert.ok(issues({ description: 'too short' }).some((i) => /description/.test(i)));
  assert.ok(issues({ cluster: 'nope' }).some((i) => /cluster/.test(i)));
  const r = run({ 'wrong-name.md': postFile() });
  assert.ok(r.errors.some((e) => /file name must be/.test(e)));
});

test('a failed build writes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-'));
  fs.mkdirSync(path.join(dir, 'posts'));
  fs.writeFileSync(path.join(dir, 'posts', 'test-post.md'), postFile({ reviewed_by: '' }));
  const r = build({ postsDir: path.join(dir, 'posts'), outDir: path.join(dir, 'dist'), templates: false });
  assert.equal(r.ok, false);
  assert.equal(fs.existsSync(path.join(dir, 'dist')), false);
});
