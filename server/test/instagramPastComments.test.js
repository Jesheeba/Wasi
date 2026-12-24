// Send a comment rule to past comments (build-docs/features/instagram-past-comments.md).
// Real embedded Postgres; Meta faked by stubbing fetch for graph.facebook.com.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000160';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let past; let auto; let flowEngine;
let A; let B; // { id, token, accountId }

let posts = []; // what Wasi sent to Meta
let gets = [];
let onPost = null; // (path, body) => { status, body } to override
let onGet = null;
function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if (method === 'GET') {
    gets.push({ path: p, search: Object.fromEntries(url.searchParams) });
    const r = onGet && onGet(p, url);
    if (r) return json(r.error ? 400 : 200, r);
    if (/^\/IGSID/.test(p)) return json(200, { username: `user_${p.slice(1)}` });
  }
  if (method === 'POST') {
    posts.push({ path: p, search: Object.fromEntries(url.searchParams), body: opts.body ? JSON.parse(opts.body) : null });
    const r = onPost && onPost(p);
    if (r) return json(400, r);
    return json(200, { id: `out.${posts.length}`, message_id: `mid.out.${posts.length}` });
  }
  return json(404, { error: { message: `unknown ${method} ${p}` } });
}
const refuse = (message) => () => ({ error: { message, code: 100 } });

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const api = async (path, { token = A.token, method = 'GET', body } = {}) => {
  const res = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  const sig = `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
  await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  await auto.settle();
}

let n = 0;
// A stored comment, `age` ms old, by `who`; returns its event row.
async function comment(who, text = 'price please', { age = 2 * DAY, media = 'M1', of = A, own = false, provider } = {}) {
  n += 1;
  const at = new Date(Date.now() - age);
  const conv = own ? null : await one(
    `insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at) values ($1, $2, $3, $4, $5)
     on conflict (account_id, ig_user_id) do update set handle = excluded.handle returning id`, [of.id, of.accountId, who, `h_${who}`, at]);
  return one(
    `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, is_own, occurred_at, created_at)
     values ($1, $2, $3, 'comment', $4, $5, $6, $7, $8, $9, $10, $10) returning *`,
    [of.id, of.accountId, conv?.id || null, provider || `c.${n}`, who, `h_${who}`, text, media, own, at]);
}
async function rule(over = {}, of = A) {
  const r = await api('/rules', { token: of.token, method: 'POST', body: { name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'private_reply', dmText: 'It is Rs 38.', ...over } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
async function flow(steps, edges = [], status = 'active') {
  const f = await one("insert into automation_flows (client_id, name, channel, status) values ($1, 'Lead flow', 'instagram', $2) returning id", [A.id, status]);
  const ids = [];
  for (const [type, config] of steps) ids.push((await one('insert into flow_nodes (client_id, flow_id, type, config) values ($1, $2, $3, $4) returning id', [A.id, f.id, type, JSON.stringify(config || {})])).id);
  for (const [from, to, type = 'always'] of edges) await pool.query('insert into flow_edges (client_id, flow_id, from_node_id, to_node_id, condition_type) values ($1, $2, $3, $4, $5)', [A.id, f.id, ids[from], ids[to], type]);
  await pool.query('update automation_flows set entry_node_id = $2 where id = $1', [f.id, ids[0]]);
  return f.id;
}
const flowRule = (flowId) => rule({ action: 'start_flow', dmText: null, flowId });
const settings = (over = {}) => pool.query(
  `insert into ig_settings (client_id, hourly_cap, daily_cap, blocklist, auto_paused) values ($1, $2, $3, $4, $5)
   on conflict (client_id) do update set hourly_cap = $2, daily_cap = $3, blocklist = $4, auto_paused = $5`,
  [A.id, over.hourly ?? 200, over.daily ?? 1000, over.blocklist ?? [], over.paused ?? false]);
const list = async (r) => { const x = await api(`/rules/${r.id}/past-comments`); assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body; };
const versionOf = async (r) => { const row = await past.findRule(A.id, r.id); return row && past.ruleVersion(row); };
const send = async (r, events, extra = {}) => api(`/rules/${r.id}/past-comments`, { method: 'POST', body: { eventIds: events.map((e) => e.id), confirm: true, version: await versionOf(r), ...extra } });
async function started(r, events) {
  const x = await send(r, events);
  assert.equal(x.status, 201, JSON.stringify(x.body));
  return x.body;
}
const view = async (run) => (await past.listRuns(A.id, { id: run.id }))[0];
// The run's own item function until nothing more may go now (tick() without the timer).
async function drain(run, max = 100) {
  let sent = 0;
  while (sent < max && await past.processNext(A.id, run.id)) sent += 1;
  return view(run);
}
const item = (run, ev) => one('select * from ig_past_run_items where run_id = $1 and event_id = $2', [run.id, ev.id]);
const sentRow = (ev, over = {}) => pool.query(
  `insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, rule_id, status, created_at)
   values ($1, $2, $3, $4, $5, 'x', $6, $7, 'sent', now() - $8 * interval '1 second')`,
  [A.id, A.accountId, ev.conversation_id, over.noEvent ? null : ev.id, over.channel || 'public', over.source || 'rule', over.ruleId || null, over.ago ?? 3600 * 30]);

async function client(name, ig) {
  const { encrypt } = require('../src/utils/encryption');
  const r = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: name, email: `${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  await pool.query("update clients set status = 'active' where id = $1", [r.client.id]);
  const acc = await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, $3, $4) returning id", [r.client.id, ig, `acc_${name}`, encrypt('tok')]);
  return { id: r.client.id, token: r.token, accountId: acc.id };
}

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test', AI_IG_LIVE_CLIENTS: '', SUPABASE_URL: 'https://storage.test', SUPABASE_SERVICE_ROLE_KEY: 'k',
  });
  global.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('graph.facebook.com')) return fakeGraph(s, opts);
    if (s.startsWith('https://storage.test')) return { ok: true, status: 200, json: async () => ({ signedURL: '/object/sign/x?token=signed' }), text: async () => '{}' };
    if (s.startsWith('http://127.0.0.1')) return realFetch(url, opts);
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  past = require('../src/services/igPastComments');
  auto = require('../src/services/igAutomation');
  flowEngine = require('../src/services/flowEngine');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  A = await client('pasta', IG);
  B = await client('pastb', '17841400000000161');
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

