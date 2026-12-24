// Independent stress tests for "send a comment rule to past comments"
// (build-docs/features/instagram-past-comments.md). Real embedded Postgres; Meta
// faked by stubbing fetch. Each test states a promise the feature must keep.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000260';
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let past; let auto;
let A; let B;

let posts = []; let gets = []; // Meta calls
let onPost = null; // (path, body) => error body | null; may be async or throw
let onGet = null;
async function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if ((opts.method || 'GET') === 'GET') {
    gets.push(p);
    const r = onGet && await onGet(p, url);
    if (r) return json(r.error ? 400 : 200, r);
    return json(200, /^\/IGSID/.test(p) ? { username: `user_${p.slice(1)}` } : { data: [] });
  }
  const body = opts.body ? JSON.parse(opts.body) : null;
  const call = { path: p, search: Object.fromEntries(url.searchParams), body };
  posts.push(call);
  const r = onPost && await onPost(p, body);
  if (r) { call.refused = true; return json(400, r); }
  return json(200, { id: `out.${posts.length}.${Math.random()}`, message_id: `mid.${posts.length}.${Math.random()}` });
}
const out = () => posts.filter((p) => !p.refused);
const refuse = (message, code = 100) => () => ({ error: { message, code } });
const timeout = () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const api = async (path, { token = A.token, method = 'GET', body } = {}) => {
  const res = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  const sig = `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
  const r = await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  assert.equal(r.status, 200);
  await auto.settle();
}
let n = 0;
const liveComment = (who, text = 'price?', extra = {}) => webhook({ changes: [{ field: 'comments', value: { id: `live.${STAMP}.${n += 1}`, text, from: { id: who, username: `h_${who}` }, media: { id: 'M1' }, ...extra } }] });
const dm = (who, text) => webhook({ messaging: [{ sender: { id: who }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: `dm.${STAMP}.${n += 1}`, text } }] });

async function comment(who, text = 'price please', { age = 2 * DAY, media = 'M1', of = A, own = false, provider, parent = null } = {}) {
  n += 1;
  const at = new Date(Date.now() - age);
  const conv = own ? null : await one(
    `insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at) values ($1, $2, $3, $4, $5)
     on conflict (account_id, ig_user_id) do update set handle = excluded.handle returning id`, [of.id, of.accountId, who, `h_${who}`, at]);
  return one(
    `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, is_own, occurred_at, created_at, parent_id)
     values ($1, $2, $3, 'comment', $4, $5, $6, $7, $8, $9, $10, $10, $11) returning *`,
    [of.id, of.accountId, conv?.id || null, provider || `c.${n}`, who, `h_${who}`, text, media, own, at, parent]);
}
const bodyOf = (over) => ({ name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'private_reply', dmText: 'It is Rs 38.', ...over });
async function rule(over = {}, of = A) {
  const r = await api('/rules', { token: of.token, method: 'POST', body: bodyOf(over) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const PUBLIC = { action: 'public_reply', replyText: 'It is Rs 38.', dmText: null };
const BOTH = { action: 'both', replyText: 'Sent you a DM', dmText: 'It is Rs 38.' };
async function flow(steps, edges = []) {
  const f = await one("insert into automation_flows (client_id, name, channel, status) values ($1, 'Lead flow', 'instagram', 'active') returning id", [A.id]);
  const ids = [];
  for (const [type, config] of steps) ids.push((await one('insert into flow_nodes (client_id, flow_id, type, config) values ($1, $2, $3, $4) returning id', [A.id, f.id, type, JSON.stringify(config || {})])).id);
  for (const [from, to, type = 'always'] of edges) await pool.query('insert into flow_edges (client_id, flow_id, from_node_id, to_node_id, condition_type) values ($1, $2, $3, $4, $5)', [A.id, f.id, ids[from], ids[to], type]);
  await pool.query('update automation_flows set entry_node_id = $2 where id = $1', [f.id, ids[0]]);
  return f.id;
}
const flowRule = (flowId) => rule({ action: 'start_flow', dmText: null, flowId });
const settings = (over = {}) => pool.query(
  `insert into ig_settings (client_id, hourly_cap, daily_cap, blocklist, auto_paused, ai_enabled) values ($1, $2, $3, $4, $5, $6)
   on conflict (client_id) do update set hourly_cap = $2, daily_cap = $3, blocklist = $4, auto_paused = $5, ai_enabled = $6`,
  [A.id, over.hourly ?? 200, over.daily ?? 1000, over.blocklist ?? [], over.paused ?? false, over.ai ?? false]);
const list = async (r, q = '') => { const x = await api(`/rules/${r.id}/past-comments${q}`); assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body; };
const versionOf = async (r, client = A.id) => { const row = await past.findRule(client, r.id); return row && past.ruleVersion(row); };
const send = async (r, events, of = A) => api(`/rules/${r.id}/past-comments`, { token: of.token, method: 'POST', body: { eventIds: events.map((e) => e.id || e.eventId), confirm: true, version: await versionOf(r, of.id) } });
async function started(r, events) { const x = await send(r, events); assert.equal(x.status, 201, JSON.stringify(x.body)); return x.body; }
const view = async (run) => (await past.listRuns(A.id, { id: run.id }))[0];
async function drain(run, max = 100) { let i = 0; while (i < max && await past.processNext(A.id, run.id)) i += 1; return view(run); }
const item = (run, ev) => one('select * from ig_past_run_items where run_id = $1 and event_id = $2', [run.id, ev.id]);
const count = async (table, where = 'true') => (await one(`select count(*)::int as n from ${table} where ${where}`)).n;
const agoSends = (interval) => pool.query(`update ig_sends set created_at = created_at - interval '${interval}'`);
const meta = (id, who, age, text = 'price?', extra = {}) => ({ id, text, timestamp: new Date(Date.now() - age).toISOString().replace(/\.\d+Z$/, '+0000'), from: { id: who, username: `h_${who}` }, username: `h_${who}`, media: { id: '900' }, ...extra });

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
    JWT_SECRET: 'test-jwt-secret', SERVER_SECRET: 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test', AI_IG_LIVE_CLIENTS: '',
  });
  global.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('graph.facebook.com')) return fakeGraph(s, opts);
    if (s.startsWith('http://127.0.0.1')) return realFetch(url, opts);
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  past = require('../src/services/igPastComments');
  auto = require('../src/services/igAutomation');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  A = await client('stressa', IG);
  B = await client('stressb', '17841400000000261');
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
  await pool.query("update ig_accounts set status = 'active', username = case when id = $1 then 'acc_stressa' else 'acc_stressb' end", [A.accountId]);
  await pool.query("update clients set status = 'active', instagram_enabled = true");
  await settings();
});

// --- 1. Nobody gets two messages ---

test('S1 race: six workers on one run send each person exactly one message', async () => {
  const r = await rule();
  const evs = [];
  for (let i = 0; i < 12; i += 1) evs.push(await comment(`U${i}`));
  onPost = () => sleep(20).then(() => null);
  const run = await started(r, evs);
  for (let i = 0; i < 6; i += 1) await Promise.all(Array.from({ length: 6 }, () => past.processNext(A.id, run.id)));
  const v = await view(run);
  assert.deepEqual([v.status, v.sent, v.failed, v.skipped], ['done', 12, 0, 0]);
  const ids = posts.map((p) => p.body.recipient.comment_id);
  assert.equal(ids.length, 12);
  assert.equal(new Set(ids).size, 12);
});

test('S1 race: tick() called many times at once overlaps nothing', async () => {
  const r = await rule();
  const run = await started(r, [await comment('U1'), await comment('U2'), await comment('U3'), await comment('U4')]);
  onPost = () => sleep(30).then(() => null);
  await Promise.all(Array.from({ length: 8 }, () => past.tick()));
  assert.equal(posts.length, past.ITEMS_PER_TICK);
  assert.equal((await view(run)).sent, past.ITEMS_PER_TICK);
});

test('S1 race: five identical POSTs at once make one run and one message', async () => {
  const r = await rule();
  const ev = await comment('U1');
  const res = await Promise.all(Array.from({ length: 5 }, () => send(r, [ev])));
  assert.deepEqual(res.map((x) => x.status).sort(), [201, 409, 409, 409, 409]);
  assert.equal(await count('ig_past_runs'), 1);
  assert.equal(await count('ig_past_run_items'), 1);
  await past.tick(); await past.tick();
  assert.equal(posts.length, 1);
});

test('S1: the same id repeated, in capitals, or unknown gives one item', async () => {
  const r = await rule();
  const ev = await comment('U1');
  const x = await api(`/rules/${r.id}/past-comments`, { method: 'POST', body: { version: await versionOf(r), confirm: true, eventIds: [ev.id, ev.id.toUpperCase(), ev.id, crypto.randomUUID()] } });
  assert.equal(x.status, 201);
  assert.equal(x.body.total, 1);
  assert.equal((await drain(x.body)).sent, 1);
  assert.equal(posts.length, 1);
});

test('S1: bad bodies are 400 and create nothing', async () => {
  const r = await rule();
  const ev = await comment('U1');
  for (const body of [undefined, {}, { confirm: true }, { confirm: true, eventIds: 'x' }, { confirm: true, eventIds: ['x'] }, { confirm: 1, eventIds: [ev.id] },
    { confirm: true, eventIds: Array.from({ length: 1001 }, () => crypto.randomUUID()) }]) {
    assert.equal((await api(`/rules/${r.id}/past-comments`, { method: 'POST', body })).status, 400, JSON.stringify(body)?.slice(0, 60));
  }
  assert.equal(await count('ig_past_runs'), 0);
  assert.equal(posts.length, 0);
});

test('S1: a person whose comment is in a run and who comments again live gets the rule once', async () => {
  const r = await rule();
  const ev = await comment('U1');
  const run = await started(r, [ev]);
  await liveComment('U1');
  assert.equal(posts.length, 1, 'the live comment is answered');
  const waiting = await drain(run);
  assert.match(waiting.waiting, /10 minutes/);
  await agoSends('11 minutes');
  const v = await drain(run);
  assert.deepEqual([v.status, v.skipped, posts.length], ['done', 1, 1]);
  assert.match((await item(run, ev)).reason, /already got this rule/);
});

test('S1 race: a live comment arriving while the run is sending to the same person does not send a second message', async () => {
  const r = await rule();
  const ev = await comment('U1');
  const run = await started(r, [ev]);
  let live = null;
  onPost = async () => { if (!live) { live = liveComment('U1'); await sleep(400); } return null; };
  await drain(run);
  await live;
  assert.equal(posts.length, 1, `one person got ${posts.length} messages: ${JSON.stringify(posts.map((p) => p.body.recipient))}`);
});

test('S1: a Meta timeout (message may be out) is not offered or sent again', async () => {
  const r = await rule(PUBLIC);
  const ev = await comment('U1');
  onPost = timeout; // Meta got the request; only the answer was lost
  const run = await started(r, [ev]);
  assert.equal((await drain(run)).failed, 1);
  onPost = null;
  const again = await send(r, [ev]);
  if (again.status === 201) await drain(again.body);
  assert.equal(posts.length, 1, 'a second public reply went out under the same comment');
});

test('S1: after an interrupted send, an OLDER comment by the same person is not used instead', async () => {
  const r = await rule(PUBLIC);
  await comment('U1', 'price one', { age: 3 * DAY });
  const newer = await comment('U1', 'price two', { age: 2 * DAY });
  const run = await started(r, [newer]);
  await past.claimNext({ id: run.id, client_id: A.id }); // Meta got it, then the server died
  await pool.query("update ig_past_run_items set claimed_at = now() - interval '6 minutes'");
  await past.tick();
  assert.equal((await item(run, newer)).status, 'failed');
  assert.deepEqual((await list(r)).people.map((p) => p.text), [], 'the person may already have the reply');
});

test('S1: crash mid-send, then Stop and a new run within 5 minutes: not sent again', async () => {
  const r = await rule(PUBLIC);
  const ev = await comment('U1');
  const run = await started(r, [ev]);
  await past.claimNext({ id: run.id, client_id: A.id }); // Meta got it, then the server died
  await api(`/past-runs/${run.id}/stop`, { method: 'POST' });
  const again = await send(r, [ev]);
  await past.tick();
  assert.equal(posts.length, 0, `sent again (second POST: ${again.status})`);
});

test('S1: a comment answered from the Instagram app: the person\'s older comment is not used instead', async () => {
  const r = await rule();
  await comment('U1', 'price one', { age: 3 * DAY });
  const newer = await comment('U1', 'price two', { age: 2 * DAY });
  await comment(IG, 'It is 38', { own: true, age: DAY, parent: newer.provider_id });
  assert.deepEqual((await list(r)).people.map((p) => p.text), []);
});

test('S1: several comments by one person across runs of the same rule: one message', async () => {
  const r = await rule();
  const evs = [];
  for (let i = 0; i < 5; i += 1) evs.push(await comment('U1', `price ${i}`, { age: (i + 1) * HOUR }));
  const l = await list(r);
  assert.deepEqual(l.people.map((p) => p.eventId), [evs[0].id], 'newest only');
  assert.equal(l.skipped.length, 4);
  await drain(await started(r, evs));
  assert.equal((await send(r, evs)).status, 400);
  assert.equal(posts.length, 1);
});

// --- 2. Limits ---

for (const action of ['private_reply', 'both']) {
  for (const cap of [1, 2, 3]) {
    test(`S2: caps ${cap}/${cap}, ${action}: consecutive runs never go over the limit or their share`, async () => {
      await settings({ hourly: cap, daily: cap });
      const r = await rule(action === 'both' ? BOTH : {});
      const evs = [];
      for (let i = 0; i < 4; i += 1) evs.push(await comment(`U${i}`));
      const per = action === 'both' ? 2 : 1;
      const share = past.share(cap, { action });
      const first = await send(r, [evs[0], evs[1]]);
      if (cap < per) { assert.equal(first.status, 409); assert.equal(posts.length, 0); return; }
      await drain(first.body);
      await past.endRun(A.id, first.body.id, 'x');
      const second = await started(r, [evs[2], evs[3]]);
      await drain(second);
      assert.ok(posts.length <= share, `${posts.length} sends, share ${share}`);
      assert.equal(posts.length, Math.floor(share / per) * per);
      await agoSends('2 hours'); // new hour, same day
      await drain(second);
      assert.equal(posts.length, Math.floor(share / per) * per, 'the daily share still holds');
      await agoSends('23 hours');
      await drain(second);
      assert.equal(posts.length, 2 * Math.floor(share / per) * per, 'and is free again a day later');
      assert.equal(await count('ig_sends', "status <> 'sent'"), 0);
    });
  }
}

// Accepted limit: two server processes sending at the same moment can go a few sends over
// the share, because each reads the count before the other's send is stored. Wasi runs one
// process and the runner never overlaps itself, so only "nobody gets it twice" is promised.
test('S2 race: two workers at once send nobody the message twice', async () => {
  await settings({ hourly: 4, daily: 4 });
  const r = await rule();
  const evs = [];
  for (let i = 0; i < 6; i += 1) evs.push(await comment(`U${i}`));
  onPost = () => sleep(100).then(() => null);
  const run = await started(r, evs);
  await Promise.all(Array.from({ length: 5 }, () => past.processNext(A.id, run.id)));
  const to = posts.map((p) => p.body.recipient.comment_id);
  assert.ok(to.length > 0);
  assert.equal(new Set(to).size, to.length, `sent twice: ${to}`);
});

test('S2: deleting the rule and making it again does not reset the share', async () => {
  await settings({ hourly: 6, daily: 6 });
  const evs = [];
  for (let i = 0; i < 8; i += 1) evs.push(await comment(`U${i}`));
  const r = await rule();
  await drain(await started(r, evs));
  assert.equal(posts.length, 3);
  assert.equal((await api(`/rules/${r.id}`, { method: 'DELETE' })).status, 204);
  await drain(await started(await rule(), evs));
  assert.equal(posts.length, 3, 'the other half is for new comments');
});

test('S2: live replies are counted; when they use the limit the run waits and later goes on', async () => {
  await settings({ hourly: 4, daily: 100 });
  const r = await rule();
  const evs = [await comment('U1'), await comment('U2')];
  for (let i = 0; i < 4; i += 1) await liveComment(`L${i}`);
  assert.equal(posts.length, 4);
  const run = await started(r, evs);
  const v = await drain(run);
  assert.deepEqual([v.sent, v.pending, v.skipped, posts.length], [0, 2, 0, 4]);
  assert.match(v.waiting, /limit/i);
  await agoSends('61 minutes');
  assert.equal((await drain(run)).sent, 2);
});

test('S2: a limit lowered mid-run, or a rule changed to "both" with a limit of 1, never overshoots', async () => {
  const r = await rule();
  const evs = [await comment('U1'), await comment('U2')];
  const run = await started(r, evs);
  await past.processNext(A.id, run.id);
  await settings({ hourly: 1, daily: 1 });
  await drain(run);
  assert.equal(posts.length, 1);
  await agoSends('25 hours');
  await api(`/rules/${r.id}`, { method: 'PUT', body: bodyOf(BOTH) });
  const v = await drain(run);
  assert.equal(posts.length, 1);
  assert.ok(v.status === 'stopped' || v.waiting, 'says why nothing goes out');
});

// --- 3. Stop, edit, delete ---

test('S3: Stop during a slow "both" send: this person finishes, nobody else is sent to', async () => {
  const r = await rule(BOTH);
  const run = await started(r, [await comment('U1', undefined, { age: 3 * DAY }), await comment('U2')]);
  let stop = null;
  onPost = async () => { if (!stop) stop = await api(`/past-runs/${run.id}/stop`, { method: 'POST' }); return null; };
  await past.processNext(A.id, run.id);
  for (let i = 0; i < 3; i += 1) await past.tick();
  assert.equal(stop.status, 200);
  const v = await view(run);
  assert.deepEqual([v.status, v.sent, v.pending, posts.length], ['stopped', 1, 1, 2]);
});

test('S3 race: Stop against several workers: only the sends already going out finish', async () => {
  const r = await rule();
  const evs = [];
  for (let i = 0; i < 15; i += 1) evs.push(await comment(`U${i}`));
  const run = await started(r, evs);
  onPost = () => sleep(30).then(() => null);
  const workers = Array.from({ length: 3 }, async () => { while (await past.processNext(A.id, run.id)); });
  await sleep(120);
  assert.equal((await api(`/past-runs/${run.id}/stop`, { method: 'POST' })).body.status, 'stopped');
  const atStop = posts.length;
  await Promise.all(workers);
  assert.ok(posts.length <= atStop + 3, `${posts.length - atStop} more, at most the ones being sent`);
  assert.ok(posts.length < 15);
  assert.equal((await view(run)).status, 'stopped');
  onPost = null;
  await drain(await started(r, evs)); // the rest can still be sent later, each once
  assert.equal(new Set(posts.map((p) => p.body.recipient.comment_id)).size, posts.length);
  assert.equal(posts.length, 15);
});

test('S3: rule edited, disabled or deleted over the API mid-run', async () => {
  const r = await rule();
  const evs = [await comment('U1', 'price a', { age: 4 * DAY }), await comment('U2', 'price b', { age: 3 * DAY }), await comment('U3', 'cost c price', { age: 2 * DAY })];
  const run = await started(r, evs);
  await past.processNext(A.id, run.id);
  assert.equal((await api(`/rules/${r.id}`, { method: 'PUT', body: bodyOf({ keywords: ['cost'], dmText: 'New text' }) })).status, 200);
  const v = await drain(run);
  assert.deepEqual([v.sent, v.skipped], [2, 1]);
  assert.equal(posts[1].body.message.text, 'New text');
  const more = [await comment('U4', 'cost', { age: 3 * DAY }), await comment('U5', 'cost')];
  const run2 = await started(r, more);
  onPost = async () => { await pool.query('delete from ig_rules where id = $1', [r.id]); return null; };
  assert.equal(await past.processNext(A.id, run2.id), true);
  assert.equal(await past.processNext(A.id, run2.id), false);
  await past.tick();
  assert.equal(posts.length, 3);
  // What was sent stays on record (it counts in the limits); the rest is not sent.
  const { rows: [gone] } = await pool.query('select status, reason, rule_id from ig_past_runs where id = $1', [run2.id]);
  assert.deepEqual(gone, { status: 'stopped', reason: 'The rule was deleted.', rule_id: null });
  assert.equal(await count('ig_past_run_items', `run_id = '${run2.id}' and status = 'pending'`), 1);
  onPost = null;
  const r3 = await rule({ keywords: ['cost'] });
  const run3 = await started(r3, [more[1]]);
  await api(`/rules/${r3.id}`, { method: 'PUT', body: bodyOf({ keywords: ['cost'], enabled: false }) });
  assert.deepEqual([(await drain(run3)).status, posts.length], ['stopped', 3]);
});

// --- 4. Flows ---

test('S4: flow refused on its first send, after a tag step: failed, no run left open, and the person can be tried again', async () => {
  const r = await flowRule(await flow([['action', { kind: 'add_tag' }], ['send_text', { body: 'Hi' }], ['send_text', { body: 'Bye' }]], [[0, 1], [1, 2]]));
  const ev = await comment('IGSID7');
  onPost = refuse('Temporary problem', 2);
  const run = await started(r, [ev]);
  const v = await drain(run);
  assert.deepEqual([v.failed, v.sent], [1, 0]);
  assert.match((await item(run, ev)).reason, /Temporary problem/);
  assert.equal(await count('contact_flow_state', "status in ('active','processing')"), 0);
  onPost = null;
  await dm('IGSID7', 'hello');
  assert.equal(out().length, 0, 'their DM does not wake a dead run');
  const l = await list(r);
  assert.equal(l.people.length, 1, `this person got nothing, but is left out: ${l.skipped[0]?.reason}`);
});

test('S4: a question flow waits, ignores a new live comment, and continues once when they DM', async () => {
  const r = await flowRule(await flow([['capture_reply', { body: 'Which city?' }], ['send_text', { body: 'Thanks' }]], [[0, 1]]));
  const run = await started(r, [await comment('IGSID8')]);
  assert.equal((await drain(run)).sent, 1);
  await liveComment('IGSID8', 'price again');
  assert.equal(out().length, 1, 'a live comment does not start a second flow');
  await dm('IGSID8', 'Madurai');
  await dm('IGSID8', 'hello?');
  assert.deepEqual(out().map((p) => p.body.message.text), ['Which city?', 'Thanks']);
  assert.deepEqual(out()[1].body.recipient, { id: 'IGSID8' });
});

test('S4: flow sends after an answer still work when the run used its share', async () => {
  await settings({ hourly: 4, daily: 4 });
  const r = await flowRule(await flow([['send_text', { body: 'City?' }], ['send_text', { body: 'Thanks' }]], [[0, 1]]));
  const evs = [await comment('IGSID1'), await comment('IGSID2'), await comment('IGSID3')];
  const v = await drain(await started(r, evs));
  assert.deepEqual([v.sent, v.pending], [2, 1]);
  await dm('IGSID1', 'Madurai');
  assert.equal(posts[2]?.body.message.text, 'Thanks');
});

// --- 5. Account state ---

test('S5: the token dies on the first send: that item fails, the rest wait and go after reconnecting', async () => {
  const r = await rule();
  const evs = [await comment('U1', undefined, { age: 3 * DAY }), await comment('U2')];
  const run = await started(r, evs);
  onPost = refuse('Session has expired', 190);
  const v = await drain(run);
  assert.deepEqual([v.status, v.failed, v.pending, posts.length], ['running', 1, 1, 1]);
  assert.match(v.waiting, /disconnected/);
  onPost = null;
  const { encrypt } = require('../src/utils/encryption');
  await pool.query("update ig_accounts set status = 'active', access_token_encrypted = $2 where id = $1", [A.accountId, encrypt('new')]);
  assert.deepEqual([(await drain(run)).sent, out().length], [1, 1]);
});

test('S5: Disconnect over the API mid-run, then reconnect: waits, sends nothing, then goes on', async () => {
  const r = await rule();
  const run = await started(r, [await comment('U1')]);
  assert.equal((await api(`/accounts/${IG}`, { method: 'DELETE' })).status, 204);
  posts = [];
  await past.tick();
  assert.match((await view(run)).waiting, /disconnected/);
  assert.equal((await list(r)).people.length, 0);
  assert.equal(posts.length, 0);
  const { encrypt } = require('../src/utils/encryption');
  await pool.query("update ig_accounts set status = 'active', access_token_encrypted = $2 where id = $1", [A.accountId, encrypt('tok')]);
  await past.tick();
  assert.deepEqual([(await view(run)).status, posts.length], ['done', 1]);
});

test('S5: deleting the account, then the client, removes items, runs and comments', async () => {
  const C = await client('stressc', '17841400000000262');
  const r = await rule({}, C);
  const ev = await comment('X1', undefined, { of: C });
  assert.equal((await send(r, [ev], C)).status, 201);
  await pool.query('delete from ig_accounts where id = $1', [C.accountId]);
  assert.equal(await count('ig_past_run_items', `client_id = '${C.id}'`), 0, 'account removed: items go');
  await past.tick();
  assert.equal((await one('select status from ig_past_runs where client_id = $1', [C.id])).status, 'done', 'an emptied run ends');
  await pool.query('delete from clients where id = $1', [C.id]);
  for (const t of ['ig_past_runs', 'ig_past_run_items', 'ig_rules', 'ig_events']) assert.equal(await count(t, `client_id = '${C.id}'`), 0, t);
  assert.equal(posts.length, 0);
});

// --- 6. Who and what ---

test('S6: Tamil and emoji keywords and text; "*" matches empty text; own comments never listed', async () => {
  const tamil = await rule({ keywords: ['விலை'], dmText: 'விலை ₹38 🎉' });
  const t = await comment('T1', 'விலை என்ன? 🙏');
  await comment('T2', 'விலைகள்'); // another word
  await comment('T3', null);
  await comment(IG, 'விலை', { own: true });
  assert.deepEqual((await list(tamil)).people.map((p) => p.eventId), [t.id]);
  await drain(await started(tamil, [t]));
  assert.equal(posts[0].body.message.text, 'விலை ₹38 🎉');
  const star = await rule({ keywords: ['*'], dmText: 'Hi' });
  const l = await list(star);
  assert.equal(l.rule.matchesAny, true);
  assert.deepEqual(l.people.map((p) => p.handle).sort(), ['h_T2', 'h_T3']);
  assert.equal(l.skipped.length, 1);
});

test('S6: a comment a higher-priority rule answers is left out, in the list and at send time', async () => {
  const star = await rule({ name: 'Any', keywords: ['*'], dmText: 'Hi' });
  const ev = await comment('U1', 'price?'); const other = await comment('U2', 'nice');
  const run = await started(star, [ev, other]);
  await rule({ name: 'Top', priority: 5 });
  const l = await list(star);
  assert.deepEqual(l.people.map((p) => p.handle), ['h_U2']);
  assert.match(l.skipped[0].reason, /Rule "Top" answers this comment\./);
  const v = await drain(run);
  assert.deepEqual([v.sent, v.skipped], [1, 1]);
  assert.deepEqual(posts.map((p) => p.body.recipient.comment_id), [other.provider_id]);
});

test('S6: client B cannot use A\'s rule, run or comments in any mix; two clients run side by side', async () => {
  const mine = await rule(); const theirs = await rule({}, B);
  const evA = await comment('U1'); const evB = await comment('U1', undefined, { of: B });
  const run = await started(mine, [evA]);
  for (const q of ['', '?refresh=1']) assert.equal((await api(`/rules/${mine.id}/past-comments${q}`, { token: B.token })).status, 404);
  assert.equal(gets.length, 0, 'no Meta call either');
  assert.equal((await send(mine, [evA], B)).status, 404);
  assert.equal((await send(theirs, [evA], B)).status, 400);
  assert.equal((await api(`/past-runs/${run.id}/stop`, { token: B.token, method: 'POST' })).status, 404);
  const rb = await send(theirs, [evA, evB], B); // A has a running run: B is not blocked by it
  assert.deepEqual([rb.status, rb.body.total], [201, 1]);
  assert.equal(await past.processNext(B.id, run.id), false, 'B cannot drive A\'s run');
  assert.deepEqual((await api('/past-runs', { token: B.token })).body.runs.map((x) => x.id), [rb.body.id]);
  await past.tick();
  assert.deepEqual(posts.map((p) => [p.path, p.body.recipient.comment_id]).sort(), [[`/${IG}/messages`, evA.provider_id], ['/17841400000000261/messages', evB.provider_id]].sort());
});

test('S6: roles: Agent 403 everywhere and nothing happens; Manager and Admin may; no token 401', async () => {
  const r = await rule(); const ev = await comment('U1');
  const token = async (role) => {
    const tm = await one('insert into team_members (client_id, name, email, role) values ($1, $2, $3, $2) returning id, token_version', [A.id, role, `${role}-${STAMP}@wasi.local`]);
    return require('jsonwebtoken').sign({ type: 'team_member', sub: tm.id, clientId: A.id, role, tokenVersion: tm.token_version }, process.env.JWT_SECRET);
  };
  const agent = await token('Agent');
  const body = { eventIds: [ev.id], confirm: true, version: await versionOf(r) };
  const p = `/rules/${r.id}/past-comments`;
  assert.equal((await api(p, { token: agent, method: 'POST', body })).status, 403);
  assert.equal((await api(`${p}?refresh=1`, { token: agent })).status, 403);
  assert.equal(gets.length + await count('ig_past_runs'), 0);
  const x = await api(p, { token: await token('Manager'), method: 'POST', body });
  assert.equal(x.status, 201);
  assert.equal((await api(`/past-runs/${x.body.id}/stop`, { token: agent, method: 'POST' })).status, 403);
  assert.equal((await view(x.body)).status, 'running');
  assert.equal((await api(`/past-runs/${x.body.id}/stop`, { token: await token('Admin'), method: 'POST' })).status, 200);
  assert.equal((await realFetch(`${base}/api/instagram${p}`)).status, 401);
});

// --- 7. Import ---

const refresh = (r) => list(r, '?refresh=1');
const page = (data, after) => ({ data, ...(after ? { paging: { next: `https://graph.facebook.com/v27.0/900/comments?after=${after}&access_token=t` } } : {}) });

