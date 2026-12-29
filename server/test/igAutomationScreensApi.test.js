// What the Automations screens call besides drafts: the matching code shared with the browser,
// past comments of an automation, "Go live" with past comments, and a plain rule opened as an
// automation (services/igAutomationDrafts.js, igPastComments.js, utils/igMatch.js).
// Real embedded Postgres; Meta and file storage faked.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000170';
const DAY = 24 * 3600000;
const POST = '9001';
const uid = () => crypto.randomUUID();
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let past; let auto; let auditLogRepo; let A; let B; let agent;
let posts = []; // what Wasi sent to Meta
let onPost = null; // async (path) => runs before the answer
let onGet = null;
let onStorage = null; // runs while Wasi asks storage for a file

async function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if ((opts.method || 'GET') === 'GET') {
    const r = onGet && onGet(p);
    if (r) return json(200, r);
    return /^\/U/.test(p) ? json(200, { username: p.slice(1) }) : json(404, { error: { message: `unknown GET ${p}` } });
  }
  posts.push({ path: p, body: opts.body ? JSON.parse(opts.body) : null });
  if (onPost) await onPost(p);
  return json(200, { id: `out.${posts.length}`, message_id: `mid.out.${posts.length}` });
}
const messages = () => posts.filter((p) => p.path === `/${IG}/messages` && p.body.message);

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
async function call(url, { token = A.token, method = 'GET', body, root = '/api/instagram/automations' } = {}) {
  const res = await realFetch(`${base}${root}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function ok(url, opts) {
  const r = await call(url, opts);
  assert.ok(r.status < 300, `${opts?.method || 'GET'} ${url}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const post = (url, body, opts) => call(url, { method: 'POST', body, ...opts });
const oldRules = (url, opts) => ok(url, { root: '/api/instagram/rules', ...opts });

async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  const sig = `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
  await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
}
let n = 0;
const liveComment = (who, text = 'price') => { n += 1; return webhook({ changes: [{ field: 'comments', value: { id: `live.${n}`, text, from: { id: who, username: who }, media: { id: POST } } }] }); };
const dm = (who, message) => { n += 1; return webhook({ messaging: [{ sender: { id: who }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: `m.${n}`, ...message } }] }); };
// A stored comment, `age` ms old.
async function comment(who, text = 'price please', { age = 2 * DAY, media = POST, of = A } = {}) {
  n += 1;
  const at = new Date(Date.now() - age);
  const conv = await one(
    `insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at) values ($1, $2, $3, $3, $4)
     on conflict (account_id, ig_user_id) do update set handle = excluded.handle returning id`, [of.id, of.accountId, who, at]);
  return one(
    `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, occurred_at, created_at)
     values ($1, $2, $3, 'comment', $4, $5, $5, $6, $7, $8, $8) returning *`, [of.id, of.accountId, conv.id, `c.${n}`, who, text, media, at]);
}
async function file(kind = 'file', of = A) {
  const name = { file: 'Prices.pdf', image: 'a.png' }[kind];
  return (await one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, $2, $3, $4, $5, 1000) returning id", [of.id, `${of.id}/${uid()}`, name, kind === 'file' ? 'application/pdf' : 'image/png', kind])).id;
}

const text = (body) => ({ id: uid(), type: 'send_text', config: { body } });
const start = (over = {}) => ({ kind: 'comment', mediaId: POST, words: ['price'], publicReply: { on: false, texts: [] }, ...over });
const doc = (over = {}) => { const s = text('It is Rs 38.'); return { name: 'Price', starts: [start()], entry: s.id, steps: [s], edges: [], ...over }; };
const create = (d = doc(), opts) => ok('', { method: 'POST', body: { doc: d }, ...opts });
const publish = (v, sendToPast, opts) => post(`/${v.id}/publish`, { version: v.version, ...(sendToPast && { sendToPast }) }, opts);
async function live(d) { const r = await publish(await create(d)); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; }
const pastOf = (v) => ok(`/${v.id}/past-comments`);
const runs = async () => (await one('select count(*)::int as n from ig_past_runs')).n;
async function drain(runId) { while (await past.processNext(A.id, runId)); return (await past.listRuns(A.id, { id: runId }))[0]; }
const rule = (over = {}, of = A) => oldRules('', { method: 'POST', token: of.token, body: { name: 'Old price', appliesTo: 'comment', mediaId: POST, keywords: ['price'], action: 'private_reply', dmText: 'Old answer', ...over } });
const convert = async (r, body = {}) => { const x = await post(`/rule/${r.id}/convert`, body); assert.equal(x.status, 201, JSON.stringify(x.body)); return x.body; };

async function client(name, ig) {
  const { encrypt } = require('../src/utils/encryption');
  const r = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: name, email: `${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  await pool.query("update clients set status = 'active' where id = $1", [r.client.id]);
  const acc = await one('insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, $3, $4) returning id', [r.client.id, ig, `acc_${name}`, encrypt('tok')]);
  return { id: r.client.id, token: r.token, accountId: acc.id };
}

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test', AI_IG_LIVE_CLIENTS: '',
    SUPABASE_URL: 'https://storage.test', SUPABASE_SERVICE_ROLE_KEY: 'k',
  });
  global.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('graph.facebook.com')) return fakeGraph(s, opts);
    if (s.startsWith('https://storage.test') && onStorage) await onStorage();
    if (s.startsWith('https://storage.test')) return new Response(JSON.stringify({ signedURL: '/object/sign/x?token=signed' }), { status: 200 });
    if (s.startsWith('http://127.0.0.1')) return realFetch(url, opts);
    return new Response('{}', { status: 404 });
  };
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  past = require('../src/services/igPastComments');
  auto = require('../src/services/igAutomation');
  auditLogRepo = require('../src/repositories/auditLogRepo');
  const { signTeamMemberToken } = require('../src/utils/auth');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  A = await client('scra', IG);
  B = await client('scrb', '17841400000000171');
  agent = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *", [A.id, `scr-agent-${STAMP}@wasi.local`]));
});
after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});
beforeEach(async () => {
  await auto.settle();
  posts = []; onPost = null; onGet = null; onStorage = null;
  for (const t of ['ig_past_runs', 'ig_rules', 'automation_flows', 'ig_sends', 'ig_events', 'ig_conversations']) await pool.query(`delete from ${t}`);
  await pool.query("update ig_accounts set status = 'active'");
  await pool.query(`insert into ig_settings (client_id, hourly_cap, daily_cap) values ($1, 200, 1000)
    on conflict (client_id) do update set hourly_cap = 200, daily_cap = 1000, blocklist = '{}', auto_paused = false`, [A.id]);
});

