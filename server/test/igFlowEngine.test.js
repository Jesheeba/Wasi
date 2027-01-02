// Instagram automations published from the Automations page (automation_flows.published_at), and
// beside each new behaviour: older rules and flows run as before. Names start with the case id
// in the flow-builder test list. Real embedded Postgres; Meta faked by stubbing fetch.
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
let pgServer; let server; let base; let pool; let auto; let line; let runner; let past; let instagram; let model;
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
const texts = () => posts.map((p) => p.body?.message?.text || p.body?.message?.attachment?.payload?.text || p.search.message);
const api = async (path, { method = 'GET', body } = {}) => {
  const res = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  const sig = `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
  const r = await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig, 'x-forwarded-for': `10.0.0.${Math.floor(n / 60)}` }, body: raw });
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
  runner = require('../src/services/flowRunner');
  model = require('../src/services/aiAgent/model');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'IG engine', email: `igengine-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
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
  process.env.IG_FIRST_BUTTON_CLIENTS = '';
  model.callModel = async () => { modelCalls += 1; return { text: 'AI answer', tokensIn: 1, tokensOut: 1, costPaise: 1, model: 'm' }; };
  for (const t of ['ig_past_runs', 'ig_rules', 'automation_flows', 'ig_sends', 'ig_events', 'ig_conversations', 'contacts']) await pool.query(`delete from ${t}`);
  await pool.query("update ig_accounts set status = 'active'");
  await pool.query("update clients set status = 'active', instagram_enabled = true");
  await settings();
});

// --- helpers for published automations ---
const publish = (flowId) => pool.query('update automation_flows set published_at = now() where id = $1', [flowId]);
// A start as Go live writes it: a start_flow rule, with the texts for under the comment.
async function start(flowId, { kind = 'comment', words = ['price'], mediaId = null, texts = [], priority = 0 } = {}) {
  return one(`insert into ig_rules (client_id, name, applies_to, media_id, keywords, action, flow_id, reply_text, reply_variants, priority)
    values ($1, 'Start', $2, $3, $4, 'start_flow', $5, $6, $7, $8) returning *`, [clientId, kind, mediaId, words, flowId, texts[0] || null, texts.length > 1 ? texts.slice(1) : null, priority]);
}
async function automation(steps, edges, over) { const id = await flow(steps, edges); await publish(id); const r = await start(id, over); return { id, rule: r }; }
const steps = async (flowId) => (await pool.query('select * from flow_nodes where flow_id = $1 order by created_at, id', [flowId])).rows;
const stepSaying = (flowId, body) => one("select * from flow_nodes where flow_id = $1 and config->>'body' = $2", [flowId, body]);
// The runner's clock: whatever this person waits for is due now.
const due = async (who) => { await pool.query("update contact_flow_state set due_at = now() where status = 'active' and due_at is not null and ig_conversation_id = $1", [(await conv(who)).id]); await runner.tick(); };
const events = async (who) => (await pool.query('select f.* from flow_events f join ig_conversations c on c.id = f.ig_conversation_id where c.ig_user_id = $1 order by f.created_at', [who])).rows;
const reasons = async (who) => (await events(who)).filter((e) => e.event_type === 'run_ended').map((e) => e.detail.reason);
const tap = (who, title, step, button) => dm(who, title, { quick_reply: { payload: `wf:${step}:${button}` } });
const B = (...t) => t.map((title, i) => ({ id: `b${i + 1}`, title }));
const CHOICE = [['send_interactive_buttons', { body: 'What would you like?', buttons: B('Menu', 'Order') }], ['send_text', { body: 'MENU' }], ['send_text', { body: 'ORDER' }]];
const CHOICE_EDGES = [[0, 1, 'button_id', 'b1'], [0, 2, 'button_id', 'b2']];
const choice = (over = {}) => automation(CHOICE, CHOICE_EDGES, { kind: 'dm', ...over });
const oldChoice = async () => { const id = await flow(CHOICE, CHOICE_EDGES); await flowRule(id, { appliesTo: 'dm' }); return id; };
const NOT = 'Please choose one of these:\n\nMenu / Order';

// --- 1. history ---
test('every flow event names its run, and the run the comment or message that started it', async () => {
  await choice();
  await automation([['send_text', { body: 'Hi' }], ['send_text', { body: 'More' }]], [[0, 1]], { words: ['cake'] });
  await dm('P1', 'price');
  await dm('P1', 'menu');
  await comment('P2', 'cake');
  for (const who of ['P1', 'P2']) {
    const r = await run(who);
    assert.ok((await events(who)).length);
    assert.deepEqual([...new Set((await events(who)).map((e) => e.run_id))], [r.id]);
    assert.equal(r.start_event_id, (await one('select id from ig_events where author_id = $1 order by created_at limit 1', [who])).id);
  }
  await dm('P2', 'stop');
  assert.equal((await events('P2')).pop().run_id, (await run('P2')).id, 'also the end made from outside');
});

// --- 2. removed steps ---
test('IGB-113: a person on a removed step who writes leaves the automation and the team is told', async () => {
  const a = await choice();
  await dm('P1', 'price');
  const s = await stepSaying(a.id, 'What would you like?');
  await pool.query('update flow_nodes set removed_at = now() where id = $1', [s.id]);
  posts = [];
  await dm('P1', 'menu');
  const c = await conv('P1');
  assert.equal(posts.length, 0);
  assert.equal((await run('P1')).status, 'cancelled');
  assert.deepEqual(await reasons('P1'), ['step_removed']);
  assert.match(c.ai_handover_reason, /removed/);
  assert.ok(c.ai_cooldown_until);
});

test('IGB-113: a wait whose step was removed ends without a message', async () => {
  await automation([['delay', { duration_minutes: 60 }], ['send_text', { body: 'Later' }]], [[0, 1]], { kind: 'dm' });
  await dm('P1', 'price');
  await pool.query("update flow_nodes set removed_at = now() where type = 'delay'");
  await due('P1');
  assert.equal(posts.length, 0);
  assert.deepEqual(await reasons('P1'), ['step_removed']);
});

test('IGB-114: a renamed button still works; a removed one counts as something else', async () => {
  const a = await choice();
  await dm('P1', 'price'); await dm('P2', 'price');
  const s = await stepSaying(a.id, 'What would you like?');
  await pool.query('update flow_nodes set config = $2 where id = $1', [s.id, JSON.stringify({ body: 'What would you like?', buttons: [{ id: 'b1', title: 'Our menu' }] })]);
  posts = [];
  await tap('P1', 'Menu', s.id, 'b1');
  assert.deepEqual(texts(), ['MENU']);
  await tap('P2', 'Order', s.id, 'b2');
  await due('P2');
  assert.deepEqual(texts().slice(1), ['Please choose one of these:\n\nOur menu']);
});

