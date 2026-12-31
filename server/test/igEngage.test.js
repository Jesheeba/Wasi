// The Instagram Comments page (build-docs/features/instagram-comments-workspace.md, acceptance
// criteria 1, 2, 3, 5, 6, 7 and the edge cases). Real embedded Postgres; Meta faked by stubbing
// fetch for graph.facebook.com.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000177';
const OTHER_IG = '17841400000000178';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let auto; let A; let B; let agentToken; let accountId;
let calls = []; // every Meta call but the reads of names
let refuse = () => null; // (call) => Meta error object, 'silent', or null
let read = {}; // Meta's answers to GET, by path
let wait = null; // a send waits for this

async function fakeGraph(u, opts) {
  const url = new URL(u);
  const call = { method: opts.method || 'GET', path: url.pathname.replace(/^\/v[\d.]+/, ''), q: Object.fromEntries(url.searchParams), body: opts.body ? JSON.parse(opts.body) : null };
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  delete call.q.access_token;
  calls.push(call);
  if (call.method !== 'GET' && wait) await wait;
  if (call.path === '/' && call.q.ids) { // Meta's multi-id read: one id it refuses fails the whole call
    const ids = call.q.ids.split(',');
    const bad = refuse(call) || (ids.some((id) => !read[`/${id}`]) && GONE);
    return bad ? json(400, { error: bad }) : json(200, Object.fromEntries(ids.map((id) => [id, read[`/${id}`]])));
  }
  const error = refuse(call);
  if (error === 'silent') throw new TypeError('fetch failed');
  if (error) return json(400, { error });
  if (call.method === 'GET') return json(200, read[call.path] || { id: 'x', username: `h${call.path.slice(1)}` });
  return json(200, { success: true, id: `out.${calls.length}`, message_id: `mid.${calls.length}` });
}
const writes = () => calls.filter((c) => c.method !== 'GET').map(({ method, path, q }) => ({ method, path, q }));
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const api = async (path, { token = A.token, method = 'GET', body } = {}) => {
  const r = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const post = (path, body, token) => api(path, { method: 'POST', body, token });

let n = 0;
async function deliver(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Date.now(), ...entry }] });
  const r = await realFetch(`${base}/webhooks/meta-social`, {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}` },
  });
  assert.equal(r.status, 200);
  await auto.settle();
}
const eventOf = (id) => one('select * from ig_events where client_id = $1 and provider_id = $2', [A.id, id]);
async function comment(who, text, { id = `c.${n += 1}`, media = 'post1', parent, original } = {}) {
  await deliver({ changes: [{ field: 'comments', value: { id, text, from: { id: who, username: `h${who}` }, media: { id: media, media_product_type: 'FEED', ...(original && { original_media_id: original }) }, ...(parent && { parent_id: parent }) } }] });
  return eventOf(id);
}
async function mention(who, text, { commentId, mediaId = `9${n += 1}` } = {}) {
  read[`/${IG}`] = commentId ? { mentioned_comment: { text, username: who, media: { id: mediaId } } } : { mentioned_media: { caption: text, username: who } };
  await deliver({ changes: [{ field: 'mentions', value: { media_id: mediaId, ...(commentId && { comment_id: commentId }) } }] });
  return eventOf(commentId || mediaId);
}
const list = async (q = '', token) => { const r = await api(`/engage${q}`, { token }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const todo = async () => (await list()).items.map((i) => i.id);
const find = async (id) => (await list('?show=all')).items.find((i) => i.id === id);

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
  const { signTeamMemberToken } = require('../src/utils/auth');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  auto = require('../src/services/igAutomation');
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
  A = await register('igengage-a');
  B = await register('igengage-b');
  agentToken = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role) values ($1, 'Priya', $2, 'Agent') returning *", [A.id, `agent-${STAMP}@wasi.local`]));
  accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning id", [A.id, IG, encrypt('tok')])).id;
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'other', $3, true)", [B.id, OTHER_IG, encrypt('tok')]);
});
after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});
beforeEach(async () => {
  for (const t of ['ig_sends', 'contact_flow_state', 'ig_events', 'ig_conversations', 'ig_rules', 'ig_settings', 'automation_flows']) await pool.query(`delete from ${t} where client_id = any($1)`, [[A.id, B.id]]);
  await pool.query("update ig_accounts set dm_blocked_at = null, status = 'active'");
  calls = []; refuse = () => null; read = {}; wait = null;
  delete process.env.IG_LIKES_CLIENTS;
});

const BLOCKED = { message: '(#200) The account owner has disabled access to Instagram Direct Messaging', code: 200, error_subcode: 2534041 };
const GONE = { message: 'Unsupported post request. Object with ID does not exist', code: 100, error_subcode: 33 };

test('1. Every comment and mention once, with what the page needs; nothing else', async () => {
  read['/post1'] = { id: 'post1', owner: { id: IG }, permalink: 'https://www.instagram.com/p/abc/' };
  const c = await comment('p1', 'price?');
  const inCaption = await mention('shop', 'thanks @rd_bricks', { mediaId: '901' });
  const inComment = await mention('fan', '@rd_bricks look', { commentId: '777', mediaId: '902' });
  const secret = await mention(null, null, { mediaId: '903' });
  await comment(IG, 'our own'); // is_own
  await deliver({ messaging: [{ recipient: { id: IG }, timestamp: Date.now(), sender: { id: 'p1' }, message: { mid: 'm.x', text: 'hi' } }] });
  const page = await list();
  assert.deepEqual(page.items.map((i) => [i.id, i.kind, i.where, i.handle, i.text]), [
    [secret.id, 'mention', 'caption', null, null], [inComment.id, 'mention', 'comment', 'fan', '@rd_bricks look'],
    [inCaption.id, 'mention', 'caption', 'shop', 'thanks @rd_bricks'], [c.id, 'comment', 'comment', 'hp1', 'price?'],
  ]);
  assert.deepEqual([page.counts, page.next], [{ todo: 4, mentions: 3 }, null]);
  assert.equal(page.can.like, false); assert.equal(page.can.ai.on, false);
  const row = page.items.at(-1);
  assert.deepEqual(row.media, { id: 'post1', permalink: 'https://www.instagram.com/p/abc/', own: true });
  assert.deepEqual([row.conversationId, row.liked, row.done, row.hidden, row.answer], [c.conversation_id, false, false, false, null]);
  assert.deepEqual(row.outcome, { state: 'missed', text: 'Not answered: no automation is on for comments.' });
  assert.deepEqual([page.items[2].media, page.items[2].conversationId], [{ id: '901', permalink: null, own: false }, null]);
  assert.deepEqual((await list('?show=mentions')).items.map((i) => i.id), [secret.id, inComment.id, inCaption.id]);
});

test('1. "To answer" empties: automation, team, Instagram app, done, hidden, deleted, a month', async () => {
  const r = await post('/rules', { name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'both', replyText: 'Sent!', dmText: 'It is Rs 38.' });
  assert.equal(r.status, 201);
  const byRule = await comment('p1', 'price');
  const byTeam = await comment('p2', 'nice');
  const byApp = await comment('p3', 'great');
  const done = await comment('p4', 'ok'); const hidden = await comment('p5', 'spam'); const deleted = await comment('p6', 'x'); const old = await comment('p7', 'x');
  const open = await comment('p8', 'hello');
  await comment(IG, 'Thank you!', { parent: byApp.provider_id });
  assert.equal((await post(`/engage/${byTeam.id}/reply`, { text: 'Thanks' }, agentToken)).status, 200);
  const set = await post(`/engage/${done.id}/done`, { on: true }, agentToken);
  assert.deepEqual([set.status, set.body.item.done], [200, true]);
  await pool.query('update ig_events set hidden_at = now() where id = $1', [hidden.id]);
  await pool.query('update ig_events set deleted_at = now() where id = $1', [deleted.id]);
  await pool.query("update ig_events set created_at = now() - interval '31 days' where id = $1", [old.id]);
  assert.deepEqual(await todo(), [open.id]);
  assert.deepEqual((await list()).counts, { todo: 1, mentions: 0 });
  const all = (await list('?show=all')).items;
  assert.equal(all.length, 7); assert.ok(!all.some((i) => i.id === deleted.id));
  const answer = (e) => { const { at, ...a } = all.find((i) => i.id === e.id).answer; assert.ok(at); return a; };
  assert.deepEqual(answer(byRule), { by: 'automation', name: 'Price', text: 'It is Rs 38.' });
  assert.deepEqual(answer(byTeam), { by: 'team', name: 'Priya', text: 'Thanks' });
  assert.deepEqual(answer(byApp), { by: 'instagram', name: null, text: 'Thank you!' });
  await post(`/engage/${done.id}/done`, { on: false });
  assert.deepEqual((await todo()).sort(), [open.id, done.id].sort());
});

test('1. Our own reply that Instagram reports back stays "team"; a refused try is no answer', async () => {
  const e = await comment('p1', 'hi');
  refuse = (c) => (c.path.endsWith('/replies') ? { message: 'Comments are off for this post', code: 100 } : null);
  const r = await post(`/engage/${e.id}/reply`, { text: 'Hello' });
  assert.deepEqual([r.status, r.body.error], [502, 'Instagram refused: Comments are off for this post']);
  assert.deepEqual(await todo(), [e.id]);
  refuse = () => null;
  assert.equal((await post(`/engage/${e.id}/reply`, { text: 'Hello' })).status, 200, 'at once after a refusal');
  const { provider_id: ours } = await one("select provider_id from ig_sends where status = 'sent'");
  await comment(IG, 'Hello', { id: ours, parent: e.provider_id });
  assert.equal((await find(e.id)).answer.by, 'team');
});

const media = (id, over = {}) => ({ id, caption: `Post ${id}`, media_type: 'IMAGE', media_url: `https://x/${id}.jpg`, permalink: `https://i/${id}`, timestamp: '2026-12-30T10:00:00+0000', comments_count: 4, is_comment_enabled: true, ...over });
// The number, the list and the shown answer must say the same about every row.
async function agree() {
  const open = new Set(await todo());
  const { items } = await list('?show=all');
  for (const i of items) assert.equal(open.has(i.id), !i.answer && !i.done && !i.hidden, `${i.text}: ${JSON.stringify(i.answer)}`);
  const { body } = await api('/engage/counts');
  assert.deepEqual(body, { todo: open.size, mentions: items.filter((i) => open.has(i.id) && i.kind === 'mention').length });
  assert.deepEqual((await list()).counts, body);
}

test('1. Our reply to a comment under a comment does not answer the one above it', async () => {
  const top = await comment('t1', 'top'); const nested = await comment('n1', 'nested', { parent: top.provider_id });
  assert.equal((await post(`/engage/${nested.id}/reply`, { text: 'For n1' })).status, 200);
  const { provider_id: ours } = await one("select provider_id from ig_sends where status = 'sent'");
  await comment(IG, 'For n1', { id: ours, parent: top.provider_id }); // Instagram gives the top comment as parent
  assert.deepEqual(await todo(), [top.id]);
  assert.equal((await find(top.id)).answer, null); assert.equal((await find(nested.id)).answer.by, 'team');
  await agree();
});

test('1. A reply typed in the Instagram app answers the person it names', async () => {
  const top = await comment('t2', 'top'); const nested = await comment('n2', 'nested', { parent: top.provider_id }); const like = await comment('n2.x', 'other', { parent: top.provider_id });
  await comment(IG, '@hn2 It is Rs 38', { parent: top.provider_id });
  assert.deepEqual((await todo()).sort(), [top.id, like.id].sort());
  assert.deepEqual([(await find(nested.id)).answer.by, (await find(nested.id)).answer.text], ['instagram', '@hn2 It is Rs 38']);
  await agree();
  const later = await comment('n2', 'and delivery?', { parent: top.provider_id });
  assert.ok((await todo()).includes(later.id), 'an older reply does not answer a newer question');
  await comment(IG, '@HT2 thanks', { parent: top.provider_id });
  assert.ok(!(await todo()).includes(top.id));
  const other = await comment('t3', 'hi');
  await comment(IG, 'Thanks! Ask @hsales too', { parent: other.provider_id });
  assert.ok(!(await todo()).includes(other.id), 'a name further on is still an answer');
  await agree();
});

test('1. What the team wrote to this person afterwards counts, in any way; automatic messages do not', async () => {
  const before = await comment('p1', 'one'); const second = await comment('p1', 'two'); const other = await comment('p2', 'three');
  const send = (e, source, status, body, over = {}) => pool.query(`insert into ig_sends (client_id, account_id, conversation_id, channel, body, source, status, created_at) values ($1, $2, $3, $4, $5, $6, $7, now() + $8::interval)`,
    [A.id, accountId, e.conversation_id, over.channel || 'dm', body, source, status, over.at || '1 second']);
  await send(before, 'human', 'sent', 'long ago', { at: '-1 hour' });
  await send(before, 'human', 'failed', 'refused'); await send(before, 'flow', 'sent', 'by itself'); await send(before, 'ai', 'sent', 'by itself');
  assert.deepEqual((await todo()).sort(), [before.id, second.id, other.id].sort());
  await send(before, 'human', 'sent', 'Hello from the team'); await send(before, 'human', 'sent', 'Weeks later', { at: '1 day' });
  assert.deepEqual(await todo(), [other.id]);
  const { by, text } = (await find(before.id)).answer;
  assert.deepEqual([by, text], ['team', 'Hello from the team'], 'the first one after the comment');
  await agree();
});

test('1. Comments on an advert belong to the post it was made from', async () => {
  read['/51'] = media('51', { owner: { id: IG } });
  const onAd = await comment('p1', 'ad', { media: '99', original: '51' }); const onPost = await comment('p2', 'post', { media: '51' });
  assert.deepEqual((await list('?media=51')).items.map((i) => [i.id, i.media.id, i.media.permalink]), [[onPost.id, '51', 'https://i/51'], [onAd.id, '51', 'https://i/51']]);
  assert.deepEqual((await list('?media=99')).items, []);
  assert.deepEqual((await api('/posts?ids=51')).body.items.map((p) => [p.id, p.todo]), [['51', 2]]);
});

test('1. The number stops at 100, is left out of later pages, and can be asked for alone', async () => {
  await pool.query(`insert into ig_events (client_id, account_id, kind, provider_id, text, media_id) select $1, $2, case when i % 2 = 0 then 'comment' else 'mention' end, 'k' || i, 'x', '1' from generate_series(1, 150) i`, [A.id, accountId]);
  const first = await list();
  assert.deepEqual(first.counts, { todo: 100, mentions: 75 });
  const next = await list(`?before=${encodeURIComponent(first.next.before)}&beforeId=${first.next.beforeId}`);
  assert.deepEqual([next.items.length, next.counts], [30, null]);
  assert.deepEqual((await api('/engage/counts', { token: agentToken })).body, { todo: 100, mentions: 75 });
  assert.deepEqual((await api('/engage/counts', { token: B.token })).body, { todo: 0, mentions: 0 });
});

test('5. Instagram does not say whose post it is: shown, but not switched', async () => {
  read['/61'] = media('61'); await comment('p1', 'x', { media: '61' });
  assert.deepEqual((await api('/posts?ids=61')).body.items.map((p) => p.id), ['61']);
  calls = [];
  const r = await api('/posts/61/comments', { method: 'PUT', body: { on: false } });
  assert.deepEqual([r.status, r.body.error, writes().length], [502, 'Instagram did not say whose post this is. Try again later.', 0]);
});

test('1. A link Instagram did not give is asked for again after a few minutes, not at every look', async (t) => {
  await comment('p1', 'x', { media: '71' }); await comment('p2', 'x', { media: '72' });
  const link = async (id) => (await list('?show=all')).items.find((i) => i.media.id === id).media.permalink;
  refuse = (c) => (c.q.ids || c.path === '/71' ? { message: 'Hiccup', code: 100 } : c.path === '/72' ? GONE : null); calls = [];
  assert.equal(await link('71'), null);
  const asked = calls.length; assert.ok(asked > 0);
  assert.equal(await link('71'), null);
  assert.equal(calls.length, asked, 'not asked again at once');
  refuse = () => null; read['/71'] = media('71', { owner: { id: IG } }); read['/72'] = media('72', { owner: { id: IG } });
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 60 * 1000);
  assert.equal(await link('71'), 'https://i/71');
  assert.equal(await link('72'), null, 'gone for good');
});