// --- Matching shared with the browser ---

test('IGB-161: the browser gets the same matching code as the server, and what else listens', async () => {
  const window = {};
  for (const f of ['optOutKeywords.js', 'igMatch.js']) {
    const res = await realFetch(`${base}/${f}`);
    assert.match(res.headers.get('content-type'), /javascript/);
    const source = await res.text();
    assert.equal(source, fs.readFileSync(path.join(__dirname, '..', 'src', 'utils', f), 'utf8'));
    vm.runInNewContext(source, { window });
  }
  const m = window.igMatch;
  assert.deepEqual(Object.keys(m).sort(), Object.keys(require('../src/utils/igMatch')).sort());
  assert.equal(auto.matchRule, require('../src/utils/igMatch').matchRule, 'the server uses it itself');

  const any = await live(doc({ name: 'Any post', starts: [start({ mediaId: null })] }));
  const v = await live();
  await pool.query("update ig_settings set blocklist = '{scam}' where client_id = $1", [A.id]);
  const { blocklist, rules } = await ok('/matching');
  const seen = await ok('/matching', { token: agent });
  assert.deepEqual([seen.blocklist, seen.rules.map((x) => x.name), seen.rules.map((x) => x.id)], [[], [null, null], rules.map((x) => x.id)], 'an Agent gets no blocked words and no names');
  assert.deepEqual([blocklist, rules.map((r) => r.flow_id)], [['scam'], [any.id, v.id]]);
  assert.equal(m.matchRule(rules, { kind: 'comment', text: 'Price?', media_id: POST }).flow_id, v.id, 'one post beats any post');
  assert.equal(m.matchRule(rules, { kind: 'comment', text: 'Price?', media_id: '1' }).flow_id, any.id);
  assert.equal(m.matchRule([m.startRule(start({ words: ['menu'] }), { flow_id: 'draft' })], { kind: 'comment', text: 'the MENU', media_id: POST }).flow_id, 'draft');
  assert.equal(m.blockedWord(blocklist, 'a scam!'), 'scam');
  assert.equal(m.isOptOutMessage('STOP'), true);
  assert.equal((await ok('/matching', { token: B.token })).rules.length, 0);
});

// --- Past comments ---

test('IGB-123: past comments of a draft follow the words in the draft, before anything is live', async () => {
  const v = await create();
  const fits = await comment('U1');
  await comment('U2', 'menu please');
  await comment('U3', 'price', { media: '1' });
  const old = await comment('U4', 'price', { age: 8 * DAY });
  const l = await pastOf(v);
  assert.deepEqual(l.people.map((p) => [p.eventId, p.handle, p.text]), [[fits.id, 'U1', 'price please']]);
  assert.deepEqual([l.version, l.blocked, l.running, l.onInstagram], [v.version, null, null, null]);
  assert.deepEqual(l.message, { publicReply: null, dm: null, flowName: 'Price' });
  assert.ok(!l.people.some((p) => p.eventId === old.id));

  const menu = await ok(`/${v.id}`, { method: 'PUT', body: { version: v.version, doc: { ...v.doc, starts: [start({ words: ['menu'] })] } } });
  assert.deepEqual((await pastOf(menu)).people.map((p) => p.handle), ['U2']);
  assert.deepEqual([posts.length, await runs(), (await one('select count(*)::int as n from ig_rules')).n], [0, 0, 0], 'looking changes nothing');

  // Another live rule for that word answers those people first.
  await rule({ keywords: ['menu'], name: 'Menu rule' });
  assert.match((await pastOf(menu)).skipped[0].reason, /Rule "Menu rule" answers this comment/);

  const anyPost = await create(doc({ starts: [start({ mediaId: null }), start({ kind: 'dm', mediaId: null })] }));
  assert.equal((await call(`/${anyPost.id}/past-comments`)).body.code, 'no_single_post');
});

test('IGB-129: the list can fetch older comments and says how many Instagram counts and shared', async () => {
  const v = await create();
  onGet = (p) => {
    if (p === `/${POST}/comments`) return { data: [{ id: 'g1', text: 'price', timestamp: new Date(Date.now() - DAY).toISOString(), from: { id: 'U7', username: 'seven' }, username: 'seven' }] };
    return p === `/${POST}` ? { comments_count: 3 } : null;
  };
  const l = await ok(`/${v.id}/past-comments?refresh=1`);
  assert.deepEqual([l.imported, l.importError, l.people.map((p) => p.handle)], [1, null, ['seven']]);
  assert.deepEqual([l.onInstagram.counted, l.onInstagram.shared], [3, 1]);
});

test('IGB-129: comments from the webhook count as shared too, each once; other words are counted, not listed', async () => {
  const v = await create();
  const mine = await comment('U1');
  await comment('U2', 'nice'); // stored by the webhook, not in what Instagram returns now
  await comment('U3', 'nice', { media: '1' }); // another post
  const c = (id, words, more) => ({ id, text: words, timestamp: new Date(Date.now() - DAY).toISOString(), from: { id: `F${id}`, username: id }, ...more });
  onGet = (p) => {
    if (p === `/${POST}/comments`) return { data: [c(mine.provider_id, 'price please', { replies: { data: [c('g1r', 'ok')] } }), c('g2', 'nice')] };
    return p === `/${POST}` ? { comments_count: 9 } : null;
  };
  const l = await ok(`/${v.id}/past-comments?refresh=1`);
  assert.deepEqual(l.onInstagram, { counted: 9, shared: 4 });
  assert.deepEqual([l.people.map((p) => p.handle), l.skipped, l.otherWords], [['U1'], [], 2]);
  assert.equal((await pastOf(v)).otherWords, 1, 'without asking Instagram: what is stored');
});