test('S7: paging, repeated ids, missing from, bad or future timestamps', async () => {
  const r = await rule({ mediaId: '900' });
  onGet = (p, url) => (p !== '/900/comments' ? null : url.searchParams.get('after')
    ? page([meta('a', 'U1', DAY), meta('c', 'U3', 2 * DAY)])
    : page([meta('a', 'U1', DAY), meta('a', 'U1', DAY), meta('b', 'U2', DAY, 'விலை price 🎉'),
      meta('bad', 'U9', DAY, 'price', { timestamp: 'yesterday' }), meta('notime', 'U9', DAY, 'price', { timestamp: undefined }), meta('future', 'U9', -HOUR),
      { id: null }, meta('notext', 'U10', DAY, undefined, { text: undefined }), meta('nofrom', 'U8', DAY, 'price', { from: undefined })], 1));
  const l = await refresh(r);
  assert.deepEqual(l.people.map((p) => p.handle).sort(), ['h_U1', 'h_U2', 'h_U3']);
  assert.equal(await count('ig_events', "provider_id in ('bad', 'notime', 'future')"), 0);
  assert.equal(await count('ig_events', "provider_id = 'a'"), 1);
  assert.equal(posts.length, 0);
});

test('S7: one comment Postgres cannot store does not lose the others on the post', async () => {
  const r = await rule({ mediaId: '900' });
  onGet = (p) => (p === '/900/comments' ? page([meta('a', 'U1', DAY), meta('nul', 'U2', DAY, 'price \u0000'), meta('half', 'U3', DAY, 'price \ud83c')]) : null);
  const l = await refresh(r);
  assert.ok(l.people.some((p) => p.handle === 'h_U1'), `nothing imported: ${l.importError}`);
});

