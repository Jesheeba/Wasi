// Instagram comments: hide, show again, delete, automatic clean-up
// (build-docs/features/instagram-comment-clean-up.md, acceptance criteria 1-8).
// Real embedded Postgres; Meta faked by stubbing fetch for graph.facebook.com.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000172';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let auto; let cleanup; let line; let past;
let clientA; let tokenA; let tokenB; let agentToken; let accountId;

let calls = [];
let refuse = () => null; // (method, path, search) => Meta error object, or null
function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const search = Object.fromEntries(url.searchParams);
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  calls.push({ method, path: p, search, body: opts.body ? JSON.parse(opts.body) : null });
  const error = refuse(method, p, search);
  if (error) return json(400, { error });
  return json(200, method === 'GET' ? { id: 'x', username: 'someone' } : { success: true, id: `out.${calls.length}`, message_id: `mid.${calls.length}` });
}
const hides = () => calls.filter((c) => c.search.hide);
const replies = () => calls.filter((c) => c.method === 'POST' && !c.search.hide && /\/(replies|messages)$/.test(c.path));

async function comment(id, text, { from = `u_${id}`, handle = `h_${id}`, media = 'M1' } = {}) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), changes: [{ field: 'comments', value: { id, text, from: { id: from, username: handle }, media: { id: media } } }] }] });
  const r = await realFetch(`${base}/webhooks/meta-social`, {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}` },
  });
  assert.equal(r.status, 200);
  await auto.settle();
  return one('select * from ig_events where provider_id = $1', [id]);
}
const api = async (path, { token = tokenA, method = 'GET', body } = {}) => {
  const r = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
async function setClean(over = {}) {
  const r = await api('/cleanup', { method: 'PUT', body: { ...cleanup.DEFAULTS, on: true, ...over } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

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
  cleanup = require('../src/services/igCommentCleanup');
  line = require('../src/services/igWaitingLine');
  past = require('../src/services/igPastComments');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (n) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG clean ${n}`, email: `igclean-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('a'); clientA = a.client.id; tokenA = a.token;
  const b = await register('b'); tokenB = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, b.client.id]]);
  agentToken = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *", [clientA, `igclean-agent-${STAMP}@wasi.local`]));
  accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning id", [clientA, IG, encrypt('tok')])).id;
  await pool.query("insert into ig_rules (client_id, name, applies_to, keywords, action, reply_text) values ($1, 'Any comment', 'comment', '{*}', 'public_reply', 'Thanks!')", [clientA]);
});
after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});
beforeEach(async () => {
  calls = []; refuse = () => null;
  await pool.query('delete from ig_settings where client_id = $1', [clientA]);
  await pool.query("update ig_accounts set status = 'active' where id = $1", [accountId]);
});

test('AC3: each option hides its own and leaves look-alikes alone', () => {
  const s = { ...cleanup.DEFAULTS, on: true, words: ['Rival Bricks'], sites: ['myshop.in'], phones: true, trusted: ['Priya.K'] };
  const why = (text, handle = 'x') => cleanup.reasonToHide(s, { text, handle })?.reason || null;
  for (const t of ['price?', 'class timing', 'Rs.500 only', '9.30am ok', 'good.in chennai', 'hi...com on', 'mail a@b.com', '@shop.com nice', 'Rs 9500 9600 9700', '₹9876543210', 'order 1234567890123', 'see www.myshop.in/a', 'https://shop.myshop.in', '', null]) assert.equal(why(t), null, String(t));
  for (const t of ['visit bit.ly/x', 'wa.me/919876543210', 'https://evil.co', 'cheap.com!', 'WWW.SPAM.XYZ', 'notmyshop.in/sale', 'myshop.in/a and evil.com', 'https://myshop.in@evil.com']) assert.equal(why(t), 'link', t);
  for (const t of ['call 98765 43210', '+91 9876543210', '9876-543-210', '09876543210', '+65 8123 4567 89']) assert.equal(why(t), 'phone', t);
  assert.equal(why('FUCK you'), 'bad_word');
  assert.equal(why('rival  bricks is better'), 'word');
  assert.equal(why('bit.ly/x', 'priya.k'), null, 'never hide this person');
});

test('AC2: with clean-up off or never set up, comments are answered as before and nothing is hidden', async () => {
  await comment('off.1', 'see bit.ly/x');
  assert.equal(hides().length, 0);
  assert.equal(replies().length, 1);
  await setClean({ on: false });
  await comment('off.2', 'see bit.ly/x');
  assert.equal(hides().length, 0);
});

test('AC4: spam is hidden once and gets no rule reply; a normal comment still does', async () => {
  await setClean();
  const e = await comment('spam.1', 'cheap followers bit.ly/x');
  assert.deepEqual(hides().map((c) => [c.method, c.path, c.search.hide]), [['POST', '/spam.1', 'true']]);
  assert.equal(replies().length, 0);
  assert.equal(e.hidden_reason, 'link');
  assert.equal(e.hidden_detail, 'bit.ly');
  assert.equal(e.hidden_by, null);
  await comment('spam.1', 'cheap followers bit.ly/x'); // Meta sends it again
  assert.equal(hides().length, 1);
  await comment('ok.1', 'what is the price?');
  assert.equal(replies().length, 1);
  assert.equal(hides().length, 1);
});

test('AC4: a hidden or deleted comment is left out of past comments and of the waiting line', async () => {
  const rule = await one("insert into ig_rules (client_id, name, applies_to, keywords, action, dm_text, enabled) values ($1, 'Past', 'comment', '{catalogue}', 'private_reply', 'Here', false) returning *", [clientA]);
  await setClean({ on: false });
  await pool.query("update ig_rules set enabled = false where client_id = $1 and name = 'Any comment'", [clientA]);
  const [a, b, c, d] = [await comment('past.1', 'catalogue'), await comment('past.2', 'catalogue'), await comment('past.3', 'catalogue 9876543210'), await comment('past.4', 'catalogue')];
  await pool.query("update ig_events set hidden_at = now(), hidden_reason = 'person' where id = $1", [a.id]);
  await pool.query('update ig_events set deleted_at = now() where id = $1', [b.id]);
  await pool.query("update ig_events set hidden_at = now(), hidden_reason = 'phone' where id = $1", [c.id]);
  const list = await past.eligible(clientA, rule, await auto.getSettings(clientA));
  assert.deepEqual(list.people.map((p) => p.eventId).sort(), [c.id, d.id].sort(), 'a lead whose number was hidden can still be answered');
  assert.deepEqual(list.skipped.map((s) => s.reason).sort(), ['This comment is hidden.', 'This comment was deleted.'].sort());

  await pool.query("update ig_rules set enabled = true where id = $1", [rule.id]);
  await pool.query("update ig_events set auto_state = 'waiting', auto_rule_id = $2 where id = any($1)", [[a.id, b.id], rule.id]);
  calls = [];
  await line.runOnce();
  assert.equal(replies().length, 0);
  assert.equal((await one('select count(*)::int as n from ig_events where id = any($1) and auto_state is not null', [[a.id, b.id]])).n, 0);
  await pool.query('delete from ig_rules where id = $1', [rule.id]);
  await pool.query("update ig_rules set enabled = true where client_id = $1 and name = 'Any comment'", [clientA]);
});

test('AC5: a phone number is answered first and then hidden, also when the answer has to wait', async () => {
  await setClean({ phones: true });
  await comment('phone.1', 'call me 9876543210');
  const order = calls.filter((c) => c.method === 'POST').map((c) => (c.search.hide ? 'hide' : 'reply'));
  assert.deepEqual(order, ['reply', 'hide']);
  await pool.query('update ig_settings set hourly_cap = 1 where client_id = $1', [clientA]);
  calls = [];
  const e = await comment('phone.2', 'call me 9876543211');
  assert.equal(replies().length, 0, 'the limit holds the answer back');
  assert.equal(hides().length, 1);
  assert.equal(e.auto_state, 'waiting', 'the lead still gets the answer later');
});

test('AC8: a refusal is kept with its reason, flagged, and "Try again" clears it', async () => {
  await setClean();
  refuse = (m, p, s) => (s.hide ? { code: 10, message: 'Application does not have permission' } : null);
  const e = await comment('fail.1', 'bit.ly/x');
  assert.equal(e.hidden_at, null);
  assert.match(e.hide_error, /permission/);
  assert.match((await one('select ai_handover_reason from ig_conversations where id = $1', [e.conversation_id])).ai_handover_reason, /could not be hidden/);
  const item = async () => (await api('/cleanup/hidden')).body.items.find((x) => x.id === e.id);
  assert.match((await item()).error, /permission/);
  const again = await api(`/comments/${e.id}/hide`, { method: 'POST' });
  assert.equal(again.status, 502);
  assert.match(again.body.error, /Instagram refused: .*permission/);
  refuse = () => null;
  assert.equal((await api(`/comments/${e.id}/hide`, { method: 'POST' })).status, 200);
  assert.equal((await item()).error, null);
});

test('AC1: hide, show again and delete by a person; shown and logged', async () => {
  const e = await comment('man.1', 'not nice');
  assert.equal((await api(`/comments/${e.id}/hide`, { method: 'POST', token: agentToken })).status, 200);
  let t = (await api(`/conversations/${e.conversation_id}`)).body.timeline.find((x) => x.id === e.id);
  assert.deepEqual(t.hidden, { reason: 'person', detail: null });
  assert.equal((await api('/cleanup/hidden')).body.items.find((x) => x.id === e.id).byPerson, true);
  assert.equal((await api(`/comments/${e.id}/show`, { method: 'POST' })).status, 200);
  assert.equal(calls.at(-1).search.hide, 'false');
  t = (await api(`/conversations/${e.conversation_id}`)).body.timeline.find((x) => x.id === e.id);
  assert.equal(t.hidden, null);
  assert.equal((await api(`/comments/${e.id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual([calls.at(-1).method, calls.at(-1).path], ['DELETE', '/man.1']);
  assert.equal((await api(`/comments/${e.id}/hide`, { method: 'POST' })).status, 409);
  const reply = await api(`/conversations/${e.conversation_id}/reply`, { method: 'POST', body: { channel: 'public', text: 'hi', eventId: e.id } });
  assert.deepEqual([reply.status, reply.body.error], [409, 'This comment was deleted.']);
  const { rows } = await pool.query("select action from audit_log where target like '%comment man.1 %' order by created_at");
  assert.deepEqual(rows.map((r) => r.action), ['ig_comment_hidden', 'ig_comment_shown', 'ig_comment_deleted']);
});