test('IGB-123: "Go live" with two people ticked sends to them and not to the third', async () => {
  const v = await create();
  const [a, b] = [await comment('U1'), await comment('U2')];
  await comment('U3');
  const r = await publish(v, { commentIds: [a.id, b.id] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.status, r.body.past.queued, r.body.past.skipped, r.body.past.reasons], ['live', 2, 0, []]);
  assert.equal(posts.length, 0, 'the answer comes before anything is sent');
  const done = await drain(r.body.past.runId);
  assert.deepEqual([done.status, done.sent, done.ruleId], ['done', 2, r.body.doc.starts[0].id]);
  assert.deepEqual(messages().map((m) => m.body.recipient.comment_id).sort(), [a.provider_id, b.provider_id].sort());
  assert.equal((await one("select count(*)::int as n from audit_log where action = 'ig_past_run_started' and target like $1", [`${A.id}: Instagram automation ${v.id}%`])).n, 1);
  // Without the tick: no "past" in the answer.
  assert.equal('past' in (await publish(r.body)).body, false);
});

test('a comment that cannot be sent to any more is skipped with its reason; "Go live" still happens', async () => {
  const v = await create();
  const good = await comment('U1');
  const old = await comment('U2', 'price', { age: 8 * DAY });
  const other = await comment('U3', 'hello');
  const foreign = await comment('U4', 'price', { of: B });
  const r = (await publish(v, { commentIds: [good.id, old.id, other.id, foreign.id, good.id] })).body;
  assert.deepEqual([r.status, r.past.queued, r.past.skipped], ['live', 1, 3]);
  const why = Object.fromEntries(r.past.reasons.map((x) => [x.commentId, x.reason]));
  assert.match(why[old.id], /More than 7 days/);
  assert.match(why[other.id], /Does not match/);
  assert.equal(why[foreign.id], 'This comment is no longer in Wasi.');
  assert.equal(r.past.reasons.find((x) => x.commentId === foreign.id).handle, null, 'nothing about another account');

  await drain(r.past.runId);
  const w = await create(doc({ name: 'Second', starts: [start({ words: ['offer'] })] }));
  const none = (await publish(w, { commentIds: [old.id] })).body;
  assert.deepEqual([none.status, none.past.queued, none.past.skipped, none.past.runId], ['live', 0, 1, null]);
});

test('IGB-124: a person already served never gets it twice, live or from the list', async () => {
  const v = await live();
  await liveComment('U1');
  await auto.settle();
  assert.equal(messages().length, 1);
  const before1 = await comment('U1', 'price again', { age: DAY });
  const next = await comment('U2');
  const l = await pastOf(v);
  assert.deepEqual(l.people.map((p) => p.eventId), [next.id]);
  const r = await post(`/${v.id}/past-comments`, { version: v.version, commentIds: [before1.id, next.id] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.past.queued, r.body.past.skipped], [1, 1]);
  // U2 comments again while waiting: answered live, then left out of the run.
  await liveComment('U2');
  await auto.settle();
  assert.equal(messages().length, 2);
  const done = await drain(r.body.past.runId);
  assert.deepEqual([done.sent, done.skipped, messages().length], [0, 1, 2]);
});

test('IGB-128: past comments later, only as the live version and with the current version number', async () => {
  const v = await live();
  const c = await comment('U1');
  const send = (body, id = v.id) => post(`/${id}/past-comments`, { version: v.version, commentIds: [c.id], ...body });
  assert.equal((await send({ commentIds: [] })).status, 400);
  assert.equal((await send({ version: v.version - 1 })).body.code, 'version_conflict');
  const draft = await ok(`/${v.id}`, { method: 'PUT', body: { version: v.version, doc: { ...v.doc, name: 'Changed' } } });
  assert.equal((await send({ version: draft.version })).body.code, 'has_unpublished_changes');
  const back = await ok(`/${v.id}/discard-draft`, { method: 'POST', body: { version: draft.version } });
  const paused = await ok(`/${v.id}/pause`, { method: 'POST', body: {} });
  assert.equal((await send({ version: paused.version })).body.code, 'not_live');
  assert.ok(back.version < paused.version);
  const on = await ok(`/${v.id}/resume`, { method: 'POST' });
  assert.equal((await send({ version: on.version })).body.past.queued, 1);
});

test('IGB-126: "Go live" while another run is sending: nothing goes live with the tick, all of it without', async () => {
  const first = await live();
  const c = await comment('U1');
  const run = (await post(`/${first.id}/past-comments`, { version: first.version, commentIds: [c.id] })).body.past;
  assert.equal(run.queued, 1);
  const v = await create(doc({ name: 'Menu', starts: [start({ words: ['menu'] })] }));
  const m = await comment('U2', 'menu');
  const r = await publish(v, { commentIds: [m.id] });
  assert.deepEqual([r.status, r.body.code], [409, 'past_busy']);
  const still = await ok(`/${v.id}`);
  assert.deepEqual([still.status, still.version, await runs()], ['draft', v.version, 1]);
  assert.equal((await publish(v)).status, 200);
});