beforeEach(async () => {
  posts = []; gets = []; onPost = null; onGet = null;
  for (const t of ['ig_past_runs', 'ig_rules', 'automation_flows', 'ig_sends', 'ig_events', 'ig_conversations']) await pool.query(`delete from ${t}`);
  await pool.query("update ig_accounts set status = 'active'");
  await pool.query("update clients set status = 'active', instagram_enabled = true");
  await settings();
});

test('AC1: listing sends nothing; POST without confirm: true is 400', async () => {
  const r = await rule();
  const ev = await comment('U1');
  const l = await list(r);
  assert.deepEqual(l.people.map((p) => [p.eventId, p.handle, p.text]), [[ev.id, 'h_U1', 'price please']]);
  assert.equal(new Date(l.people[0].expiresAt) - new Date(l.people[0].at), 7 * DAY);
  assert.deepEqual(l.rule, { id: r.id, name: 'Price', action: 'private_reply', matchesAny: false, version: await versionOf(r) });
  assert.deepEqual(l.message, { publicReply: null, dm: 'It is Rs 38.', flowName: null });
  assert.deepEqual([l.blocked, l.imported, l.importError, l.running], [null, 0, null, null]);
  for (const confirm of [undefined, false, 'true']) assert.equal((await send(r, [ev], { confirm })).status, 400);
  assert.equal((await send(r, [])).status, 400, 'nobody chosen');
  assert.equal((await one('select count(*)::int as n from ig_past_runs where client_id = $1', [A.id])).n, 0);
  assert.deepEqual([posts.length, gets.length], [0, 0]);
});

test('AC2: a 2-day-old comment gets the DM once; pressing again sends nothing', async () => {
  const r = await rule();
  const ev = await comment('U1');
  const run = await started(r, [ev]);
  assert.deepEqual([run.status, run.total, run.pending, run.sent, run.waiting], ['running', 1, 1, 0, null]);
  assert.equal(posts.length, 0, 'POST itself sends nothing');
  const done = await drain(run);
  assert.deepEqual([done.status, done.sent, done.pending], ['done', 1, 0]);
  assert.ok(done.finishedAt);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, `/${IG}/messages`);
  assert.deepEqual(posts[0].body.recipient, { comment_id: ev.provider_id });
  assert.equal(posts[0].body.message.text, 'It is Rs 38.');
  assert.equal((await list(r)).skipped[0].reason, 'This comment was already answered.');
  assert.equal((await send(r, [ev])).status, 400, 'nobody left');
  await drain(run);
  assert.equal(posts.length, 1);
  const audit = await one("select target from audit_log where action = 'ig_past_run_started' and actor_id::text = $1 order by created_at desc limit 1", [A.id]);
  assert.match(audit.target, /"Price" to 1 past comment/);
});

test('AC3: a start-flow rule sends the first message, and the flow goes on when they answer', async () => {
  const f = await flow([['send_text', { body: 'Which city?' }], ['send_text', { body: 'Thank you!' }]], [[0, 1]]);
  const r = await flowRule(f);
  const ev = await comment('IGSID1');
  assert.equal((await list(r)).message.flowName, 'Lead flow');
  const done = await drain(await started(r, [ev]));
  assert.deepEqual([done.status, done.sent], ['done', 1]);
  assert.deepEqual(posts[0].body, { recipient: { comment_id: ev.provider_id }, message: { text: 'Which city?' } });
  await webhook({ messaging: [{ sender: { id: 'IGSID1' }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: `m.${STAMP}`, text: 'Madurai' } }] });
  assert.equal(posts[1]?.body.message.text, 'Thank you!');
});

test('AC3: a flow whose first message Meta refused counts as failed, not sent', async () => {
  const r = await flowRule(await flow([['send_text', { body: 'Hi' }]]));
  const ev = await comment('U1');
  onPost = refuse('The comment is on a live video');
  const run = await started(r, [ev]);
  const done = await drain(run);
  assert.deepEqual([done.status, done.sent, done.failed], ['done', 0, 1]);
  assert.match((await item(run, ev)).reason, /live video/);
});

// Each reason: `make` changes a person who could be sent to into one who can't.
const REASONS = {
  'older than 7 days': [(ev) => pool.query("update ig_events set occurred_at = now() - interval '8 days' where id = $1", [ev.id]), /7 days/, { hidden: true }],
  'another post': [(ev) => pool.query("update ig_events set media_id = 'M2' where id = $1", [ev.id]), /another post/, { hidden: true, rule: { mediaId: '1' }, media: '1' }],
  'keywords do not match': [(ev) => pool.query("update ig_events set text = 'nice photo' where id = $1", [ev.id]), /keywords/, { hidden: true }],
  'blocked word': [() => settings({ blocklist: ['please'] }), /blocked word: "please"/],
  'answered publicly by a rule': [(ev) => sentRow(ev), /already answered/],
  'answered in DM by a person': [(ev) => sentRow(ev, { channel: 'private', source: 'human' }), /already answered/],
  'answered by a flow': [(ev) => sentRow(ev, { channel: 'private', source: 'flow' }), /already answered/],
  'answered from the Instagram app': [async (ev) => {
    const own = await comment(IG, 'It is 38', { own: true, age: HOUR });
    await pool.query('update ig_events set parent_id = $2 where id = $1', [own.id, ev.provider_id]);
  }, /already answered/],
  'already got this rule': [(ev, r) => sentRow(ev, { noEvent: true, ruleId: r.id }), /already got this rule/],
  'in a flow now': [async (ev) => {
    const f = await flow([['send_text', { body: 'x' }]]);
    await pool.query("insert into contact_flow_state (client_id, ig_conversation_id, flow_id, current_node_id) select $1, $2, id, entry_node_id from automation_flows where id = $3", [A.id, ev.conversation_id, f]);
  }, /in a flow now/],
  'asked for their WhatsApp number': [(ev) => pool.query("update ig_conversations set pending_offer = jsonb_build_object('ruleId', 'x', 'at', now() - interval '23 hours') where id = $1", [ev.conversation_id]), /middle of another rule/],
  'reminder still to come': [(ev) => pool.query("update ig_conversations set remind_at = now() + interval '2 hours' where id = $1", [ev.conversation_id]), /middle of another rule/],
  'named by us in the thread': [async (ev) => {
    await pool.query("update ig_events set parent_id = 'top' where id = $1", [ev.id]);
    const own = await comment(IG, 'Thanks @H_u1. It is 38', { own: true, age: HOUR });
    await pool.query("update ig_events set parent_id = 'top' where id = $1", [own.id]);
  }, /already answered/],
  'team replied since': [(ev) => pool.query("update ig_conversations set last_human_reply_at = now() where id = $1", [ev.conversation_id]), /team replied/],
};
for (const [name, [make, reason, opts = {}]] of Object.entries(REASONS)) {
  test(`AC4: left out of the list and at send time: ${name}`, async () => {
    const r = await rule(opts.rule);
    const ev = await comment('U1', undefined, { media: opts.media });
    const run = await started(r, [ev]); // could be sent to when Send was pressed
    await make(ev, r);
    const l = await list(r);
    assert.equal(l.people.length, 0);
    if (opts.hidden) assert.equal(l.skipped.length, 0, 'not a matching comment of the last 7 days');
    else assert.match(l.skipped[0].reason, reason);
    const done = await drain(run);
    assert.deepEqual([done.status, done.sent, done.skipped], ['done', 0, 1]);
    assert.match((await item(run, ev)).reason, reason);
    assert.equal(posts.length, 0);
  });
}