test('S7: import then the late webhook for the same comment: one event, no automation, one message at most', async () => {
  const r = await rule({ mediaId: '900' });
  onGet = (p) => (p === '/900/comments' ? page([meta('late1', 'U1', 10 * MIN)]) : null);
  const l = await refresh(r);
  assert.equal(l.people.length, 1);
  await webhook({ changes: [{ field: 'comments', value: { id: 'late1', text: 'price?', from: { id: 'U1', username: 'h_U1' }, media: { id: '900' } } }] });
  assert.equal(await count('ig_events', "provider_id = 'late1'"), 1);
  assert.equal(posts.length, 0);
  await drain(await started(r, l.people));
  assert.equal(posts.length, 1);
});

test('S7 race: import and webhook of one comment at the same moment: one event, no error, one message', async () => {
  const r = await rule({ mediaId: '900' });
  onGet = (p) => (p === '/900/comments' ? page([meta('same', 'U1', 6 * MIN)]) : null);
  const [l] = await Promise.all([refresh(r), webhook({ changes: [{ field: 'comments', value: { id: 'same', text: 'price?', from: { id: 'U1', username: 'h_U1' }, media: { id: '900' } } }] })]);
  assert.equal(l.importError, null);
  assert.equal(await count('ig_events', "provider_id = 'same'"), 1);
  const left = (await list(r)).people;
  if (left.length) await drain(await started(r, left));
  assert.equal(posts.length, 1);
});