test('"Go live" and the queue are one transaction: a failure after queueing leaves neither', async () => {
  const v = await create();
  const c = await comment('U1');
  const real = auditLogRepo.record;
  let queued = false;
  auditLogRepo.record = async () => { queued = true; throw new Error('audit is down'); };
  try { assert.equal((await publish(v, { commentIds: [c.id] })).status, 500); } finally { auditLogRepo.record = real; }
  assert.ok(queued);
  const now = await ok(`/${v.id}`);
  assert.deepEqual([now.status, now.publishedAt, now.version, await runs()], ['draft', null, v.version, 0]);
  assert.equal((await one('select count(*)::int as n from ig_rules')).n, 0);
  assert.equal((await publish(v, { commentIds: [c.id] })).body.past.queued, 1);
});

test('two "Go live" at once: one wins, and people are queued once', async () => {
  const v = await create();
  const c = await comment('U1');
  const both = await Promise.all([publish(v, { commentIds: [c.id] }), publish(v, { commentIds: [c.id] })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(both.find((r) => r.status === 409).body.code, 'version_conflict');
  assert.deepEqual([await runs(), (await one('select count(*)::int as n from ig_past_run_items')).n], [1, 1]);
});

// --- Who may ---

test('IGB-140: another account\'s ids are 404 and change nothing', async () => {
  const v = await live();
  const r = await rule({ keywords: ['menu'] });
  const c = await comment('U1');
  const as = { token: B.token };
  for (const x of [
    await call(`/${v.id}/past-comments`, as), await post(`/${v.id}/past-comments`, { version: v.version, commentIds: [c.id] }, as), await publish(v, { commentIds: [c.id] }, as),
    await call(`/rule/${r.id}`, as), await post(`/rule/${r.id}/convert`, {}, as), await call('/rule/not-an-id'), await call(`/rule/${uid()}`),
  ]) assert.equal(x.status, 404, JSON.stringify(x.body));
  // A document of B that names A's rule as its start gets a start of its own.
  await publish(await create(doc({ starts: [start({ id: r.id })] }), as), null, as);
  const row = await one('select client_id, action from ig_rules where id = $1', [r.id]);
  assert.deepEqual([row.client_id, row.action, await runs()], [A.id, 'private_reply', 0]);
});

test('IGB-139: an Agent may look at a rule as an automation, without its files, and change nothing', async () => {
  const f = await file();
  const r = await rule({ fileId: f });
  const v = await live(doc({ starts: [start({ words: ['menu'] })] }));
  const as = { token: agent };
  const seen = await call(`/rule/${r.id}`, as);
  assert.equal(seen.status, 200);
  assert.deepEqual([seen.body.files, JSON.stringify(seen.body).includes(f)], [{}, false]);
  assert.equal(seen.body.doc.steps[1].config.file_name, 'Prices.pdf');
  for (const x of [await call(`/${v.id}/past-comments`, as), await post(`/${v.id}/past-comments`, { version: v.version, commentIds: [uid()] }, as),
    await publish(v, null, as), await post(`/rule/${r.id}/convert`, {}, as)]) assert.equal(x.status, 403);
});

// --- A plain rule as an automation ---

test('IGB-146: a rule opens as steps: reply, file, invitation; looking changes nothing', async () => {
  const f = await file();
  const r = await rule({ action: 'both', replyText: 'Sent!', replyVariants: ['Check your messages'], fileId: f, inviteFollow: true, enabled: false });
  const before1 = await one('select * from ig_rules where id = $1', [r.id]);
  const v = await ok(`/rule/${r.id}`);
  assert.deepEqual([v.kind, v.id, v.name, v.status, v.convertible, v.why, v.draftId], ['rule', r.id, 'Old price', 'paused', true, null, null]);
  assert.deepEqual(v.doc.starts, [{ id: r.id, kind: 'comment', mediaId: POST, words: ['price'], publicReply: { on: true, texts: ['Sent!', 'Check your messages'] } }]);
  assert.deepEqual(v.doc.steps.map((s) => [s.type, s.config.body || s.config.file_id]), [
    ['send_text', 'Old answer\n\nReply "PDF" to get it.'], ['send_media', f], ['send_text', 'Follow us for more like this.\n\nhttps://www.instagram.com/acc_scra/']]);
  assert.equal(v.doc.steps[2].config.skip_followers, true);
  assert.deepEqual([v.doc.entry, v.doc.edges.length, v.files[f].name], [v.doc.steps[0].id, 2, 'Prices.pdf']);
  assert.deepEqual(v.problems, []);
  assert.ok(v.advice.some((a) => a.code === 'replaces_rule'));
  assert.deepEqual(await one('select * from ig_rules where id = $1', [r.id]), before1);

  const dmRule = await ok(`/rule/${(await rule({ appliesTo: 'dm', mediaId: null, action: 'dm_reply', dmText: null, replyText: 'Rs 38', fileId: f })).id}`);
  assert.deepEqual([dmRule.convertible, dmRule.doc.steps.map((s) => s.type), dmRule.doc.steps[0].config.body], [true, ['send_text', 'send_media'], 'Rs 38']);
});

test('IGB-147: a rule with something no step can do keeps its own form and says why', async () => {
  const f = await file();
  const img = await file('image');
  const dmBase = { appliesTo: 'dm', mediaId: null, action: 'dm_reply', dmText: null, replyText: 'Hi' };
  const cases = [
    [{ dmVariants: ['Second'] }, /takes turns/], [{ fileId: f, reminderHours: 4 }, /reminder/], [{ fileId: f, askWhatsapp: true }, /WhatsApp number/],
    [{ action: 'public_reply', dmText: null, replyText: 'Hi' }, /only replies under/],
    [{ ...dmBase, quickReplies: ['Yes'] }, /quick reply/],
    [{ ...dmBase, cards: [{ title: 'Cake', imageFileId: img, buttons: [] }] }, /cards/],
  ];
  for (const [over, why] of cases) {
    const r = await rule(over);
    const v = await ok(`/rule/${r.id}`);
    assert.equal(v.convertible, false, JSON.stringify(over));
    assert.match(v.why, why);
    assert.equal((await post(`/rule/${r.id}/convert`, {})).body.code, 'not_convertible');
  }
  assert.equal((await one('select count(*)::int as n from automation_flows')).n, 0);
});

test('converting: the rule runs on until "Go live", then the automation has its place', async () => {
  const r = await rule({ priority: 3 });
  const made = (await one('select created_at from ig_rules where id = $1', [r.id])).created_at;
  const shown = await ok(`/rule/${r.id}`);
  const v = await convert(r, { doc: { ...shown.doc, steps: [{ ...shown.doc.steps[0], config: { body: 'New answer' } }] } });
  assert.deepEqual([v.status, v.fromRuleId, 'fromRule' in v.doc], ['draft', r.id, false]);
  const again = await post(`/rule/${r.id}/convert`, {});
  assert.deepEqual([again.status, again.body.code, again.body.automationId], [409, 'already_a_draft', v.id]);
  const list = (await ok('')).automations;
  assert.deepEqual([list.find((x) => x.kind === 'rule').draftId, list.find((x) => x.kind === 'automation').fromRuleId], [v.id, r.id]);

  await liveComment('U1');
  await auto.settle();
  assert.equal(messages()[0].body.message.text, 'Old answer');

  // Saving keeps the link; changing the rule meanwhile is told.
  await oldRules(`/${r.id}`, { method: 'PUT', body: { ...r, dmText: 'Newer old answer' } });
  const saved = await ok(`/${v.id}`, { method: 'PUT', body: { version: v.version, doc: v.doc } });
  assert.equal(saved.fromRuleId, r.id);
  assert.ok(saved.advice.some((a) => a.code === 'rule_changed'));
  assert.ok(!saved.advice.some((a) => a.code === 'same_word'), 'the rule it replaces is no rival');

  const refused = await publish(saved);
  assert.deepEqual([refused.status, refused.body.code, refused.body.ruleVersion], [409, 'rule_changed', saved.fromRuleVersion]);
  assert.equal((await one('select action from ig_rules where id = $1', [r.id])).action, 'private_reply');
  const done = (await post(`/${v.id}/publish`, { version: saved.version, ruleVersion: saved.fromRuleVersion })).body;
  assert.deepEqual([done.status, done.fromRuleId, done.doc.starts[0].id], ['live', null, r.id]);
  const row = await one('select * from ig_rules where client_id = $1', [A.id]);
  assert.deepEqual([row.id, row.action, row.flow_id, row.priority, row.enabled, row.created_at], [r.id, 'start_flow', v.id, 3, true, made]);
  assert.equal((await call(`/rule/${r.id}`)).body.code, 'is_automation');
  assert.deepEqual((await ok('')).automations.map((x) => x.kind), ['automation']);

  // Once a day keeps counting: U1 had the rule's answer on this post, U2 had nothing.
  await liveComment('U1');
  await liveComment('U2');
  await auto.settle();
  assert.deepEqual(messages().map((m) => m.body.message.text), ['Old answer', 'New answer']);
  assert.equal((await one("select extra->>'code' as code from ig_sends where status = 'skipped'")).code, 'already_got_it');
});

test('converting a rule that is deleted, or a draft that is deleted, breaks nothing', async () => {
  const r = await rule();
  const v = await convert(r);
  await ok(`/${v.id}`, { method: 'DELETE' });
  assert.equal((await one('select action from ig_rules where id = $1', [r.id])).action, 'private_reply');
  const w = await convert(r);
  await call(`/${r.id}`, { method: 'DELETE', root: '/api/instagram/rules' });
  const done = await publish(w);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.status, 'live');
  // The start was taken out and a new one added: the rule is replaced all the same.
  const s = await rule({ keywords: ['menu'] });
  const x = await convert(s, { doc: doc({ starts: [start({ words: ['menu', 'card'] })] }) });
  assert.equal((await publish(x)).body.doc.starts[0].id, s.id);
});

test('a copy of a converted draft does not replace the rule', async () => {
  const r = await rule();
  const v = await convert(r);
  const copy = await ok(`/${v.id}/duplicate`, { method: 'POST' });
  assert.equal(copy.fromRuleId, null);
  assert.equal((await publish(copy)).status, 200);
  assert.equal((await one('select action from ig_rules where id = $1', [r.id])).action, 'private_reply');
});

test('comments arriving while a rule is converted: each person gets exactly one answer', async () => {
  const r = await rule();
  const s = text('New answer');
  const v = await convert(r, { doc: doc({ steps: [s], entry: s.id, starts: [start({ id: r.id })] }) });
  onPost = () => new Promise((done) => { setTimeout(done, 20); });
  const people = Array.from({ length: 16 }, (_, i) => `U${100 + i}`);
  const arriving = people.map((who, i) => new Promise((done) => { setTimeout(done, i * 12); }).then(() => liveComment(who)));
  await new Promise((done) => { setTimeout(done, 60); });
  assert.equal((await publish(v)).status, 200);
  await Promise.all(arriving);
  await auto.settle();
  const { rows } = await pool.query("select c.ig_user_id as who, count(*)::int as n from ig_sends s join ig_conversations c on c.id = s.conversation_id where s.status = 'sent' group by 1");
  assert.deepEqual(rows.map((x) => x.who).sort(), [...people].sort());
  assert.ok(rows.every((x) => x.n === 1), JSON.stringify(rows));
  await liveComment('U999');
  await auto.settle();
  assert.equal(messages().at(-1).body.message.text, 'New answer');
});

test('IGB-148: a "Send me the PDF" button or the typed word from before the conversion still brings the file', async () => {
  const f = await file();
  const r = await rule({ fileId: f });
  await liveComment('U1');
  await liveComment('U2');
  await auto.settle();
  const button = messages()[0].body.message.quick_replies[0];
  const v = (await publish(await convert(r))).body;
  assert.equal(v.status, 'live');
  // The old Rules tab saving the start again (its on/off switch) keeps it too.
  const [shown] = (await oldRules('')).rules;
  assert.deepEqual([shown.file, shown.dmText], [null, null]);
  await oldRules(`/${r.id}`, { method: 'PUT', body: { ...shown, enabled: true } });
  posts = [];
  await dm('U1', { text: button.title, quick_reply: { payload: button.payload } });
  await dm('U2', { text: 'pdf' });
  await auto.settle();
  const files = await pool.query("select c.ig_user_id as who from ig_sends s join ig_conversations c on c.id = s.conversation_id where s.file_id = $1 and s.status = 'sent' order by 1", [f]);
  assert.deepEqual(files.rows.map((x) => x.who), ['U1', 'U2']);
  assert.equal((await one('select count(*)::int as n from ig_conversations where ai_handover_reason is not null')).n, 0);
});

test('past comments of a converted rule: people who got the rule are left out, before and after "Go live"', async () => {
  const r = await rule();
  await liveComment('U1');
  await auto.settle();
  const again = await comment('U1', 'price again', { age: DAY });
  const c = await comment('U2');
  const v = await convert(r);
  const l = await pastOf(v);
  assert.deepEqual([l.people.map((p) => p.eventId), l.rule.id], [[c.id], r.id]);
  const done = (await publish(v, { commentIds: [again.id, c.id] })).body;
  assert.deepEqual([done.past.queued, done.past.skipped], [1, 1]);
  assert.equal((await drain(done.past.runId)).sent, 1);
});

// --- After the QA round ---

test('an old Rules tab cannot turn a converted rule back, also not in the moment of "Go live"', async () => {
  const r = await rule();
  const v = await convert(r);
  assert.equal((await publish(v)).status, 200);
  const old = { root: '/api/instagram/rules' };
  const put = (id, body) => call(`/${id}`, { ...old, method: 'PUT', body });
  const stale = await put(r.id, { ...r, dmText: 'Old tab' });
  assert.deepEqual([stale.status, stale.body.code], [409, 'is_automation']);
  assert.equal((await ok(`/${v.id}`)).doc.starts.length, 1);
  // Its own on/off switch in the Rules tab still works.
  const [shown] = (await oldRules('')).rules;
  assert.equal((await put(r.id, { ...shown, enabled: false })).status, 200);

  // The rule was read before "Go live" committed; the write waits for that row.
  for (const method of ['PUT', 'DELETE']) {
    const x = await rule({ keywords: [`race${method}`] });
    const flow = await one("insert into automation_flows (client_id, name, channel, status, published_at) values ($1, 'Race', 'instagram', 'active', now()) returning id", [A.id]);
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query("update ig_rules set action = 'start_flow', flow_id = $2 where id = $1", [x.id, flow.id]);
      const waiting = call(`/${x.id}`, { ...old, method, ...(method === 'PUT' && { body: { ...x, dmText: 'Late' } }) });
      while (!(await one("select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like '%ig_rules%'"))) await new Promise((done) => { setTimeout(done, 20); });
      await db.query('commit');
      assert.equal((await waiting).status, 409, method);
    } finally { db.release(); }
    assert.equal((await one('select action from ig_rules where id = $1', [x.id])).action, 'start_flow');
  }
});

