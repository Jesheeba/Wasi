// Hub API image/video/document messages, the per-number upload cache, and the
// self-hosted MCP download (build-docs/features/hub-api-media-messages.md).
// Test names carry the acceptance criterion. No database: Meta and the file
// host are faked by stubbing global.fetch; the media URL is a public IP
// literal so the SSRF guard's dns.lookup resolves it locally.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { apiMessageSendSchema } = require('../src/utils/validate');
const metaClient = require('../src/utils/metaClient');
const mediaHeaderService = require('../src/services/mediaHeaderService');
const { retryMessage } = require('../src/services/messagingService');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const WABA = { phone_number_id: 'PN1' };
const POSTER = 'https://93.184.216.34/poster.png';

let realFetch, uploads, sent, fileBytes, failUpload;
beforeEach(() => {
  realFetch = global.fetch;
  uploads = 0; sent = []; fileBytes = Buffer.from('\x89PNG\r\n\x1a\nposter-v1', 'latin1'); failUpload = false;
  mediaHeaderService._uploadCache.clear();
  global.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('graph.facebook.com') && u.endsWith('/media')) {
      uploads += 1;
      await new Promise((r) => setTimeout(r, 20));
      if (failUpload) return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
      return Response.json({ id: `MEDIA_${uploads}` });
    }
    if (u.includes('graph.facebook.com') && u.endsWith('/messages')) {
      sent.push(JSON.parse(options.body));
      return Response.json({ messages: [{ id: 'wamid.X' }] });
    }
    if (u.startsWith('https://93.184.216.34/')) {
      return new Response(fileBytes, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return realFetch(url, options);
  };
});
afterEach(() => { global.fetch = realFetch; });

const ok = (body) => apiMessageSendSchema.safeParse({ to: '919876543210', ...body }).success;

test('AC1: schema accepts image/video/document with an https mediaUrl', () => {
  assert.ok(ok({ type: 'image', mediaUrl: POSTER, caption: 'Today' }));
  assert.ok(ok({ type: 'video', mediaUrl: 'https://x.example/a.mp4' }));
  assert.ok(ok({ type: 'document', mediaUrl: 'https://x.example/a.pdf', filename: 'Invoice.pdf' }));
});

test('AC1: schema rejects a media send without mediaUrl, with http, or with misplaced fields', () => {
  assert.ok(!ok({ type: 'image' }), 'mediaUrl required');
  assert.ok(!ok({ type: 'image', mediaUrl: 'http://x.example/a.png' }), 'https only');
  assert.ok(!ok({ type: 'text', body: 'hi', mediaUrl: POSTER }), 'mediaUrl only on media types');
  assert.ok(!ok({ type: 'text', body: 'hi', caption: 'x' }), 'caption only on media types');
  assert.ok(!ok({ type: 'image', mediaUrl: POSTER, filename: 'a.png' }), 'filename only on documents');
  assert.ok(!ok({ type: 'image', mediaUrl: POSTER, caption: 'x'.repeat(1025) }), 'caption max 1024');
});

test('AC2: sendMediaMessage sends Meta\'s media message shape', async () => {
  const id = await metaClient.sendMediaMessage('PN1', 'tok', '919876543210', { kind: 'document', mediaId: 'M1', caption: 'Bill', filename: 'Bill.pdf' });
  assert.equal(id, 'wamid.X');
  assert.deepEqual(sent[0], { messaging_product: 'whatsapp', to: '919876543210', type: 'document', document: { id: 'M1', caption: 'Bill', filename: 'Bill.pdf' } });
  await metaClient.sendMediaMessage('PN1', 'tok', '919876543210', { kind: 'image', mediaId: 'M2', filename: 'ignored.png' });
  assert.deepEqual(sent[1].image, { id: 'M2' }, 'no caption key when empty; filename only on documents');
});

