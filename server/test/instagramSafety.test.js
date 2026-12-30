// Instagram phase 0: STOP, "talk to a person", the waiting line and lost events.
// Names start with the case id in the flow-builder test list.
// Real embedded Postgres; Meta faked by stubbing fetch for graph.facebook.com.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000170';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let auto; let line; let past; let instagram; let model;
let clientId; let token; let accountId; let modelCalls = 0;

let posts = []; let gets = []; let onPost = null; let onGet = null;
async function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if (method === 'GET') {
    gets.push(p);
    const r = onGet && onGet(p, url);
    if (r) return json(r.error ? 400 : 200, r);
    if (/^\/IGSID/.test(p)) return json(200, { username: `user_${p.slice(1)}` });
    return json(404, { error: { message: 'unknown' } });
  }
  posts.push({ path: p, body: opts.body ? JSON.parse(opts.body) : null, search: Object.fromEntries(url.searchParams) });
  const r = onPost && await onPost(p);
  if (r) return json(400, r);
  return json(200, { id: `out.${posts.length}.${STAMP}`, message_id: `mid.out.${posts.length}.${STAMP}` });
}
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const count = async (sql, params) => (await one(`select count(*)::int as n from ${sql}`, params)).n;
const texts = () => posts.map((p) => p.body?.message?.text || p.search.message);
const api = async (path, { method = 'GET', body } = {}) => {
  const res = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  const sig = `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
  const r = await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig }, body: raw });
  assert.equal(r.status, 200);
  await auto.settle();
}
let n = 0;
const dm = (who, text, message = {}) => { n += 1; return webhook({ messaging: [{ sender: { id: who }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: `m.${STAMP}.${n}`, text, ...message } }] }); };
const comment = (who, text, id = `c.${STAMP}.${n += 1}`, media = 'M1') => webhook({ changes: [{ field: 'comments', value: { id, text, from: { id: who, username: `h_${who}` }, media: { id: media } } }] });
const conv = (who) => one('select * from ig_conversations where account_id = $1 and ig_user_id = $2', [accountId, who]);
const lastEvent = (who) => one('select * from ig_events where account_id = $1 and author_id = $2 order by created_at desc limit 1', [accountId, who]);
const sends = async (who) => (await pool.query('select s.* from ig_sends s join ig_conversations c on c.id = s.conversation_id where c.ig_user_id = $1 order by s.created_at', [who])).rows;
const run = (who) => one('select s.* from contact_flow_state s join ig_conversations c on c.id = s.ig_conversation_id where c.ig_user_id = $1 order by s.created_at desc limit 1', [who]);

const rule = async (over = {}) => {
  const r = await api('/rules', { method: 'POST', body: { name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'private_reply', dmText: 'It is Rs 38.', ...over } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const dmRule = (over = {}) => rule({ appliesTo: 'dm', action: 'dm_reply', dmText: null, replyText: 'DM answer', ...over });
async function flow(steps, edges = []) {
  const f = await one("insert into automation_flows (client_id, name, channel, status) values ($1, 'Lead flow', 'instagram', 'active') returning id", [clientId]);
  const ids = [];
  for (const [type, config] of steps) ids.push((await one('insert into flow_nodes (client_id, flow_id, type, config) values ($1, $2, $3, $4) returning id', [clientId, f.id, type, JSON.stringify(config || {})])).id);
  for (const [from, to, type = 'always', value = null] of edges) await pool.query('insert into flow_edges (client_id, flow_id, from_node_id, to_node_id, condition_type, condition_value) values ($1, $2, $3, $4, $5, $6)', [clientId, f.id, ids[from], ids[to], type, value]);
  await pool.query('update automation_flows set entry_node_id = $2 where id = $1', [f.id, ids[0]]);
  return f.id;
}
const flowRule = (flowId, over = {}) => rule({ action: 'start_flow', dmText: null, flowId, ...over });
const settings = (over = {}) => pool.query(
  `insert into ig_settings (client_id, hourly_cap, daily_cap, blocklist, auto_paused, ai_enabled) values ($1, $2, $3, $4, $5, $6)
   on conflict (client_id) do update set hourly_cap = $2, daily_cap = $3, blocklist = $4, auto_paused = $5, ai_enabled = $6`,
  [clientId, over.hourly ?? 200, over.daily ?? 1000, over.blocklist ?? [], over.paused ?? false, over.ai ?? false]);
// Fills the hourly limit with `k` sends to someone else; room() makes them an hour old.
async function full(k = 1) {
  const c = await one("insert into ig_conversations (client_id, account_id, ig_user_id) values ($1, $2, 'FILLER') on conflict (account_id, ig_user_id) do update set handle = 'f' returning id", [clientId, accountId]);
  await pool.query("insert into ig_sends (client_id, account_id, conversation_id, channel, body, source, status) select $1, $2, $3, 'dm', 'x', 'rule', 'sent' from generate_series(1, $4::int)", [clientId, accountId, c.id, k]);
  await settings({ hourly: k });
}
const room = () => pool.query("update ig_sends set created_at = created_at - interval '61 minutes' where status = 'sent'");
const age = (who, ms) => pool.query("update ig_events set occurred_at = occurred_at - $2 * interval '1 millisecond', created_at = created_at - $2 * interval '1 millisecond' where author_id = $1", [who, ms]);

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
    AI_IG_LIVE_CLIENTS: '', SUPABASE_URL: 'https://storage.test', SUPABASE_SERVICE_ROLE_KEY: 'k',
  });
  global.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('graph.facebook.com')) return fakeGraph(s, opts);
    if (s.startsWith('https://storage.test')) return { ok: true, status: 200, json: async () => ({ signedURL: '/object/sign/x?token=signed' }), text: async () => '{}' };
    if (s.startsWith('http://127.0.0.1')) return realFetch(url, opts);
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  instagram = require('../src/services/instagramService');
  auto = require('../src/services/igAutomation');
  line = require('../src/services/igWaitingLine');
  past = require('../src/services/igPastComments');
  model = require('../src/services/aiAgent/model');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'IG safety', email: `igsafe-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  clientId = r.client.id; token = r.token;
  await pool.query("update clients set status = 'active' where id = $1", [clientId]);
  accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, 'shop', $3) returning id", [clientId, IG, encrypt('tok')])).id;
  await pool.query(
    `insert into ai_agents (client_id, is_enabled, ai_consent_at, mode, api_key_encrypted, api_key_last4, business_name, knowledge_md, schedule_mode)
     values ($1, true, now(), 'live', $2, 'test', 'Shop', 'Price: Rs 38.', 'always')`, [clientId, encrypt('sk-ant-test-key')]);
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