test('2. A character the database refuses is left out; a failed save never leaves the row locked', async () => {
  const e = await comment('p1', 'hi');
  const r = await post(`/engage/${e.id}/reply`, { text: 'He\u0000llo' });
  assert.deepEqual([r.status, r.body.item?.answer.text], [200, 'Hello']);
  assert.equal((await post(`/engage/${e.id}/reply`, { text: ' \u0000 ' })).status, 400);
  const f = await comment('p2', 'hi');
  await pool.query("alter table ig_sends add constraint broken check (body <> 'boom')");
  try {
    const bad = await post(`/engage/${f.id}/reply`, { text: 'boom' });
    assert.equal(bad.status, 502); assert.match(bad.body.error, /may be out already/);
  } finally { await pool.query('alter table ig_sends drop constraint broken'); }
  assert.equal((await post(`/engage/${f.id}/reply`, { text: 'Again' })).status, 200);
});

test('1. Pages without loss or repeats when many share one moment; fast with 60,000', async () => {
  const c = await one("insert into ig_conversations (client_id, account_id, ig_user_id, handle) values ($1, $2, 'many', 'hmany') returning id", [A.id, accountId]);
  await pool.query(`insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, created_at)
     select $1, $2, $3, 'comment', 'x' || i, 'many', 'hmany', 'c' || i, 'post1', now() - make_interval(mins => i / 50) from generate_series(1, 500) i`, [A.id, accountId, c.id]);
  const walk = async (show) => {
    const seen = []; let next = null;
    do {
      const r = await list(`?show=${show}${next ? `&before=${encodeURIComponent(next.before)}&beforeId=${next.beforeId}` : ''}`);
      seen.push(...r.items.map((i) => i.text)); next = r.next;
    } while (next);
    return [seen.length, new Set(seen).size];
  };
  assert.deepEqual(await walk('todo'), [500, 500]);
  assert.deepEqual(await walk('all'), [500, 500]);
  await pool.query(`insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, parent_id, is_own, created_at)
     select $1, $2, case when i % 3 > 0 then $3::uuid end, 'comment', 'y' || i, 'many', 'hmany', 'c' || i, 'post1', case when i % 3 = 0 then 'y' || (i + 1) end, i % 3 = 0, now() - make_interval(mins => i / 2) from generate_series(1, 60000) i`, [A.id, accountId, c.id]);
  await pool.query(`insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, status) select client_id, account_id, conversation_id, id, 'public', 'x', 'rule', 'sent' from ig_events where provider_id like 'y%' and not is_own and length(provider_id) % 2 = 0`);
  await pool.query('analyze ig_events'); await pool.query('analyze ig_sends');
  await list();
  for (const show of ['todo', 'all', 'mentions']) {
    const from = Date.now(); await list(`?show=${show}`);
    const ms = Date.now() - from;
    assert.ok(ms < 1000, `${show} took ${ms} ms`);
  }
});

