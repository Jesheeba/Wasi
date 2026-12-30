// Instagram automations started by comments on a live video
// (build-docs/features/instagram-live-comments.md, acceptance criteria 1-5).
// Real embedded Postgres; Meta faked by stubbing fetch for graph.facebook.com.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000173';
const realFetch = global.fetch;
const uid = () => crypto.randomUUID();
let pgServer; let server; let base; let pool; let auto; let ig; let line; let igLive; let A; let B; let accountId;
let silent = false; // Meta does not answer a send
let posts = []; let running = []; let asked = 0; // running: the live videos Meta lists, null when it refuses to say
let refuse = () => null; // (path, search) => Meta error object, or null

function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if (p.endsWith('/live_media')) { asked += 1; return running ? json(200, { data: running.map((id) => ({ id })) }) : json(400, { error: { message: 'No permission', code: 10 } }); }
  if ((opts.method || 'GET') === 'GET') return json(200, { id: 'x', username: `h${p.slice(1)}` });
  const search = Object.fromEntries(url.searchParams);
  if (silent && p.endsWith('/messages')) throw new TypeError('fetch failed');
  posts.push({ path: p, search, body: opts.body ? JSON.parse(opts.body) : null });
  const error = refuse(p, search);
  return error ? json(400, { error }) : json(200, { success: true, id: `out.${posts.length}`, message_id: `mid.${posts.length}` });
}
const sent = () => posts.filter((c) => c.path === `/${IG}/messages` && c.body.message).map((c) => c.body.message.text);
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const api = async (path, { token = A.token, method = 'GET', body } = {}) => {
  const r = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

let n = 0; let slowest = 0; let live0 = 'live0'; // another live video in each test
// One webhook delivery with these entries' changes; answers are not waited for.
async function deliver(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Date.now(), ...entry }] });
  const from = Date.now();
  const r = await realFetch(`${base}/webhooks/meta-social`, {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}` },
  });
  slowest = Math.max(slowest, Date.now() - from);
  assert.equal(r.status, 200);
}
const settle = async () => { await igLive.settle(); await auto.settle(); };
const comment = (field, who, text, { media = live0, id, type } = {}) => { n += 1; return { field, value: { id: id || `c.${n}`, text, from: { id: who, username: `h${who}` }, media: { id: media, ...(type && { media_product_type: type }) } } }; };
const onLive = async (who, text, more) => { await deliver({ changes: [comment('live_comments', who, text, { type: 'LIVE', ...more })] }); await settle(); };
const onPost = async (who, text, more) => { await deliver({ changes: [comment('comments', who, text, { media: 'post1', type: 'FEED', ...more })] }); await settle(); };
const dm = async (who, text) => { n += 1; await deliver({ messaging: [{ recipient: { id: IG }, timestamp: Date.now(), sender: { id: who }, message: { mid: `m.${n}`, text } }] }); await settle(); };
const reasons = async () => (await pool.query("select reason from ig_sends where status <> 'sent' order by created_at")).rows.map((r) => r.reason);

const start = (kind, over = {}) => ({ kind, mediaId: null, words: [], publicReply: { on: false, texts: [] }, ...over });
const doc = (name, starts, says = `Answer of ${name}`) => { const s = { id: uid(), type: 'send_text', config: { body: says } }; return { name, starts, entry: s.id, steps: [s], edges: [] }; };
async function create(d, token = A.token) { const r = await api('/automations', { method: 'POST', body: { doc: d }, token }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; }
const publish = (v, token = A.token) => api(`/automations/${v.id}/publish`, { method: 'POST', body: { version: v.version }, token });
async function live(d) { const r = await publish(await create(d)); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; }

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => (String(url).includes('graph.facebook.com') ? fakeGraph(String(url), opts) : realFetch(url, opts));
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  auto = require('../src/services/igAutomation');
  ig = require('../src/services/instagramService');
  line = require('../src/services/igWaitingLine');
  igLive = require('../src/services/igLive');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (name) => {
    const r = await (await realFetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessName: name, email: `${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
    })).json();
    await pool.query("update clients set status = 'active' where id = $1", [r.client.id]);
    return { token: r.token, id: r.client.id };
  };
  A = await register('iglive-a');
  B = await register('iglive-b');
  accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning id", [A.id, IG, encrypt('tok')])).id;
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784b', 'other', $2, true)", [B.id, encrypt('tok')]);
});
after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});
beforeEach(async () => {
  for (const t of ['ig_sends', 'contact_flow_state', 'ig_events', 'ig_conversations', 'ig_rules', 'ig_settings', 'automation_flows']) await pool.query(`delete from ${t} where client_id = any($1)`, [[A.id, B.id]]);
  await pool.query('update ig_accounts set ice_breakers = null, webhook_fields = null');
  posts = []; refuse = () => null; live0 = `live${uid()}`; running = [live0]; asked = 0; slowest = 0;
});