beforeEach(async () => {
  posts = []; gets = []; onPost = null; onGet = null; modelCalls = 0;
  process.env.AI_IG_LIVE_CLIENTS = clientId;
  model.callModel = async () => { modelCalls += 1; return { text: 'AI answer', tokensIn: 1, tokensOut: 1, costPaise: 1, model: 'm' }; };
  for (const t of ['ig_past_runs', 'ig_rules', 'automation_flows', 'ig_sends', 'ig_events', 'ig_conversations', 'contacts']) await pool.query(`delete from ${t}`);
  await pool.query("update ig_accounts set status = 'active'");
  await pool.query("update clients set status = 'active', instagram_enabled = true");
  await settings();
});

const STOPPED = 'You will not get automatic messages any more. Write START to get them again.';

// --- STOP ---

test('IGB-061: STOP ends the flow, clears offer, reminder and line, and confirms once', async () => {
  const f = await flow([['send_text', { body: 'Which city?' }], ['send_text', { body: 'Thanks' }]], [[0, 1]]);
  const r = await flowRule(f);
  await comment('IGSID1', 'price');
  assert.equal((await run('IGSID1')).status, 'active');
  await pool.query("update ig_conversations set pending_offer = $1, remind_at = now(), remind_rule_id = $2 where ig_user_id = 'IGSID1'", [JSON.stringify({ ruleId: r.id, step: 'whatsapp', asks: 1, at: new Date() }), r.id]);
  await full(1);
  await rule({ name: 'Size', keywords: ['size'], dmText: 'Size chart' });
  await comment('IGSID1', 'size');
  // The per-person 10 minutes come before the limit, so this one is put in line by hand.
  await pool.query("update ig_events set auto_state = 'waiting' where author_id = 'IGSID1' and text = 'size'");
  posts = [];
  await dm('IGSID1', 'Stop 🙏');
  const c = await conv('IGSID1');
  assert.ok(c.opted_out_at);
  assert.deepEqual([c.pending_offer, c.remind_at, c.remind_rule_id], [null, null, null]);
  assert.equal((await run('IGSID1')).status, 'cancelled');
  assert.equal(await count("ig_events where auto_state is not null"), 0);
  assert.deepEqual(texts(), [STOPPED]);
  await dm('IGSID1', 'STOP');
  assert.equal(posts.length, 1, 'confirmed once');
  await room(); await line.tick();
  assert.equal(posts.length, 1);
});