test('2. A reply goes to the right place: comment, mention in a comment, mention in a caption', async () => {
  const c = await comment('p1', 'price?'); const inComment = await mention('fan', 'x', { commentId: '777', mediaId: '902' }); const inCaption = await mention('shop', 'y', { mediaId: '901' });
  calls = [];
  for (const [e, text] of [[c, 'One'], [inComment, 'Two'], [inCaption, 'Three']]) {
    const r = await post(`/engage/${e.id}/reply`, { text: ` ${text} ` });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.item.id, r.body.item.answer.by, r.body.item.answer.text], [e.id, 'team', text]);
  }
  assert.deepEqual(writes(), [
    { method: 'POST', path: `/${c.provider_id}/replies`, q: { message: 'One' } },
    { method: 'POST', path: `/${IG}/mentions`, q: { comment_id: '777', media_id: '902', message: 'Two' } },
    { method: 'POST', path: `/${IG}/mentions`, q: { media_id: '901', message: 'Three' } },
  ]);
  assert.deepEqual(await todo(), []);
  assert.ok((await one('select last_human_reply_at from ig_conversations where id = $1', [c.conversation_id])).last_human_reply_at, 'as a reply in the inbox');
});

test('2. Double press and two people at once: one goes out; a second answer later is allowed', async () => {
  const e = await comment('p1', 'hi');
  let go; wait = new Promise((r) => { go = r; });
  const tries = [post(`/engage/${e.id}/reply`, { text: 'A' }), post(`/engage/${e.id}/reply`, { text: 'A' }), post(`/engage/${e.id}/reply`, { text: 'B' }, agentToken)];
  setTimeout(go, 500);
  const got = (await Promise.all(tries)).map((r) => r.status).sort();
  assert.deepEqual([got, writes().length], [[200, 409, 409], 1]);
  const soon = await post(`/engage/${e.id}/reply`, { text: 'A' });
  assert.deepEqual([soon.status, soon.body.error], [409, 'Somebody is answering this comment right now. Look again in a few seconds.']);
  await pool.query("update ig_events set reply_lock_until = reply_lock_until - interval '10 seconds' where id = $1", [e.id]);
  assert.equal((await post(`/engage/${e.id}/reply`, { text: 'One more thing' })).status, 200);
  assert.equal((await find(e.id)).answer.text, 'One more thing');
  await pool.query('update ig_events set reply_lock_until = null where id = $1', [e.id]);
  const late = await post(`/engage/${e.id}/reply`, { text: 'Rs 40', answered: false }, agentToken);
  assert.deepEqual([late.status, late.body.error, late.body.item.answer.text], [409, 'This comment already has an answer.', 'One more thing']);
  assert.equal((await post(`/engage/${e.id}/reply`, { text: 'Rs 40', answered: true }, agentToken)).status, 200, 'at once, when they have seen it');
});