const GONE = { message: 'The requested user cannot be found.', code: 100, error_subcode: 2534014 };
const liveOf = async (v) => (await api(`/automations/${v.id}/live`)).body.live;
const words = (...w) => [start('live', { words: w })];

test('1. A comment with the word gets one private message; ten by the same person get one', async () => {
  await live(doc('Sale', words('price')));
  await onLive('p1', 'Price please');
  assert.deepEqual(sent(), ['Answer of Sale']);
  assert.deepEqual(posts[0].body.recipient, { comment_id: `c.${n}` }, 'a private reply to the comment');
  for (let i = 0; i < 9; i++) await onLive('p1', 'price');
  await onLive('p2', 'nice bricks');
  assert.equal(sent().length, 1);
  await onLive('p1', 'price', { media: 'live2' });
  assert.equal(sent().length, 2, 'the next live is a new chance');
  assert.ok(!posts.some((p) => p.path.endsWith('/replies')), 'nothing public');
});

test('1. "Any comment"; the first message waits and their answer goes on', async () => {
  const f = { id: uid(), type: 'send_text', config: { body: 'Send the list?' } }; const g = { id: uid(), type: 'send_text', config: { body: 'The list' } };
  await live({ name: 'Sale', starts: words('*'), entry: f.id, steps: [f, g], edges: [{ from: f.id, to: g.id, type: 'always' }] });
  await onLive('p1', 'hello');
  assert.deepEqual(sent(), ['Send the list?']);
  await dm('p1', 'yes');
  assert.deepEqual(sent(), ['Send the list?', 'The list']);
});

test('1. The same comment delivered twice, also under the field "comments", is one comment', async () => {
  await live(doc('Sale', words('price')));
  const c = comment('live_comments', 'p1', 'price', { type: 'LIVE', id: 'same' });
  await deliver({ changes: [c, { ...c, field: 'comments' }] }); await deliver({ changes: [c] }); await settle();
  assert.equal(sent().length, 1);
  await deliver({ changes: [comment('comments', 'p2', 'price', { type: 'LIVE' })] }); await settle();
  assert.equal(sent().length, 2, 'a live comment that arrives as an ordinary one');
  assert.equal((await one("select count(*)::int as n from ig_events where kind = 'live_comment'")).n, 2);
});

test('2. Ordinary comment automations and rules do not answer a live, nor the other way round', async () => {
  await live(doc('Posts', [start('comment', { words: ['*'] })]));
  await api('/rules', { method: 'POST', body: { name: 'Old', appliesTo: 'comment', keywords: ['*'], action: 'private_reply', dmText: 'Old rule' } });
  await onLive('p1', 'price');
  assert.deepEqual(sent(), []);
  await live(doc('Sale', words('*')));
  await onPost('p2', 'price');
  await onLive('p3', 'price');
  assert.deepEqual(sent(), ['Answer of Posts', 'Answer of Sale']);
});

test('3. The live ended: Instagram is asked once, the waiting ones are closed with that reason, nobody is alerted', async () => {
  const v = await live(doc('Sale', words('price')));
  await onLive('p0', 'price');
  running = []; refuse = (p) => (p.endsWith('/messages') ? GONE : null);
  await deliver({ changes: Array.from({ length: 40 }, (_, i) => comment('live_comments', `q${i}`, 'price', { type: 'LIVE' })) }); await settle();
  const why = await reasons();
  assert.equal(why.length, 40);
  assert.deepEqual([...new Set(why)], [igLive.ENDED]);
  assert.ok(asked <= 4, `asked ${asked} times`);
  assert.ok(posts.length <= 5, 'the others were not tried');
  assert.equal((await one('select count(*)::int as n from ig_conversations where ai_handover_reason is not null')).n, 0);
  const l = await liveOf(v);
  assert.deepEqual({ now: l.now, sent: l.sent, waiting: l.waiting, missed: l.missed }, { now: false, sent: 1, waiting: 0, missed: [{ reason: igLive.ENDED, people: 40 }] });
  const c = await one("select e.id from ig_events e where author_id = 'q1'");
  const byHand = await ig.refusal({ channel: 'private', body: 'x', event: await one('select * from ig_events where id = $1', [c.id]), conversation: {} });
  assert.equal(byHand, igLive.ENDED);
});