test('a rule switched off after the draft was made goes live only by somebody who was told', async () => {
  const r = await rule();
  const v = await convert(r);
  await oldRules(`/${r.id}`, { method: 'PUT', body: { ...r, enabled: false } });
  const no = await publish(v);
  assert.deepEqual([no.status, no.body.code], [409, 'rule_changed']);
  assert.match(no.body.error, /switched off/);
  const seen = await ok(`/${v.id}`);
  assert.ok(seen.advice.some((a) => a.code === 'rule_changed') && /off now/.test(seen.advice.find((a) => a.code === 'replaces_rule').message));
  // Changed once more after that: told again.
  await oldRules(`/${r.id}`, { method: 'PUT', body: { ...r, enabled: false, dmText: 'Again' } });
  assert.equal((await post(`/${v.id}/publish`, { version: v.version, ruleVersion: seen.fromRuleVersion })).body.code, 'rule_changed');
  const now = (await publish(v)).body.ruleVersion;
  assert.equal((await post(`/${v.id}/publish`, { version: v.version, ruleVersion: now })).body.status, 'live');
});

const filesSent = async (who) => (await pool.query("select s.file_id from ig_sends s join ig_conversations c on c.id = s.conversation_id where c.ig_user_id = $1 and s.file_id is not null and s.status = 'sent' order by s.created_at", [who])).rows.map((x) => x.file_id);
const flagged = async (who) => (await one('select ai_handover_reason as why from ig_conversations where ig_user_id = $1', [who])).why;