for (const word of ['unsubscribe', 'நிறுத்து']) {
  test(`IGB-061: "${word}" never reaches a rule, "*", or the AI, and a person can still reply`, async () => {
    await dmRule({ keywords: [word, '*'] });
    await settings({ ai: true });
    await dm('IGSID2', word);
    assert.deepEqual(texts(), [STOPPED]);
    await dm('IGSID2', 'hello again');
    await dm('IGSID2', 'what is the cost');
    assert.deepEqual([posts.length, modelCalls], [1, 0], 'no automatic answer and no model call');
    const c = await conv('IGSID2');
    const h = await api(`/conversations/${c.id}/reply`, { method: 'POST', body: { channel: 'dm', text: 'From a person' } });
    assert.equal(h.status, 200, JSON.stringify(h.body));
    assert.ok((await conv('IGSID2')).opted_out_at, 'a human reply does not lift it');
  });
}

test('IGB-061: every automatic source is refused at the send itself; reasons are recorded', async () => {
  const r = await rule();
  await dm('IGSID3', 'stop');
  posts = [];
  await comment('IGSID3', 'price');
  const kept = (await sends('IGSID3')).pop();
  assert.deepEqual([kept.status, kept.rule_id], ['skipped', r.id]);
  assert.match(kept.reason, /wrote STOP/);
  const account = await one('select * from ig_accounts where id = $1', [accountId]);
  const conversation = await conv('IGSID3');
  for (const source of ['rule', 'flow', 'ai']) {
    const row = await instagram.send(account, { channel: 'dm', body: 'x', conversation, source });
    assert.equal(row.status, 'skipped'); assert.match(row.reason, /wrote STOP/);
  }
  assert.equal(posts.length, 0);
});

test('IGB-061: a flow rule does not start for an opted-out person; past comments leave them out; no reminder', async () => {
  const f = await flow([['send_text', { body: 'Which city?' }]]);
  const r = await flowRule(f);
  await dm('IGSID4', 'stop');
  await comment('IGSID4', 'price');
  assert.equal(await run('IGSID4'), undefined);
  await pool.query("update ig_events set auto_state = null");
  const l = await past.overview(clientId, await past.findRule(clientId, r.id));
  assert.equal(l.people.length, 0);
  assert.match(l.skipped[0].reason, /wrote STOP/);
  const r2 = await rule({ keywords: ['zzz'] });
  await pool.query("update ig_rules set reminder_hours = 1 where id = $1", [r2.id]);
  await pool.query("update ig_conversations set remind_at = now(), remind_rule_id = $1 where ig_user_id = 'IGSID4'", [r2.id]);
  posts = [];
  await auto.sendDueReminders();
  assert.equal(posts.length, 0);
});

test('IGB-061: START lifts it, is not passed on, and the next message works at once', async () => {
  await dmRule({ keywords: ['start', 'price'] });
  await dm('IGSID5', 'stop');
  await dm('IGSID5', 'START');
  assert.equal((await conv('IGSID5')).opted_out_at, null);
  assert.equal(posts.length, 1, 'START itself got no rule answer');
  await dm('IGSID5', 'price');
  assert.deepEqual(texts(), [STOPPED, 'DM answer']);
});

test('IGB-061: "start" from someone who never wrote STOP is an ordinary word', async () => {
  await dmRule({ keywords: ['start'] });
  await dm('IGSID6', 'Start');
  assert.deepEqual(texts(), ['DM answer']);
});

test('IGB-061: a linked WhatsApp contact keeps its own consent', async () => {
  const c = await one("insert into contacts (client_id, name, phone, status, opt_in_status) values ($1, 'T', '910000000001', 'Active', 'opted_in') returning id", [clientId]);
  await dm('IGSID7', 'hi');
  await pool.query("update ig_conversations set contact_id = $1 where ig_user_id = 'IGSID7'", [c.id]);
  await dm('IGSID7', 'stop');
  assert.equal((await one('select opt_in_status from contacts where id = $1', [c.id])).opt_in_status, 'opted_in');
});

test('IGB-061: two STOPs at the same moment send one confirmation; paused sends none', async () => {
  await dm('IGSID8', 'hi');
  await Promise.all([dm('IGSID8', 'stop'), dm('IGSID8', 'stop'), dm('IGSID8', 'STOP')]);
  assert.equal(posts.length, 1);
  await settings({ paused: true });
  await dm('IGSID9', 'stop');
  assert.ok((await conv('IGSID9')).opted_out_at);
  assert.equal(posts.length, 1);
});

test('IGB-061: STOP while a model call is under way: the AI answer is not sent', async () => {
  await settings({ ai: true });
  model.callModel = async () => { await dmNoWait('IGSID10', 'stop'); return { text: 'late answer', model: 'm' }; };
  await dm('IGSID10', 'what do you sell');
  assert.deepEqual(texts(), [STOPPED]);
});
// settle() waits for the AI call that is itself waiting here.
const dmNoWait = async (who, text) => {
  n += 1;
  await instagram.handleInstagramEntry({ id: IG, time: Date.now(), messaging: [{ sender: { id: who }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: `m.${STAMP}.${n}`, text } }] });
};