test('S7: imported comments trigger no rule, flow, AI or "needs a person", even with "*", a blocked word and AI on', async () => {
  await settings({ ai: true, blocklist: ['scam'] });
  const r = await rule({ mediaId: '900' });
  await rule({ keywords: ['*'], dmText: 'Hi all' });
  onGet = (p) => (p === '/900/comments' ? page([meta('a', 'U1', DAY), meta('b', 'U2', DAY, 'scam price')]) : null);
  assert.equal((await refresh(r)).imported, 2);
  await auto.settle();
  assert.equal(posts.length, 0);
  for (const t of ['ig_sends', 'contact_flow_state']) assert.equal(await count(t), 0, t);
  assert.equal(await count('ig_conversations', 'ai_handover_reason is not null or last_inbound_at is not null'), 0);
});

test('S7: the inbox order and previews of existing threads do not change', async () => {
  const r = await rule({ mediaId: '900' });
  await comment('U1', 'recent one', { age: HOUR }); await comment('U2', 'older two', { age: 5 * HOUR });
  const inbox = async () => (await api('/conversations')).body.conversations.map((c) => [c.handle, c.lastText, c.lastActivityAt]);
  const before1 = await inbox();
  onGet = (p) => (p === '/900/comments' ? page([meta('x2', 'U2', 2 * DAY), meta('x3', 'U3', 3 * DAY), meta('x1', 'U1', 4 * DAY)]) : null);
  assert.equal((await refresh(r)).imported, 3);
  const after1 = await inbox();
  assert.deepEqual(after1.slice(0, 2), before1);
  assert.equal(after1[2][0], 'h_U3');
});

