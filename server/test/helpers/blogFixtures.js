// Fixture posts for the blog tests: valid by default, override any field.
const words = (seed, n) => Array.from({ length: n }, (_, i) => `${seed}${i % 97} word${(i * 7) % 89}`).join(' ');

function postBody(seed = 'alpha', n = 420) {
  return [
    `Opening answer for ${seed}. ${words(seed, 40)}`,
    `## First section about ${seed}`, words(`${seed}a`, n / 4),
    `## Second section about ${seed}`, words(`${seed}b`, n / 4),
    `## Third section about ${seed}`, words(`${seed}c`, n / 4),
  ].join('\n\n');
}

function postFile(meta = {}, body = postBody(meta.slug || 'alpha')) {
  const m = {
    title: 'How to test a WhatsApp blog post',
    description: 'A fixture post used by the blog tests to check the build, routes, sitemap and the publish checks end to end.',
    slug: 'test-post',
    cluster: 'basics',
    primary_keyword: `keyword ${meta.slug || 'alpha'}`,
    author: 'Wasi Team',
    publish_date: '2026-01-01',
    status: 'ready',
    reviewed_by: 'agent review',
    reviewed_on: '2026-01-01',
    sources: [{ title: 'Meta docs', url: 'https://developers.facebook.com/docs/whatsapp' }],
    claims_to_check: [],
    faq: [{ q: 'Is this a test?', a: 'Yes, it is a fixture.' }],
    ...meta,
  };
  return `---\n${JSON.stringify(m, null, 2)}\n---\n${body}\n`;
}

module.exports = { postBody, postFile, words };