test('IGB-060: "no thanks" to a comment\'s first message ends the flow and sends nothing', async () => {
  await flowRule(await flow([['send_text', { body: 'Want the PDF?' }], ['send_text', { body: 'Here is the PDF' }]], [[0, 1]]));
  await comment('IGSID11', 'price');
  await dm('IGSID11', 'No thanks!');
  assert.deepEqual(texts(), ['Want the PDF?']);
  assert.equal((await run('IGSID11')).status, 'cancelled');
});

test('IGB-060: "no" stays an answer where the flow asked a question', async () => {
  await flowRule(await flow([['capture_reply', { body: 'Do you have a shop?' }], ['send_text', { body: 'Noted' }]], [[0, 1]]));
  await comment('IGSID12', 'price');
  await dm('IGSID12', 'no');
  assert.deepEqual(texts(), ['Do you have a shop?', 'Noted']);
});

// --- Talk to a person ---

for (const words of ['I want to talk to a person', 'agent', 'ஆளிடம் பேச வேண்டும்', 'kisi se baat karni hai']) {
  test(`IGB-063: "${words}" goes to the team at once`, async () => {
    await flowRule(await flow([['capture_reply', { body: 'Which city?' }], ['send_text', { body: 'Thanks' }]], [[0, 1]]));
    await dmRule({ name: 'Any', keywords: ['*'] });
    await settings({ ai: true });
    await comment('IGSID20', 'price');
    await dm('IGSID20', words);
    const c = await conv('IGSID20');
    assert.match(c.ai_handover_reason, /talk to a person/);
    assert.ok(c.ai_cooldown_until, 'the AI is paused');
    assert.equal((await run('IGSID20')).status, 'cancelled');
    assert.deepEqual([texts(), modelCalls], [['Which city?'], 0]);
  });
}

test('IGB-063: a rule with that exact keyword wins, so does a button of the waiting step; a longer sentence is ordinary text', async () => {
  await dmRule({ keywords: ['agent'] });
  await dm('IGSID21', 'Agent');
  assert.deepEqual(texts(), ['DM answer']);
  assert.equal((await conv('IGSID21')).ai_handover_reason, null);
  posts = [];
  await dmRule({ name: 'Menu', keywords: ['menu'], action: 'start_flow', replyText: null, flowId: await flow(
    [['send_interactive_buttons', { body: 'Pick', buttons: [{ id: 'b1', title: 'Talk to a person' }] }], ['send_text', { body: 'Branch' }]], [[0, 1, 'button_id', 'b1']]) });
  await dm('IGSID22', 'menu');
  await dm('IGSID22', 'talk to a person');
  assert.equal(texts().pop(), 'Branch');
  await dm('IGSID23', 'the agent never called me back about my order');
  assert.ok(!/talk to a person/.test((await conv('IGSID23')).ai_handover_reason || ''));
});

test('IGB-061: a STOP word that is a button of the flow is that button\'s answer, tapped or typed; plain STOP always stops', async () => {
  const menu = (title) => flow([['send_interactive_buttons', { body: 'More tips?', buttons: [{ id: 'no', title }] }], ['send_text', { body: 'Okay, no tips' }]], [[0, 1, 'button_id', 'no']]);
  await dmRule({ name: 'Tips', keywords: ['tips'], action: 'start_flow', replyText: null, flowId: await menu('வேண்டாம்') });
  await dm('IGSID24', 'tips');
  await dm('IGSID24', 'வேண்டாம்', { quick_reply: { payload: posts[0].body.message.quick_replies[0].payload } });
  await dm('IGSID25', 'tips');
  await dm('IGSID25', 'வேண்டாம்');
  assert.equal(texts().filter((t) => t === 'Okay, no tips').length, 2);
  assert.equal((await conv('IGSID24')).opted_out_at, null);
  assert.equal((await conv('IGSID25')).opted_out_at, null);
  await dm('IGSID25', 'வேண்டாம்'); // nothing is asked now
  assert.ok((await conv('IGSID25')).opted_out_at);
  await dmRule({ name: 'End', keywords: ['end'], action: 'start_flow', replyText: null, flowId: await menu('STOP') });
  await dm('IGSID26', 'end');
  await dm('IGSID26', 'STOP');
  assert.ok((await conv('IGSID26')).opted_out_at);
});

test('IGB-063: a word the question itself offers is an answer, not a request for a person', async () => {
  await dmRule({ name: 'Ask', keywords: ['hello'], action: 'start_flow', replyText: null, flowId: await flow(
    [['capture_reply', { body: 'Are you a buyer or an agent?' }], ['send_text', { body: 'Noted' }]], [[0, 1]]) });
  await dm('IGSID27', 'hello');
  await dm('IGSID27', 'Agent');
  assert.equal(texts().pop(), 'Noted');
  assert.equal((await conv('IGSID27')).ai_handover_reason, null);
});