test('S7: a comment stored without its author, then imported with one, leaves no empty thread in the inbox', async () => {
  const r = await rule({ mediaId: '900' });
  await webhook({ changes: [{ field: 'comments', value: { id: 'anon', text: 'price?', media: { id: '900' } } }] });
  onGet = (p) => (p === '/900/comments' ? page([meta('anon', 'U5', DAY)]) : null);
  await refresh(r);
  assert.equal(await count('ig_conversations c', 'not exists (select 1 from ig_events e where e.conversation_id = c.id)'), 0, 'empty thread');
});

test('S7: Meta fails: the stored list still opens with the error; a dead token (190) stops the calls', async () => {
  const r = await rule(); await comment('U1');
  onGet = () => { throw new TypeError('fetch failed'); };
  const l = await refresh(r);
  assert.match(l.importError, /fetch failed/);
  assert.equal(l.people.length, 1);
  gets = [];
  onGet = (p) => (p === `/${IG}/media` ? { data: Array.from({ length: 40 }, (_, i) => ({ id: `${i + 1}` })) } : { error: { message: 'Session has expired', code: 190 } });
  const l2 = await refresh(r);
  assert.match(l2.importError, /expired/);
  assert.ok(gets.length <= 6, `${gets.length} calls with a dead token`);
  assert.equal(l2.people.length, 0);
  assert.match((await refresh(r)).importError, /disconnected/);
});