test('a file replaced while converting: nobody gets the old one, by button or by word', async () => {
  const [f1, f2] = [await file(), await file()];
  const r = await rule({ fileId: f1 });
  for (const who of ['U1', 'U2', 'U3']) await liveComment(who);
  await auto.settle();
  const button = messages()[0].body.message.quick_replies[0];
  const v = await convert(r);
  const steps = v.doc.steps.map((s) => (s.type === 'send_media' ? { ...s, config: { ...s.config, file_id: f2 } } : s));
  const saved = await ok(`/${v.id}`, { method: 'PUT', body: { version: v.version, doc: { ...v.doc, steps } } });
  const on = (await publish(saved)).body;
  await dm('U1', { text: button.title, quick_reply: { payload: button.payload } });
  await dm('U2', { text: 'PDF' });
  await auto.settle();
  assert.deepEqual([await filesSent('U1'), await filesSent('U2')], [[f2], [f2]]);

  // Served by the automation since: the word belongs to its steps, the old offer is closed.
  await pool.query("update ig_sends set created_at = now() - interval '2 days'");
  await liveComment('U3');
  await auto.settle();
  await dm('U3', { text: 'PDF' });
  await auto.settle();
  assert.deepEqual(await filesSent('U3'), [f2]);
  await dm('U3', { text: 'pdf' });
  await auto.settle();
  assert.deepEqual(await filesSent('U3'), [f2], 'no second file from the old offer');

  // No file any more: the team is asked, nothing old goes out.
  const text1 = on.doc.steps[0];
  const none = await ok(`/${v.id}`, { method: 'PUT', body: { version: on.version, doc: { ...on.doc, steps: [text1], edges: [] } } });
  assert.equal((await publish(none)).status, 200);
  await dm('U1', { text: button.title, quick_reply: { payload: button.payload } });
  await auto.settle();
  assert.deepEqual(await filesSent('U1'), [f2]);
  assert.match(await flagged('U1'), /no longer sends/);
});

