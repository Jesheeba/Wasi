// Public API reference page (build-docs/features/public-api-docs.md). Test
// names carry the acceptance criterion. No database: a static page plus
// source checks that keep the page in step with the real /api/v1 routes.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createApp } = require('../src/app');
const { WEBHOOK_EVENT_TYPES } = require('../src/utils/webhookEvents');

const ROOT = path.join(__dirname, '..', '..');
const ROUTES = path.join(__dirname, '..', 'src', 'routes');
const read = (f) => fs.readFileSync(f, 'utf8');
const page = read(path.join(ROOT, 'marketing', 'developers.html'));
// Visible text: tags dropped, entities for the few characters the page escapes.
const text = page.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

let server, base;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => { if (server) await new Promise((r) => server.close(r)); });

test('AC1: GET /developers (and /docs/api) serves the page without auth', async () => {
  for (const url of ['/developers', '/docs/api']) {
    const res = await fetch(base + url);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(await res.text(), /<h1>Wasi API Reference<\/h1>/);
  }
});

test('AC2: every live /api/v1 endpoint is documented', () => {
  const files = fs.readdirSync(ROUTES).filter((f) => /^apiV1[A-Z]\w*\.js$/.test(f));
  assert.ok(files.length >= 7, 'expected the Hub API route files');
  const missing = [];
  for (const file of files) {
    const mount = file.replace(/^apiV1/, '').replace(/\.js$/, '').toLowerCase();
    for (const m of read(path.join(ROUTES, file)).matchAll(/router\.(get|post|patch|put|delete)\('([^']*)'/g)) {
      const sub = m[2] === '/' ? '' : m[2].replace(/:(\w+)/g, '{$1}');
      const line = `${m[1].toUpperCase()} /api/v1/${mount}${sub}`;
      if (!text.includes(line)) missing.push(line);
    }
  }
  assert.deepEqual(missing, [], `undocumented endpoints: ${missing.join(', ')}`);
});

test('AC3: the page names no internal surfaces or secrets', () => {
  for (const bad of ['/api/admin', 'AUTOMATION_API_CLIENT_IDS', 'process.env.AUTOMATION', 'server/src', 'repositories/', 'SERVER_SECRET', 'access_token_encrypted']) {
    assert.ok(!page.includes(bad), `page must not mention ${bad}`);
  }
  assert.ok(!/wasi_[A-Za-z0-9]{20,}/.test(page), 'no real-looking API key in examples');
});

test('AC4: every webhook event type is documented', () => {
  for (const event of WEBHOOK_EVENT_TYPES) assert.ok(text.includes(event), event);
  assert.ok(text.includes('x-wasi-signature-256'));
});

test('AC5: every send and API error code is documented', () => {
  const codes = new Set();
  // The code is the last snake_case string literal among MessagingError's arguments
  // (the message argument may span lines or contain calls).
  for (const m of read(path.join(ROUTES, '..', 'services', 'messagingService.js')).matchAll(/new MessagingError\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g)) {
    const literals = [...m[1].matchAll(/'([a-z]+(?:_[a-z]+)+)'/g)];
    if (literals.length) codes.add(literals[literals.length - 1][1]);
  }
  assert.ok(codes.has('session_window_closed') && codes.has('plan_limit_reached'), 'MessagingError codes were not found - extraction is broken');
  for (const f of fs.readdirSync(ROUTES).filter((x) => x.startsWith('apiV1'))) {
    for (const m of read(path.join(ROUTES, f)).matchAll(/sendApiError\(res,\s*\d+,\s*'([a-z_]+)'/g)) codes.add(m[1]);
  }
  for (const f of ['middleware/apiV1ErrorHandler.js', 'middleware/requireApiKey.js', 'services/serviceAccess.js']) {
    for (const m of read(path.join(ROUTES, '..', f)).matchAll(/'([a-z]+_[a-z_]+)'/g)) codes.add(m[1]);
  }
  // Retry-only codes from the inbox's own retry action, never reachable via the API.
  for (const internal of ['not_failed', 'cannot_retry_form', 'cannot_retry_template', 'cannot_retry_media', 'pending_setup', 'message_not_found_in_chat']) codes.delete(internal);
  const missing = [...codes].filter((c) => !text.includes(c));
  assert.deepEqual(missing, [], `undocumented error codes: ${missing.join(', ')}`);
});

test('AC6: landing page footer links to the API docs', () => {
  assert.match(read(path.join(ROOT, 'marketing', 'index.html')), /href="\/developers"/);
});

test('AC7: the official n8n package is named, and only @sirahdigital is presented as ours on npm', () => {
  assert.ok(text.includes('@sirahdigital/n8n-nodes-wasi'));
  assert.ok(!/does not publish (one|anything|any package) to npm/i.test(text), 'must not claim Wasi has nothing on npm');
});