test('S7: slow Meta: the drawer opens in about 20 s and keeps what was read', { timeout: 45000 }, async () => {
  const r = await rule();
  onGet = async (p) => {
    await sleep(3000);
    return p === `/${IG}/media` ? { data: Array.from({ length: 50 }, (_, i) => ({ id: `${i + 1}` })) } : { data: [meta(`s${p}`, `U${p}`, DAY)] };
  };
  const t0 = Date.now();
  const l = await refresh(r);
  const took = Date.now() - t0;
  assert.ok(took < 21000, `${took} ms`);
  assert.match(l.importError, /took too long/);
  assert.ok(l.imported >= 15 && l.people.length === l.imported, `${l.imported} imported`);
});

test('S7 race: six people open the drawer at once: no duplicates, no error', async () => {
  const r = await rule({ mediaId: '900' });
  const many = Array.from({ length: 50 }, (_, i) => meta(`m${i}`, `U${i}`, DAY + i * MIN));
  let flip = 0;
  onGet = (p) => (p === '/900/comments' ? page((flip += 1) % 2 ? many : [...many].reverse()) : null);
  const res = await Promise.all(Array.from({ length: 6 }, () => refresh(r)));
  assert.deepEqual(res.map((l) => l.importError), Array(6).fill(null));
  assert.equal(res.reduce((s, l) => s + l.imported, 0), 50);
  assert.equal(await count('ig_events'), 50);
});