test('AC4: a comment another enabled rule would answer live is left out, in the list and at send time', async () => {
  const mine = await rule({ keywords: ['*'], name: 'Any' });
  const ev = await comment('U1');
  const other = await comment('U2', 'nice photo');
  const run = await started(mine, [ev]);
  await rule({ name: 'Price first', priority: 5 });
  const l = await list(mine);
  assert.deepEqual(l.people.map((p) => p.eventId), [other.id]);
  assert.deepEqual(l.skipped.map((s) => s.reason), ['Rule "Price first" answers this comment.']);
  await drain(run);
  assert.deepEqual([(await item(run, ev)).status, (await item(run, ev)).reason], ['skipped', 'Rule "Price first" answers this comment.']);
  await pool.query("update ig_rules set enabled = false where name = 'Price first'");
  assert.equal((await list(mine)).people.length, 2, 'a rule that is off answers nothing');
  await pool.query("update ig_rules set enabled = true, priority = -1 where name = 'Price first'");
  assert.equal((await list(mine)).people.length, 2, 'nor one that comes after');
});

test('AC4: steps before a flow\'s first text do not count as having got it; a delivered message does, also after a jump', async () => {
  const f = await flow([['notify_team', { message: 'm' }], ['send_text', { body: 'Hi' }]], [[0, 1]]);
  const r = await flowRule(f);
  const ev = await comment('U1');
  onPost = refuse('Not now');
  assert.equal((await drain(await started(r, [ev]))).failed, 1);
  assert.equal((await list(r)).people.length, 1, 'a refused first message can be tried again');
  onPost = null;
  assert.equal((await drain(await started(r, [ev]))).sent, 1);
  await comment('U1', 'price again', { age: HOUR });
  assert.match((await list(r)).skipped.find((s) => s.text === 'price again').reason, /already got this rule/);
  const jump = await flow([['go_to_flow', { flow_id: f }]]);
  await pool.query('delete from ig_rules');
  const r2 = await flowRule(jump);
  assert.equal((await drain(await started(r2, [await comment('U2')]))).sent, 1);
  await comment('U2', 'price again', { age: HOUR });
  assert.match((await list(r2)).skipped.find((s) => s.handle === 'h_U2' && s.text === 'price again').reason, /already got this rule/);
});

test('AC4: a person who got the start-flow rule before is left out', async () => {
  const r = await flowRule(await flow([['send_text', { body: 'Hi' }]]));
  const first = await comment('U1');
  await drain(await started(r, [first]));
  await comment('U1', 'price again', { age: HOUR });
  const l = await list(r);
  assert.equal(l.people.length, 0);
  assert.match(l.skipped[0].reason, /already got this rule/);
});

test('AC4: several comments by one person: only the newest is used, also when the older one is sent back', async () => {
  const r = await rule();
  const old = await comment('U1', 'price?', { age: 3 * DAY });
  const newest = await comment('U1', 'price!!', { age: DAY });
  const l = await list(r);
  assert.deepEqual(l.people.map((p) => p.eventId), [newest.id]);
  assert.match(l.skipped[0].reason, /newer comment/);
  const run = await started(r, [old, newest]);
  assert.equal(run.total, 1);
  await drain(run);
  assert.deepEqual(posts.map((p) => p.body.recipient.comment_id), [newest.provider_id]);
});

test('AC5: a run uses at most half of the hourly limit, waits, and a new comment is still answered', async () => {
  await settings({ hourly: 6, daily: 100 });
  const r = await rule();
  const evs = [];
  for (let i = 0; i < 5; i += 1) evs.push(await comment(`U${i}`, undefined, { age: (i + 1) * HOUR }));
  assert.deepEqual((await list(r)).pace, { perHour: 3, perDay: 50, sendsPerPerson: 1, leftHour: 3, leftDay: 50 });
  const run = await started(r, evs);
  const v = await drain(run);
  assert.deepEqual([v.status, v.sent, v.pending, v.skipped], ['running', 3, 2, 0]);
  assert.match(v.waiting, /share of the hourly limit \(3 of 6\)/);
  assert.deepEqual(posts.map((p) => p.body.recipient.comment_id), [evs[4], evs[3], evs[2]].map((e) => e.provider_id), 'oldest comment first');
  await webhook({ changes: [{ field: 'comments', value: { id: `new.${STAMP}`, text: 'price?', from: { id: 'NEW', username: 'new' }, media: { id: 'M1' } } }] });
  assert.equal(posts.length, 4);
  assert.equal(posts[3].body.recipient.comment_id, `new.${STAMP}`);
  // An hour later the rest goes.
  await pool.query("update ig_sends set created_at = created_at - interval '61 minutes'");
  assert.deepEqual([(await drain(run)).status, posts.length], ['done', 6]);
  assert.equal((await one("select count(*)::int as n from ig_sends where status <> 'sent'")).n, 0, 'waiting records no skipped sends');
});