test('2. A sent suggestion is noted as written or edited; a refused reply is not', async () => {
  const e = await comment('p1', 'hi');
  const { id } = await one("insert into ig_suggestions (client_id, event_id, text, outcome) values ($1, $2, 'Hello!', 'suggested') returning id", [A.id, e.id]);
  const sentAs = async () => (await one('select sent_as from ig_suggestions where id = $1', [id])).sent_as;
  refuse = (c) => (c.method === 'POST' ? { message: 'No', code: 1 } : null);
  assert.equal((await post(`/engage/${e.id}/reply`, { text: 'Hello!', suggestionId: id })).status, 502);
  assert.equal(await sentAs(), null);
  refuse = () => null;
  assert.equal((await post(`/engage/${e.id}/reply`, { text: 'Hello!', suggestionId: id })).body.item.answer.by, 'team');
  assert.equal(await sentAs(), 'written');
});

test('2. Refused before anything is sent: empty, too long, disconnected, gone, wrong id', async () => {
  const e = await comment('p1', 'hi'); calls = [];
  const tryIt = async (text, id = e.id) => { const r = await post(`/engage/${id}/reply`, { text }); return [r.status, r.body.error]; };
  assert.deepEqual(await tryIt('   '), [400, 'Write a reply first.']);
  assert.deepEqual(await tryIt('x'.repeat(2201)), [400, 'Too long: Instagram allows 2200 characters here.']);
  assert.deepEqual(await tryIt('x', 'nope'), [404, 'Comment not found']);
  await pool.query("update ig_accounts set status = 'expired' where id = $1", [accountId]);
  assert.deepEqual(await tryIt('x'), [409, 'Instagram is disconnected. Reconnect it first.']);
  await pool.query("update ig_accounts set status = 'active' where id = $1", [accountId]);
  await pool.query('update ig_events set deleted_at = now() where id = $1', [e.id]);
  assert.deepEqual(await tryIt('x'), [409, 'This comment was deleted.']);
  assert.deepEqual([writes().length, (await one('select count(*)::int as n from ig_sends')).n], [0, 0]);
});