test('Edge: already deleted on Instagram is told apart from missing rights', async () => {
  const gone = { code: 100, error_subcode: 33, message: 'Unsupported request. Object does not exist' };
  const [a, b, c] = [await comment('gone.1', 'x1'), await comment('gone.2', 'x2'), await comment('gone.3', 'x3')];
  refuse = () => gone;
  assert.equal((await api(`/comments/${a.id}`, { method: 'DELETE' })).status, 200, 'the person wanted it gone');
  const hide = await api(`/comments/${b.id}/hide`, { method: 'POST' });
  assert.deepEqual([hide.status, hide.body.error], [409, 'This comment was already deleted on Instagram.']);
  refuse = (m) => (m === 'GET' ? null : gone); // still readable: Wasi may not delete it
  assert.equal((await api(`/comments/${c.id}`, { method: 'DELETE' })).status, 502);
  assert.equal((await one('select deleted_at from ig_events where id = $1', [c.id])).deleted_at, null);
});

test('AC7: roles and other accounts', async () => {
  const e = await comment('role.1', 'hello');
  assert.equal((await api(`/comments/${e.id}`, { method: 'DELETE', token: agentToken })).status, 403);
  for (const [path, method] of [['/cleanup', 'GET'], ['/cleanup', 'PUT'], ['/cleanup/try', 'POST'], ['/cleanup/hidden', 'GET']]) assert.equal((await api(path, { method, token: agentToken, body: method === 'GET' ? undefined : {} })).status, 403, path);
  calls = [];
  for (const [path, method] of [['/hide', 'POST'], ['/show', 'POST'], ['', 'DELETE']]) assert.equal((await api(`/comments/${e.id}${path}`, { method, token: tokenB })).status, 404);
  assert.equal((await api('/comments/not-an-id/hide', { method: 'POST' })).status, 404);
  assert.equal(calls.length, 0, 'nothing reached Meta');
  assert.equal((await api('/cleanup/hidden', { token: tokenB })).body.items.length, 0);
});