test('AC5: the list says what is left now and why nothing would go out', async () => {
  await settings({ hourly: 6, daily: 100 });
  const r = await rule();
  const evs = [await comment('U1'), await comment('U2'), await comment('U3')];
  await drain(await started(r, evs.slice(0, 2)));
  let l = await list(r);
  assert.deepEqual([l.waiting, l.pace.leftHour, l.pace.leftDay, l.estimate.hours], [null, 1, 48, 1]);
  await sentRow(evs[2], { noEvent: true, ago: 1200 });
  for (let i = 0; i < 3; i += 1) await sentRow(evs[0], { noEvent: true, ago: 1200 });
  l = await list(r);
  assert.match(l.waiting, /Hourly limit reached/);
  assert.deepEqual([l.pace.leftHour, l.pace.leftDay], [0, 48], 'new comments used the rest of the hour');
  await settings({ paused: true });
  assert.match((await list(r)).waiting, /paused/);
});

test('AC5: the daily half counts earlier runs too', async () => {
  await settings({ hourly: 4, daily: 4 });
  const r = await rule();
  const evs = [await comment('U1'), await comment('U2'), await comment('U3')];
  await drain(await started(r, evs.slice(0, 2)));
  await pool.query("update ig_sends set created_at = created_at - interval '2 hours'");
  const v = await drain(await started(r, [evs[2]]));
  assert.deepEqual([v.status, v.sent], ['running', 0]);
  assert.match(v.waiting, /daily limit \(2 of 4\)/);
});

test('AC5: "both" needs room for two sends, and a limit of 1 is never exceeded', async () => {
  const both = { action: 'both', replyText: 'Sent you a DM', dmText: 'It is Rs 38.' };
  await settings({ hourly: 5, daily: 100 });
  const r = await rule(both);
  const evs = [await comment('U1'), await comment('U2')];
  const run = await started(r, evs);
  const v = await drain(run);
  assert.deepEqual([v.sent, v.pending, posts.length], [1, 1, 2], 'half of 5 is one person of two sends');
  // One free send is not enough for the public reply and the DM.
  await pool.query("update ig_sends set created_at = now() - interval '2 hours'");
  for (let i = 0; i < 4; i += 1) await sentRow(evs[0], { noEvent: true, ago: 1200 });
  assert.match((await drain(run)).waiting, /Not enough room/);
  assert.equal(posts.length, 2);
  await past.endRun(A.id, run.id, 'x');
  await settings({ hourly: 1, daily: 1 });
  assert.match((await list(r)).blocked, /two replies per person/);
  assert.equal((await send(r, [evs[1]])).status, 409);
  assert.equal(past.share(1, { action: 'private_reply' }), 1, 'a limit of 1 still lets one person through');
});

test('Edge: a person auto-replied in the last 10 minutes waits, and is not skipped', async () => {
  const r = await rule();
  const ev = await comment('U1');
  await sentRow(ev, { noEvent: true, ago: 60 }); // another rule, a minute ago
  const run = await started(r, [ev]);
  const v = await drain(run);
  assert.deepEqual([v.status, v.pending, v.skipped], ['running', 1, 0]);
  assert.match(v.waiting, /10 minutes/);
  await pool.query("update ig_sends set created_at = now() - interval '11 minutes'");
  assert.equal((await drain(run)).sent, 1);
});

test('AC6: Stop leaves the rest unsent, and a stop during a send is not overwritten', async () => {
  const r = await rule();
  const evs = [await comment('U1', undefined, { age: 3 * DAY }), await comment('U2')];
  const run = await started(r, evs);
  onPost = () => { throw new Error('unused'); };
  const realRun = auto.runRule;
  auto.runRule = async (...args) => { // the team presses Stop while the first one is going out
    auto.runRule = realRun; onPost = null;
    const s = await api(`/past-runs/${run.id}/stop`, { method: 'POST' });
    assert.deepEqual([s.status, s.body.status, s.body.pending], [200, 'stopped', 2]);
    return realRun(...args);
  };
  const v = await drain(run);
  assert.deepEqual([v.status, v.reason, v.sent, v.pending, v.waiting], ['stopped', 'Stopped by your team.', 1, 1, null]);
  assert.equal(await past.claimNext({ id: run.id, client_id: A.id }), null, 'nothing is claimed after a stop');
  await past.tick();
  assert.equal(posts.length, 1);
  assert.equal((await api(`/past-runs/${run.id}/stop`, { method: 'POST' })).body.status, 'stopped', 'pressing Stop twice is harmless');
  assert.equal((await one("select count(*)::int as n from audit_log where action = 'ig_past_run_stopped' and target like $1", [`%${run.id}%`])).n, 1);
});

test('AC6: after a restart the run goes on; an interrupted item is failed (or sent if recorded), never sent again', async () => {
  const r = await rule();
  const evs = [await comment('U1', undefined, { age: 5 * DAY }), await comment('U2', undefined, { age: 4 * DAY }), await comment('U3')];
  const run = await started(r, evs);
  await past.claimNext({ id: run.id, client_id: A.id });
  await past.claimNext({ id: run.id, client_id: A.id });
  await sentRow(evs[1], { channel: 'private', ago: 0, ruleId: r.id }); // this one went out before the crash
  await past.settleInterrupted();
  assert.equal((await item(run, evs[0])).status, 'sending', 'still inside its lease');
  await pool.query("update ig_past_run_items set claimed_at = now() - interval '6 minutes' where run_id = $1 and status = 'sending'", [run.id]);
  await past.tick();
  const v = await view(run);
  assert.deepEqual([v.status, v.sent, v.failed], ['done', 2, 1]);
  assert.match((await item(run, evs[0])).reason, /Check the thread/);
  assert.deepEqual(posts.map((p) => p.body.recipient.comment_id), [evs[2].provider_id]);
  assert.match((await list(r)).skipped.find((s) => s.handle === 'h_U1').reason, /Check the thread/, 'nor offered again');
});

test('AC6: one tick sends only a few per client', async () => {
  const r = await rule();
  const evs = [];
  for (let i = 0; i < past.ITEMS_PER_TICK + 2; i += 1) evs.push(await comment(`U${i}`));
  const run = await started(r, evs);
  await past.tick();
  assert.equal((await view(run)).sent, past.ITEMS_PER_TICK);
});