test('3. Still live, or Instagram does not say: its own words stay and the next one is tried', async () => {
  await live(doc('Sale', words('price')));
  refuse = (p) => (p.endsWith('/messages') ? GONE : null);
  await onLive('p1', 'price');
  running = null;
  await onLive('p2', 'price');
  assert.ok((await reasons()).every((r) => /cannot be found/.test(r)), JSON.stringify(await reasons()));
  refuse = () => null;
  await onLive('p3', 'price');
  assert.equal(sent().length, 3);
  await onLive('p1', 'price');
  assert.equal(sent().length, 4, 'a refused message does not count as received');
});

test('4. 500 comments at once: fast answers to Meta, one message each, never more than 300', async () => {
  const v = await live(doc('Sale', words('price')));
  const all = Array.from({ length: 500 }, (_, i) => comment('live_comments', `b${i}`, 'price', { type: 'LIVE' }));
  for (let i = 0; i < 500; i += 25) await Promise.all(all.slice(i, i + 25).map((c) => deliver({ changes: [c] })));
  assert.ok(slowest < 1000, `the slowest answer took ${slowest} ms`);
  await settle();
  const got = posts.filter((p) => p.body.message).map((p) => p.body.recipient.comment_id);
  assert.equal(new Set(got).size, got.length, 'no duplicates');
  assert.ok(got.length <= 300 && got.length >= 297, `${got.length} sent`);
  const l = await liveOf(v);
  assert.equal(l.sent, got.length);
  assert.deepEqual(l.missed, [{ reason: 'This live reached its limit of 300 people.', people: 500 - got.length }]);
  assert.equal((await one("select count(*)::int as n from ig_events where auto_state is not null")).n, 0);
});

test('5. A live and ordinary replies have separate limits', async () => {
  await pool.query('insert into ig_settings (client_id, hourly_cap, daily_cap) values ($1, 2, 2)', [A.id]);
  await live(doc('Sale', words('price')));
  await live(doc('Posts', [start('comment', { words: ['price'] })]));
  for (let i = 0; i < 5; i++) await onLive(`v${i}`, 'price');
  assert.equal(sent().length, 5, 'the hourly limit does not hold a live back');
  await onPost('p1', 'price'); await onPost('p2', 'price'); await onPost('p3', 'price');
  assert.equal(sent().filter((t) => t === 'Answer of Posts').length, 2, 'and the live does not use it up');
  await onLive('v9', 'price');
  assert.equal(sent().filter((t) => t === 'Answer of Sale').length, 6);
});

test('Paused, opted out and blocked words hold on a live too', async () => {
  await live(doc('Sale', words('price')));
  await dm('p1', 'STOP'); posts = [];
  await onLive('p1', 'price');
  await pool.query("insert into ig_settings (client_id, auto_paused) values ($1, true) on conflict (client_id) do update set auto_paused = true", [A.id]);
  await onLive('p2', 'price');
  assert.deepEqual(sent(), []);
});

test('Restart: comments not begun go on, never twice; after 10 minutes they are closed with the reason', async () => {
  const v = await live(doc('Sale', words('price')));
  const later = igLive.later; igLive.later = () => {}; // the process stops before it begins
  await onLive('p1', 'price'); await onLive('p2', 'price');
  igLive.later = later;
  await pool.query("update ig_events set created_at = now() - interval '3 minutes', occurred_at = now() - interval '3 minutes' where author_id = 'p1'");
  await pool.query("update ig_events set created_at = now() - interval '11 minutes', occurred_at = now() - interval '11 minutes' where author_id = 'p2'");
  await line.tick(); await line.tick();
  assert.equal(sent().length, 1);
  assert.deepEqual(posts[0].body.recipient.comment_id, (await one("select provider_id from ig_events where author_id = 'p1'")).provider_id);
  const l = await liveOf(v);
  assert.equal(l.sent, 1); assert.equal(l.missed.length, 1); assert.match(l.missed[0].reason, /waited too long/);
});