test('2. The comment was deleted on Instagram meanwhile; Instagram does not answer', async () => {
  const e = await comment('p1', 'hi'); const f = await comment('p2', 'hi');
  refuse = () => 'silent';
  const quiet = await post(`/engage/${f.id}/reply`, { text: 'x' });
  assert.equal(quiet.status, 502); assert.match(quiet.body.error, /may be out already/);
  assert.equal((await todo()).includes(f.id), true, 'somebody has to look');
  refuse = (c) => (c.path.startsWith(`/${e.provider_id}`) ? GONE : null);
  const r = await post(`/engage/${e.id}/reply`, { text: 'x' });
  assert.deepEqual([r.status, r.body.error], [409, 'This comment was already deleted on Instagram.']);
  assert.deepEqual(await todo(), [f.id]);
});

test('3. Likes: closed; open for comment, mention in a comment and in a caption; taken back', async () => {
  const c = await comment('p1', 'hi'); const m = await mention('fan', 'x', { commentId: '777', mediaId: '902' }); const k = await mention('shop', 'y', { mediaId: '901' }); calls = [];
  const like = (e, on, token) => post(`/engage/${e.id}/like`, { on }, token);
  const closed = await like(c, true);
  assert.deepEqual([closed.status, closed.body.code, writes().length], [403, 'likes_not_open', 0]);
  process.env.IG_LIKES_CLIENTS = `${B.id}, ${A.id}`;
  assert.equal((await list()).can.like, true);
  calls = [];
  for (const e of [c, m, k]) assert.equal((await like(e, true, agentToken)).body.item.liked, true);
  assert.equal((await like(c, true)).status, 200, 'already liked');
  assert.equal((await like(c, false)).body.item.liked, false);
  const path = `/${IG}/likes`;
  assert.deepEqual(writes(), [
    { method: 'POST', path, q: { comment_id: c.provider_id } }, { method: 'POST', path, q: { comment_id: '777' } },
    { method: 'POST', path, q: { media_id: '901' } }, { method: 'DELETE', path, q: { comment_id: c.provider_id } },
  ]);
  assert.equal((await todo()).length, 3, 'a like is no answer');
});