test('Edge: own comments cannot be hidden; an expired sign-in is noticed', async () => {
  const own = await one("insert into ig_events (client_id, account_id, kind, provider_id, is_own, text) values ($1, $2, 'comment', 'own.1', true, 'bit.ly/x') returning id", [clientA, accountId]);
  assert.equal((await api(`/comments/${own.id}/hide`, { method: 'POST' })).status, 404);
  const e = await comment('exp.1', 'hello there');
  refuse = () => ({ code: 190, message: 'Session expired' });
  assert.equal((await api(`/comments/${e.id}/hide`, { method: 'POST' })).status, 502);
  assert.equal((await one('select status from ig_accounts where id = $1', [accountId])).status, 'expired');
  assert.equal((await api(`/comments/${e.id}/hide`, { method: 'POST' })).status, 409);
});

test('AC6: "Try it" marks exactly what live hides, with unsaved settings, and calls nobody', async () => {
  await comment('try.1', 'win a prize www.spam.xyz');
  calls = [];
  const r = await api('/cleanup/try', { method: 'POST', body: { ...cleanup.DEFAULTS } });
  assert.equal(r.status, 200);
  assert.equal(calls.length, 0);
  const { rows } = await pool.query("select id, text, author_handle from ig_events where client_id = $1 and kind = 'comment' and not is_own and deleted_at is null", [clientA]);
  const live = rows.filter((e) => cleanup.reasonToHide(cleanup.DEFAULTS, { text: e.text, handle: e.author_handle })).map((e) => e.id);
  assert.equal(r.body.looked, rows.length);
  assert.deepEqual(r.body.hits.map((h) => h.id).sort(), live.sort());
  assert.ok(live.length > 0);
});

test('Settings: saved clean, checked, and the reply limits stay what they were', async () => {
  const s = await setClean({ sites: ['https://www.MyShop.com/sale', 'myshop.com'], trusted: ['@Priya.K'], words: ['a', 'a'] });
  assert.deepEqual([s.sites, s.trusted, s.words], [['myshop.com'], ['priya.k'], ['a']]);
  assert.deepEqual((await api('/cleanup')).body, s);
  const reply = (await api('/settings')).body;
  assert.deepEqual([reply.hourlyCap, reply.dailyCap], [100, 600], 'as for an account without saved settings');
  const put = await api('/settings', { method: 'PUT', body: { autoPaused: false, hourlyCap: 50, dailyCap: 300, blocklist: [], aiEnabled: false } });
  assert.equal(put.status, 200);
  assert.equal((await api('/cleanup')).body.on, true, 'saving Settings keeps clean-up');
  await setClean({ on: false });
  assert.equal((await api('/settings')).body.hourlyCap, 50);
  for (const bad of [{ sites: ['not a site'] }, { trusted: ['two words'] }, { words: ['!!!'] }]) assert.equal((await api('/cleanup', { method: 'PUT', body: { ...cleanup.DEFAULTS, ...bad } })).status, 400);
});