test('S7 race: one import of five posts with the same commenters on each: all stored, no error', async () => {
  const r = await rule();
  onGet = (p) => {
    if (p === `/${IG}/media`) return { data: [1, 2, 3, 4, 5].map((i) => ({ id: `${i}` })) };
    const post = Number(p.split('/')[1]);
    // The same 50 people, in a different order under each post.
    return page(Array.from({ length: 50 }, (_, i) => meta(`p${post}.${i}`, `U${(i * [1, 49, 3, 47, 7][post - 1] + post) % 50}`, DAY + i * MIN, 'price', { media: { id: `${post}` } })));
  };
  // Repeated, because the deadlock this guards against happens about one time in three.
  for (let k = 0; k < 25; k += 1) {
    await pool.query('delete from ig_events'); await pool.query('delete from ig_conversations');
    const l = await refresh(r);
    assert.equal(l.importError, null, `import ${k + 1}`);
    assert.equal(l.imported, 250);
  }
});

test('S7: importing while a run is going does not disturb it', async () => {
  const r = await rule({ mediaId: '900' });
  const evs = [await comment('U1', undefined, { media: '900' }), await comment('U2', undefined, { media: '900' })];
  const run = await started(r, evs);
  onGet = (p) => (p === '/900/comments' ? page([meta(evs[0].provider_id, 'U1', 2 * DAY), meta('n1', 'U3', DAY)]) : null);
  await Promise.all([drain(run), refresh(r)]);
  assert.deepEqual([(await view(run)).sent, posts.length], [2, 2]);
});