test('3. Likes: a refusal changes nothing and says why; never more than 20 in 5 seconds', async () => {
  process.env.IG_LIKES_CLIENTS = '*';
  // The likes of the test before count too: start from an empty 5 seconds.
  await new Promise((r) => setTimeout(r, 5100));
  const e = await comment('p1', 'hi');
  refuse = () => ({ message: '(#10) Application does not have permission for this action', code: 10 });
  const r = await post(`/engage/${e.id}/like`, { on: true });
  assert.deepEqual([r.status, r.body.error], [502, 'Instagram has not allowed Wasi to like comments yet.']);
  assert.equal((await find(e.id)).liked, false);
  refuse = () => null; calls = [];
  const got = [];
  for (let i = 0; i < 20; i += 1) got.push((await post(`/engage/${e.id}/like`, { on: i % 2 === 0 })).status);
  assert.deepEqual([got.filter((s) => s === 200).length, got.at(-1), writes().length], [19, 429, 19]);
});

test('5. Posts: a page of 24 with Meta\'s cursor, the switch as Instagram says it', async () => {
  read[`/${IG}/media`] = { data: [media('11'), media('12', { is_comment_enabled: false, media_type: 'VIDEO', thumbnail_url: 'https://x/t.jpg', caption: undefined }), media('13', { is_comment_enabled: undefined }), media('14', { media_product_type: 'LIVE' })], paging: { next: 'https://graph.facebook.com/x', cursors: { after: 'CUR' } } };
  const r = await api('/posts', { token: agentToken });
  assert.deepEqual(r.body.items[0], { id: '11', caption: 'Post 11', thumbnail: 'https://x/11.jpg', type: 'IMAGE', permalink: 'https://i/11', at: '2026-12-30T10:00:00+0000', comments: 4, on: true, todo: 0 });
  assert.deepEqual([r.body.items.map((p) => p.on), r.body.items[1].thumbnail, r.body.next], [[true, false, null, null], 'https://x/t.jpg', 'CUR']);
  read[`/${IG}/media`] = { data: [], paging: { cursors: { after: 'LAST' } } };
  assert.deepEqual((await api('/posts?after=CUR')).body, { items: [], next: null });
  assert.deepEqual([calls.at(-1).q.after, calls.at(-1).q.limit], ['CUR', '24']);
  refuse = () => ({ message: 'x', code: 1 });
  assert.equal((await api('/posts')).status, 502);
  await pool.query("update ig_accounts set status = 'revoked' where id = $1", [accountId]);
  assert.deepEqual((await api('/posts')).body, { items: [], next: null });
});