// --- The waiting line ---

test('IGB-093: a comment over the hourly limit waits and is answered when there is room, once', async () => {
  await rule();
  await full(1);
  await comment('IGSID30', 'price');
  assert.equal(posts.length, 0);
  const held = (await sends('IGSID30'))[0];
  assert.deepEqual([held.status, held.extra], ['skipped', { waiting: true }]);
  assert.match(held.reason, /Hourly limit.*waits in line/);
  await line.tick();
  assert.equal(posts.length, 0, 'still no room');
  await room();
  await line.tick(); await line.tick();
  assert.deepEqual(texts(), ['It is Rs 38.']);
  assert.deepEqual((await sends('IGSID30')).map((s) => s.status), ['sent'], 'the waiting note is replaced');
  assert.equal((await lastEvent('IGSID30')).auto_state, null);
});

test('IGB-093: a DM over the daily limit waits too', async () => {
  await dmRule();
  await full(1);
  await settings({ hourly: 200, daily: 1 });
  await dm('IGSID31', 'price');
  assert.equal(posts.length, 0);
  await settings();
  await line.tick();
  assert.deepEqual(texts(), ['DM answer']);
});

test('IGB-094: a flow start waits with its comment, and the first message is still a private reply', async () => {
  await flowRule(await flow([['send_text', { body: 'Which city?' }], ['send_text', { body: 'Thanks' }]], [[0, 1]]));
  await full(1);
  await comment('IGSID32', 'price', 'c.keep');
  assert.equal(await run('IGSID32'), undefined, 'the run starts later');
  await room(); await line.tick();
  assert.deepEqual(posts[0].body.recipient, { comment_id: 'c.keep' });
  assert.equal((await run('IGSID32')).status, 'active');
  await settings(); // a limit in the middle of a run is flowEngine's part (IGB-095)
  await dm('IGSID32', 'Madurai');
  assert.equal(texts().pop(), 'Thanks');
});

test('IGB-098: people talking to you first, then comments, oldest first; past comments after all of them', async () => {
  const r = await rule();
  await dmRule({ name: 'D', keywords: ['price'] });
  await full(1);
  for (const [who, old] of [['IGSIDb', 2000], ['IGSIDa', 9000]]) { await comment(who, 'price'); await age(who, old); }
  await dm('IGSIDd', 'price');
  // Someone from before, chosen in the past-comments drawer.
  const c = await one("insert into ig_conversations (client_id, account_id, ig_user_id) values ($1, $2, 'IGSIDp') returning id", [clientId, accountId]);
  const e = await one("insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, text, media_id, occurred_at, created_at) values ($1, $2, $3, 'comment', 'c.past', 'IGSIDp', 'price', 'M1', now() - interval '2 days', now() - interval '2 days') returning id", [clientId, accountId, c.id]);
  const row = await past.findRule(clientId, r.id);
  const started = await past.startRun(clientId, row, [e.id], past.ruleVersion(row));
  assert.ok(started.run, started.error);
  await room(); await settings();
  assert.match(await past.waitReason(clientId, row, await auto.getSettings(clientId)), /waiting for their automatic reply first/);
  await past.tick();
  assert.equal(posts.length, 0);
  await line.tick();
  await past.tick();
  const provider = async (who) => (await lastEvent(who)).provider_id;
  assert.deepEqual(posts.map((p) => p.body.recipient.id || p.body.recipient.comment_id), ['IGSIDd', await provider('IGSIDa'), await provider('IGSIDb'), 'c.past']);
});

const inLine = async (who) => { const r = await rule(); await full(1); await comment(who, 'price'); assert.equal((await lastEvent(who)).auto_state, 'waiting'); return r; };
const rechecks = {
  'rule switched off': [(r) => pool.query('update ig_rules set enabled = false where id = $1', [r.id]), /switched off/],
  'rule deleted': [(r) => pool.query('delete from ig_rules where id = $1', [r.id]), /deleted/],
  'rule moved to another post': [(r) => pool.query("update ig_rules set media_id = 'M9' where id = $1", [r.id]), /no longer fits/],
  'person replied': [() => pool.query("update ig_conversations set last_human_reply_at = now() + interval '1 second'"), /team replied/],
  'answered from the Instagram app': [async () => { const e = await lastEvent('IGSID40'); await pool.query("insert into ig_events (client_id, account_id, kind, provider_id, parent_id, is_own) values ($1, $2, 'comment', 'own.1', $3, true)", [clientId, accountId, e.provider_id]); }, /already answered/],
  'older than 7 days': [() => age('IGSID40', 7 * DAY + 1000), /7 days/],
  'wrote STOP': [() => dm('IGSID40', 'stop'), /wrote STOP/],
};
for (const [name, [change, reason]] of Object.entries(rechecks)) {
  test(`IGB-099: in line and then ${name}: nothing is sent, the reason is kept`, async () => {
    const r = await inLine('IGSID40');
    await change(r);
    posts = [];
    await room(); await line.tick();
    assert.equal(posts.length, 0);
    const kept = (await sends('IGSID40')).filter((s) => s.status === 'skipped');
    assert.equal(kept.length, 1);
    assert.match(kept[0].reason, reason);
    assert.equal(kept[0].extra, null);
    assert.equal(await count("ig_events where auto_state is not null"), 0);
  });
}

