// meta-social-foundation (build-docs/features/meta-social-foundation.md):
// the social Meta app's webhook, data-deletion and deauthorize callbacks.
// Real embedded Postgres (never the shared DB): the callbacks write rows.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SOCIAL_SECRET = 'test-social-app-secret';
const WA_SECRET = 'test-whatsapp-app-secret';
let pgServer;
let server;
let baseUrl;
let socialRouter;
let realPageHandler;
let pool;

const sign = (body, secret) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function signedRequest(payload, secret) {
  const encoded = b64url(JSON.stringify(payload));
  return `${b64url(crypto.createHmac('sha256', secret).update(encoded).digest())}.${encoded}`;
}

function post(path, body, headers = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: raw });
}
const postSigned = (path, body, secret) => {
  const raw = JSON.stringify(body);
  return post(path, raw, { 'x-hub-signature-256': sign(raw, secret) });
};
const postForm = (path, fields) => fetch(`${baseUrl}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields),
});

before(async () => {
  pgServer = await startEmbeddedPostgres();
  process.env.DATABASE_URL = pgServer.url;
  process.env.TEST_DATABASE_URL = pgServer.url;
  Object.assign(process.env, {
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020',
    SOCIAL_META_APP_SECRET: SOCIAL_SECRET,
    SOCIAL_META_VERIFY_TOKEN: 'social-verify',
    META_APP_SECRET: WA_SECRET,
    META_WEBHOOK_VERIFY_TOKEN: 'wa-verify',
    // Dummy values only so createApp() boots without a .env.
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret',
    SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
  });
  const { createApp } = require('../src/app');
  socialRouter = require('../src/routes/socialWebhook');
  realPageHandler = socialRouter.HANDLERS.page;
  pool = require('../src/db/pool').pool;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

const PAGE_PAYLOAD = { object: 'page', entry: [{ id: '404434762750224', changes: [{ field: 'leadgen', value: { leadgen_id: '1' } }] }] };

test('AC1: a payload signed with the social secret reaches the handler for its object', async () => {
  const seen = [];
  socialRouter.HANDLERS.page = async (entry) => { seen.push(entry.id); };
  try {
    const res = await postSigned('/webhooks/meta-social', PAGE_PAYLOAD, SOCIAL_SECRET);
    assert.equal(res.status, 200);
    assert.deepEqual(seen, ['404434762750224']);
  } finally { socialRouter.HANDLERS.page = realPageHandler; }
});

test('AC1: a WhatsApp-app signature is rejected on the social URL (401), handler not called', async () => {
  let called = false;
  socialRouter.HANDLERS.page = async () => { called = true; };
  try {
    const res = await postSigned('/webhooks/meta-social', PAGE_PAYLOAD, WA_SECRET);
    assert.equal(res.status, 401);
    assert.equal(called, false);
  } finally { socialRouter.HANDLERS.page = realPageHandler; }
});

test('AC1: a social-app signature is rejected on the WhatsApp URL (401)', async () => {
  const res = await postSigned('/webhooks/meta', { object: 'whatsapp_business_account', entry: [] }, SOCIAL_SECRET);
  assert.equal(res.status, 401);
});

test('edge: missing signature is 401', async () => {
  const res = await post('/webhooks/meta-social', PAGE_PAYLOAD);
  assert.equal(res.status, 401);
});

test('edge: unknown object is acknowledged (200) and ignored', async () => {
  const res = await postSigned('/webhooks/meta-social', { object: 'user', entry: [{ id: 'x' }] }, SOCIAL_SECRET);
  assert.equal(res.status, 200);
});

test('edge: a handler error returns 500 so Meta retries', async () => {
  socialRouter.HANDLERS.page = async () => { throw new Error('boom'); };
  try {
    const res = await postSigned('/webhooks/meta-social', PAGE_PAYLOAD, SOCIAL_SECRET);
    assert.equal(res.status, 500);
  } finally { socialRouter.HANDLERS.page = realPageHandler; }
});

test('edge: app not configured -> POST 503, GET handshake 403', async () => {
  const saved = process.env.SOCIAL_META_APP_SECRET;
  const savedToken = process.env.SOCIAL_META_VERIFY_TOKEN;
  delete process.env.SOCIAL_META_APP_SECRET;
  delete process.env.SOCIAL_META_VERIFY_TOKEN;
  try {
    assert.equal((await postSigned('/webhooks/meta-social', PAGE_PAYLOAD, SOCIAL_SECRET)).status, 503);
    const get = await fetch(`${baseUrl}/webhooks/meta-social?hub.mode=subscribe&hub.verify_token=&hub.challenge=abc`);
    assert.equal(get.status, 403);
  } finally {
    process.env.SOCIAL_META_APP_SECRET = saved;
    process.env.SOCIAL_META_VERIFY_TOKEN = savedToken;
  }
});

test('handshake: the social verify token returns the challenge; the WhatsApp token does not', async () => {
  const ok = await fetch(`${baseUrl}/webhooks/meta-social?hub.mode=subscribe&hub.verify_token=social-verify&hub.challenge=abc`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'abc');
  const wrong = await fetch(`${baseUrl}/webhooks/meta-social?hub.mode=subscribe&hub.verify_token=wa-verify&hub.challenge=abc`);
  assert.equal(wrong.status, 403);
});

test('AC3: social data deletion returns a status URL under its own mount, and it resolves', async () => {
  const res = await postForm('/webhooks/meta-social/data-deletion', { signed_request: signedRequest({ user_id: 'fb-123', algorithm: 'HMAC-SHA256' }, SOCIAL_SECRET) });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.match(body.url, /\/webhooks\/meta-social\/data-deletion\/status\/[0-9a-f]{16}$/);
  const status = await fetch(body.url.replace(/^https?:\/\/[^/]+/, baseUrl));
  assert.equal(status.status, 200);
  assert.equal((await status.json()).confirmation_code, body.confirmation_code);
});

test('AC3: social data deletion refuses a WhatsApp-app signed_request (401)', async () => {
  const res = await postForm('/webhooks/meta-social/data-deletion', { signed_request: signedRequest({ user_id: 'fb-1' }, WA_SECRET) });
  assert.equal(res.status, 401);
});

test('regression: WhatsApp data deletion still answers with its /webhooks/meta/data-deletion status URL', async () => {
  const res = await postForm('/webhooks/meta/data-deletion', { signed_request: signedRequest({ user_id: 'fb-9' }, WA_SECRET) });
  assert.equal(res.status, 200);
  assert.match((await res.json()).url, /\/webhooks\/meta\/data-deletion\/status\/[0-9a-f]{16}$/);
});

test('deauthorize: valid signed_request is recorded in the audit log; invalid is 401', async () => {
  const ok = await postForm('/webhooks/meta-social/deauthorize', { signed_request: signedRequest({ user_id: 'fb-777' }, SOCIAL_SECRET) });
  assert.equal(ok.status, 200);
  const { rows } = await pool.query(`select 1 from audit_log where action = 'social_app_deauthorized' and target = 'fb_user:fb-777'`);
  assert.equal(rows.length, 1);
  const bad = await postForm('/webhooks/meta-social/deauthorize', { signed_request: 'nope.nope' });
  assert.equal(bad.status, 401);
});