test('5. Posts by id: only ours, the refused ones left out, with what is still to answer', async () => {
  for (const [id, over] of [['21', {}], ['22', {}], ['23', { owner: { id: OTHER_IG } }]]) read[`/${id}`] = media(id, { owner: { id: IG }, ...over });
  const done = await comment('p1', 'a', { media: '21' }); await comment('p2', 'b', { media: '21' }); await comment('p3', 'c', { media: '21' }); await comment('p4', 'd', { media: '22' });
  await comment('p5', 'e', { media: '23' });
  await mention('shop', 'y', { mediaId: '901' });
  await post(`/engage/${done.id}/done`, { on: true });
  calls = [];
  const byIds = async (ids, token) => { const r = await api(`/posts?ids=${ids}`, { token }); return r.status === 200 ? r.body.items.map((p) => [p.id, p.todo]) : r.status; };
  assert.deepEqual(await byIds('22,901,21,21,23', agentToken), [['22', 1], ['21', 2]]);
  assert.deepEqual(calls.map((c) => c.q.ids), ['21,22,23'], 'one call, and never the post of somebody else');
  assert.deepEqual((await api('/posts?ids=21')).body.items[0], { id: '21', caption: 'Post 21', thumbnail: 'https://x/21.jpg', type: 'IMAGE', permalink: 'https://i/21', at: '2026-12-30T10:00:00+0000', comments: 4, on: true, todo: 2 });
  await comment('p6', 'f', { media: '24' }); // deleted on Instagram
  assert.deepEqual(await byIds('21,24,22'), [['21', 2], ['22', 1]]);
  assert.deepEqual(await byIds('21,22', B.token), []);
  read[`/${IG}/media`] = { data: [media('21'), media('25')] };
  assert.deepEqual((await api('/posts')).body.items.map((p) => p.todo), [2, 0]);
  calls = []; refuse = () => ({ message: 'Too many calls', code: 4 });
  assert.deepEqual([await byIds('21,22'), calls.length], [502, 1], 'no 50 tries when Instagram wants a pause');
  refuse = () => null;
  assert.deepEqual(await byIds(Array.from({ length: 50 }, (_, i) => i + 1).join(',')), [['21', 2], ['22', 1]], '50 at once');
  for (const bad of ['', 'x', '21,', '21,../me', Array.from({ length: 51 }, (_, i) => i + 1).join(',')]) assert.equal(await byIds(bad), 400, bad);
});

test('1. Only one post: works with show and paging', async () => {
  const c = await one("insert into ig_conversations (client_id, account_id, ig_user_id, handle) values ($1, $2, 'many', 'hmany') returning id", [A.id, accountId]);
  await pool.query(`insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, done_at, created_at)
     select $1, $2, $3, 'comment', 'x' || i, 'many', 'hmany', 'c' || i, case when i % 2 = 0 then '31' else '32' end, case when i % 4 = 0 then now() end, now() from generate_series(1, 200) i`, [A.id, accountId, c.id]);
  const walk = async (show) => {
    const seen = new Set(); let rows = 0; let next = null;
    do {
      const r = await list(`?show=${show}&media=31${next ? `&before=${encodeURIComponent(next.before)}&beforeId=${next.beforeId}` : ''}`);
      for (const i of r.items) { assert.equal(i.media.id, '31'); seen.add(i.id); rows += 1; }
      assert.equal(next ? r.counts : r.counts.todo, next ? null : 100, 'of the whole page, at most 100, only with the first rows'); next = r.next;
    } while (next);
    return [rows, seen.size];
  };
  assert.deepEqual([await walk('todo'), await walk('all'), await walk('mentions')], [[50, 50], [100, 100], [0, 0]]);
  assert.equal((await api('/engage?media=x')).status, 400);
  assert.deepEqual((await list('?show=all&media=31', B.token)).items, []);
});

test('5. Comments on or off: reads back what Instagram says; not for other people\'s posts or a live', async () => {
  const put = (id, on, token) => api(`/posts/${id}/comments`, { method: 'PUT', body: { on }, token });
  read['/11'] = { id: '11', owner: { id: IG }, is_comment_enabled: false };
  assert.deepEqual(await put('11', false), { status: 200, body: { id: '11', on: false } });
  assert.deepEqual(writes(), [{ method: 'POST', path: '/11', q: { comment_enabled: 'false' } }]);
  assert.ok(await one("select 1 from audit_log where action = 'ig_post_comments_off' and target like $1", [`${A.id}: Instagram post 11%`]));
  assert.deepEqual((await put('11', true)).body, { id: '11', on: false }, 'never a guess');
  calls = [];
  read['/12'] = { id: '12', owner: { id: OTHER_IG }, username: 'other' };
  read['/13'] = { id: '13', owner: { id: IG }, media_product_type: 'LIVE' };
  assert.deepEqual([(await put('12', false)).status, (await put('13', false)).status, (await put('abc', false)).status, (await put('11', 'x')).status], [404, 409, 404, 400]);
  assert.equal((await put('11', false, agentToken)).status, 403);
  assert.equal(writes().length, 0);
  refuse = (c) => (c.method === 'POST' ? { message: 'No', code: 100 } : null);
  assert.deepEqual(await put('11', false), { status: 502, body: { error: 'Instagram refused: No' } });
});