test('AC6: two workers never take the same item', async () => {
  const r = await rule();
  const run = await started(r, [await comment('U1'), await comment('U2')]);
  const got = await Promise.all([1, 2, 3, 4].map(() => past.claimNext({ id: run.id, client_id: A.id })));
  const ids = got.filter(Boolean).map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('AC7: another client\'s rule, comment or run is 404 / ignored; an Agent gets 403', async () => {
  const mine = await rule();
  const ev = await comment('U1');
  const theirs = await rule({}, B);
  const theirEv = await comment('X1', undefined, { of: B });
  const p = `/rules/${theirs.id}/past-comments`;
  assert.equal((await api(p)).status, 404);
  assert.equal((await api(p, { method: 'POST', body: { eventIds: [theirEv.id], confirm: true } })).status, 404);
  assert.equal((await send(mine, [theirEv])).status, 400, 'their comment is nobody here');
  const run = await started(mine, [ev, theirEv]);
  assert.equal(run.total, 1);
  assert.equal((await api(`/past-runs/${run.id}/stop`, { token: B.token, method: 'POST' })).status, 404);
  assert.deepEqual((await api('/past-runs', { token: B.token })).body, { runs: [] });
  assert.equal((await view(run)).status, 'running');
  for (const bad of ['/rules/x/past-comments']) assert.equal((await api(bad)).status, 404);
  assert.equal((await api('/past-runs/x/stop', { method: 'POST' })).status, 404);
  const tm = await one("insert into team_members (client_id, name, email, role) values ($1, 'Ag', $2, 'Agent') returning id, token_version", [A.id, `ag-${STAMP}@wasi.local`]);
  const token = require('jsonwebtoken').sign({ type: 'team_member', sub: tm.id, clientId: A.id, role: 'Agent', tokenVersion: tm.token_version }, process.env.JWT_SECRET);
  for (const [path, method] of [[`/rules/${mine.id}/past-comments`, 'GET'], [`/rules/${mine.id}/past-comments`, 'POST'], ['/past-runs', 'GET'], [`/past-runs/${run.id}/stop`, 'POST']]) {
    assert.equal((await api(path, { token, method, body: method === 'POST' ? {} : undefined })).status, 403, path);
  }
});

test('Edge: two managers press Send together: one run, the other gets 409', async () => {
  const r = await rule();
  const evs = [await comment('U1'), await comment('U2')];
  const res = await Promise.all([send(r, [evs[0]]), send(r, [evs[1]])]);
  assert.deepEqual(res.map((x) => x.status).sort(), [201, 409]);
  const l = await list(r);
  assert.equal(l.running.ruleId, r.id);
  assert.deepEqual((await api('/past-runs')).body.runs.map((x) => x.id), [l.running.id]);
});

test('Edge: a rule that is off, not for comments, or whose flow cannot start is refused with the reason', async () => {
  const ev = await comment('U1');
  const text = ['send_text', { body: 'Hi' }];
  const cases = [
    [await rule({ enabled: false }), /rule is off/],
    [await rule({ appliesTo: 'dm', action: 'dm_reply', replyText: 'x', dmText: null }), /Only comment rules/],
    [await flowRule(await flow([text], [], 'draft')), /not active/],
    [await flowRule(await flow([['delay', { duration_minutes: 1 }], text], [[0, 1]])), /begins with a wait/],
    [await flowRule(await flow([['notify_team', {}], ['send_media', {}]], [[0, 1]])), /begins with a media step/],
    [await flowRule(await flow([['notify_team', {}]])), /no message to send/],
  ];
  for (const [r, why] of cases) {
    assert.match((await list(r)).blocked, why);
    const x = await send(r, [ev]);
    assert.equal(x.status, 409);
    assert.match(x.body.error, why);
  }
  for (const steps of [[text], [['capture_reply', { body: 'City?' }]], [['ask_whatsapp_number', { body: 'Number?' }]], [['notify_team', { message: 'm' }], text]]) {
    assert.equal((await list(await flowRule(await flow(steps, steps.length > 1 ? [[0, 1]] : [])))).blocked, null, steps[0][0]);
  }
});

test('Edge: a tag step before the first text still sends that text as the private reply', async () => {
  const r = await flowRule(await flow([['action', { kind: 'add_tag' }], ['send_text', { body: 'Hello' }]], [[0, 1]]));
  const ev = await comment('U1');
  assert.equal((await drain(await started(r, [ev]))).sent, 1);
  assert.deepEqual(posts[0].body.recipient, { comment_id: ev.provider_id });
});

test('Edge: turning the rule off, or its flow, stops the run with the reason; deleting the rule ends it', async () => {
  const r = await rule();
  const ev = await comment('U1');
  const run = await started(r, [ev]);
  await pool.query('update ig_rules set enabled = false where id = $1', [r.id]);
  const v = await drain(run);
  assert.deepEqual([v.status, v.pending], ['stopped', 1]);
  assert.match(v.reason, /rule is off/);
  const f = await flow([['send_text', { body: 'Hi' }]]);
  const r2 = await flowRule(f);
  const run2 = await started(r2, [ev]);
  await pool.query("update automation_flows set status = 'draft' where id = $1", [f]);
  assert.match((await drain(run2)).reason, /not active/);
  assert.equal((await api(`/rules/${r.id}`, { method: 'DELETE' })).status, 204);
  assert.equal(await view(run), undefined);
  assert.equal(posts.length, 0);
});

test('Edge: a reply in a thread is not answered by our earlier comment, or by one naming nobody or a longer handle', async () => {
  const r = await rule();
  const ev = await comment('U1');
  for (const [text, age] of [['@h_U1 hello', 3 * DAY], ['Thanks all', HOUR], ['@h_U12 yes', HOUR], ['@h_U1.x yes', HOUR], ['mail me@h_U1', HOUR]]) {
    const own = await comment(IG, text, { own: true, age });
    await pool.query("update ig_events set parent_id = 'top' where id = any($1)", [[ev.id, own.id]]);
  }
  assert.equal((await list(r)).people.length, 1);
  await pool.query("update ig_conversations set handle = 'a(b'"); await pool.query("update ig_events set author_handle = 'a(b' where id = $1", [ev.id]);
  assert.equal((await list(r)).people.length, 1, 'an odd handle breaks nothing');
});

test('Edge: a question that was not answered for 24 hours no longer leaves the person out', async () => {
  const r = await rule();
  const ev = await comment('U1');
  await pool.query("update ig_conversations set pending_offer = jsonb_build_object('ruleId', 'x', 'at', now() - interval '25 hours') where id = $1", [ev.conversation_id]);
  assert.equal((await list(r)).people.length, 1);
});

test('Edge: the rule changed after the list was opened: 409, nothing starts; on/off, a new name or a turn is no change', async () => {
  const f = await flow([['send_text', { body: 'Hi' }]]);
  const f2 = await flow([['send_text', { body: 'Other' }]]);
  const r = await rule({ dmVariants: ['Rs 38 only.'] });
  const ev = await comment('U1');
  const { version } = (await list(r)).rule;
  for (const bad of [null, 'x']) assert.equal((await send(r, [ev], { version: bad })).status, 409);
  await pool.query("update ig_rules set enabled = false, updated_at = now(), reply_turn = reply_turn + 1, name = 'New', priority = 3 where id = $1", [r.id]);
  await pool.query('update ig_rules set enabled = true where id = $1', [r.id]);
  assert.equal((await list(r)).rule.version, version);
  await pool.query("update ig_rules set dm_text = 'It is Rs 40.' where id = $1", [r.id]);
  const x = await send(r, [ev], { version });
  assert.equal(x.status, 409);
  assert.equal(x.body.error, 'This rule was changed after you opened the list. Check what goes out, then send again.');
  const fr = await flowRule(f);
  const seen = (await list(fr)).rule.version;
  await pool.query('update ig_rules set flow_id = $2 where id = $1', [fr.id, f2]);
  assert.equal((await send(fr, [ev], { version: seen })).status, 409);
  assert.equal((await one('select count(*)::int as n from ig_past_runs')).n, 0);
});

test('Edge: number question, file, invitation and reminder after a past comment all count in its share', async () => {
  const { rows: [file] } = await pool.query("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, 'x', 'Guide.pdf', 'application/pdf', 'file', 1200) returning id", [A.id]);
  const r = await rule({ fileId: file.id, askWhatsapp: true, inviteFollow: true, reminderHours: 2 });
  const run = await started(r, [await comment('U1'), await comment('U2', undefined, { age: DAY })]);
  const share = async () => { const { pace } = await list(r); return pace.perHour - pace.leftHour; };
  const dm = (text) => webhook({ messaging: [{ sender: { id: 'U1' }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: `m.${crypto.randomUUID()}`, text } }] });
  assert.equal(await past.processNext(A.id, run.id), true);
  assert.equal(await share(), 1);
  await dm('PDF');
  assert.deepEqual([posts.length, await share()], [2, 2], 'the number question');
  const conv = () => one("select * from ig_conversations where ig_user_id = 'U1'");
  assert.equal((await conv()).pending_offer.step, 'whatsapp');
  const other = await rule({ keywords: ['cost'], name: 'Cost' });
  await comment('U1', 'cost?', { age: HOUR });
  assert.match((await list(other)).skipped[0].reason, /middle of another rule/);
  await dm('9876543210');
  assert.ok((await conv()).remind_at, 'reminder planned');
  assert.deepEqual([posts.length, await share()], [4, 4], 'the file and the invitation');
  assert.match((await list(other)).skipped[0].reason, /middle of another rule/);
  await pool.query("update ig_conversations set remind_at = now() where ig_user_id = 'U1'");
  await auto.sendDueReminders();
  assert.deepEqual([posts.length, await share()], [5, 5], 'the reminder');
  await settings({ hourly: 10 });
  assert.equal(await past.processNext(A.id, run.id), false);
  assert.match((await view(run)).waiting, /share of the hourly limit \(5 of 10\)/);
});

test('Edge: a rule deleted while its run waits: the run does not block the next one and is stopped with the reason', async () => {
  const r = await rule();
  const run = await started(r, [await comment('U1')]);
  assert.equal((await api(`/rules/${r.id}`, { method: 'DELETE' })).status, 204);
  const next = await started(await rule(), [await comment('U2')]);
  const { rows: [old] } = await pool.query('select status, reason from ig_past_runs where id = $1', [run.id]);
  assert.deepEqual(old, { status: 'stopped', reason: 'The rule was deleted.' });
  assert.equal((await drain(next)).sent, 1);
  assert.equal(posts.length, 1);
});

test('Edge: the person\'s newer comment is answered while an older one waits in a run: nothing is sent', async () => {
  const r = await rule();
  const older = await comment('U1', 'price one', { age: 3 * DAY });
  const run = await started(r, [older]);
  const newer = await comment('U1', 'price two', { age: DAY });
  await pool.query(
    `insert into ig_events (client_id, account_id, kind, provider_id, parent_id, text, media_id, is_own, occurred_at)
     select client_id, account_id, 'comment', 'own1', provider_id, 'It is 38', media_id, true, now() from ig_events where id = $1`, [newer.id]);
  assert.equal((await drain(run)).skipped, 1);
  assert.equal(posts.length, 0);
});

test('Edge: an error while answering one person does not hold up the next reply to them', async () => {
  const igAutomation = require('../src/services/igAutomation');
  const conversation = { id: 'not-a-uuid' }; // the 10-minute check throws
  const go = () => igAutomation.runRule({ client_id: A.id }, conversation, {}, { action: 'both' }, { hourly_cap: 9, daily_cap: 9 });
  const all = await Promise.race([Promise.allSettled([go(), go(), go()]), new Promise((ok) => { setTimeout(ok, 5000).unref(); })]);
  assert.deepEqual(all?.map((x) => x.status), ['rejected', 'rejected', 'rejected']);
});

test('Edge: paused, disconnected or switched off: the run waits; comments passing 7 days meanwhile are skipped', async () => {
  const r = await rule();
  const evs = [await comment('U1', undefined, { age: 6 * DAY }), await comment('U2', undefined, { age: HOUR })];
  const run = await started(r, evs);
  await settings({ paused: true });
  assert.match((await drain(run)).waiting, /paused/);
  await settings();
  await pool.query("update ig_accounts set status = 'expired' where id = $1", [A.accountId]);
  assert.match((await drain(run)).waiting, /disconnected/);
  assert.match((await list(r)).skipped[0].reason, /disconnected/);
  await pool.query("update ig_accounts set status = 'active' where id = $1", [A.accountId]);
  await pool.query("update clients set status = 'suspended' where id = $1", [A.id]);
  await pool.query("update ig_events set occurred_at = now() - interval '8 days' where id = $1", [evs[0].id]);
  const v = await drain(run);
  assert.match(v.waiting, /not active/);
  assert.deepEqual([v.pending, v.skipped, v.sent], [1, 1, 0]);
  assert.match((await item(run, evs[0])).reason, /7 days/);
  await pool.query("update clients set status = 'active' where id = $1", [A.id]);
  assert.deepEqual([(await drain(run)).sent, posts.length], [1, 1]);
});

test('Edge: Meta refuses: the item is failed with its message; "both" with only the public reply out is sent with a note', async () => {
  const r = await rule();
  const ev = await comment('U1');
  onPost = refuse('Comment was deleted');
  const run = await started(r, [ev]);
  assert.deepEqual([(await drain(run)).failed, (await item(run, ev)).reason], [1, 'Comment was deleted']);
  onPost = (p) => (p.endsWith('/messages') ? { error: { message: 'No DM for you', code: 100 } } : null);
  await pool.query('delete from ig_rules where id = $1', [r.id]); // it would answer these comments first
  const both = await rule({ action: 'both', replyText: 'Sent you a DM', dmText: 'It is Rs 38.' });
  const ev2 = await comment('U2');
  const run2 = await started(both, [ev2]);
  assert.equal((await drain(run2)).sent, 1);
  assert.match((await item(run2, ev2)).reason, /Only part.*No DM for you/);
});

test('Edge: a send Meta never answered may be out: failed, and never offered again; a refusal is offered again', async () => {
  const r = await rule();
  const ev = await comment('U1');
  onPost = () => { throw new Error('fetch failed'); };
  const run = await started(r, [ev]);
  assert.equal((await drain(run)).failed, 1);
  assert.match((await item(run, ev)).reason, /Check the thread/);
  onPost = null;
  const l = await list(r);
  assert.equal(l.people.length, 0);
  assert.match(l.skipped[0].reason, /Check the thread/);
  assert.equal((await send(r, [ev])).status, 400);
  const ev2 = await comment('U2');
  onPost = refuse('Try later');
  await drain(await started(r, [ev2]));
  assert.deepEqual((await list(r)).people.map((p) => p.eventId), [ev2.id]);
});

test('Edge: a rule edited during a run uses the new text', async () => {
  const r = await rule();
  const run = await started(r, [await comment('U1')]);
  await pool.query("update ig_rules set dm_text = 'Now Rs 40.' where id = $1", [r.id]);
  await drain(run);
  assert.equal(posts[0].body.message.text, 'Now Rs 40.');
});

test('estimate: hours from pace and people, oldest first, and how many pass 7 days before their turn', async () => {
  const pace = { perHour: 15, perDay: 100, sendsPerPerson: 1 };
  const people = (count, hoursLeft) => Array.from({ length: count }, () => ({ expiresAt: new Date(Date.now() + hoursLeft * HOUR) }));
  assert.deepEqual(past.estimateFor([], pace), { hours: 0, willExpire: 0 });
  assert.deepEqual(past.estimateFor(people(15, 100), pace), { hours: 1, willExpire: 0 });
  assert.deepEqual(past.estimateFor(people(120, 100), pace), { hours: 26, willExpire: 0 }, '100 today, 20 tomorrow');
  assert.deepEqual(past.estimateFor(people(40, 1.5), pace), { hours: 2, willExpire: 10 });
  assert.deepEqual(past.estimateFor(people(20, 100), { ...pace, leftHour: 5 }), { hours: 2, willExpire: 0 }, '5 now, 15 in an hour');
  assert.deepEqual(past.estimateFor(people(3, 100), { ...pace, leftHour: 15, leftDay: 0 }), { hours: 25, willExpire: 0 }, 'today is used up');
  assert.deepEqual(past.estimateFor(people(2, 10), { ...pace, leftDay: 0 }), { hours: 0, willExpire: 2 });
  assert.deepEqual(past.estimateFor(people(15, 100), { ...pace, sendsPerPerson: 2 }), { hours: 3, willExpire: 0 }, '7 people an hour');
});

const meta = (id, who, age, text = 'price?', extra = {}) => ({ id, text, timestamp: new Date(Date.now() - age).toISOString().replace('.000Z', '+0000'), from: { id: who, username: `h_${who}` }, username: `h_${who}`, media: { id: '900' }, ...extra });

test('Import: stores older comments without sending, without moving threads or opening the DM window', async () => {
  const r = await rule({ mediaId: '900' });
  const known = await comment('U1', 'hello', { age: HOUR, media: '900' });
  const before1 = await one('select * from ig_conversations where id = $1', [known.conversation_id]);
  onGet = (p, url) => (p !== '/900/comments' ? null : url.searchParams.get('after')
    ? { data: [meta('p2', 'U5', 6 * DAY), meta('p2old', 'U6', 8 * DAY)], paging: { next: `https://graph.facebook.com/v27.0/900/comments?after=2&access_token=t` } }
    : { data: [meta('fresh', 'U2', 60000), meta('i1', 'U1', 2 * DAY), meta('i2', 'U3', 3 * DAY), meta('own', IG, 3 * DAY), meta('chat', 'U8', DAY, 'nice photo', { replies: { data: [meta('chatrep', IG, HOUR)] } })],
      paging: { next: `https://graph.facebook.com/v27.0/900/comments?after=1&access_token=t` } });
  const l = (await api(`/rules/${r.id}/past-comments?refresh=1`)).body;
  assert.deepEqual([l.imported, l.importError], [4, null]);
  assert.deepEqual(gets.map((g) => g.path), ['/900/comments', '/900/comments'], 'stops at the page that reaches back 7 days');
  assert.equal(gets[0].search.fields, 'id,text,timestamp,from,username,media{id},replies{id,text,timestamp,from}');
  assert.deepEqual(l.people.map((p) => p.handle), ['h_U1', 'h_U3', 'h_U5']);
  assert.equal((await one("select is_own, conversation_id from ig_events where provider_id = 'own'")).is_own, true);
  assert.equal((await one("select count(*)::int as n from ig_events where provider_id in ('fresh', 'chat', 'chatrep', 'p2old')")).n, 0);
  assert.deepEqual(await one('select * from ig_conversations where id = $1', [known.conversation_id]), before1);
  const added = await one("select c.* from ig_conversations c where ig_user_id = 'U5'");
  assert.equal(added.last_inbound_at, null);
  assert.ok(Date.now() - added.last_activity_at > 5 * DAY, 'a new thread is dated by its comment');
  assert.equal(posts.length, 0, 'no automation on imported comments');
  assert.equal((await api(`/rules/${r.id}/past-comments?refresh=1`)).body.imported, 0, 'a second import adds nothing');
  // An imported comment can be sent to like any other.
  const ev = await one("select * from ig_events where provider_id = 'i2'");
  assert.equal((await drain(await started(r, [ev]))).sent, 1);
});

test('Import: our own reply made in the Instagram app counts as answered; a customer\'s reply does not', async () => {
  const r = await rule({ mediaId: '900' });
  const stored = await comment('U1', 'price?', { media: '900', provider: 'old1' }); // came by webhook, its reply did not
  const conv = await one('select * from ig_conversations where id = $1', [stored.conversation_id]);
  const reply = (id, from) => ({ id, text: 'It is 38', timestamp: new Date(Date.now() - HOUR).toISOString(), from });
  onGet = (p) => (p === '/900/comments' ? { data: [
    meta('old1', 'U1', 2 * DAY, 'price?', { replies: { data: [reply('rep1', { id: IG, username: 'acc_pasta' })] } }),
    meta('new1', 'U2', 2 * DAY, 'price?', { replies: { data: [reply('rep2', { id: 'other-id', username: 'acc_pasta' })] } }),
    meta('new2', 'U3', 2 * DAY, 'price?', { replies: { data: [reply('rep3', { id: 'U9', username: 'h_U9' }), reply('rep4', undefined)] } }),
  ] } : null);
  const l = (await api(`/rules/${r.id}/past-comments?refresh=1`)).body;
  assert.deepEqual([l.imported, l.importError], [2, null], 'own replies are not counted');
  assert.deepEqual(l.people.map((p) => p.handle), ['h_U3']);
  assert.deepEqual(l.skipped.map((s) => [s.handle, s.reason]).sort(), ['h_U1', 'h_U2'].map((h) => [h, 'This comment was already answered.']));
  const { rows } = await pool.query("select provider_id, parent_id, is_own, conversation_id from ig_events where provider_id like 'rep%' order by 1");
  assert.deepEqual(rows, [['rep1', 'old1'], ['rep2', 'new1']].map(([provider_id, parent_id]) => ({ provider_id, parent_id, is_own: true, conversation_id: null })));
  assert.equal((await one("select raw->'replies' as x from ig_events where provider_id = 'new2'")).x, null, 'other people\'s replies are not kept');
  assert.deepEqual(await one('select * from ig_conversations where id = $1', [stored.conversation_id]), conv);
  assert.equal((await one('select count(*)::int as n from ig_conversations')).n, 3, 'no thread with ourselves');
  assert.equal((await api(`/rules/${r.id}/past-comments?refresh=1`)).body.imported, 0);
  assert.equal(posts.length, 0);
});

test('Import: comments without an author are counted and said; imported rows are no sign that webhooks work', async () => {
  const r = await rule({ mediaId: '900' });
  const anon = (id, text) => ({ ...meta(id, 'x', DAY, text), from: undefined });
  onGet = (p) => (p === '/900/comments' ? { data: [anon('n1'), anon('n2'), anon('n3', 'nice photo'), meta('i1', 'U1', DAY)] } : null);
  const refresh = async () => (await api(`/rules/${r.id}/past-comments?refresh=1`)).body;
  const l = await refresh();
  assert.deepEqual([l.imported, l.importError], [1, 'Instagram did not say who wrote 2 comments, so they are left out.']);
  assert.equal(l.people.length, 1);
  await comment('U5', 'price?', { media: '900', provider: 'n1' }); // the webhook knows this one
  assert.equal((await refresh()).importError, 'Instagram did not say who wrote 1 comment, so it is left out.');
  await pool.query("delete from ig_events where provider_id = 'n1'");
  const lastEvent = async () => (await one(`select max(created_at) as at from ig_events e where account_id = $1`, [A.accountId])).at && (await api('/status')).body.accounts[0].lastEventAt;
  assert.equal(await lastEvent(), null);
  await comment('U6');
  assert.ok(await lastEvent());
});

test('Import: an any-post rule reads the newest posts; one page without paging is enough; a Meta error keeps the stored list', async () => {
  const r = await rule();
  await comment('U1');
  onGet = (p) => (p === `/${IG}/media` ? { data: [{ id: '1' }, { id: '2', comments_count: 0 }, { id: '3', comments_count: 4 }] }
    : p === '/1/comments' ? { data: [meta('a1', 'U7', DAY)] } : p === '/3/comments' ? { error: { message: 'Try later', code: 2 } } : null);
  const l = (await api(`/rules/${r.id}/past-comments?refresh=1`)).body;
  assert.equal(l.imported, 1);
  assert.match(l.importError, /Try later/);
  assert.deepEqual(l.people.map((p) => p.handle).sort(), ['h_U1', 'h_U7']);
  assert.ok(!gets.some((g) => g.path === '/2/comments'));
  onGet = () => ({ error: { message: 'Session has expired', code: 190 } });
  const l2 = (await api(`/rules/${r.id}/past-comments?refresh=1`)).body;
  assert.match(l2.importError, /expired/);
  assert.equal(l2.skipped.length, 2, 'listed, as disconnected');
  assert.equal((await one('select status from ig_accounts where id = $1', [A.accountId])).status, 'expired');
});

test('Migration 161: tenant tables are isolated and refuse to roll back with data', async () => {
  const r = await rule();
  await started(r, [await comment('U1')]);
  const { acquireTenantConnection } = require('../src/middleware/tenantContext');
  for (const [who, count] of [[A, 1], [B, 0]]) {
    const db = await acquireTenantConnection(who.id);
    try {
      for (const t of ['ig_past_runs', 'ig_past_run_items']) assert.equal((await db.query(`select count(*)::int as n from ${t}`)).rows[0].n, count, t);
    } finally { await db.query('rollback'); db.release(); }
  }
  const down = require('../src/db/migrations/161_ig_past_comments').down;
  await assert.rejects(down({ db: { select: async (q) => (await pool.query(q)).rows } }), /Cannot roll back/);
  assert.equal(typeof flowEngine.startFlow, 'function');
});