test('Clean-up and past comments leave a live out', async () => {
  await pool.query("insert into ig_settings (client_id, blocklist) values ($1, '{}')", [A.id]);
  await api('/settings', { method: 'PUT', body: { cleanup: { on: true, links: true, tags: true, phones: true, words: [] } } });
  await onLive('p1', 'https://spam.test buy');
  assert.equal(posts.length, 0);
  const e = await one("select id from ig_events where kind = 'live_comment'");
  assert.equal((await api(`/events/${e.id}/hide`, { method: 'POST', body: {} })).status, 404);
});

test('The live start: checks, no public reply, own rule only from Automations, other accounts see nothing', async () => {
  const bad = await publish(await create(doc('Empty', words())));
  assert.equal(bad.status, 400, JSON.stringify(bad.body));
  assert.match(JSON.stringify(bad.body.problems), /Any comment/);
  const v = await live(doc('Sale', [start('live', { words: ['stop', 'price'], mediaId: '1801', publicReply: { on: true, texts: ['hi'] } })]));
  assert.deepEqual([v.doc.starts[0].mediaId, v.doc.starts[0].publicReply.on, v.doc.starts[0].words], [null, false, ['stop', 'price']]);
  const r = await one("select * from ig_rules where applies_to = 'live'");
  assert.equal((await api(`/rules/${r.id}`, { method: 'PUT', body: { name: 'x', appliesTo: 'comment', keywords: ['a'], action: 'private_reply', dmText: 'x' } })).status, 409);
  await onLive('p1', 'price');
  assert.equal((await api(`/automations/${v.id}/live`, { token: B.token })).body.live, null);
  assert.equal((await api('/automations/nope/live')).status, 404);
  const other = await create(doc('Second', words('price')));
  assert.match(JSON.stringify(other.advice), /Sale/, 'the same word in two automations is said');
});

// Found by the review of 2026-12-30.
const alerts = async () => (await one('select count(*)::int as n from ig_conversations where ai_handover_reason is not null')).n;

test('Review: the limit holds when a step without a message comes first; missed ones alert nobody', async () => {
  const f = { id: uid(), type: 'send_text', config: { body: 'Rs 38' } }; const h = { id: uid(), type: 'http_request', config: { url: 'https://crm.test/x', method: 'POST' } };
  const v = await live({ name: 'Sale', starts: words('price'), entry: h.id, steps: [h, f], edges: [{ from: h.id, to: f.id, type: 'success' }, { from: h.id, to: f.id, type: 'failure' }] });
  await onLive('p1', 'price');
  const e = await one("select * from ig_events where author_id = 'p1'");
  await pool.query(`insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, status, extra)
    select $1, $2, null, null, 'private', 'x', 'flow', 'sent', $3 from generate_series(1, 299)`, [A.id, accountId, JSON.stringify({ live: live0 })]);
  await onLive('p2', 'price'); await onLive('p3', 'price');
  const { tick } = require('../src/services/flowRunner');
  for (let i = 0; i < 4; i++) { await pool.query("update contact_flow_state set due_at = now() - interval '1 second' where status = 'active' and due_at is not null"); await tick(); }
  assert.equal(sent().length, 1, 'one place was left');
  assert.ok((await reasons()).every((r) => /limit of 300/.test(r)) && (await reasons()).length === 2, JSON.stringify(await reasons()));
  assert.equal(await alerts(), 0);
  assert.ok(e.id && v.id);
});

test('Review: Instagram silent, a blocked word or a cut-off alert nobody; a cut-off is counted', async () => {
  const v = await live(doc('Sale', words('price')));
  await pool.query("insert into ig_settings (client_id, blocklist) values ($1, '{scam}')", [A.id]);
  await onLive('p1', 'scam price');
  assert.equal(sent().length, 0);
  silent = true;
  await onLive('p2', 'price');
  silent = false;
  await onLive('p3', 'nothing');
  await pool.query("update ig_events set auto_state = 'handling', auto_at = now() - interval '11 minutes', text = 'price' where author_id = 'p3'");
  await line.tick();
  assert.equal(await alerts(), 0);
  assert.match((await liveOf(v)).missed[0].reason, /interrupted/);
});