// --- 3. files ---
const file = (kind, name) => one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, $2, $3, 'm', $4, 9) returning id", [clientId, `${STAMP}/${n += 1}`, name, kind]);
test('a file step sends an uploaded file; a PDF as a card after a tap and as a link after typing', async () => {
  const pdf = await file('file', 'price-list.pdf'); const pic = await file('image', 'a.png');
  const a = await automation([CHOICE[0], ['send_media', { file_id: pdf.id, caption: 'Here it is' }], ['send_media', { file_id: pic.id }]], CHOICE_EDGES, { kind: 'dm' });
  await dm('P1', 'price'); await dm('P2', 'price'); await dm('P3', 'price');
  const s = await stepSaying(a.id, 'What would you like?');
  posts = [];
  await tap('P1', 'Menu', s.id, 'b1');
  const card = posts[0].body.message.attachment.payload.elements[0];
  assert.match(card.buttons[0].url, new RegExp(`^https://wasi.test/f/${pdf.id}\\.`));
  assert.equal(texts()[1], 'Here it is');
  posts = [];
  await dm('P2', 'menu');
  assert.match(texts()[0], /^price list\nhttps:\/\/wasi\.test\/f\//);
  posts = [];
  await dm('P3', 'order');
  assert.equal(posts[0].body.message.attachment.type, 'image');
  assert.equal((await sends('P3')).pop().file_id, pic.id);
});

test('a PDF card Instagram refuses is replaced by the file itself; a deleted file stops the run', async () => {
  const pdf = await file('file', 'a.pdf');
  const id = await flow([['send_media', { file_id: pdf.id }]]); await publish(id); await start(id, { kind: 'dm' });
  let k = 0; onPost = () => ((k += 1) === 1 ? { error: { message: 'no', code: 100 } } : null);
  await dm('P1', 'price');
  assert.equal(posts[1].body.message.attachment.type, 'file');
  await pool.query('delete from ig_files'); posts = [];
  await dm('P2', 'price');
  assert.equal(posts.length, 0);
  assert.equal((await run('P2')).status, 'stalled');
});

test('nothing changed: a media step with a link sends that link', async () => {
  const id = await flow([['send_media', { media_type: 'image', media_url: 'https://x.test/a.png' }]]);
  await flowRule(id, { appliesTo: 'dm' });
  await dm('P1', 'price');
  assert.equal(posts[0].body.message.attachment.payload.url, 'https://x.test/a.png');
});

// --- 4. answers to choices ---
for (const said of ['order', 'Order!', 'order please', 'Please, order', '2', '2.', 'ORDER 🙏']) {
  test(`IGB-066: "${said}" chooses Order`, async () => {
    await choice();
    await dm('P1', 'price'); posts = [];
    await dm('P1', said);
    assert.deepEqual(texts(), ['ORDER']);
  });
}
test('IGB-066: a number is no position when the names have digits; Tamil and emoji names match', async () => {
  await automation([['send_interactive_buttons', { body: 'Q', buttons: B('2 kg', '1 kg', 'வேண்டும்', '❤️') }], ['send_text', { body: 'T' }], ['send_text', { body: 'H' }]],
    [[0, 1, 'button_id', 'b3'], [0, 2, 'button_id', 'b4']], { kind: 'dm' });
  await dm('P1', 'price'); await dm('P2', 'price'); await dm('P3', 'price'); posts = [];
  await dm('P1', '2');
  assert.equal(posts.length, 0);
  await dm('P2', 'வேண்டும்!'); await dm('P3', '❤');
  assert.deepEqual(texts(), ['T', 'H']);
});
test('up to 13 choices are sent as buttons', async () => {
  const names = Array.from({ length: 13 }, (_, i) => `Item ${String.fromCharCode(65 + i)}`);
  await automation([['send_interactive_buttons', { body: 'Pick', buttons: B(...names) }], ['send_text', { body: 'Last' }]], [[0, 1, 'button_id', 'b13']], { kind: 'dm' });
  await dm('P1', 'price');
  assert.equal(posts[0].body.message.quick_replies.length, 13);
  await dm('P1', '13');
  assert.equal(texts().pop(), 'Last');
});
test('IGB-066: nothing changed for old flows, only the exact name counts', async () => {
  await oldChoice();
  await dm('P1', 'price'); posts = [];
  await dm('P1', 'order please'); await dm('P1', '2');
  assert.equal(posts.length, 0);
  await dm('P1', 'Order');
  assert.deepEqual(texts(), ['ORDER']);
});

// --- 5. not understood ---
test('IGB-067, IGB-068: three quick messages are one answer: asked again once, then the team', async () => {
  await settings({ ai: true });
  await choice();
  await dm('P1', 'price'); posts = [];
  await dm('P1', 'hmm'); await dm('P1', 'is it'); await dm('P1', 'eggless??');
  await runner.tick();
  assert.equal(posts.length, 0, 'waits until they stop writing');
  await due('P1');
  assert.deepEqual(texts(), [NOT]);
  assert.equal(posts[0].body.message.quick_replies.length, 2);
  assert.match(posts[0].body.message.quick_replies[0].payload, /^wf:/);
  assert.equal((await conv('P1')).ai_handover_reason, null);
  await dm('P1', 'eggless I said');
  await due('P1');
  const c = await conv('P1');
  assert.equal(posts.length, 1, 'not asked a third time');
  assert.equal((await run('P1')).status, 'cancelled');
  assert.deepEqual(await reasons('P1'), ['not_understood']);
  assert.ok(c.ai_handover_reason && c.ai_cooldown_until, 'the same pause as the AI\'s own handover (IGB-087)');
  await dm('P1', 'hello?');
  assert.equal(modelCalls, 0);
});

test('IGB-067: the right answer counts before and after asking again', async () => {
  await choice();
  await dm('P1', 'price'); await dm('P2', 'price'); posts = [];
  await dm('P1', 'hmm'); await dm('P1', 'menu');
  await runner.tick();
  assert.deepEqual(texts(), ['MENU']);
  posts = [];
  await dm('P2', 'hmm'); await due('P2'); await dm('P2', '1');
  assert.deepEqual(texts(), [NOT, 'MENU']);
});

test('IGB-067: asking again waits for room in the limit and is not repeated after a restart', async () => {
  await choice();
  await dm('P1', 'price'); await dm('P1', 'hmm');
  await full(1); posts = [];
  await due('P1');
  assert.deepEqual([posts.length, (await run('P1')).status, (await conv('P1')).ai_handover_reason], [0, 'active', null]);
  await room(); await due('P1');
  assert.deepEqual(texts(), [NOT]);
  // Cut off right after the step was noted.
  const r = await run('P1');
  await pool.query("update contact_flow_state set status = 'processing', updated_at = now() - interval '6 minutes', context = $2 where id = $1",
    [r.id, JSON.stringify({ at: { nodeId: r.current_node_id, flowId: r.flow_id, started: true, again: true } })]);
  await runner.tick();
  assert.equal(posts.length, 1);
  assert.deepEqual([(await run('P1')).status, (await run('P1')).context], ['active', { asked: true }]);
});

test('IGB-061, IGB-071: STOP before being asked again ends it; a button of an earlier step answers nothing', async () => {
  await automation([CHOICE[0], ['send_interactive_buttons', { body: 'Which size?', buttons: B('Big', 'Small') }], ['send_text', { body: 'BIG' }]], [[0, 1, 'button_id', 'b1'], [1, 2, 'button_id', 'b1']], { kind: 'dm' });
  await dm('P1', 'price'); await dm('P1', 'hmm'); await dm('P1', 'stop'); posts = [];
  await due('P1');
  assert.equal(posts.length, 0);
  await dm('P2', 'price');
  const first = (await run('P2')).current_node_id;
  await dm('P2', 'menu'); posts = [];
  await tap('P2', 'Menu', first, 'b1'); await due('P2');
  assert.equal(posts.length, 0);
  assert.equal((await run('P2')).status, 'active');
});

test('IGB-067: a "something else" branch and a step\'s own wording are used', async () => {
  const id = await flow([...CHOICE, ['send_text', { body: 'ELSE' }]], [...CHOICE_EDGES, [0, 3, 'default']]); await publish(id); await start(id, { kind: 'dm' });
  await dm('P1', 'price'); posts = [];
  await dm('P1', 'hmm');
  assert.deepEqual(texts(), ['ELSE']);
  await automation([['send_interactive_buttons', { ...CHOICE[0][1], retry_body: 'Tap one:' }], CHOICE[1], CHOICE[2]], CHOICE_EDGES, { kind: 'dm', words: ['cake'] });
  await dm('P2', 'cake'); await dm('P2', 'hmm'); posts = []; await due('P2');
  assert.deepEqual(texts(), ['Tap one:\n\nMenu / Order']);
});

const PHOTO = { attachments: [{ type: 'image', payload: { url: 'https://lookaside.fbsbx.com/x' } }] };
test('IGB-070: a photo at a choice or a question is not an answer', async () => {
  await choice();
  await automation([['capture_reply', { body: 'Which city?' }], ['send_text', { body: 'Thanks' }]], [[0, 1]], { kind: 'dm', words: ['cake'] });
  await dm('P1', 'price'); await dm('P2', 'cake'); posts = [];
  await dm('P1', undefined, PHOTO); await due('P1');
  assert.deepEqual(texts(), [NOT]);
  posts = [];
  await dm('P2', undefined, PHOTO);
  assert.equal(posts.length, 0);
  await due('P2');
  assert.deepEqual(texts(), ['Which city?']);
  await dm('P2', 'Chennai');
  assert.equal(texts().pop(), 'Thanks');
  assert.equal((await events('P2')).find((e) => e.event_type === 'reply_captured').detail.capture.captured, false, 'no contact yet: kept in the history only');
});

test('a WhatsApp number: asked again once, then the "no number" branch or the team', async () => {
  await automation([['ask_whatsapp_number', { body: 'Your number?' }], ['send_text', { body: 'Got it' }], ['send_text', { body: 'No number' }]], [[0, 1], [0, 2, 'timeout']], { kind: 'dm' });
  await automation([['ask_whatsapp_number', { body: 'Your number?' }], ['send_text', { body: 'Got it' }]], [[0, 1]], { kind: 'dm', words: ['cake'] });
  for (const [who, word] of [['P1', 'price'], ['P2', 'cake']]) {
    await dm(who, word); await dm(who, 'my number is'); await dm(who, 'wait'); await due(who); await dm(who, 'why'); await due(who);
  }
  assert.equal((await sends('P1')).pop().body, 'No number');
  assert.equal((await sends('P2')).length, 2);
  assert.ok((await conv('P2')).ai_handover_reason);
  await dm('P3', 'price'); await dm('P3', '98765 43210');
  assert.equal((await sends('P3')).pop().body, 'Got it');
});

test('IGB-151: nothing changed for old flows: no second question, a photo is taken as the answer', async () => {
  await oldChoice();
  const q = await flow([['capture_reply', { body: 'Which city?' }], ['send_text', { body: 'Thanks' }]], [[0, 1]]);
  await flowRule(q, { appliesTo: 'dm', keywords: ['cake'] });
  await dm('P1', 'price'); await dm('P2', 'cake'); posts = [];
  await dm('P1', 'hmm'); await dm('P1', 'hello'); await due('P1');
  assert.equal(posts.length, 0);
  const r = await run('P1');
  assert.deepEqual([r.status, r.due_at, r.context], ['active', null, {}]);
  assert.equal((await conv('P1')).ai_handover_reason, null);
  await dm('P2', undefined, PHOTO);
  assert.deepEqual(texts(), ['Thanks']);
});

test('IGB-087: "Hand to your team" pauses the AI in a new automation, not in an old flow', async () => {
  const hand = [['action', { kind: 'human_handoff', reason: 'Wants to order' }]];
  await automation(hand, [], { kind: 'dm' });
  await flowRule(await flow(hand), { appliesTo: 'dm', keywords: ['cake'] });
  await dm('P1', 'price'); await dm('P2', 'cake');
  assert.ok((await conv('P1')).ai_cooldown_until);
  const old = await conv('P2');
  assert.deepEqual([old.ai_handover_reason, old.ai_cooldown_until], ['Wants to order', null]);
});

// --- 6. reply under the comment ---
const TWO = [['send_text', { body: 'Reply YES for the menu' }], ['send_text', { body: 'MENU' }]];
const publics = () => posts.filter((p) => /\/replies$/.test(p.path)).map((p) => p.search.message);
test('IGB-037: the private message goes first, then the replies under the comment take turns', async () => {
  await automation(TWO, [[0, 1]], { texts: ['Sent!', 'Check your DM'] });
  await comment('P1', 'price'); await comment('P2', 'price'); await comment('P3', 'price');
  assert.deepEqual(texts().slice(0, 2), ['Reply YES for the menu', 'Sent!']);
  assert.deepEqual(publics(), ['Sent!', 'Check your DM', 'Sent!']);
  assert.equal((await run('P1')).status, 'active');
});
test('IGB-038, IGB-039: the private message refused: no reply under the comment', async () => {
  await automation(TWO, [[0, 1]], { texts: ['Sent!'] });
  onPost = (p) => (/messages$/.test(p) ? { error: { message: 'refused', code: 10 } } : null);
  await comment('P1', 'price');
  assert.equal(publics().length, 0);
  assert.equal((await sends('P1'))[0].status, 'failed');
});
test('IGB-040: the reply under the comment refused: the run goes on', async () => {
  await automation(TWO, [[0, 1]], { texts: ['Sent!'] });
  onPost = (p) => (/replies$/.test(p) ? { error: { message: 'hidden', code: 10 } } : null);
  await comment('P1', 'price');
  assert.equal((await sends('P1')).find((s) => s.channel === 'public').status, 'failed');
  await dm('P1', 'yes');
  assert.equal(texts().pop(), 'MENU');
});
test('IGB-040: no room for the reply under the comment: recorded with the reason, the run goes on', async () => {
  await automation(TWO, [[0, 1]], { texts: ['Sent!'] });
  await settings({ hourly: 1 });
  await comment('P1', 'price');
  const p = (await sends('P1')).find((s) => s.channel === 'public');
  assert.deepEqual([p.status, p.extra.code, publics().length, (await run('P1')).status], ['skipped', 'hourly_limit', 0, 'active']);
});
test('IGB-038: a first message held back in the middle of the start still gets its public reply, after it', async () => {
  const a = await automation([['notify_team', { message: 'New lead' }], ...TWO], [[0, 1], [1, 2]], { texts: ['Sent!'] });
  await settings({ hourly: 1 });
  // The limit fills between the start and its first message.
  const emails = require('../src/utils/emailService'); const real = emails.sendEmail;
  emails.sendEmail = async () => { await full(1); };
  try { await comment('P1', 'price'); } finally { emails.sendEmail = real; }
  assert.deepEqual([posts.length, (await run('P1')).context.held, (await run('P1')).context.at.ruleId], [0, true, a.rule.id]);
  await room(); await settings(); await due('P1');
  assert.deepEqual(texts(), ['Reply YES for the menu', 'Sent!']);
});
test('IGB-038: nothing changed for old rules: "both" replies in public first; an old flow has no public reply', async () => {
  await rule({ action: 'both', replyText: 'Sent!', dmText: 'Hello' });
  await comment('P1', 'price');
  assert.deepEqual(texts(), ['Sent!', 'Hello']);
  const id = await flow(TWO, [[0, 1]]); await start(id, { words: ['cake'], texts: ['Never'] }); posts = [];
  await comment('P2', 'cake');
  assert.deepEqual(texts(), ['Reply YES for the menu']);
});

// --- 7. first message to a commenter ---
test('IGB-047: choices to a commenter are written as words, and an answer goes on', async () => {
  await choice({ kind: 'comment' });
  await comment('P1', 'price');
  assert.deepEqual(posts[0].body.message, { text: 'What would you like?\n\nMenu / Order' });
  assert.ok(posts[0].body.recipient.comment_id);
  await dm('P1', 'ORDER');
  assert.equal(texts().pop(), 'ORDER');
});
for (const said of ['ok', '👍', 'cake']) {
  test(`IGB-059: "${said}" to a first message with one button goes on`, async () => {
    await automation([['send_interactive_buttons', { body: 'Want it?', buttons: B('Send it') }], ['send_text', { body: 'FILE' }]], [[0, 1, 'button_id', 'b1']]);
    await automation(TWO, [[0, 1]], { kind: 'dm', words: ['cake'] });
    await comment('P1', 'price'); await dm('P1', said);
    assert.equal(texts().pop(), 'FILE');
  });
}
test('IGB-059: a photo answers a first text too', async () => {
  await automation(TWO, [[0, 1]]);
  await comment('P1', 'price'); await dm('P1', undefined, PHOTO);
  assert.equal(texts().pop(), 'MENU');
});
test('IGB-060, IGB-061, IGB-063: "no", STOP and "talk to a person" end it instead', async () => {
  await choice({ kind: 'comment' });
  for (const [who, said, why] of [['P1', 'no thanks', 'said_no'], ['P2', 'stop', 'opted_out'], ['P3', 'I want to talk to a person', 'asked_for_a_person']]) {
    await comment(who, 'price'); await dm(who, said);
    assert.deepEqual(await reasons(who), [why]);
  }
});
test('IGB-060: "no" is an answer when it is a choice, or a question was asked', async () => {
  await automation([['send_interactive_buttons', { body: 'Eggless?', buttons: B('Yes', 'No') }], ['send_text', { body: 'Y' }], ['send_text', { body: 'N' }]], CHOICE_EDGES);
  await automation([['capture_reply', { body: 'Any allergies?' }], ['send_text', { body: 'Noted' }]], [[0, 1]], { words: ['cake'] });
  await comment('P1', 'price'); await dm('P1', 'no');
  await comment('P2', 'cake'); await dm('P2', 'no');
  assert.deepEqual(texts().filter((t) => ['N', 'Noted'].includes(t)), ['N', 'Noted']);
});
test('IGB-013: with a comment start, a message start waits after the first text too; without one it runs on', async () => {
  const a = await automation(TWO, [[0, 1]]); await start(a.id, { kind: 'dm', words: ['menu'] });
  await dm('P1', 'menu');
  assert.deepEqual(texts(), ['Reply YES for the menu']);
  await dm('P1', 'yes');
  assert.deepEqual(texts(), ['Reply YES for the menu', 'MENU']);
  posts = [];
  await automation(TWO, [[0, 1]], { kind: 'dm', words: ['cake'] });
  await dm('P2', 'cake');
  assert.equal(posts.length, 2);
});
test('IGB-013: a message start held by the limit still waits after its first text', async () => {
  const a = await automation([['notify_team', { message: 'x' }], ...TWO], [[0, 1], [1, 2]]); await start(a.id, { kind: 'dm', words: ['menu'] });
  const emails = require('../src/utils/emailService'); const real = emails.sendEmail;
  emails.sendEmail = async () => { await full(1); };
  try { await dm('P1', 'menu'); } finally { emails.sendEmail = real; }
  await room(); await settings(); await due('P1');
  assert.deepEqual(texts(), ['Reply YES for the menu']);
});
test('IGB-013: nothing changed for old flows: a message start runs on, buttons after a comment are refused', async () => {
  const id = await flow(TWO, [[0, 1]]); await flowRule(id); await flowRule(id, { appliesTo: 'dm', keywords: ['menu'] });
  await dm('P1', 'menu');
  assert.equal(posts.length, 2);
  posts = [];
  const c = await flow(CHOICE, CHOICE_EDGES); await start(c, { words: ['cake'] });
  await comment('P2', 'cake');
  assert.deepEqual([posts.length, (await run('P2')).status], [0, 'stalled']);
});

// --- 8. no answer from Instagram ---
test('IGB-053: Instagram does not answer the first message: kept as unknown, not sent again, the run waits', async () => {
  await automation(TWO, [[0, 1]], { texts: ['Sent!'] });
  onPost = () => { throw new Error('socket hang up'); };
  await comment('P1', 'price');
  onPost = null;
  const [s, ...rest] = await sends('P1');
  assert.deepEqual([s.status, s.extra.noAnswer, rest.length], ['failed', true, 0]);
  assert.equal((await run('P1')).status, 'active');
  assert.ok((await conv('P1')).ai_handover_reason, 'the team is told');
  await runner.tick(); await line.tick();
  assert.equal(posts.length, 1);
  await dm('P1', 'yes');
  assert.equal(texts().pop(), 'MENU');
});
test('IGB-053: nothing changed for old flows: the run stops there', async () => {
  await flowRule(await flow(TWO, [[0, 1]]));
  onPost = () => { throw new Error('socket hang up'); };
  await comment('P1', 'price');
  assert.equal((await run('P1')).status, 'stalled');
});

// --- 9. two automations ---
test('IGB-031: a choice first, then the word of another automation, then asking again', async () => {
  await choice();
  await automation([['send_text', { body: 'CAKE' }]], [], { kind: 'dm', words: ['cake', 'order'] });
  await dm('P1', 'price'); await dm('P2', 'price'); posts = [];
  await dm('P1', 'order');
  assert.deepEqual(texts(), ['ORDER'], 'the choice wins');
  posts = [];
  await dm('P2', 'cake');
  assert.deepEqual(texts(), ['CAKE']);
  assert.deepEqual(await reasons('P2'), ['superseded']);
  assert.equal(await count("contact_flow_state where status in ('active', 'processing')"), 0);
});
test('IGB-031: an old rule\'s word is answered by that rule and the automation keeps waiting', async () => {
  await choice();
  await dmRule({ keywords: ['timing'], replyText: '9 to 6' });
  await dm('P1', 'price'); posts = [];
  await dm('P1', 'timing'); await due('P1');
  assert.deepEqual(texts(), ['9 to 6']);
  assert.equal((await run('P1')).status, 'active');
  await dm('P1', 'menu');
  assert.equal(texts().pop(), 'MENU');
});
test('IGB-032: a comment for another automation starts it and ends the old one', async () => {
  await automation(TWO, [[0, 1]], { mediaId: 'M1' });
  await automation([['send_text', { body: 'Post 2' }], ['send_text', { body: 'x' }]], [[0, 1]], { mediaId: 'M2' });
  await comment('P1', 'price', undefined, 'M1'); await comment('P1', 'price', undefined, 'M2');
  assert.deepEqual(texts(), ['Reply YES for the menu', 'Post 2']);
  assert.deepEqual(await reasons('P1'), ['superseded']);
});
for (const [name, oldFirst] of [['the running one', true], ['the new one', false]]) {
  test(`IGB-032: nothing changed when ${name} is an old flow: already inside`, async () => {
    const a = await flow(TWO, [[0, 1]]); const b = await flow(TWO, [[0, 1]]);
    await publish(oldFirst ? b : a);
    await start(a, { words: ['price'] }); await start(b, { words: ['cake'] });
    await comment('P1', 'price'); await comment('P1', 'cake');
    assert.equal(posts.length, 1);
    const s = (await sends('P1')).pop();
    assert.deepEqual([s.status, s.reason, s.extra.code], ['skipped', 'This person is already in a flow.', 'already_inside']);
  });
}

// --- 10. once a day for each post ---
test('IGB-034, IGB-035: the same automation once in 24 hours for each post, with the reason', async () => {
  await automation([['send_text', { body: 'Hello' }]], [], { texts: ['Sent!'] });
  await comment('P1', 'price'); await comment('P1', 'price'); await comment('P1', 'price');
  assert.deepEqual(texts(), ['Hello', 'Sent!']);
  const s = (await sends('P1')).pop();
  assert.deepEqual([s.status, s.extra.code], ['skipped', 'already_got_it']);
  await comment('P1', 'price', undefined, 'M2');
  assert.equal(posts.length, 4, 'another post');
  await pool.query("update contact_flow_state set created_at = created_at - interval '25 hours'");
  await comment('P1', 'price');
  assert.equal(posts.length, 6, 'the next day');
});
test('IGB-034: a first message that never went out does not use up the day', async () => {
  await automation(TWO, [[0, 1]]);
  onPost = () => ({ error: { message: 'refused', code: 10 } });
  await comment('P1', 'price'); onPost = null; posts = [];
  await comment('P1', 'price');
  assert.equal(posts.length, 1);
});
test('IGB-034: nothing changed for old flows: every comment starts again', async () => {
  await flowRule(await flow([['send_text', { body: 'Hello' }]]));
  await comment('P1', 'price'); await comment('P1', 'price');
  assert.equal(posts.length, 2);
});

// --- 11. which one answers ---
test('IGB-026: one post beats any post, then priority, then the older one', async () => {
  const say = (body, over) => automation([['send_text', { body }]], [], over);
  await say('ANY', { words: ['*'], priority: 5 });
  await say('OLDER', { mediaId: 'M1' });
  await say('NEWER', { mediaId: 'M1' });
  await comment('P1', 'price'); await comment('P2', 'nice', undefined, 'M1'); await comment('P3', 'price', undefined, 'M9');
  assert.deepEqual(texts(), ['OLDER', 'ANY', 'ANY']);
  await pool.query("update ig_rules set priority = 1 where flow_id = (select flow_id from flow_nodes where config->>'body' = 'NEWER')"); posts = [];
  await comment('P4', 'price');
  assert.deepEqual(texts(), ['NEWER']);
});
test('IGB-026: a paused automation does not keep another one from answering', async () => {
  const p = await automation([['send_text', { body: 'PAUSED' }]], [], { mediaId: 'M1' });
  await pool.query("update automation_flows set status = 'draft' where id = $1", [p.id]);
  await comment('P0', 'price');
  assert.deepEqual([await sends('P0'), texts()], [[], []], 'alone: as if it had no start');
  await automation([['send_text', { body: 'ANY' }]], []);
  await comment('P1', 'price');
  assert.deepEqual(texts(), ['ANY']);
});
test('IGB-026: nothing changed with an old rule: priority, then the older one, also for any post', async () => {
  await rule({ keywords: ['*'], dmText: 'OLD ANY' });
  await automation([['send_text', { body: 'NEW ONE POST' }]], [], { mediaId: '1789' });
  await rule({ mediaId: '1789', dmText: 'OLD ONE POST' });
  await comment('P1', 'price', undefined, '1789');
  assert.deepEqual(texts(), ['OLD ANY']);
});

// --- 12. reasons ---
test('a start that does not happen keeps a reason and a code; an old rule reply keeps only the reason', async () => {
  await automation(TWO, [[0, 1]]); await rule({ keywords: ['cake'] });
  await settings({ paused: true });
  await comment('P1', 'price'); await comment('P2', 'cake');
  assert.deepEqual((await sends('P1'))[0].extra, { code: 'paused' });
  assert.equal((await sends('P2'))[0].extra, null);
  await settings(); await full(1);
  await comment('P3', 'price');
  assert.deepEqual((await sends('P3'))[0].extra, { code: 'hourly_limit', waiting: true });
  await room(); await line.tick();
  assert.deepEqual(texts(), ['Reply YES for the menu']);
});

// --- 13. checks, invite, names, words ---
test('a check for "has their WhatsApp number"', async () => {
  await automation([['condition', { match: 'all', rules: [{ subject: 'has_whatsapp_number', op: 'is_set' }] }], ['send_text', { body: 'HAS' }], ['send_text', { body: 'NONE' }]], [[0, 1, 'true'], [0, 2, 'false']], { kind: 'dm' });
  await dm('P1', 'price');
  await pool.query("update ig_conversations set whatsapp_phone = '919876543210' where ig_user_id = 'P1'");
  await pool.query("update contact_flow_state set created_at = now() - interval '11 minutes'"); // the same word again counts after 10 minutes
  await dm('P1', 'price');
  assert.deepEqual(texts(), ['NONE', 'HAS']);
});
test('the invite to follow skips followers and goes to everyone else', async () => {
  await automation([['send_text', { body: 'Here' }], ['send_text', { body: 'Follow us', skip_followers: true }], ['send_text', { body: 'Bye' }]], [[0, 1], [1, 2]], { kind: 'dm' });
  onGet = (p, url) => (url.searchParams.get('fields') === 'is_user_follow_business' ? { is_user_follow_business: p === '/P1' } : null);
  await dm('P1', 'price'); await dm('P2', 'price'); onGet = null; await dm('P3', 'price');
  assert.deepEqual((await sends('P1')).map((s) => s.body), ['Here', 'Bye']);
  assert.deepEqual((await sends('P2')).map((s) => s.body), ['Here', 'Follow us', 'Bye']);
  assert.equal((await sends('P3')).length, 3, 'Instagram does not say: invited');
});
// --- must follow first (build-docs/features/instagram-follow-first.md) ---
const GATE = ['send_interactive_buttons', { body: 'Follow us first', retry_body: 'Not yet', buttons: [{ id: 'f', title: "I've followed" }], must_follow: true }];
const ASK = "Follow us first\n\nhttps://www.instagram.com/shop/\n\nI've followed"; const AGAIN = "Not yet\n\nhttps://www.instagram.com/shop/\n\nI've followed";
let follows = new Set();
const whoFollows = (...who) => { follows = new Set(who); onGet = (p, url) => (url.searchParams.get('fields') === 'is_user_follow_business' ? { is_user_follow_business: follows.has(p.slice(1)) } : null); };
const gated = (over) => automation([['send_text', { body: 'Shall I send it?' }], GATE, ['send_text', { body: 'DETAILS' }]], [[0, 1], [1, 2, 'button_id', 'f']], over);
const said = async (who) => (await sends(who)).map((s) => s.body);

test('Follow AC1: after a comment, only a follower gets the details; the others when they followed', async () => {
  const a = await gated();
  whoFollows('P1');
  await comment('P1', 'price'); await comment('P2', 'price');
  assert.equal(gets.filter((g) => g === '/P1').length, 0, 'not asked on the comment: Instagram cannot say yet');
  await dm('P1', 'yes'); await dm('P2', 'yes');
  assert.deepEqual(await said('P1'), ['Shall I send it?', 'DETAILS']);
  assert.deepEqual(await said('P2'), ['Shall I send it?', ASK]);
  const gate = await stepSaying(a.id, 'Follow us first');
  await tap('P2', "I've followed", gate.id, 'f');
  await due('P2');
  assert.deepEqual((await said('P2')).slice(2), [AGAIN], 'a tap without following gives nothing');
  whoFollows('P1', 'P2');
  await tap('P2', "I've followed", gate.id, 'f');
  assert.deepEqual((await said('P2')).slice(3), ['DETAILS']);
  assert.equal((await run('P2')).status, 'completed');
});
test('Follow AC2: a follow Instagram notices a moment later still counts, without asking again', async () => {
  await gated({ kind: 'dm' });
  whoFollows();
  await dm('P1', 'price');
  await dm('P1', 'done');
  whoFollows('P1');
  await due('P1');
  assert.deepEqual(await said('P1'), ['Shall I send it?', ASK, 'DETAILS']);
  assert.equal((await conv('P1')).ai_handover_reason, null);
});
test('Follow AC9: a tap without following is answered in about 2 seconds, not at the next 5 s look', async () => {
  const a = await gated({ kind: 'dm' });
  whoFollows();
  await dm('P1', 'price');
  const gate = await stepSaying(a.id, 'Follow us first');
  runner.start(); // its own first look is 5 s from here
  try {
    await tap('P1', "I've followed", gate.id, 'f');
    assert.deepEqual((await said('P1')).slice(2), [], 'a moment for Instagram to notice the follow');
    const until = Date.now() + 4000;
    while ((await said('P1')).length < 3 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual((await said('P1')).slice(2), [AGAIN]);
  } finally { runner.stop(); }
});
test('Follow AC3: when Instagram does not say, nobody is held back', async () => {
  await gated({ kind: 'dm' });
  await dm('P1', 'price');
  assert.deepEqual(await said('P1'), ['Shall I send it?', 'DETAILS']);
});
test('Follow AC4: asked again three times, then the team is told and the run ends', async () => {
  await gated({ kind: 'dm' });
  whoFollows();
  await dm('P1', 'price');
  for (let i = 0; i < 4; i += 1) { await dm('P1', 'done'); await due('P1'); }
  assert.deepEqual(await said('P1'), ['Shall I send it?', ASK, AGAIN, AGAIN, AGAIN]);
  assert.match((await conv('P1')).ai_handover_reason, /do not follow you/);
  assert.equal((await run('P1')).status, 'cancelled');
});
test('Follow AC5: "no" ends it, STOP opts out, another automation\'s word is answered by that one', async () => {
  await gated({ kind: 'dm' });
  await automation([['send_text', { body: 'CAKES' }]], [], { kind: 'dm', words: ['cake'] });
  whoFollows();
  for (const who of ['P1', 'P2', 'P3']) await dm(who, 'price');
  await dm('P1', 'no'); await dm('P2', 'stop'); await dm('P3', 'cake');
  assert.equal((await run('P1')).status, 'cancelled');
  assert.deepEqual((await said('P1')).slice(2), []);
  assert.ok((await conv('P2')).opted_out_at);
  assert.deepEqual((await said('P3')).slice(2), ['CAKES']);
  for (const who of ['P1', 'P2', 'P3']) assert.ok(!(await said(who)).includes('DETAILS'));
});
test('Follow AC6: as the first message to a comment everyone is asked, then checked on any answer', async () => {
  await automation([GATE, ['send_text', { body: 'DETAILS' }]], [[0, 1, 'button_id', 'f']]);
  whoFollows('P1');
  await comment('P1', 'price'); await comment('P2', 'price');
  assert.deepEqual(texts(), Array(2).fill("Follow us first\n\nI've followed"), 'the profile is a button; the answer to write stays, since no button carries it here');
  await dm('P1', 'hello'); await dm('P2', 'hello');
  assert.deepEqual(await said('P1'), [ASK, 'DETAILS']);
  assert.deepEqual(await said('P2'), [ASK]);
});
test('Follow AC7: a full hourly limit while asking again keeps the count and lets nobody through', async () => {
  await gated({ kind: 'dm' });
  whoFollows();
  await dm('P1', 'price'); await dm('P1', 'done'); await due('P1');
  await full(1);
  await dm('P1', 'done'); await due('P1');
  const r = await run('P1');
  assert.deepEqual([r.status, r.context.asks, r.context.confused], ['active', 1, true]);
  assert.deepEqual(await said('P1').then((s) => s.filter((b) => b === 'DETAILS')), []);
});
// --- real buttons in the first message (build-docs/features/instagram-first-button.md) ---
const OFFER = [['send_interactive_buttons', { body: 'Shall I send it? Tap the button or reply YES.', buttons: B('Yes, send it') }], ['send_text', { body: 'DETAILS' }]];
const offer = (over) => automation(OFFER, [[0, 1, 'button_id', 'b1']], over);
const openButtons = () => { process.env.IG_FIRST_BUTTON_CLIENTS = `x, ${clientId}`; };
test('First button AC1, AC2: the comment gets the text with a real button; a tap or any typed answer goes on', async () => {
  openButtons();
  const a = await offer();
  await comment('P1', 'price'); await comment('P2', 'price'); await comment('P3', 'price');
  const step = await stepSaying(a.id, OFFER[0][1].body);
  assert.deepEqual(posts[0].body.message, { text: OFFER[0][1].body, quick_replies: [{ content_type: 'text', title: 'Yes, send it', payload: `wf:${step.id}:b1` }] });
  assert.ok(posts[0].body.recipient.comment_id);
  await tap('P1', 'Yes, send it', step.id, 'b1'); await dm('P2', 'YES'); await dm('P3', 'no');
  assert.deepEqual(await said('P1'), [OFFER[0][1].body, 'DETAILS']);
  assert.deepEqual(await said('P2'), [OFFER[0][1].body, 'DETAILS']);
  assert.deepEqual(await reasons('P3'), ['said_no']);
});
test('First button AC3: Instagram refuses the button: the text goes alone, once, and an answer goes on', async () => {
  openButtons();
  await offer();
  let refused = 0;
  onPost = () => (posts.at(-1).body?.message?.quick_replies ? (refused += 1, { error: { message: 'Unsupported', code: 100 } }) : null);
  await comment('P1', 'price');
  assert.equal(refused, 1);
  assert.deepEqual(posts.at(-1).body.message, { text: OFFER[0][1].body });
  assert.deepEqual((await sends('P1')).map((s) => s.status), ['sent']);
  await dm('P1', 'yes');
  assert.equal(texts().pop(), 'DETAILS');
});
test('First button AC4: not open for this client: text only, the name of the button written under it', async () => {
  process.env.IG_FIRST_BUTTON_CLIENTS = 'somebody-else';
  await offer();
  await comment('P1', 'price');
  assert.deepEqual(posts[0].body.message, { text: `${OFFER[0][1].body}\n\nYes, send it` });
});
test('First button AC5: choices after a comment are real buttons too, and stay written out', async () => {
  openButtons();
  const a = await choice({ kind: 'comment' });
  await comment('P1', 'price');
  assert.equal(posts[0].body.message.text, 'What would you like?\n\nMenu / Order');
  assert.deepEqual(posts[0].body.message.quick_replies.map((q) => q.title), ['Menu', 'Order']);
  await tap('P1', 'Order', (await stepSaying(a.id, 'What would you like?')).id, 'b2');
  assert.equal(texts().pop(), 'ORDER');
});
test('First button AC6: with the follow check, a tap on the first button is checked before the details', async () => {
  openButtons();
  const a = await automation([OFFER[0], GATE, OFFER[1]], [[0, 1, 'button_id', 'b1'], [1, 2, 'button_id', 'f']]);
  whoFollows('P1');
  await comment('P1', 'price'); await comment('P2', 'price');
  const step = await stepSaying(a.id, OFFER[0][1].body);
  await tap('P1', 'Yes, send it', step.id, 'b1'); await tap('P2', 'Yes, send it', step.id, 'b1');
  assert.deepEqual((await said('P1')).slice(1), ['DETAILS']);
  assert.deepEqual((await said('P2')).slice(1), [ASK]);
});
test('First button AC7: held back by the limit, the first message still goes out with its button', async () => {
  openButtons();
  await offer(); await full(1);
  await comment('P1', 'price');
  assert.deepEqual(texts(), []);
  await room(); await settings(); await line.tick?.(); await due('P1');
  assert.equal(posts.find((p) => p.body?.recipient?.comment_id)?.body.message.quick_replies?.length, 1);
});
test('First button AC8: started by a message instead, the same button and text', async () => {
  openButtons();
  const a = await offer(); await start(a.id, { kind: 'dm', words: ['menu'] });
  await dm('P1', 'menu');
  assert.equal(posts[0].body.message.text, OFFER[0][1].body);
  assert.equal(posts[0].body.message.quick_replies.length, 1);
  await dm('P1', 'ok');
  assert.equal(texts().pop(), 'DETAILS');
});
test('IGB-048: no name leaves no gap; nothing changed for old flows', async () => {
  const hello = [['send_text', { body: 'Hi {{customer_name}}!' }], ['send_text', { body: '{{customer_name}}, welcome' }]];
  await automation(hello, [[0, 1]], { kind: 'dm' });
  await flowRule(await flow(hello, [[0, 1]]), { appliesTo: 'dm', keywords: ['cake'] });
  await dm('P1', 'price'); await dm('P1', 'cake'); await dm('IGSID1', 'price');
  assert.deepEqual(texts(), ['Hi!', 'welcome', 'Hi !', ', welcome', 'Hi user_IGSID1!', 'user_IGSID1, welcome']);
});
test('IGB-048: contact fields and fallbacks are filled in, also when there is no name', async () => {
  await automation([['send_text', { body: 'Hi {{customer_name}}! Batch: {{batch|not chosen}}. {{Customer_Name|friend}}, ok?' }]], [], { kind: 'dm' });
  await dm('P1', 'price');
  assert.deepEqual(texts(), ['Hi! Batch: not chosen. friend, ok?']);
});
test('IGB-008, IGB-010, IGB-019: emoji mark, letter form and the boosted copy; nothing changed for old rules', async () => {
  const boosted = (who, text) => webhook({ changes: [{ field: 'comments', value: { id: `c.${STAMP}.${n += 1}`, text, from: { id: who, username: who }, media: { id: 'AD1', original_media_id: 'M1' } } }] });
  await automation([['send_text', { body: 'YES' }]], [], { mediaId: 'M1', words: ['❤️', 'café'] });
  await comment('P1', '❤'); await comment('P2', 'cafe\u0301'); await boosted('P3', 'café');
  assert.deepEqual(texts(), ['YES', 'YES', 'YES']);
  await comment('P3', 'café');
  assert.equal(posts.length, 3, 'the boosted copy is the same post (IGB-034)');
  await pool.query('update automation_flows set published_at = null');
  await comment('P4', '❤'); await comment('P5', 'cafe\u0301'); await boosted('P6', 'café');
  assert.equal(posts.length, 3);
});

// --- 14. and past comments ---
test('IGB-096: the default limits are 100 an hour and 600 a day; a saved row counts', async () => {
  await pool.query('delete from ig_settings');
  const s = await auto.getSettings(clientId);
  assert.deepEqual([s.hourly_cap, s.daily_cap], [100, 600]);
  await settings({ hourly: 30, daily: 200 });
  assert.equal((await auto.getSettings(clientId)).hourly_cap, 30);
});
test('past comments: a published automation goes out with its reply under the comment, counted as two', async () => {
  await comment('P1', 'price'); await comment('P2', 'price');
  const a = await automation(CHOICE, CHOICE_EDGES, { texts: ['Sent!'] });
  await age('P1', HOUR); await age('P2', 2 * HOUR);
  const r = await past.findRule(clientId, a.rule.id);
  const o = await past.overview(clientId, r);
  assert.deepEqual([o.blocked, o.people.length, o.pace.sendsPerPerson, o.message.publicReply], [null, 2, 2, 'Sent!']);
  const s = await past.startRun(clientId, r, o.people.map((p) => p.eventId), o.rule.version);
  assert.ok(s.run, s.error);
  await past.tick();
  assert.deepEqual(texts(), ['What would you like?\n\nMenu / Order', 'Sent!', 'What would you like?\n\nMenu / Order', 'Sent!']);
  assert.equal((await past.listRuns(clientId, { id: s.run.id }))[0].sent, 2);
});

// --- found by QA in phase 1 ---
test('nothing changed: an older flow sends an uploaded PDF as the file, also after a tap', async () => {
  const pdf = await file('file', 'price-list.pdf');
  const id = await flow([CHOICE[0], ['send_media', { media_type: 'document', file_id: pdf.id }], CHOICE[2]], CHOICE_EDGES);
  await flowRule(id, { appliesTo: 'dm' });
  await dm('P1', 'price'); posts = [];
  await tap('P1', 'Menu', (await run('P1')).current_node_id, 'b1');
  assert.deepEqual(posts.map((p) => p.body.message), [{ attachment: { type: 'file', payload: { url: 'https://storage.test/storage/v1/object/sign/x?token=signed' } } }]);
});

test('the "no answer" branch taken out while they wait: nothing is sent, a later answer still counts', async () => {
  const a = await automation([['send_interactive_buttons', { ...CHOICE[0][1], timeout_minutes: 30 }], CHOICE[1], CHOICE[2], ['send_text', { body: 'Still there?' }]], [...CHOICE_EDGES, [0, 3, 'timeout']], { kind: 'dm' });
  await dm('P1', 'price'); posts = [];
  assert.ok((await run('P1')).due_at);
  await pool.query("delete from flow_edges where flow_id = $1 and condition_type = 'timeout'", [a.id]);
  await due('P1');
  const r = await run('P1');
  assert.deepEqual([r.status, r.due_at, posts.length], ['active', null, 0]);
  await dm('P1', 'menu');
  assert.deepEqual(texts(), ['MENU']);
});

test('everything after the first message taken out: their answer ends it and goes to the team', async () => {
  const a = await automation(TWO, [[0, 1]]);
  await flowRule(await flow(TWO, [[0, 1]]), { keywords: ['cake'] });
  await comment('P1', 'price'); await comment('P2', 'cake');
  await pool.query('delete from flow_edges'); // Go live takes the edges of removed steps away
  await dm('P1', 'yes'); await dm('P2', 'yes');
  assert.deepEqual([(await run('P1')).status, await reasons('P1')], ['cancelled', ['step_removed']]);
  assert.ok((await conv('P1')).ai_handover_reason && (await conv('P1')).ai_cooldown_until);
  assert.deepEqual([(await run('P2')).status, (await conv('P2')).ai_handover_reason], ['active', null], 'an older flow as before');
  assert.ok(a.id);
});

test('a message or an answer held by the limit, its step taken out: the team is told', async () => {
  const a = await choice();
  await dm('P1', 'price'); await dm('P2', 'price');
  await full(1); posts = [];
  await dm('P1', 'menu'); // MENU is held
  await dm('P2', 'hmm'); await due('P2'); // asking again is held
  await pool.query('update flow_nodes set removed_at = now() where flow_id = $1', [a.id]);
  await room(); await settings(); await due('P1'); await due('P2');
  assert.equal(posts.length, 0);
  for (const who of ['P1', 'P2']) {
    assert.deepEqual(await reasons(who), ['step_removed']);
    assert.match((await conv(who)).ai_handover_reason, /removed/);
  }
});

// This person's linked contact, with a field to use in texts.
async function linked(who, { name = 'Asha', phone = `9198${String(n += 1).padStart(8, '0')}`, city } = {}) {
  const c = await one("insert into contacts (client_id, name, phone, status) values ($1, $2, $3, 'Active') returning id", [clientId, name, phone]);
  if (city) {
    const f = await one("insert into contact_attributes (client_id, name, type) values ($1, 'City', 'text') on conflict (client_id, name) do update set type = 'text' returning id", [clientId]);
    await pool.query('insert into contact_attribute_values (client_id, contact_id, attribute_id, value) values ($1, $2, $3, $4)', [clientId, c.id, f.id, city]);
  }
  await pool.query('insert into ig_conversations (client_id, account_id, ig_user_id, contact_id) values ($1, $2, $3, $4) on conflict (account_id, ig_user_id) do update set contact_id = $4', [clientId, accountId, who, c.id]);
}
test('{{variables}} are filled in the reply under the comment, in choices and in the second ask for a number', async () => {
  for (const [who, city] of [['P1', 'Chennai'], ['P2', 'Thiruvananthapuram Central']]) await linked(who, { city });
  await automation([['send_interactive_buttons', { body: 'Where?', buttons: B('{{city}}', 'Other') }], CHOICE[1], CHOICE[2]], CHOICE_EDGES, { texts: ['Sent, {{customer_name}}!'] });
  await automation([['send_interactive_buttons', { body: 'Where?', buttons: B('{{city}}', 'Other') }], CHOICE[1], CHOICE[2]], CHOICE_EDGES, { kind: 'dm', words: ['cake'] });
  await automation([['ask_whatsapp_number', { body: 'Number?', retry_body: '{{customer_name}}, digits please' }], CHOICE[1]], [[0, 1]], { kind: 'dm', words: ['call'] });
  await comment('P1', 'price');
  assert.deepEqual(texts(), ['Where?\n\nChennai / Other', 'Sent, Asha!']);
  await dm('P1', 'chennai');
  assert.equal(texts().pop(), 'MENU');
  await dm('P2', 'cake');
  assert.deepEqual([texts().pop(), posts.at(-1).body.message.quick_replies[0].title], ['Where?\n\nThiruvananthapuram C / Other', 'Thiruvananthapuram C']);
  await dm('P2', 'thiruvananthapuram c');
  assert.equal(texts().pop(), 'MENU');
  await dm('P2', 'call'); await dm('P2', 'hmm'); await due('P2');
  assert.equal(texts().pop(), 'Asha, digits please');
});
test('a filled-in choice called "No" is an answer, not a refusal', async () => {
  await linked('P1', { city: 'No' });
  await automation([['send_interactive_buttons', { body: 'Q', buttons: B('Yes', '{{city}}') }], CHOICE[1], CHOICE[2]], CHOICE_EDGES);
  await comment('P1', 'price'); await dm('P1', 'no');
  assert.equal(texts().pop(), 'ORDER');
});
test('nothing changed for old flows: button names go out as typed', async () => {
  const id = await flow([['send_interactive_buttons', { body: 'Q', buttons: B('{{city}}') }]]); await flowRule(id, { appliesTo: 'dm' });
  await dm('P1', 'price');
  assert.equal(texts()[0], 'Q\n\n{{city}}');
});

const refuse = () => ({ error: { message: 'refused', code: 10 } });
test('IGB-032: the new automation\'s first message is refused: the old one still takes their answer', async () => {
  await choice();
  await automation(TWO, [[0, 1]], { words: ['cake'] });
  await dm('P1', 'price');
  const old = await run('P1');
  onPost = refuse; await comment('P1', 'cake'); onPost = null; posts = [];
  assert.equal((await run('P1')).status, 'stalled');
  assert.deepEqual(await reasons('P1'), []);
  assert.equal(await count("contact_flow_state where status in ('active', 'processing')"), 1);
  await dm('P1', 'menu');
  assert.deepEqual(texts(), ['MENU']);
  assert.equal((await one('select status from contact_flow_state where id = $1', [old.id])).status, 'completed');
  // Held by the limit first, refused later: the same.
  await dm('P2', 'price');
  await automation([['notify_team', { message: 'x' }], ...TWO], [[0, 1], [1, 2]], { words: ['pie'] });
  const emails = require('../src/utils/emailService'); const real = emails.sendEmail;
  emails.sendEmail = async () => { await full(1); };
  try { await comment('P2', 'pie'); } finally { emails.sendEmail = real; }
  assert.equal((await run('P2')).context.held, true);
  assert.deepEqual(await reasons('P2'), []);
  await room(); await settings(); onPost = refuse; await due('P2'); onPost = null; posts = [];
  await dm('P2', 'order');
  assert.deepEqual(texts(), ['ORDER']);
});
test('IGB-032, IGB-122: paused while they were being moved: the old automation does not come back', async () => {
  const old = await choice();
  await automation(TWO, [[0, 1]], { words: ['cake'] });
  await dm('P1', 'price');
  onPost = async () => { await pool.query("update automation_flows set status = 'archived' where id = $1", [old.id]); return refuse(); };
  await comment('P1', 'cake'); onPost = null; posts = [];
  assert.equal(await count("contact_flow_state where status in ('active', 'processing')"), 0);
  assert.deepEqual(await reasons('P1'), ['superseded']);
  await dm('P1', 'menu');
  assert.deepEqual(texts(), []);
});
test('IGB-032: two comments at the same moment while in another automation: one run, the old one ended once', async () => {
  await choice();
  await automation(TWO, [[0, 1]], { words: ['cake'], mediaId: 'M1' }); await automation(TWO, [[0, 1]], { words: ['cake'], mediaId: 'M2' });
  await dm('P1', 'price');
  const old = await run('P1');
  let k = 0; onPost = () => ((k += 1) === 1 ? refuse() : null);
  await Promise.all([comment('P1', 'cake', undefined, 'M1'), comment('P1', 'cake', undefined, 'M2')]);
  onPost = null;
  assert.equal(await count("contact_flow_state where status in ('active', 'processing')"), 1);
  assert.deepEqual((await events('P1')).filter((e) => e.event_type === 'run_ended').map((e) => [e.run_id, e.detail.reason]), [[old.id, 'superseded']]);
  await dm('P1', 'yes');
  assert.equal(texts().pop(), 'MENU');
});
test('IGB-032: STOP while the new first message is going out: the old one does not come back', async () => {
  await choice();
  await automation(TWO, [[0, 1]], { words: ['cake'] });
  await dm('P1', 'price');
  onPost = async (p) => { if (!/messages$/.test(p)) return null; onPost = null; await dm('P1', 'stop'); return refuse(); };
  await comment('P1', 'cake');
  assert.equal(await count("contact_flow_state where status in ('active', 'processing')"), 0);
});

test('a linked contact whose number is hidden has not given a WhatsApp number', async () => {
  await linked('P1', { phone: 'IN.1349123456' }); await linked('P2');
  await automation([['condition', { match: 'all', rules: [{ subject: 'has_whatsapp_number', op: 'is_set' }] }], ['send_text', { body: 'HAS' }], ['send_text', { body: 'NONE' }]], [[0, 1, 'true'], [0, 2, 'false']], { kind: 'dm' });
  await dm('P1', 'price'); await dm('P2', 'price');
  assert.deepEqual(texts(), ['NONE', 'HAS']);
});

// --- links as buttons (build-docs/features/instagram-link-buttons.md) ---
const shape = (p) => { const m = p.body.message; return m.text !== undefined ? m.text : m.attachment.payload.buttons.map((b) => [b.type, b.title, b.url || b.payload]); };
// The same, with each counted address (instagram-link-clicks.md) replaced by where it goes.
const LINK = /^https:\/\/wasi\.test\/l\/([0-9a-f-]{36})$/;
const target = async (url) => (LINK.test(url) ? (await one('select url from ig_links where id = $1', [LINK.exec(url)[1]])).url : url);
const shown = async (p) => Promise.all(shape(p).map(async ([type, title, to]) => [type, title, await target(to)]));
const tapPostback = (who, title, payload) => { n += 1; return webhook({ messaging: [{ sender: { id: who }, recipient: { id: IG }, timestamp: Date.now(), postback: { mid: `m.${STAMP}.${n}`, title, payload } }] }); };

test('Link AC1: a link in the first message to a comment is a button, not written twice; the inbox keeps it', async () => {
  await rule({ dmText: 'Our plans: https://evokz.in/plans.' });
  await comment('P1', 'price');
  assert.deepEqual(await shown(posts[0]), [['web_url', 'Open link', 'https://evokz.in/plans']]);
  assert.deepEqual(texts(), ['Our plans:']);
  const [row] = await sends('P1');
  assert.deepEqual([row.status, row.body, row.extra.linkButton], ['sent', 'Our plans: https://evokz.in/plans.', true]);
});
test('Link AC2: when Instagram refuses the button the text goes, once', async () => {
  await rule({ dmText: 'See https://evokz.in/' });
  let i = 0; onPost = () => { i += 1; return i === 1 ? { error: { message: 'Invalid parameter', code: 100 } } : null; };
  await comment('P1', 'price'); onPost = null;
  assert.deepEqual([posts.length, shape(posts[1])], [2, 'See https://evokz.in/']);
  const rows = await sends('P1');
  assert.deepEqual(rows.map((r) => [r.status, Boolean(r.extra?.linkButton)]), [['sent', false]]);
});
test('Link AC3: a refusal that is not about the button is not tried again', async () => {
  await rule({ dmText: 'See https://evokz.in/' });
  onPost = () => ({ error: { message: 'Application request limit reached', code: 4 } });
  await comment('P1', 'price'); onPost = null;
  assert.equal(posts.length, 1);
  assert.equal((await sends('P1'))[0].status, 'failed');
});
test('Link AC4: the follow step has the profile and the reply button, and a tap on it counts', async () => {
  const a = await gated({ kind: 'dm' });
  whoFollows();
  await dm('P1', 'price');
  const gate = await stepSaying(a.id, 'Follow us first');
  const at = `qr:wf:${gate.id}:f`;
  assert.deepEqual(shape(posts.at(-1)), [['web_url', 'Open our profile', 'https://www.instagram.com/shop/'], ['postback', "I've followed", at]]);
  assert.equal(texts().at(-1), 'Follow us first', 'neither the link nor the button name is written again');
  whoFollows('P1');
  await tapPostback('P1', "I've followed", at);
  assert.equal((await said('P1')).at(-1), 'DETAILS');
});
test('Link AC5: what is a link, and what stays a text', () => {
  const { linksIn, linkMessage, tapOf } = require('../src/utils/igLinkButtons');
  assert.deepEqual(linksIn('A https://a.in/x?y=1&z=2, (see www.b.in) and https://a.in/x?y=1&z=2!'), ['https://a.in/x?y=1&z=2', 'https://www.b.in/']);
  assert.deepEqual(linksIn('https://en.wikipedia.org/wiki/Brick_(a)'), ['https://en.wikipedia.org/wiki/Brick_(a)']);
  assert.deepEqual(linksIn('\u0bb5\u0bbf\u0bb2\u0bc8: https://Brainlit.in\nmail me@www.x.in http://www.old.in https:// www. 1.5 kg'), ['https://brainlit.in/']);
  const text = (t, q = null) => linkMessage(t, q, 'shop').attachment.payload.text;
  assert.equal(text('Join our channel for the details:\nhttps://a.in/x?s=1&p=2'), 'Join our channel for the details:');
  assert.equal(text('Hi\n\nhttps://a.in\n\nBye'), 'Hi\n\nBye');
  assert.equal(text('Go to https://a.in for more'), 'Go to https://a.in for more', 'inside a sentence it stays');
  assert.equal(text('Red https://a.in\nBlue https://b.in'), 'Red https://a.in\nBlue https://b.in', 'several stay, to tell them apart');
  assert.equal(text('https://a.in'), 'https://a.in', 'never an empty message');
  assert.equal(linkMessage('no link', null, 'shop'), null);
  assert.equal(linkMessage(`https://a.in ${'x'.repeat(640)}`, null, 'shop'), null, 'over 640 letters');
  assert.equal(linkMessage('https://a.in', ['A', 'B', 'C'], 'shop'), null, 'more than three buttons');
  assert.equal(linkMessage('https://a.in https://b.in https://c.in https://d.in', null, 'shop').attachment.payload.buttons.length, 3);
  assert.equal(tapOf({ raw: { postback: { payload: 'https-card' } } }), undefined, "a card's own button is not a reply button");
});
test('Link AC6: Go live says what a link in the first message, a long one and http:// mean', async () => {
  const doc = (body) => ({ entry: 'a', starts: [{ kind: 'comment', mediaId: null, words: ['price'], publicReply: { on: false, texts: [] } }], steps: [{ id: 'a', type: 'send_text', config: { body } }], edges: [] });
  const { check } = require('../src/services/igAutomationChecks');
  const codes = async (body) => (await check(pool, clientId, { flowId: null, doc: doc(body), files: new Map() })).advice.map((a) => a.code).filter((c) => /^link_/.test(c));
  assert.deepEqual(await codes('Shall I send it?'), []);
  assert.deepEqual(await codes('https://a.in'), ['link_first']);
  assert.deepEqual(await codes(`https://a.in ${'x'.repeat(640)}`), ['link_first', 'link_long']);
  assert.deepEqual(await codes('http://a.in'), ['link_http']);
});

test('Link AC7: a first message with a link and its own button carries both; refused, the text goes alone', async () => {
  const before = process.env.IG_FIRST_BUTTON_CLIENTS; process.env.IG_FIRST_BUTTON_CLIENTS = '*';
  try {
    const a = await automation([['send_interactive_buttons', { body: 'See https://a.in/ Shall I send more?', buttons: [{ id: 'y', title: 'Yes' }] }], ['send_text', { body: 'MORE' }]], [[0, 1, 'button_id', 'y']]);
    const first = await stepSaying(a.id, 'See https://a.in/ Shall I send more?');
    await comment('P1', 'price');
    assert.deepEqual(await shown(posts[0]), [['web_url', 'Open link', 'https://a.in/'], ['postback', 'Yes', `qr:wf:${first.id}:y`]]);
    await tapPostback('P1', 'Yes', `qr:wf:${first.id}:y`);
    assert.equal((await said('P1')).at(-1), 'MORE');
    posts = []; onPost = () => (posts.at(-1).body.message.text && !posts.at(-1).body.message.quick_replies ? null : { error: { message: 'Invalid parameter', code: 100 } });
    await comment('P2', 'price'); onPost = null;
    assert.deepEqual([posts.length, posts.at(-1).body.message], [3, { text: 'See https://a.in/ Shall I send more?' }]);
    assert.deepEqual((await sends('P2')).map((s) => s.status), ['sent']);
  } finally { if (before === undefined) delete process.env.IG_FIRST_BUTTON_CLIENTS; else process.env.IG_FIRST_BUTTON_CLIENTS = before; }
});

// --- link click count (build-docs/features/instagram-link-clicks.md) ---
const PHONE = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 400.0.0' };
const open = (url, { headers = PHONE, method = 'GET' } = {}) => realFetch(url.replace('https://wasi.test', base), { headers, method, redirect: 'manual' });
const linkOf = (p) => shape(p).find((b) => b[0] === 'web_url')[2];
const clicks = async (id) => { const r = (await api(`/automations/${id}/results`)).body; return [r.openedLink, r.gotLink]; };
const timeline = async (who) => (await api(`/conversations/${(await conv(who)).id}`)).body.timeline.filter((t) => t.type === 'out');

test('Link CL1, CL2, CL3: the button is counted, goes to the exact address, and counts people once', async () => {
  const a = await automation([['send_text', { body: 'Here: https://evokz.in/plans?utm_source=ig&x=a%20b' }], ['send_text', { body: 'And https://evokz.in/shop' }]], [[0, 1]], { kind: 'dm' });
  await dm('P1', 'price'); await dm('P2', 'price');
  assert.equal(posts.length, 4);
  assert.match(linkOf(posts[0]), LINK);
  assert.notEqual(linkOf(posts[0]), linkOf(posts[2]), 'every person has an own link');
  let [msg] = await timeline('P1');
  assert.deepEqual([msg.text, msg.linkOpenedAt], ['Here: https://evokz.in/plans?utm_source=ig&x=a%20b', null]);
  assert.deepEqual(await clicks(a.id), [0, 2]);
  const r = await open(linkOf(posts[0]));
  assert.deepEqual([r.status, r.headers.get('location'), r.headers.get('cache-control'), r.headers.get('referrer-policy')], [302, 'https://evokz.in/plans?utm_source=ig&x=a%20b', 'no-store', null]);
  const first = (await timeline('P1'))[0].linkOpenedAt; assert.ok(first);
  await open(linkOf(posts[0]));
  assert.equal((await timeline('P1'))[0].linkOpenedAt, first, 'the first time stays');
  await open(linkOf(posts[1]));
  assert.deepEqual(await clicks(a.id), [1, 2], 'two messages, one person');
  [msg] = await timeline('P2'); assert.equal(msg.linkOpenedAt, null);
});
test('Link CL4: programs that look at links are sent on and not counted; a phone called CUBOT is a person', async () => {
  await rule({ dmText: 'See https://evokz.in/' });
  await comment('P1', 'price');
  const url = linkOf(posts[0]);
  const opened = async () => Boolean((await timeline('P1'))[0].linkOpenedAt);
  for (const o of [{ method: 'HEAD' }, { headers: { 'user-agent': 'facebookexternalhit/1.1' } }, { headers: { 'user-agent': 'Googlebot/2.1' } }, { headers: { 'user-agent': 'curl/8' } }, { headers: { ...PHONE, 'sec-purpose': 'prefetch;prerender' } }]) {
    assert.equal((await open(url, o)).status, 302);
    assert.equal(await opened(), false, JSON.stringify(o));
  }
  await open(url, { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14; CUBOT P80) Mobile Instagram 400' } });
  assert.equal(await opened(), true);
});
test('Link CL5: when the link cannot be saved, or the click not counted, the person still gets there', async () => {
  const query = pool.query.bind(pool);
  const failing = (re) => { pool.query = (sql, ...rest) => (re.test(String(sql)) ? Promise.reject(new Error('down')) : query(sql, ...rest)); };
  await rule({ dmText: 'See https://evokz.in/' });
  try {
    failing(/insert into ig_links/); await comment('P1', 'price');
    assert.equal(linkOf(posts[0]), 'https://evokz.in/');
    pool.query = query; await comment('P2', 'price');
    failing(/update ig_links/);
    const r = await open(linkOf(posts.at(-1)));
    assert.deepEqual([r.status, r.headers.get('location')], [302, 'https://evokz.in/']);
  } finally { pool.query = query; }
});
test('Link CL6: a refused button sends the real address and counts nothing', async () => {
  const before = await count('ig_links');
  await rule({ dmText: 'See https://evokz.in/' });
  let i = 0; onPost = () => { i += 1; return i === 1 ? { error: { message: 'Invalid parameter', code: 100 } } : null; };
  await comment('P1', 'price'); onPost = null;
  assert.equal(shape(posts[1]), 'See https://evokz.in/');
  assert.equal((await sends('P1'))[0].extra?.links, undefined);
  assert.equal(await count('ig_links'), before);
});
test('Link CL6: after trouble at Meta the message may be out, so its link keeps working', async () => {
  await rule({ dmText: 'See https://evokz.in/' });
  onPost = () => ({ error: { message: 'Service temporarily unavailable', code: 2 } });
  await comment('P1', 'price'); onPost = null;
  assert.equal((await open(linkOf(posts[0]))).status, 302);
});
test('Link CL7: an unknown link says so and never leads anywhere else', async () => {
  for (const p of [crypto.randomUUID(), 'x', '%00', `${crypto.randomUUID()}?url=https://evil.test`]) {
    const r = await open(`https://wasi.test/l/${p}`);
    assert.deepEqual([r.status, r.headers.get('location')], [404, null], p);
    assert.match(await r.text(), /Link not found/);
  }
});
test('Link CL8: links that open an app go out as they are; another account sees no clicks', async () => {
  const { countable } = require('../src/utils/igLinkButtons');
  for (const u of ['https://wa.me/1', 'https://chat.whatsapp.com/x', 'https://www.instagram.com/p/1', 'https://t.me/x', 'https://play.google.com/store']) assert.equal(countable(u), false, u);
  for (const u of ['https://evokz.in/wa.me', 'https://mywhatsapp.com/', 'https://youtu.be/x', 'https://wa.me.in/']) assert.equal(countable(u), true, u);
  const a = await automation([['send_text', { body: 'Join https://chat.whatsapp.com/abc or see https://evokz.in/' }]], [], { kind: 'dm' });
  await dm('P1', 'price');
  const urls = shape(posts[0]).map((b) => b[2]);
  assert.equal(urls[0], 'https://chat.whatsapp.com/abc'); assert.match(urls[1], LINK);
  await open(urls[1]);
  assert.deepEqual(await clicks(a.id), [1, 1]);
  const db = await pool.connect();
  const rows = async (id) => { await db.query("select set_config('app.current_client_id', $1, true)", [id]); return (await db.query('select count(*)::int as n from ig_links')).rows[0].n; };
  try {
    await db.query('begin'); await db.query('set local role wasi_app');
    assert.ok(await rows(clientId) > 0);
    assert.equal(await rows(crypto.randomUUID()), 0);
  } finally { await db.query('rollback'); db.release(); }
});
// --- ask for an email (build-docs/features/instagram-ask-email.md) ---
const EMAIL = ['ask_whatsapp_number', { collect: 'email', body: 'Your email?', retry_body: 'Not an email' }];
const emailed = (over = {}) => automation([EMAIL, ['send_text', { body: 'GUIDE' }]], [[0, 1]], { kind: 'dm', ...over });
const emailOf = async (who) => (await conv(who)).email;
const resultsOf = async (id) => (await require('../src/services/igOutcome').results(pool, clientId, [id])).get(id);
test('Email EM1, EM2: the address is found in a sentence, saved small, and the guide goes out', async () => {
  const a = await emailed();
  await dm('P1', 'price');
  assert.deepEqual(await said('P1'), ['Your email?']);
  await dm('P1', "Hi, it's Anu.K+shop@Example.co.in. thanks!");
  assert.deepEqual(await said('P1'), ['Your email?', 'GUIDE']);
  assert.equal(await emailOf('P1'), 'anu.k+shop@example.co.in');
  assert.ok((await conv('P1')).email_at);
  assert.equal((await conv('P1')).whatsapp_phone, null);
  assert.equal((await run('P1')).status, 'completed');
  const r = await resultsOf(a.id);
  assert.deepEqual([r.emails, r.numbers], [1, 0]);
});
test('Email EM2: what counts as an address', () => {
  const { parseEmail } = require('../src/utils/igMatch');
  for (const [text, want] of [['anu@example.com', 'anu@example.com'], ['<anu@example.com>', 'anu@example.com'], ['ANU@GMAIL.COM', 'anu@gmail.com'], ['mail: a_b-c@x-y.io, ok?', 'a_b-c@x-y.io'],
    ['anu＠example.com', 'anu@example.com'], ['anu@gmail', null], ['@anu.shop', null], ['a@@b.com', null], ['a..b@c.com', null], ['anu at gmail.com', null], ['98400 00000', null], ['', null], [null, null]]) assert.equal(parseEmail(text), want, String(text));
  const began = Date.now(); parseEmail(`${'a.'.repeat(5000)}@${'b-'.repeat(5000)}`); parseEmail('a@'.repeat(5000)); assert.ok(Date.now() - began < 300, 'long text is quick');
});
test('Email EM3: wrong once is asked again, wrong twice goes on; "no" or "skip" goes on at once', async () => {
  const a = await emailed();
  for (const who of ['P1', 'P2', 'P3', 'P4']) await dm(who, 'price');
  await dm('P1', 'anu@gmail'); await due('P1');
  assert.deepEqual(await said('P1'), ['Your email?', 'Not an email']);
  await dm('P1', 'hmm'); await due('P1');
  await dm('P2', 'skip'); await due('P2');
  await dm('P3', 'no'); await due('P3');
  await dm('P4', 'wait'); await due('P4'); await dm('P4', 'anu@gmail.com'); await due('P4');
  assert.deepEqual(await said('P1'), ['Your email?', 'Not an email', 'GUIDE']);
  for (const who of ['P2', 'P3']) assert.deepEqual(await said(who), ['Your email?', 'GUIDE'], who);
  assert.deepEqual(await said('P4'), ['Your email?', 'Not an email', 'GUIDE']);
  assert.deepEqual([await emailOf('P1'), await emailOf('P2'), await emailOf('P4')], [null, null, 'anu@gmail.com']);
  for (const who of ['P1', 'P2', 'P3', 'P4']) { assert.equal((await run(who)).status, 'completed', who); assert.equal((await conv(who)).ai_handover_reason, null, who); }
  assert.equal((await resultsOf(a.id)).emails, 1);
});
test('Email EM4: STOP and "talk to a person" still work at the question; a photo is no answer', async () => {
  await emailed();
  for (const who of ['P1', 'P2', 'P3']) await dm(who, 'price');
  await dm('P1', 'stop'); await dm('P2', 'talk to a person');
  await dm('P3', undefined, { attachments: [{ type: 'image', payload: { url: 'https://lookaside.fbsbx.com/x' } }] }); await due('P3');
  assert.ok((await conv('P1')).opted_out_at);
  assert.ok((await conv('P2')).ai_handover_reason);
  for (const who of ['P1', 'P2', 'P3']) { assert.ok(!(await said(who)).includes('GUIDE'), who); assert.equal(await emailOf(who), null, who); }
});
test('Email: who gave it before is not asked again; a later email replaces the first', async () => {
  await emailed();
  await dm('P1', 'price'); await dm('P1', 'a@example.com');
  await pool.query("update ig_sends set created_at = created_at - interval '2 days'"); await pool.query("update contact_flow_state set created_at = created_at - interval '2 days', updated_at = updated_at - interval '2 days'");
  await dm('P1', 'price');
  assert.deepEqual(await said('P1'), ['Your email?', 'GUIDE', 'GUIDE']);
  await automation([['send_text', { body: 'Hi' }], EMAIL, ['send_text', { body: 'BOOK' }]], [[0, 1], [1, 2]], { kind: 'comment', words: ['book'] });
  await comment('P1', 'book'); await dm('P1', 'yes');
  assert.deepEqual((await said('P1')).slice(3), ['Hi', 'BOOK']);
});
test('Email after a comment: first message, follow check, email, then the guide; as the first message itself too', async () => {
  const a = await automation([['send_text', { body: 'Shall I send it?' }], GATE, EMAIL, ['send_text', { body: 'GUIDE' }]], [[0, 1], [1, 2, 'button_id', 'f'], [2, 3]]);
  await automation([EMAIL, ['send_text', { body: 'GUIDE' }]], [[0, 1]], { words: ['cake'] });
  whoFollows('P1');
  await comment('P1', 'price'); await dm('P1', 'yes'); await dm('P1', 'a@example.com');
  assert.deepEqual(await said('P1'), ['Shall I send it?', 'Your email?', 'GUIDE']);
  await comment('P2', 'price'); await dm('P2', 'yes');
  whoFollows('P1', 'P2');
  await tap('P2', "I've followed", (await stepSaying(a.id, 'Follow us first')).id, 'f');
  assert.deepEqual(await said('P2'), ['Shall I send it?', ASK, 'Your email?']);
  await comment('P3', 'cake'); await dm('P3', 'B@Example.com');
  assert.deepEqual(await said('P3'), ['Your email?', 'GUIDE']);
  assert.equal(await emailOf('P3'), 'b@example.com');
});
test('Email EM5: the number question does not take an email, nor the email question a number; each counts its own', async () => {
  const e = await emailed();
  const w = await automation([['ask_whatsapp_number', { body: 'Your number?' }], ['send_text', { body: 'Got it' }]], [[0, 1]], { kind: 'dm', words: ['cake'] });
  await dm('P1', 'price'); await dm('P2', 'cake');
  await dm('P1', '98765 43210'); await due('P1');
  await dm('P2', 'a@example.com'); await due('P2');
  assert.deepEqual([(await conv('P1')).whatsapp_phone, await emailOf('P2')], [null, null]);
  await dm('P1', 'a@example.com'); await dm('P2', '98765 43210');
  const [re, rw] = [await resultsOf(e.id), await resultsOf(w.id)];
  assert.deepEqual([re.emails, re.numbers, rw.emails, rw.numbers], [1, 0, 0, 1]);
});
test('Email EM7: the download has only this client\'s emails, no formulas, and is not for an Agent', async () => {
  const a = await emailed();
  await pool.query("update automation_flows set name = '=Price, \"all\"' where id = $1", [a.id]);
  await dm('P1', 'price'); await dm('P1', 'a@example.com');
  await pool.query("update ig_conversations set handle = '@anu' where ig_user_id = 'P1'");
  const other = (await one("insert into clients (name, email, password_hash, tenant_slug) values ('Other', $1, 'x', $2) returning id", [`other-${STAMP}@wasi.local`, `other-${STAMP}`])).id;
  const acc = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, '999', 'o', 'x') returning id", [other])).id;
  await pool.query("insert into ig_conversations (client_id, account_id, ig_user_id, email, email_at) values ($1, $2, 'Z', 'secret@example.com', now())", [other, acc]);
  const get = (t) => realFetch(`${base}/api/instagram/automations/emails`, { headers: { Authorization: `Bearer ${t}` } });
  const res = await get(token); const csv = await res.text();
  assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/csv/);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  assert.deepEqual(csv.replace('\ufeff', '').trim().split(/\r?\n/), ['Email,Instagram name,Date,Automation', `a@example.com,'@anu,${today},"'=Price, ""all"""`]);
  assert.equal(await count("audit_log where action = 'instagram_emails_downloaded'"), 1);
  const tm = await one("insert into team_members (client_id, name, email, role) values ($1, 'Ag', $2, 'Agent') returning id, token_version", [clientId, `ag-${STAMP}@wasi.local`]);
  const agent = require('jsonwebtoken').sign({ type: 'team_member', sub: tm.id, clientId, role: 'Agent', tokenVersion: tm.token_version }, process.env.JWT_SECRET);
  assert.equal((await get(agent)).status, 403);
  await pool.query('delete from clients where id = $1', [other]);
});

// --- "My next post" (build-docs/features/instagram-next-post-and-shares.md) ---
let postNo = 0;
const newId = () => `${STAMP}${String(postNo += 1).padStart(3, '0')}`; // Wasi remembers the date of a post, so every test has its own
const published = (id, secondsFromNow, over = {}) => ({ id, timestamp: new Date(Date.now() + secondsFromNow * 1000).toISOString().replace('Z', '+0000'), media_type: 'IMAGE', media_product_type: 'FEED', ...over });
// Instagram with these posts. `down`: it does not answer.
const feed = { list: [], all: [], down: false };
function onFeed(list, more = []) {
  Object.assign(feed, { list, all: [...list, ...more], down: false });
  onGet = (p) => {
    if (feed.down) return { error: { message: 'Please retry', code: 2 } };
    if (p === `/${IG}/media`) return { data: [...feed.list].sort((a, b) => b.timestamp.localeCompare(a.timestamp)) };
    return feed.all.find((m) => p === `/${m.id}`) || null;
  };
}
const nextDoc = (over = {}, body = 'PRICE LIST') => {
  const id = crypto.randomUUID();
  return { name: 'Next', starts: [{ kind: 'comment', mediaId: 'next', words: ['price'], publicReply: { on: false, texts: [] }, ...over }], entry: id, steps: [{ id, type: 'send_text', config: { body } }], edges: [] };
};
const goLive = async (v) => { const r = await api(`/automations/${v.id}/publish`, { method: 'POST', body: { version: v.version } }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const liveNext = async (over, body) => goLive((await api('/automations', { method: 'POST', body: { doc: nextDoc(over, body) } })).body);
const postIs = async (id) => (await one('select media_id from ig_rules where flow_id = $1', [id])).media_id;
const privates = async (who) => (await sends(who)).filter((s) => s.channel === 'private' && s.status === 'sent').map((s) => s.body);
const on = (who, media, text = 'price') => comment(who, text, undefined, media);

test('Next post NP1: comments on old posts get nothing while it waits, and each old post is looked up once', async () => {
  const old = newId(); onFeed([published(old, -DAY / 1000)]);
  const v = await liveNext();
  assert.match(await postIs(v.id), /^next:\d{13}$/);
  gets = []; await on('P1', old); await on('P2', old);
  assert.deepEqual([await sends('P1'), await sends('P2')], [[], []]);
  assert.equal(gets.filter((p) => p === `/${old}`).length, 1);
  assert.ok(!gets.includes(`/${IG}/media`), 'an old post needs no list');
  assert.match(await postIs(v.id), /^next:/);
});
test('Next post NP2, NP3: the first comment on the new post is answered and the post stays; a second new post is not', async () => {
  const [old, a, b] = [newId(), newId(), newId()]; onFeed([published(old, -5000)]);
  const v = await liveNext();
  onFeed([published(old, -5000), published(newId(), 1, { media_product_type: 'STORY' }), published(a, 2), published(b, 4)]);
  await on('P1', b); // published later, commented first: the first post still gets it
  assert.deepEqual([await privates('P1'), await postIs(v.id)], [[], a]);
  await on('P2', a);
  assert.deepEqual(await privates('P2'), ['PRICE LIST']);
  await on('P3', b); await on('P4', a, 'nice');
  assert.deepEqual([await privates('P3'), await privates('P4')], [[], []]);
  assert.equal((await api(`/automations/${v.id}`)).body.doc.starts[0].mediaId, a);
  assert.equal((await api('/automations')).body.automations[0].starts[0].mediaId, a);
});
test('Next post: the boosted copy of the new post counts as the post; a post that is only an ad does not', async () => {
  const [a, ad, dark] = [newId(), newId(), newId()]; onFeed([]);
  const v = await liveNext();
  onFeed([published(a, 2)], [published(dark, 1)]);
  await on('P1', dark);
  assert.deepEqual([await privates('P1'), await postIs(v.id)], [[], a]);
  onFeed([]); const w = await liveNext({ words: ['cake'] });
  onFeed([], [published(dark, 1)]);
  gets = []; await on('P2', dark, 'cake'); await on('P3', dark, 'cake');
  assert.match(await postIs(w.id), /^next:/);
  assert.equal(gets.filter((p) => p === `/${IG}/media`).length, 1, 'not asked again for every comment');
  const b = newId(); onFeed([published(b, 3)]);
  n += 1;
  await webhook({ changes: [{ field: 'comments', value: { id: `c.${STAMP}.${n}`, text: 'cake', from: { id: 'P4', username: 'h' }, media: { id: ad, original_media_id: b } } }] });
  assert.deepEqual([await privates('P4'), await postIs(w.id)], [['PRICE LIST'], b]);
});
test('Next post NP4: many first comments at the same moment give one post and everybody an answer', async () => {
  onFeed([]); const v = await liveNext();
  const [a, b] = [newId(), newId()]; onFeed([published(a, 1), published(b, 2)]);
  gets = []; await Promise.all(Array.from({ length: 8 }, (_, i) => on(`Q${i}`, a)));
  assert.equal(await postIs(v.id), a);
  for (let i = 0; i < 8; i++) assert.deepEqual(await privates(`Q${i}`), ['PRICE LIST'], `Q${i}`);
});
test('Next post NP5: when Instagram does not answer nobody gets a wrong answer, the reason is shown, and the next comment works', async () => {
  onFeed([]); const v = await liveNext();
  const a = newId(); onFeed([published(a, 1)]); feed.down = true;
  await on('P1', a); await on('P2', a, 'nice');
  assert.deepEqual(await sends('P1'), []);
  assert.match(await postIs(v.id), /^next:/);
  const items = (await api('/automations/activity')).body.items;
  assert.match(items.find((i) => i.text === 'price').outcome.text, /^Not answered: "Next" waits for your next post, and Instagram did not tell Wasi/);
  assert.equal(items.find((i) => i.text === 'price').outcome.state, 'missed');
  assert.doesNotMatch(items.find((i) => i.text === 'nice').outcome.text, /next post/, 'not about a comment without the word');
  feed.down = false;
  await on('P3', a);
  assert.deepEqual([await privates('P3'), await postIs(v.id)], [['PRICE LIST'], a]);
});
test('Next post NP6: editing keeps the post, also from a page that was opened before it was found; choosing it again waits again', async () => {
  onFeed([]); const v = await liveNext(); const waiting = v.doc.starts[0].mediaId;
  const edit = async (mediaId, was = v) => (await api(`/automations/${v.id}`, { method: 'PUT', body: { version: was.version, doc: { ...was.doc, starts: [{ ...was.doc.starts[0], mediaId, words: ['price', 'rate'] }] } } })).body;
  let now = await goLive(await edit(waiting));
  assert.equal(await postIs(v.id), waiting, 'still waits from the first Go live');
  const draft = await edit(waiting, now);
  const a = newId(); onFeed([published(a, 1)]);
  await on('P1', a);
  assert.equal(await postIs(v.id), a);
  const seenNow = (await api(`/automations/${v.id}`)).body;
  assert.deepEqual([seenNow.hasUnpublishedChanges, seenNow.doc.starts[0].mediaId], [true, a]);
  now = await goLive(draft);
  assert.equal(await postIs(v.id), a);
  await goLive(await edit('next', now));
  assert.match(await postIs(v.id), /^next:/); assert.notEqual(await postIs(v.id), waiting);
});
test('Next post: switched on again it waits from then; a copy waits from its own Go live; no time can be sent in', async () => {
  onFeed([]); const v = await liveNext(); const first = await postIs(v.id);
  assert.equal((await api(`/automations/${v.id}/pause`, { method: 'POST', body: {} })).status, 200);
  const a = newId(); onFeed([published(a, 1)]);
  await on('P1', a); assert.equal(await postIs(v.id), first);
  await pool.query("update ig_rules set media_id = 'next:1000' where flow_id = $1", [v.id]);
  assert.equal((await api(`/automations/${v.id}/resume`, { method: 'POST', body: {} })).status, 200);
  assert.ok(Number((await postIs(v.id)).slice(5)) >= Number(first.slice(5)));
  const copy = (await api(`/automations/${v.id}/duplicate`, { method: 'POST', body: {} })).body;
  assert.equal(copy.doc.starts[0].mediaId, 'next');
  const made = await liveNext({ mediaId: 'next:1000' });
  assert.ok(Number((await postIs(made.id)).slice(5)) >= Number(first.slice(5)));
  assert.equal((await api('/automations', { method: 'POST', body: { doc: nextDoc({ mediaId: 'nextweek' }) } })).status, 400);
});
test('Next post: loading the posts for the page finds it too, only for this client and only what is live', async () => {
  onFeed([]); const v = await liveNext(); const waiting = await postIs(v.id);
  const paused = await liveNext({ words: ['cake'] }); await api(`/automations/${paused.id}/pause`, { method: 'POST', body: {} });
  const other = (await one("insert into clients (name, email, password_hash, tenant_slug) values ('Other', $1, 'x', $2) returning id", [`np-${STAMP}@wasi.local`, `np-${STAMP}`])).id;
  await pool.query("insert into ig_rules (client_id, name, applies_to, media_id, keywords, action, dm_text) values ($1, 'x', 'comment', $2, '{price}', 'private_reply', 'x')", [other, waiting]);
  const a = newId(); onFeed([published(newId(), -500), published(a, 1)]);
  const r = (await api('/media')).body;
  assert.deepEqual(r.found, { [waiting]: a }); assert.equal(r.media.length, 2);
  assert.equal(await postIs(v.id), a);
  assert.match(await postIs(paused.id), /^next:/);
  assert.equal((await one('select media_id from ig_rules where client_id = $1', [other])).media_id, waiting);
  assert.deepEqual((await api('/media')).body.found, {});
  await pool.query('delete from clients where id = $1', [other]);
});
test('Next post NP7: past comments, the old Rules page and the checks cope with one that waits', async () => {
  onFeed([]); const v = await liveNext();
  assert.equal((await api(`/automations/${v.id}/past-comments`)).body.code, 'no_single_post');
  const mine = (await api('/rules')).body.rules[0];
  gets = []; assert.equal((await api(`/rules/${mine.id}/past-comments?refresh=1`)).body.blocked, 'This rule waits for your next post.');
  assert.deepEqual(gets, []);
  const put = (over) => api(`/rules/${mine.id}`, { method: 'PUT', body: { ...mine, ...over } });
  const off = await put({ enabled: false }); assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.mediaId, mine.mediaId);
  const back = await put({ enabled: true });
  assert.ok(Number(back.body.mediaId.slice(5)) >= Number(mine.mediaId.slice(5)));
  const second = (await api('/automations', { method: 'POST', body: { doc: nextDoc() } })).body;
  assert.ok(second.advice.some((x) => x.code === 'same_word' && /"Next" also uses the word "price" here/.test(x.message)));
  const any = (await api('/automations', { method: 'POST', body: { doc: nextDoc({ mediaId: null }) } })).body;
  assert.ok(!any.advice.some((x) => x.code === 'same_word'));
});
test('Next post: an automation for any post still answers the others, and the new post goes to the one that waited', async () => {
  const old = newId(); onFeed([published(old, -500)]);
  await liveNext({ mediaId: null }, 'ANY POST'); await liveNext();
  await on('P1', old); assert.deepEqual(await privates('P1'), ['ANY POST']);
  const a = newId(); onFeed([published(a, 1)]);
  await on('P2', a); assert.deepEqual(await privates('P2'), ['PRICE LIST']);
});
