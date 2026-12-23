// Instagram IG1 (build-docs/features/instagram-automation.md): connect,
// ingest, conversations, human replies with Meta's windows. Real embedded
// Postgres; Meta faked by stubbing fetch for graph.facebook.com only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000001'; // the connected account
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let ig; let decrypt; let signState;
let clientA; let tokenA; let tokenB; let agentToken;

const graphCalls = [];
let sendError = null;
function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const body = opts.body ? JSON.parse(opts.body) : null;
  graphCalls.push({ method, path: p, search: url.search, body, version: url.pathname.split('/')[1] });
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if (p === '/oauth/access_token') return json(200, { access_token: 'system-user-token' });
  if (p === '/me/assigned_instagram_accounts') return json(200, { data: [{ id: IG, username: 'rd_bricks' }] });
  if (p === `/${IG}/subscribed_apps`) return json(200, { success: true });
  if (method === 'GET' && p === `/${IG}`) return json(200, { mentioned_comment: { text: '@rd_bricks price?', username: 'mentioner', media: { id: 'M9' } } });
  if (method === 'GET' && /^\/IGSID/.test(p)) return json(200, { username: `user_${p.slice(1)}` });
  if (method === 'POST' && sendError) return json(400, { error: sendError });
  if (method === 'POST' && (p === `/${IG}/messages`)) return json(200, { recipient_id: 'x', message_id: `mid.out.${graphCalls.length}` });
  if (method === 'POST' && /\/replies$/.test(p)) return json(200, { id: `reply.${graphCalls.length}` });
  if (method === 'POST' && p === `/${IG}/mentions`) return json(200, { id: `mreply.${graphCalls.length}` });
  return json(404, { error: { message: `unknown ${method} ${p}` } });
}