test('a converted comment rule turned into a message start keeps the row its buttons point at', async () => {
  const f = await file();
  const r = await rule({ fileId: f });
  await liveComment('U1');
  await auto.settle();
  const button = messages()[0].body.message.quick_replies[0];
  const v = await convert(r);
  const asDm = { kind: 'dm', mediaId: null, words: ['price'], publicReply: { on: false, texts: [] } }; // a new start, without the id
  const on = (await publish(await ok(`/${v.id}`, { method: 'PUT', body: { version: v.version, doc: { ...v.doc, starts: [asDm] } } }))).body;
  assert.deepEqual([on.doc.starts.length, on.doc.starts[0].id, on.doc.starts[0].kind], [1, r.id, 'dm']);
  // The same later, when the automation is already live.
  const next = (await publish(await ok(`/${v.id}`, { method: 'PUT', body: { version: on.version, doc: { ...on.doc, starts: [{ ...asDm, kind: 'story' }] } } }))).body;
  assert.equal(next.doc.starts[0].id, r.id);
  await dm('U1', { text: button.title, quick_reply: { payload: button.payload } });
  await auto.settle();
  assert.deepEqual(await filesSent('U1'), [f]);
});

test('three times the same word by message gets one answer; answering a question is not held back', async () => {
  const one1 = text('It is Rs 38.');
  await live(doc({ starts: [start({ kind: 'dm', mediaId: null })], steps: [one1], entry: one1.id }));
  for (let i = 0; i < 3; i += 1) { await dm('U1', { text: 'price' }); await auto.settle(); }
  assert.equal(messages().length, 1);
  assert.equal((await one("select count(*)::int as n from ig_sends where status = 'skipped' and extra->>'code' = 'just_answered'")).n, 2);
  await pool.query("update contact_flow_state set created_at = now() - interval '11 minutes'");
  await dm('U1', { text: 'price' });
  await auto.settle();
  assert.equal(messages().length, 2, 'after 10 minutes again');

  const [ask, bye] = [{ id: uid(), type: 'send_interactive_buttons', config: { body: 'Which size?', buttons: [{ id: 'a', title: 'price' }, { id: 'b', title: 'Big' }] } }, text('Thank you')];
  await live(doc({ name: 'Ask', starts: [start({ kind: 'dm', mediaId: null, words: ['size'] })], entry: ask.id, steps: [ask, bye], edges: ['a', 'b'].map((value) => ({ from: ask.id, to: bye.id, type: 'button_id', value })) }));
  posts = [];
  await dm('U2', { text: 'size' });
  await dm('U2', { text: 'price' });
  await auto.settle();
  assert.deepEqual(messages().map((m) => m.body.message.text), ['Which size?', 'Thank you'].map((t, i) => (i ? t : messages()[0].body.message.text)));
});

test('past comments: the list and "Go live" agree about somebody who got the rule, also when the start was made anew', async () => {
  const r = await rule();
  await liveComment('U1');
  await auto.settle();
  const again = await comment('U1', 'price again', { age: DAY });
  const v = await convert(r, { doc: doc() }); // its start has no id
  assert.deepEqual((await pastOf(v)).people, []);
  const c = await comment('U2');
  assert.equal((await publish(v, { commentIds: [] })).status, 400, 'nobody chosen is a mistake, not "Go live"');
  assert.equal((await ok(`/${v.id}`)).status, 'draft');
  const past1 = (await publish(v, { commentIds: [again.id, c.id] })).body.past;
  assert.deepEqual([past1.queued, past1.reasons.map((x) => x.commentId)], [1, [again.id]]);
});

test('the files served to everybody hold words and code only', async () => {
  for (const f of ['optOutKeywords.js', 'igMatch.js']) assert.doesNotMatch(await (await realFetch(`${base}/${f}`)).text(), /in production|CLAUDE\.md|verified|native speaker|build plan|\d+ contacts/i);
});