test('IGB-099: a DM whose 24 hours are over is dropped', async () => {
  await dmRule(); await full(1);
  await dm('IGSID41', 'price');
  await age('IGSID41', DAY + 1000);
  await room(); await line.tick();
  assert.equal(posts.length, 0);
  assert.match((await sends('IGSID41'))[0].reason, /24 hours/);
});

test('IGB-099: paused, blocked or disconnected: the line is held, not lost', async () => {
  await inLine('IGSID42');
  await room();
  for (const [off, on] of [
    [() => settings({ paused: true }), () => settings()],
    [() => pool.query("update clients set status = 'suspended' where id = $1", [clientId]), () => pool.query("update clients set status = 'active' where id = $1", [clientId])],
    [() => pool.query('update clients set instagram_enabled = false where id = $1', [clientId]), () => pool.query('update clients set instagram_enabled = true where id = $1', [clientId])],
    [() => pool.query("update ig_accounts set status = 'expired'"), () => pool.query("update ig_accounts set status = 'active'")],
  ]) {
    await off(); await line.tick();
    assert.equal(posts.length, 0);
    assert.equal((await lastEvent('IGSID42')).auto_state, 'waiting');
    await on();
  }
  await line.tick();
  assert.equal(posts.length, 1);
});

test('IGB-035: the same person twice in line gets one answer', async () => {
  await inLine('IGSID43');
  await comment('IGSID43', 'price again');
  assert.equal(await count("ig_events where auto_state = 'waiting'"), 1);
  assert.match((await sends('IGSID43')).pop().reason, /earlier message/);
  await room(); await line.tick();
  assert.equal(posts.length, 1);
});

test('IGB-093: a file asked for over the limit waits, and is sent later although nobody taps again', async () => {
  const f = await one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, 'x/y.png', 'y.png', 'image/png', 'image', 5) returning id", [clientId]);
  const r = await rule({ fileId: f.id });
  await comment('IGSID44', 'price');
  await full(1); // one old + one new send in this hour
  await dm('IGSID44', 'Send me the photo', { quick_reply: { payload: `wasi_file:${r.id}` } });
  assert.equal((await conv('IGSID44')).ai_handover_reason, null, 'not a case for the team');
  posts = [];
  await room(); await line.tick();
  assert.equal(posts[0]?.body.message.attachment.type, 'image');
});

test('IGB-106: two runners at once send each waiting answer once', async () => {
  await rule();
  await full(1);
  for (let i = 0; i < 8; i += 1) await comment(`IGSID5${i}`, 'price');
  await room(); await settings();
  onPost = async () => { await new Promise((r) => setTimeout(r, 20)); };
  await Promise.all([line.runOnce(), line.runOnce(), line.runOnce()]);
  await line.runOnce();
  assert.equal(posts.length, 8);
  assert.equal(new Set(posts.map((p) => p.body.recipient.comment_id)).size, 8);
});

test('IGB-097: the line sends no more than the limit allows, the rest go on waiting', async () => {
  await rule(); await full(2);
  for (let i = 0; i < 4; i += 1) await comment(`IGSID6${i}`, 'price');
  await room();
  await line.tick();
  assert.equal(posts.length, 2, 'two an hour, then it waits again');
  assert.equal(await count("ig_events where auto_state = 'waiting'"), 2);
});

// --- Lost events ---

const lose = (who, ms = 3 * 60000) => pool.query("update ig_events set auto_state = 'new', created_at = now() - $2 * interval '1 millisecond' where author_id = $1", [who, ms]);

test('IGB-103: a comment stored but never handled is answered once by the runner, also with two runners', async () => {
  await comment('IGSID70', 'price'); // no rule yet: stored, nothing sent
  assert.equal((await lastEvent('IGSID70')).auto_state, null);
  await rule();
  await line.tick();
  assert.equal(posts.length, 0, 'handled events and events from before are never picked up');
  await lose('IGSID70', 60000);
  await line.tick();
  assert.equal(posts.length, 0, 'the webhook may still be at it');
  await lose('IGSID70');
  await Promise.all([line.runOnce(), line.runOnce()]);
  await line.runOnce();
  assert.deepEqual(texts(), ['It is Rs 38.']);
});