// --- 8. Size ---

test('S8: 1,000 people with one comment each: the list opens within 2 s', { timeout: 30000 }, async (t) => {
  const r = await rule();
  await pool.query(`insert into ig_conversations (client_id, account_id, ig_user_id, handle) select $1, $2, 'P' || g, 'h' || g from generate_series(1, 1000) g`, [A.id, A.accountId]);
  await pool.query(
    `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, occurred_at, created_at)
     select $1, $2, id, 'comment', 'k' || ig_user_id, ig_user_id, handle, 'price', 'M1', now() - interval '1 day', now() from ig_conversations`, [A.id, A.accountId]);
  await pool.query('analyze');
  const t0 = Date.now();
  assert.equal((await list(r)).people.length, 1000);
  const ms = Date.now() - t0;
  t.diagnostic(`list: ${ms} ms`);
  assert.ok(ms < 2000, `${ms} ms`);
});

test('S8: a first big import, before Postgres has new table statistics: the list still opens within 3 s', { timeout: 40000 }, async (t) => {
  const r = await rule();
  await pool.query('alter table ig_events set (autovacuum_enabled = false)');
  try {
    await pool.query('analyze ig_events'); // as for a client with nothing stored yet
    await pool.query(`insert into ig_conversations (client_id, account_id, ig_user_id, handle) select $1, $2, 'P' || g, 'h' || g from generate_series(1, 1200) g`, [A.id, A.accountId]);
    await pool.query(
      `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, occurred_at, created_at)
       select $1, $2, c.id, 'comment', 'f' || g, c.ig_user_id, c.handle, 'price', 'M1', now() - g * interval '50 seconds', now()
         from generate_series(1, 7000) g join ig_conversations c on c.ig_user_id = 'P' || (g % 1200 + 1)`, [A.id, A.accountId]);
    const t0 = Date.now();
    await list(r);
    const ms = Date.now() - t0;
    t.diagnostic(`7,000 comments: ${ms} ms`);
    assert.ok(ms < 3000, `${ms} ms`);
  } finally { await pool.query('alter table ig_events reset (autovacuum_enabled)'); }
});

test('S8: 1,200 people, 10,000 comments: list, POST, one send and the runs list stay fast; at most 1,000 people', { timeout: 55000 }, async (t) => {
  const r = await rule();
  await pool.query(`insert into ig_conversations (client_id, account_id, ig_user_id, handle) select $1, $2, 'P' || g, 'h' || g from generate_series(1, 1200) g`, [A.id, A.accountId]);
  await pool.query(
    `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, occurred_at, created_at)
     select $1, $2, c.id, 'comment', 'big' || g, c.ig_user_id, c.handle, 'price ' || g, 'M1', now() - g * interval '50 seconds', now()
       from generate_series(1, 10000) g join ig_conversations c on c.ig_user_id = 'P' || (g % 1200 + 1)`, [A.id, A.accountId]);
  await pool.query('analyze'); // as autovacuum would
  const time = async (name, f) => { const t0 = Date.now(); const x = await f(); const ms = Date.now() - t0; t.diagnostic(`${name}: ${ms} ms`); return [x, ms]; };
  const [l, listMs] = await time('list', () => list(r));
  assert.deepEqual([l.people.length, l.skipped.length], [1000, 200]);
  const [x, postMs] = await time('POST', () => send(r, l.people));
  assert.deepEqual([x.status, x.body.total], [201, 1000]);
  const [, sendMs] = await time('one send', () => past.processNext(A.id, x.body.id));
  const [, runsMs] = await time('runs', () => api('/past-runs'));
  assert.equal(posts.length, 1);
  for (const [name, ms, max] of [['list', listMs, 4000], ['POST', postMs, 4000], ['one send', sendMs, 1000], ['runs', runsMs, 1000]]) assert.ok(ms < max, `${name} took ${ms} ms`);
});