const sign = (raw) => `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  return realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sign(raw) }, body: raw });
}
const dm = (sender, mid, text, extra = {}) => ({ messaging: [{ sender: { id: sender }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, text, ...extra } }] });
const comment = (id, from, text, extra = {}) => ({ changes: [{ field: 'comments', value: { id, text, from: { id: from, username: `h_${from}` }, media: { id: 'MEDIA1' }, ...extra } }] });
const api = (path, token, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '3830667340420169',
    APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => (String(url).includes('graph.facebook.com') ? fakeGraph(String(url), opts) : realFetch(url, opts));
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  ig = require('../src/services/instagramService');
  ({ decrypt } = require('../src/utils/encryption'));
  ({ signState } = require('../src/routes/ads'));
  const { signTeamMemberToken } = require('../src/utils/auth');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (n) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG test ${n}`, email: `ig-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('a'); clientA = a.client.id; tokenA = a.token;
  const b = await register('b'); tokenB = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, b.client.id]]);
  const agent = await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *", [clientA, `ig-agent-${STAMP}@wasi.local`]);
  agentToken = signTeamMemberToken(agent);
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('parseEntry: DM, echo skipped, story reply, story mention, comment, mention, junk', () => {
  const kinds = (entry) => ig.parseEntry({ id: IG, time: 1, ...entry }).map((e) => e.kind);
  assert.deepEqual(kinds(dm('S1', 'm1', 'hi')), ['dm']);
  assert.deepEqual(kinds(dm('S1', 'm2', 'hi', { is_echo: true })), []);
  assert.deepEqual(kinds({ messaging: [{ sender: { id: IG }, message: { mid: 'm3', text: 'me' } }] }), [], 'own outbound is not an event');
  assert.deepEqual(kinds(dm('S1', 'm4', 'nice', { reply_to: { story: { id: 'ST1' } } })), ['story_reply']);
  assert.deepEqual(kinds(dm('S1', 'm5', null, { attachments: [{ type: 'story_mention', payload: { url: 'x' } }] })), ['story_mention']);
  assert.deepEqual(kinds(comment('c1', 'U1', 'price?')), ['comment']);
  assert.deepEqual(kinds({ changes: [{ field: 'mentions', value: { comment_id: 'c9', media_id: 'M9' } }] }), ['mention']);
  assert.deepEqual(kinds({ changes: [{ field: 'feed', value: {} }, { field: 'comments' }], messaging: [{}] }), []);
});

test('AC1: Agent cannot connect (403); connect URL uses the Unified Login config; not configured -> 409', async () => {
  assert.equal((await api('/api/instagram/connect', agentToken, { method: 'POST' })).status, 403);
  const url = new URL((await (await api('/api/instagram/connect', tokenA, { method: 'POST' })).json()).url);
  assert.equal(url.searchParams.get('config_id'), '3830667340420169');
  assert.equal(url.searchParams.get('client_id'), '1671800907458020');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://wasi.test/api/instagram/callback');
  const saved = process.env.SOCIAL_IG_CONFIG_ID;
  delete process.env.SOCIAL_IG_CONFIG_ID;
  try { assert.equal((await api('/api/instagram/connect', tokenA, { method: 'POST' })).status, 409); } finally { process.env.SOCIAL_IG_CONFIG_ID = saved; }
});

test('AC1: callback stores the account with an encrypted token and subscribes comments,mentions,messages; another client cannot take it', async () => {
  const res = await realFetch(`${base}/api/instagram/callback?code=c&state=${encodeURIComponent(signState(clientA))}`, { redirect: 'manual' });
  assert.match(res.headers.get('location'), /instagram=connected&n=1#instagram$/);
  const acc = await one('select * from ig_accounts where ig_user_id = $1', [IG]);
  assert.equal(acc.client_id, clientA);
  assert.equal(decrypt(acc.access_token_encrypted), 'system-user-token');
  assert.equal(acc.webhook_subscribed, true);
  const sub = graphCalls.find((c) => c.method === 'POST' && c.path === `/${IG}/subscribed_apps`);
  assert.match(decodeURIComponent(sub.search), /subscribed_fields=comments,mentions,messages/);
  assert.equal(sub.version, 'v27.0');
  const status = await (await api('/api/instagram/status', tokenA)).text();
  assert.ok(!status.includes('system-user-token') && !status.includes('access_token'));
  const other = await realFetch(`${base}/api/instagram/callback?code=c&state=${encodeURIComponent(signState((await one("select id from clients where email like 'ig-b-%'")).id))}`, { redirect: 'manual' });
  assert.match(other.headers.get('location'), /instagram=taken/);
  assert.equal((await one('select client_id from ig_accounts where ig_user_id = $1', [IG])).client_id, clientA);
});

test('AC2: a DM creates one event and a conversation with the DM window open; replay adds nothing; hooks run once', async () => {
  const seen = [];
  ig.NEW_EVENT_HOOKS.push(async ({ event }) => { seen.push(event.provider_id); });
  try {
    assert.equal((await webhook(dm('IGSID1', 'mid.1', 'Do you deliver to Chennai?'))).status, 200);
    assert.equal((await webhook(dm('IGSID1', 'mid.1', 'Do you deliver to Chennai?'))).status, 200);
  } finally { ig.NEW_EVENT_HOOKS.pop(); }
  assert.deepEqual(seen, ['mid.1']);
  const ev = await one("select * from ig_events where provider_id = 'mid.1'");
  assert.equal(ev.kind, 'dm');
  assert.equal(ev.author_handle, 'user_IGSID1');
  const conv = await one('select * from ig_conversations where id = $1', [ev.conversation_id]);
  assert.ok(conv.last_inbound_at, 'DM opens the window');
  assert.equal(Number((await one("select count(*) from ig_events where provider_id = 'mid.1'")).count), 1);
});

test('AC2: comment -> conversation without a DM window; own comment stored but never a conversation or hook; mention text fetched', async () => {
  const seen = [];
  ig.NEW_EVENT_HOOKS.push(async ({ event }) => { seen.push(event.provider_id); });
  try {
    await webhook(comment('c1', 'IGSID2', 'price please'));
    await webhook(comment('c-own', IG, 'thanks all'));
    await webhook({ changes: [{ field: 'mentions', value: { comment_id: 'c9', media_id: 'M9' } }] });
  } finally { ig.NEW_EVENT_HOOKS.pop(); }
  assert.deepEqual(seen.sort(), ['c1', 'c9']);
  const c1 = await one("select * from ig_events where provider_id = 'c1'");
  assert.equal((await one('select last_inbound_at from ig_conversations where id = $1', [c1.conversation_id])).last_inbound_at, null);
  const own = await one("select * from ig_events where provider_id = 'c-own'");
  assert.equal(own.is_own, true);
  assert.equal(own.conversation_id, null);
  const mention = await one("select * from ig_events where provider_id = 'c9'");
  assert.equal(mention.text, '@rd_bricks price?');
  assert.equal(mention.author_handle, 'mentioner');
});

test('edge: a hook that throws does not lose the event or fail the webhook', async () => {
  ig.NEW_EVENT_HOOKS.push(async () => { throw new Error('rule broke'); });
  try { assert.equal((await webhook(dm('IGSID3', 'mid.3', 'hello'))).status, 200); } finally { ig.NEW_EVENT_HOOKS.pop(); }
  assert.ok(await one("select 1 from ig_events where provider_id = 'mid.3'"));
});

const convOf = async (providerId) => (await one('select conversation_id from ig_events where provider_id = $1', [providerId])).conversation_id;
const eventId = async (providerId) => (await one('select id from ig_events where provider_id = $1', [providerId])).id;

test('AC4: DM reply inside 24 h is sent (Agent allowed); outside 24 h it is refused with a reason', async () => {
  const conv = await convOf('mid.1');
  const ok = await api(`/api/instagram/conversations/${conv}/reply`, agentToken, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: 'Yes, we do!' }) });
  assert.equal(ok.status, 200);
  const call = graphCalls.filter((c) => c.path === `/${IG}/messages`).pop();
  assert.deepEqual(call.body, { recipient: { id: 'IGSID1' }, message: { text: 'Yes, we do!' } });
  await pool.query("update ig_conversations set last_inbound_at = now() - interval '25 hours' where id = $1", [conv]);
  const late = await api(`/api/instagram/conversations/${conv}/reply`, tokenA, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: 'Still there?' }) });
  assert.equal(late.status, 409);
  assert.match((await late.json()).error, /24 hours/);
  assert.equal((await one("select status from ig_sends where body = 'Still there?'")).status, 'skipped');
});

test('AC3: private reply to a comment is sent once; a second is refused; public reply and mention reply use their endpoints', async () => {
  const conv = await convOf('c1');
  const ev = await eventId('c1');
  const send = (channel, text, e = ev, c = conv) => api(`/api/instagram/conversations/${c}/reply`, tokenA, { method: 'POST', body: JSON.stringify({ channel, text, eventId: e }) });
  assert.equal((await send('private', 'Sent you the price list')).status, 200);
  assert.deepEqual(graphCalls.filter((c) => c.path === `/${IG}/messages`).pop().body.recipient, { comment_id: 'c1' });
  const again = await send('private', 'Again');
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /one private reply/);
  assert.equal((await send('public', 'Check your DMs!')).status, 200);
  assert.ok(graphCalls.some((c) => c.method === 'POST' && c.path === '/c1/replies' && c.search.includes('Check')));
  await pool.query("update ig_events set occurred_at = now() - interval '8 days' where provider_id = 'c1'");
  await pool.query("delete from ig_sends where channel = 'private'");
  assert.match((await (await send('private', 'Late')).json()).error, /7 days/);
  // Mention reply. The mention has no author id, so attach it to the comment's conversation for this test.
  await pool.query("update ig_events set conversation_id = $1 where provider_id = 'c9'", [conv]);
  assert.equal((await send('public', 'Thanks for the mention', await eventId('c9'))).status, 200);
  assert.ok(graphCalls.some((c) => c.method === 'POST' && c.path === `/${IG}/mentions` && c.search.includes('comment_id=c9')));
});

test('edge: another client cannot see or reply to a conversation (404); bad id 404', async () => {
  const conv = await convOf('mid.3');
  assert.equal((await api(`/api/instagram/conversations/${conv}`, tokenB)).status, 404);
  assert.equal((await api(`/api/instagram/conversations/${conv}/reply`, tokenB, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: 'x' }) })).status, 404);
  assert.equal((await api('/api/instagram/conversations/not-a-uuid', tokenA)).status, 404);
});

test('conversations list, needs-a-person filter, resolve and mute; thread merges events and sends', async () => {
  const conv = await convOf('mid.3');
  await pool.query("update ig_conversations set ai_handover_reason = 'refused' where id = $1", [conv]);
  const needs = await (await api('/api/instagram/conversations?filter=needs_person', agentToken)).json();
  assert.deepEqual(needs.conversations.map((c) => c.id), [conv]);
  assert.equal((await api(`/api/instagram/conversations/${conv}`, tokenA, { method: 'PATCH', body: JSON.stringify({ resolved: true, aiMuted: true }) })).status, 200);
  const row = await one('select * from ig_conversations where id = $1', [conv]);
  assert.equal(row.ai_handover_reason, null);
  assert.equal(row.ai_muted, true);
  const thread = await (await api(`/api/instagram/conversations/${await convOf('mid.1')}`, tokenA)).json();
  assert.deepEqual(thread.timeline.map((t) => t.type), ['in', 'out', 'out']);
});

test('edge: Graph error 190 on send marks the account expired; later sends are skipped', async () => {
  const conv = await convOf('mid.3');
  await pool.query('update ig_conversations set last_inbound_at = now() where id = $1', [conv]);
  sendError = { message: 'Error validating access token', code: 190 };
  try {
    const r = await api(`/api/instagram/conversations/${conv}/reply`, tokenA, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: 'hi' }) });
    assert.equal(r.status, 502);
  } finally { sendError = null; }
  assert.equal((await one('select status from ig_accounts where ig_user_id = $1', [IG])).status, 'expired');
  const r2 = await api(`/api/instagram/conversations/${conv}/reply`, tokenA, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: 'hi again' }) });
  assert.equal(r2.status, 409);
  assert.match((await r2.json()).error, /disconnected/);
  await pool.query("update ig_accounts set status = 'active' where ig_user_id = $1", [IG]);
});

test('disconnect: token wiped, status revoked, history kept; webhook for it is ignored', async () => {
  assert.equal((await api(`/api/instagram/accounts/${IG}`, agentToken, { method: 'DELETE' })).status, 403);
  assert.equal((await api(`/api/instagram/accounts/${IG}`, tokenA, { method: 'DELETE' })).status, 204);
  const acc = await one('select * from ig_accounts where ig_user_id = $1', [IG]);
  assert.equal(acc.status, 'revoked');
  assert.equal(acc.access_token_encrypted, '');
  assert.ok(Number((await one('select count(*) from ig_events')).count) > 0);
  await webhook(dm('IGSID9', 'mid.after', 'anyone?'));
  assert.equal(await one("select 1 from ig_events where provider_id = 'mid.after'"), undefined);
});