test('AC3: the same file is uploaded to Meta once, a changed file again', async () => {
  const a = await mediaHeaderService.resolveMessageMediaFromUrl(WABA, 'tok', 'image', POSTER);
  const b = await mediaHeaderService.resolveMessageMediaFromUrl(WABA, 'tok', 'image', POSTER);
  assert.equal(uploads, 1);
  assert.equal(a.mediaId, b.mediaId);
  assert.equal(a.originalname, 'poster.png');
  fileBytes = Buffer.from('\x89PNG\r\n\x1a\nposter-v2', 'latin1');
  const c = await mediaHeaderService.resolveMessageMediaFromUrl(WABA, 'tok', 'image', POSTER);
  assert.equal(uploads, 2);
  assert.notEqual(c.mediaId, a.mediaId);
  await mediaHeaderService.resolveMessageMediaFromUrl({ phone_number_id: 'PN2' }, 'tok', 'image', POSTER);
  assert.equal(uploads, 3, 'a media id belongs to one number');
});

test('AC3: concurrent sends of one file share one upload; a failed upload is not cached', async () => {
  const ids = await Promise.all([1, 2, 3, 4, 5].map(() => mediaHeaderService.resolveMessageMediaFromUrl(WABA, 'tok', 'image', POSTER)));
  assert.equal(uploads, 1);
  assert.equal(new Set(ids.map((r) => r.mediaId)).size, 1);

  mediaHeaderService._uploadCache.clear();
  failUpload = true;
  await assert.rejects(mediaHeaderService.resolveMessageMediaFromUrl(WABA, 'tok', 'image', POSTER), /Could not upload mediaUrl's file to Meta: boom/);
  failUpload = false;
  const next = await mediaHeaderService.resolveMessageMediaFromUrl(WABA, 'tok', 'image', POSTER);
  assert.ok(next.mediaId, 'the next send uploads again instead of reusing the failure');
});

test('AC4: a wrong file type is refused before any upload', async () => {
  await assert.rejects(mediaHeaderService.resolveMessageMediaFromUrl(WABA, 'tok', 'document', POSTER), /mediaUrl's Content-Type/);
  assert.equal(uploads, 0);
});

test('AC5: a failed media message is not resent as text by Retry, and queued media sends are replayable', async () => {
  await assert.rejects(
    retryMessage(null, 'c1', { id: 'ch1' }, { status: 'failed', direction: 'out', body: '[image] Today' }),
    { code: 'cannot_retry_media' },
  );
  assert.match(read('server/src/services/messageRetryRunner.js'), /'sendMediaMessage'/);
});

test('AC6: /api redirects to the public docs', async () => {
  global.fetch = realFetch;
  const { createApp } = require('../src/app');
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    const res = await fetch(`http://localhost:${server.address().port}/api`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/developers');
  } finally { await new Promise((r) => server.close(r)); }
});

// Was "never npm" until @sirahdigital/wasi-mcp-server was published
// (2026-12-07). The /downloads copy is still built and served.
test('AC7: the MCP server is installed as @sirahdigital/wasi-mcp-server, never @wasi/mcp-server; the download still builds', () => {
  const { name } = JSON.parse(read('mcp-server/package.json'));
  assert.equal(name, '@sirahdigital/wasi-mcp-server');
  for (const f of ['app.js', 'admin/index.html', 'marketing/developers.html', 'mcp-server/README.md']) {
    const src = read(f);
    assert.ok(/"-y",\s*"@sirahdigital\/wasi-mcp-server"|'-y',\s*'@sirahdigital\/wasi-mcp-server'/.test(src), `${f} must npx ${name}`);
    assert.ok(!/"-y",\s*"@wasi\/mcp-server"|'-y',\s*'@wasi\/mcp-server'/.test(src), `${f} must not npx @wasi/mcp-server`);
  }
  const docker = read('Dockerfile');
  assert.match(docker, /AS mcp-pack[\s\S]*npm pack/);
  assert.match(docker, /COPY --from=mcp-pack \/out \.\/downloads/);
});