test('6. Private messages refused: says what to do, warns, and stops by itself', async () => {
  const e = await comment('p1', 'price');
  const dmBlocked = async () => (await api('/status')).body.accounts[0].dmBlocked;
  const priv = () => post(`/conversations/${e.conversation_id}/reply`, { channel: 'private', text: 'Hi', eventId: e.id });
  assert.equal(await dmBlocked(), null);
  refuse = (c) => (c.path.endsWith('/messages') ? BLOCKED : null);
  const r = await priv();
  assert.equal(r.status, 502); assert.match(r.body.error, /Message controls, Connected tools, and switch on "Allow access to messages"/); assert.ok(!r.body.error.includes('#200'));
  const { at } = await dmBlocked();
  await priv();
  assert.deepEqual(await dmBlocked(), { at }, 'since the first time');
  assert.equal((await post(`/engage/${e.id}/reply`, { text: 'Public' })).status, 200);
  assert.deepEqual(await dmBlocked(), { at }, 'a public reply proves nothing');
  refuse = () => null;
  assert.equal((await priv()).status, 200);
  assert.equal(await dmBlocked(), null);
  refuse = (c) => (c.path.endsWith('/messages') ? { message: 'This person cannot receive messages', code: 551 } : null);
  const f = await comment('p2', 'x');
  assert.match((await post(`/conversations/${f.conversation_id}/reply`, { channel: 'private', text: 'Hi', eventId: f.id })).body.error, /cannot receive/);
  assert.equal(await dmBlocked(), null, 'another reason is no warning');
});

test('6. Reasons stored in Meta\'s words read plainly in the list, the inbox and the results', async () => {
  const rule = (await post('/rules', { name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'private_reply', dmText: 'Rs 38' })).body;
  refuse = (c) => (c.path.endsWith('/messages') ? BLOCKED : null);
  const e = await comment('p1', 'price'); await comment('p2', 'price');
  await pool.query('update ig_sends set reason = $2 where event_id = $1', [e.id, BLOCKED.message]);
  const { outcome } = await find(e.id);
  assert.equal(outcome.state, 'missed'); assert.match(outcome.text, /^Not answered by "Price": private messages from other apps are switched off/);
  const { timeline } = (await api(`/conversations/${e.conversation_id}`)).body;
  assert.match(timeline.find((t) => t.type === 'out').reason, /^Private messages from other apps/);
  const { missed } = (await api(`/automations/${rule.id}/results`)).body;
  assert.deepEqual(missed.map((m) => m.people), [2], 'one reason, not two');
});

test('7. Another client sees and changes nothing; agents cannot delete; mentions cannot be hidden', async () => {
  process.env.IG_LIKES_CLIENTS = '*';
  const e = await comment('p1', 'hi'); const m = await mention('fan', 'x', { commentId: '777' }); calls = [];
  for (const show of ['todo', 'all', 'mentions']) assert.deepEqual((await list(`?show=${show}`, B.token)).items, []);
  assert.deepEqual((await list('', B.token)).counts, { todo: 0, mentions: 0 });
  for (const [what, body] of [['reply', { text: 'x' }], ['done', { on: true }], ['like', { on: true }]]) assert.equal((await post(`/engage/${e.id}/${what}`, body, B.token)).status, 404, what);
  assert.equal((await api(`/comments/${e.id}`, { method: 'DELETE', token: agentToken })).status, 403);
  assert.equal((await post(`/comments/${m.id}/hide`, {})).status, 404);
  assert.equal((await api(`/comments/${m.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await post(`/engage/${m.id}/done`, { on: true }, agentToken)).body.item.done, true, 'a mention has no conversation');
  assert.equal(writes().length, 0);
  assert.equal((await post(`/comments/${e.id}/hide`, {}, agentToken)).status, 200);
  assert.deepEqual([(await find(e.id)).hidden, await todo()], [true, []]);
  for (const bad of ['?show=x', '?before=2026-01-01T00:00:00Z', '?before=x&beforeId=1']) assert.equal((await api(`/engage${bad}`)).status, 400, bad);
  assert.equal((await api('/engage', { token: 'nope' })).status, 401);
});