test('IGB-103: Meta delivering the same comment twice at once gives one answer', async () => {
  await rule();
  await Promise.all([comment('IGSID71', 'price', 'c.same'), comment('IGSID71', 'price', 'c.same')]);
  assert.equal(posts.length, 1);
});

test('IGB-103: a lost comment is not answered after its window, or after a person replied', async () => {
  await comment('IGSID72', 'price'); await comment('IGSID73', 'price');
  await rule();
  await lose('IGSID72'); await age('IGSID72', 7 * DAY);
  await lose('IGSID73'); await pool.query("update ig_conversations set last_human_reply_at = now() where ig_user_id = 'IGSID73'");
  await line.tick();
  assert.equal(posts.length, 0);
  assert.equal(await count('ig_events where auto_state is not null'), 0);
});

test('IGB-103: a lost STOP counts although a person replied since; a lost message does not answer a later question', async () => {
  await dm('IGSID76', 'hi there'); await dm('IGSID76', 'STOP');
  await pool.query("update ig_conversations set opted_out_at = null, last_human_reply_at = now() where ig_user_id = 'IGSID76'");
  await pool.query("update ig_events set auto_state = 'new', created_at = now() - interval '3 minutes' where author_id = 'IGSID76' and text = 'STOP'");
  await line.tick();
  assert.ok((await conv('IGSID76')).opted_out_at);
  posts = [];
  await dm('IGSID77', 'price');
  await dmRule({ name: 'Ask', keywords: ['hello'], action: 'start_flow', replyText: null, flowId: await flow([['capture_reply', { body: 'Your name?' }], ['send_text', { body: 'Thanks' }]], [[0, 1]]) });
  await dm('IGSID77', 'hello');
  await pool.query("update ig_events set auto_state = 'new', created_at = now() - interval '3 minutes' where author_id = 'IGSID77' and text = 'price'");
  await line.tick();
  assert.deepEqual(texts(), ['Your name?']);
  assert.equal(await count('ig_events where auto_state is not null'), 0);
});

test('IGB-095: a past comment whose flow is held in the last moment goes back in line and is sent once', async () => {
  const r = await flowRule(await flow([['send_text', { body: 'Reply YES' }]]));
  const c = await one("insert into ig_conversations (client_id, account_id, ig_user_id) values ($1, $2, 'IGSIDh') returning id", [clientId, accountId]);
  const e = await one("insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, text, media_id, occurred_at, created_at) values ($1, $2, $3, 'comment', 'c.held', 'IGSIDh', 'price', 'M1', now() - interval '2 days', now() - interval '2 days') returning id", [clientId, accountId, c.id]);
  await settings();
  const row = await past.findRule(clientId, r.id);
  const started = await past.startRun(clientId, row, [e.id], past.ruleVersion(row));
  assert.ok(started.run, JSON.stringify(started));
  const engine = require('../src/services/flowEngine'); const real = engine.startFlow;
  engine.startFlow = async (...a) => { await full(3); return real(...a); }; // someone else takes the last place
  try { await past.processNext(clientId, started.run.id); } finally { engine.startFlow = real; }
  const item = () => one('select status, reason from ig_past_run_items where event_id = $1', [e.id]);
  assert.deepEqual([(await item()).status, posts.length], ['pending', 0]);
  assert.equal((await run('IGSIDh')).status, 'cancelled');
  await room(); await settings();
  await past.processNext(clientId, started.run.id);
  assert.deepEqual([(await item()).status, texts()], ['sent', ['Reply YES']]);
});

test('IGB-103: stopped in the middle of handling: never sent again, the team is told', async () => {
  const r = await rule();
  await comment('IGSID74', 'price'); posts = [];
  await pool.query('delete from ig_sends');
  await pool.query("update ig_events set auto_state = 'handling', auto_at = now() - interval '11 minutes'");
  await line.tick(); await line.tick();
  assert.equal(posts.length, 0);
  assert.equal((await lastEvent('IGSID74')).auto_state, 'interrupted');
  assert.match((await conv('IGSID74')).ai_handover_reason, /interrupted/i);
  const l = await past.overview(clientId, await past.findRule(clientId, r.id));
  assert.equal(l.people.length, 0, 'past comments do not send it either');
});

test('IGB-103: a comment in line is not offered to past comments as well', async () => {
  const r = await inLine('IGSID75');
  await room(); await settings();
  const l = await past.overview(clientId, await past.findRule(clientId, r.id));
  assert.equal(l.people.length, 0);
  assert.match(l.skipped[0].reason, /waits in line/);
});