// --- Asked again after a lost answer ---
test('IGB-160: the same new automation sent twice is one draft; the answer says which save it holds', async () => {
  const id = uid(); const [s1, s2] = [uid(), uid()];
  const r1 = await ok('', { method: 'POST', body: { id, saveId: s1, doc: doc() } });
  const r2 = await ok('', { method: 'POST', body: { id, saveId: s2, doc: doc({ name: 'Typed since' }) } });
  assert.deepEqual([r1.id, r2.id, r1.version, r2.version, r1.saveId, r2.saveId, r2.name], [id, id, r1.version, r1.version, s1, s1, 'Price']);
  assert.equal((await ok('')).automations.length, 1);
  const r3 = await ok(`/${id}`, { method: 'PUT', body: { version: r2.version, saveId: s2, doc: { ...r2.doc, name: 'Typed since' } } });
  assert.deepEqual([r3.saveId, r3.name, 'saveId' in r3.doc], [s2, 'Typed since', false]);
  const again = await call(`/${id}`, { method: 'PUT', body: { version: r2.version, saveId: uid(), doc: r2.doc } });
  assert.deepEqual([again.status, again.body.code], [409, 'version_conflict']);
  assert.equal((await ok(`/${id}`)).saveId, s2);
  assert.equal((await publish(r3)).body.saveId, null, 'nothing unsaved in a live one');
  assert.equal((await post('', { id, doc: doc() }, { token: B.token })).status, 404, 'not of another account');
  assert.equal((await post('', { id: 'x', doc: doc() })).status, 400);
  assert.equal((await ok('')).automations.length, 1);
});
test('IGB-160: two of the same at the same moment are one draft', async () => {
  const id = uid();
  const out = await Promise.all([1, 2, 3].map(() => post('', { id, saveId: uid(), doc: doc() })));
  assert.deepEqual(out.map((r) => [r.status, r.body.id]), Array(3).fill([201, id]));
  assert.equal(new Set(out.map((r) => r.body.saveId)).size, 1);
});
test('IGB-160: converting a rule twice with the same id gives the same draft; another id is still refused', async () => {
  const r = await rule(); const id = uid();
  const v = await convert(r, { id, saveId: uid() });
  const again = await convert(r, { id, saveId: uid() });
  assert.deepEqual([v.id, again.id, again.saveId], [id, id, v.saveId]);
  const other = await post(`/rule/${r.id}/convert`, { id: uid() });
  assert.deepEqual([other.status, other.body.code, other.body.automationId], [409, 'already_a_draft', id]);
});
test('IGB-161: what "Test" is told besides words: whether anything is sent at all; a button named Stop is advice', async () => {
  assert.deepEqual((await ok('/matching')).sending, { paused: false, connected: true });
  await pool.query('update ig_settings set auto_paused = true where client_id = $1', [A.id]);
  assert.deepEqual((await ok('/matching', { token: agent })).sending, { paused: true, connected: true });
  const b = text('Bye'); const pick = (title) => ({ id: uid(), type: 'send_interactive_buttons', config: { body: 'More?', buttons: [{ id: 'x', title }] } });
  for (const [title, told] of [['STOP!', true], ['Unsubscribe', true], ['Quit', false]]) {
    const p = pick(title); const last = { ...b, id: uid() };
    const v = await create(doc({ entry: p.id, steps: [p, last], edges: [{ from: p.id, to: last.id, type: 'button_id', value: 'x' }] }));
    assert.equal(v.advice.some((t) => t.code === 'button_stops' && t.stepId === p.id), told, title);
  }
});
test('IGB-161: "talk to a person", STOP and "no": one code for the server and the Test', async () => {
  const m = require('../src/utils/igMatch');
  const word = { applies_to: 'dm', keywords: ['Agent'] }; const q = { type: 'capture_reply', config: { body: 'Are you a buyer or an agent?' } };
  const pick = { type: 'send_interactive_buttons', config: { buttons: [{ id: '1', title: 'Quit' }, { id: '2', title: 'Stop' }, { id: '3', title: 'No' }] } };
  assert.deepEqual([m.goesToTeam('agent', 'dm', []), m.goesToTeam('agent', 'dm', [word]), m.goesToTeam('agent', 'story_reply', [word]), m.goesToTeam('Agent', 'dm', [], q), m.goesToTeam('human', 'dm', [], q)], [true, false, true, false, true]);
  assert.deepEqual([m.meansStop('quit'), m.meansStop('quit', pick), m.meansStop('quit now', pick), m.meansStop('Stop', pick), m.meansStop('Stop', pick, true), m.meansStop('Quit', pick, true)], [true, false, false, true, true, false]);
  assert.deepEqual([m.refuses('no', { type: 'send_text' }), m.refuses('no', pick, true), m.refuses('nope', pick, true), m.refuses('nope', pick, false), m.refuses('no', q, true), m.refuses('no', undefined)], [true, false, true, false, false, false]);
});

test('Go live with a file, refused after the check of the file: nothing is live, also when another request took the connection meanwhile', async () => {
  const s = text('Here it is.');
  const f = { id: uid(), type: 'send_media', config: { file_id: await file() } };
  const v = await create(doc({ starts: [start({ kind: 'dm', mediaId: null })], steps: [s, f], entry: s.id, edges: [{ from: s.id, to: f.id, type: 'always' }] }));
  await pool.query("insert into ig_rules (client_id, name, applies_to, keywords, action, reply_text) select $1, 'r' || i, 'dm', array['w' || i], 'public_reply', 'x' from generate_series(1, 100) i", [A.id]);
  const held = [];
  onStorage = async () => { held.push(await pool.connect()); }; // the connection the request just gave back
  let r;
  try { r = await publish(v); } finally { held.forEach((c) => c.release()); }
  assert.ok(held.length > 0, 'the file was checked');
  assert.deepEqual([r.status, r.body.code], [409, 'too_many_rules']);
  const flow = await one('select status, published_at from automation_flows where id = $1', [v.id]);
  assert.deepEqual([flow.status, flow.published_at], ['draft', null]);
  assert.equal((await one('select count(*)::int as n from ig_rules where flow_id = $1', [v.id])).n, 0);
});

test('Past comments: one that clean-up would hide now gets nothing; a phone number is still a lead', async () => {
  await comment('U_spam', 'price? bit.ly/x');
  const lead = await comment('U_lead', 'price 9876543210');
  const cleanup = require('../src/services/igCommentCleanup');
  await pool.query('insert into ig_settings (client_id, cleanup) values ($1, $2) on conflict (client_id) do update set cleanup = excluded.cleanup', [A.id, JSON.stringify({ ...cleanup.DEFAULTS, on: true, phones: true })]);
  try {
    const list = await past.eligible(A.id, { ...(await one("insert into ig_rules (client_id, name, applies_to, media_id, keywords, action, dm_text) values ($1, 'P', 'comment', $2, '{price}', 'private_reply', 'Hi') returning *", [A.id, POST])) }, await auto.getSettings(A.id));
    assert.deepEqual(list.people.map((x) => x.eventId), [lead.id]);
    assert.deepEqual(list.skipped.map((x) => x.reason), ['Clean-up hides comments like this one.']);
  } finally { await pool.query('update ig_settings set cleanup = null where client_id = $1', [A.id]); }
});