test('Review: only the messages of the live are apart from the limits, also for past comments', async () => {
  await pool.query('insert into ig_settings (client_id, hourly_cap, daily_cap) values ($1, 2, 2)', [A.id]);
  const f = { id: uid(), type: 'send_text', config: { body: 'Shall I?' } }; const g = { id: uid(), type: 'send_text', config: { body: 'The list' } };
  await live({ name: 'Sale', starts: words('price'), entry: f.id, steps: [f, g], edges: [{ from: f.id, to: g.id, type: 'always' }] });
  for (const p of ['p1', 'p2', 'p3']) { await onLive(p, 'price'); await dm(p, 'yes'); }
  assert.equal(sent().length, 6, 'the whole conversation belongs to the live');
  const past = require('../src/services/igPastComments');
  assert.equal(await auto.limitReason(A.id, await auto.getSettings(A.id), null, { perAuthor: false }), null);
  await api('/rules', { method: 'POST', body: { name: 'Old', appliesTo: 'comment', keywords: ['zz'], action: 'private_reply', dmText: 'Old rule' } });
  await pool.query('update ig_settings set hourly_cap = 6, daily_cap = 6 where client_id = $1', [A.id]);
  assert.equal(await past.waitReason(A.id, await one("select * from ig_rules where name = 'Old'"), await auto.getSettings(A.id)), null, 'six messages went out and six are still free');
  await pool.query('update ig_settings set hourly_cap = 2, daily_cap = 2 where client_id = $1', [A.id]);
  for (const w of ['a', 'b', 'c']) await live(doc(`Word ${w}`, [start('dm', { words: [w] })]));
  for (const w of ['a', 'b', 'c']) await dm('p1', w);
  assert.equal(sent().filter((t) => /Word/.test(t)).length, 2, 'afterwards this person counts like anybody');
});

test('Review: the limit check stays fast with many runs and messages', async () => {
  await dm('p1', 'hi');
  const c = await one('select id from ig_conversations limit 1');
  await pool.query(`insert into ig_sends (client_id, account_id, conversation_id, channel, body, source, status, created_at)
    select $1, $2, $3, 'dm', 'x', 'flow', 'sent', now() - interval '2 days' from generate_series(1, 100000)`, [A.id, accountId, c.id]);
  await pool.query('analyze ig_sends');
  const plan = async (sql, params) => (await pool.query(`explain ${sql}`, params)).rows.map((r) => r['QUERY PLAN']).join('\n');
  assert.match(await plan("select count(*) from ig_sends where client_id = $1 and extra ? 'live' and extra->>'live' = $2 and channel = 'private'", [A.id, 'x']), /ig_sends_live/);
  const at = Date.now();
  for (let i = 0; i < 20; i++) { await auto.limitReason(A.id, await auto.getSettings(A.id), c.id, { perAuthor: false }); await igLive.stop(A.id, { media_id: 'x' }); }
  assert.ok(Date.now() - at < 2000, `${Date.now() - at} ms for 20 checks`);
});

test('What nobody signed is still held back', async () => {
  const tries = [];
  for (let i = 0; i < 13; i++) tries.push(...await Promise.all(Array.from({ length: 50 }, () => realFetch(`${base}/webhooks/meta-social`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }).then((r) => r.status))));
  assert.ok(tries.includes(429) && !tries.includes(200));
});

test('Subscribing asks for live comments first and falls back', async () => {
  refuse = (p, search) => (p.endsWith('/subscribed_apps') && /live_comments/.test(search.subscribed_fields) ? { message: 'Bad field', code: 100 } : null);
  const acc = await one('select * from ig_accounts where id = $1', [accountId]);
  await ig.subscribeAccount(acc.id, IG, 'tok');
  assert.equal((await api('/automations/sources')).body.hearsLive, false);
  refuse = () => null;
  await ig.subscribeAccount(acc.id, IG, 'tok');
  assert.deepEqual([(await api('/automations/sources')).body.hearsLive, (await api('/automations/sources')).body.hearsLinks], [true, true]);
});