// --- "*" DM rule ---

test('IGB-036: the "*" answer that did not go out does not use up the day', async () => {
  await dmRule({ keywords: ['*'] });
  onPost = () => ({ error: { message: 'temporary refusal', code: 2 } });
  await dm('IGSID80', 'hello');
  assert.equal((await conv('IGSID80')).auto_reply_at, null);
  onPost = null;
  await dm('IGSID80', 'hello?');
  assert.equal((await conv('IGSID80')).auto_reply_at !== null, true);
  posts = [];
  await pool.query("update ig_sends set created_at = created_at - interval '11 minutes'");
  await dm('IGSID80', 'hello??');
  assert.equal(posts.length, 0, 'once a day still holds');
});

test('IGB-036: "*" over the limit waits in line and is sent once', async () => {
  await dmRule({ keywords: ['*'] });
  await full(1);
  await dm('IGSID81', 'hello');
  await dm('IGSID81', 'anyone there');
  assert.equal(posts.length, 0);
  await room(); await line.tick(); await line.tick();
  assert.deepEqual(texts(), ['DM answer']);
  assert.ok((await conv('IGSID81')).auto_reply_at);
});

test('IGB-036: a "*" flow whose first message was refused gives the day back; one that went out does not', async () => {
  await dmRule({ keywords: ['*'], action: 'start_flow', replyText: null, flowId: await flow([['send_text', { body: 'Welcome' }]]) });
  onPost = () => ({ error: { message: 'temporary refusal', code: 2 } });
  await dm('IGSID82', 'hello');
  assert.equal((await conv('IGSID82')).auto_reply_at, null);
  onPost = null;
  await dm('IGSID82', 'hello');
  assert.ok((await conv('IGSID82')).auto_reply_at);
});

// --- Counted versus shared ---

const at = (ms) => new Date(Date.now() - ms).toISOString();
const listed = { data: [
  { id: 'x1', text: 'price', timestamp: at(HOUR), from: { id: 'P1', username: 'p1' }, replies: { data: [{ id: 'x1r', text: 'ok', timestamp: at(HOUR), from: { id: 'P9' } }] } },
  { id: 'x2', text: 'nice', timestamp: at(2 * HOUR), from: { id: 'P2', username: 'p2' } }] };
const overview = async (r) => (await api(`/rules/${r.id}/past-comments?refresh=1`)).body;

test('IGB-021: one post: how many comments and replies Instagram counts, and how many it shared', async () => {
  const r = await rule({ mediaId: '900' });
  onGet = (p) => (p === '/900/comments' ? listed : p === '/900' ? { id: '900', comments_count: 7 } : null);
  assert.deepEqual((await overview(r)).onInstagram, { counted: 7, shared: 3 });
  onGet = (p) => (p === '/900/comments' ? listed : null); // the count is refused
  const l = await overview(r);
  assert.deepEqual([l.onInstagram, l.importError, l.people.length], [null, null, 1]);
});

test('IGB-021: no number when the list was cut at 7 days, or the rule is for every post', async () => {
  const r = await rule({ mediaId: '900' });
  onGet = (p) => (p === '/900/comments' ? { data: [...listed.data, { id: 'x3', text: 'old', timestamp: at(8 * DAY), from: { id: 'P3' } }], paging: { next: 'https://graph.facebook.com/v23.0/900/comments?after=z' } } : { id: '900', comments_count: 90 });
  assert.equal((await overview(r)).onInstagram, null);
  onGet = (p) => (p === `/${IG}/media` ? { data: [] } : null);
  assert.equal((await overview(await rule({ name: 'All' }))).onInstagram, null);
});

// Last: it takes the columns away and puts them back.
test('IGB-061/093: migration 164 refuses to roll back while someone is opted out or waiting, else goes down and up', async () => {
  const { runner } = require('node-pg-migrate');
  const migrate = (direction, count = 1) => runner({
    databaseUrl: pgServer.url, dir: require('node:path').join(__dirname, '../src/db/migrations'), migrationsTable: 'pgmigrations',
    direction, count, log: () => {}, noLock: true,
  });
  const { rows: [{ newer }] } = await pool.query("select count(*)::int as newer from pgmigrations where name > '164_ig_opt_out_and_waiting_line'");
  await dm('IGSID90', 'stop'); // before going down: the app needs the columns of the newer ones
  if (newer) await migrate('down', newer); // 164 is no longer the last one
  await assert.rejects(migrate('down'), /164_ig_opt_out_and_waiting_line/);
  await pool.query('update ig_conversations set opted_out_at = null');
  assert.deepEqual((await migrate('down')).map((m) => m.name), ['164_ig_opt_out_and_waiting_line']);
  assert.equal((await migrate('up', 1 + newer)).length, 1 + newer);
});
