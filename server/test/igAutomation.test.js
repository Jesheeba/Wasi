// Instagram IG2 (rules + auto DM) and IG3 (AI DM replies),
// build-docs/features/instagram-automation.md acceptance criteria 3-6.
// Real embedded Postgres; Meta faked by stubbing fetch for graph.facebook.com;
// the AI model stubbed through its module exports (as the WhatsApp AI tests do).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000003';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let auto; let model;
let clientA; let tokenA; let tokenB; let agentToken; let accountId;

let posts = [];
function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if (method === 'GET' && /^\/IGSID/.test(p)) return json(200, { username: `user_${p.slice(1)}` });
  if (method === 'GET' && p === `/${IG}/media`) return json(200, { data: [{ id: '1801', caption: 'Red interlock bricks', media_type: 'IMAGE', media_url: 'https://cdn.test/1.jpg', permalink: 'https://instagram.com/p/1' }] });
  if (method === 'POST') {
    posts.push({ path: p, search: Object.fromEntries(url.searchParams), body: opts.body ? JSON.parse(opts.body) : null });
    return json(200, { id: `out.${posts.length}`, message_id: `mid.out.${posts.length}` });
  }
  return json(404, { error: { message: `unknown ${method} ${p}` } });
}

const sign = (raw) => `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  const r = await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sign(raw) }, body: raw });
  await auto.settle();
  return r;
}
const dm = (sender, mid, text, extra = {}) => ({ messaging: [{ sender: { id: sender }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, text, ...extra } }] });
const comment = (id, from, text, media = 'MEDIA1') => ({ changes: [{ field: 'comments', value: { id, text, from: { id: from, username: `h_${from}` }, media: { id: media } } }] });
const api = (path, token, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const sendsFor = async (provider) => (await pool.query(
  'select s.* from ig_sends s join ig_events e on e.id = s.event_id where e.provider_id = $1 order by s.created_at', [provider]
)).rows;
const convOf = (sender) => one('select * from ig_conversations where account_id = $1 and ig_user_id = $2', [accountId, sender]);

async function addRule(r) {
  const res = await api('/api/instagram/rules', tokenA, { method: 'POST', body: JSON.stringify(r) });
  assert.equal(res.status, 201, await res.clone().text());
  return res.json();
}
async function setSettings(over = {}) {
  const body = { autoPaused: false, hourlyCap: 200, dailyCap: 1000, blocklist: [], aiEnabled: false, ...over };
  const res = await api('/api/instagram/settings', tokenA, { method: 'PUT', body: JSON.stringify(body) });
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
    AI_IG_LIVE_CLIENTS: '',
  });
  global.fetch = async (url, opts = {}) => (String(url).includes('graph.facebook.com') ? fakeGraph(String(url), opts) : realFetch(url, opts));
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  const { signTeamMemberToken } = require('../src/utils/auth');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  auto = require('../src/services/igAutomation');
  model = require('../src/services/aiAgent/model');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (n) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG auto ${n}`, email: `igauto-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('a'); clientA = a.client.id; tokenA = a.token;
  const b = await register('b'); tokenB = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, b.client.id]]);
  const agent = await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *", [clientA, `igauto-agent-${STAMP}@wasi.local`]);
  agentToken = signTeamMemberToken(agent);
  accountId = (await one(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning id",
    [clientA, IG, encrypt('tok')]
  )).id;
  await pool.query(
    `insert into ai_agents (client_id, is_enabled, ai_consent_at, mode, api_key_encrypted, api_key_last4, business_name, knowledge_md, schedule_mode)
     values ($1, true, now(), 'live', $2, 'test', 'RD Interlock Bricks', 'Delivery: Chennai in 3 days. Price: Rs 38 per brick.', 'always')`,
    [clientA, encrypt('sk-ant-test-key')]
  );
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

let modelCalls = [];
let modelReply = async () => ({ text: 'We deliver to Chennai in 3 days.', tokensIn: 10, tokensOut: 8, costPaise: 3, model: 'claude-haiku-4-5' });
beforeEach(async () => {
  posts = [];
  modelCalls = [];
  model.callModel = async (args) => { modelCalls.push(args); return modelReply(args); };
  await pool.query('delete from ig_rules where client_id = $1', [clientA]);
  await setSettings();
  process.env.AI_IG_LIVE_CLIENTS = '';
});

// --- matching (pure) ---

test('matchRule: priority order, whole-word keywords, "*" only for comments, post filter, disabled skipped', () => {
  const r = (o) => ({ enabled: true, media_id: null, keywords: ['price'], applies_to: 'comment', ...o });
  const rules = [r({ id: 'off', enabled: false }), r({ id: 'post', media_id: 'M2', keywords: ['price'] }), r({ id: 'price' }), r({ id: 'any', keywords: ['*'] }), r({ id: 'dmstar', applies_to: 'dm', keywords: ['*'] })];
  assert.equal(auto.matchRule(rules, { kind: 'comment', text: 'What is the PRICE?', media_id: 'M2' }).id, 'post');
  assert.equal(auto.matchRule(rules, { kind: 'comment', text: 'price?', media_id: 'M1' }).id, 'price');
  assert.equal(auto.matchRule(rules, { kind: 'comment', text: 'priceless', media_id: 'M1' }).id, 'any', 'whole words only; then "*"');
  assert.equal(auto.matchRule(rules, { kind: 'dm', text: 'hello' }), null, '"*" never matches a DM');
  assert.equal(auto.matchRule(rules, { kind: 'mention', text: 'price' }), null);
});

// --- AC3: comment rules ---

test('AC3: comment keyword rule sends the public and private reply once; replay sends nothing more', async () => {
  const rule = await addRule({ name: 'Price', appliesTo: 'comment', keywords: ['price', 'rate'], action: 'both', replyText: 'Sent you a DM!', dmText: 'Rs 38 per brick.' });
  await webhook(comment('C100', 'IGSID100', 'What is the rate?'));
  const sends = await sendsFor('C100');
  assert.deepEqual(sends.map((s) => [s.channel, s.status, s.source, s.rule_id]), [['public', 'sent', 'rule', rule.id], ['private', 'sent', 'rule', rule.id]]);
  assert.equal(posts[0].path, '/C100/replies');
  assert.equal(posts[0].search.message, 'Sent you a DM!');
  assert.deepEqual(posts[1].body, { recipient: { comment_id: 'C100' }, message: { text: 'Rs 38 per brick.' } });
  await webhook(comment('C100', 'IGSID100', 'What is the rate?'));
  assert.equal((await sendsFor('C100')).length, 2);
  assert.equal(posts.length, 2);
});

test('AC3/AC5: a rule limited to one post ignores others; no match sends nothing', async () => {
  await addRule({ name: 'Launch', appliesTo: 'comment', mediaId: '1801', keywords: ['link'], action: 'private_reply', dmText: 'Here is the link.' });
  await webhook(comment('C110', 'IGSID110', 'link please', '9999'));
  await webhook(comment('C111', 'IGSID111', 'nice post', '1801'));
  assert.equal(posts.length, 0);
  await webhook(comment('C112', 'IGSID112', 'link please', '1801'));
  assert.deepEqual((await sendsFor('C112')).map((s) => s.status), ['sent']);
});

// --- AC4: DM and story rules ---

test('AC4: DM keyword rule replies by DM inside the window; a story reply keyword too', async () => {
  await addRule({ name: 'Catalog', appliesTo: 'dm', keywords: ['catalog'], action: 'dm_reply', replyText: 'Here is our catalog.' });
  await addRule({ name: 'Story', appliesTo: 'story', keywords: ['want'], action: 'dm_reply', replyText: 'Great, what size?' });
  await webhook(dm('IGSID120', 'mid.120', 'send catalog pls'));
  assert.deepEqual(posts[0].body, { recipient: { id: 'IGSID120' }, message: { text: 'Here is our catalog.' } });
  await webhook(dm('IGSID121', 'mid.121', 'I want this', { reply_to: { story: { id: 'S1', url: 'x' } } }));
  assert.deepEqual(posts[1].body, { recipient: { id: 'IGSID121' }, message: { text: 'Great, what size?' } });
});

// --- AC5: limits ---

test('AC5: same person within 10 minutes gets one rule reply; the second is recorded as not sent', async () => {
  await addRule({ name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'public_reply', replyText: 'DM us!' });
  await webhook(comment('C130', 'IGSID130', 'price?'));
  await webhook(comment('C131', 'IGSID130', 'price again?'));
  const second = await sendsFor('C131');
  assert.equal(second[0].status, 'skipped');
  assert.match(second[0].reason, /10 minutes/);
  assert.equal(posts.length, 1);
});

test('AC5: pause and the hourly cap stop automatic replies with a reason', async () => {
  await addRule({ name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'public_reply', replyText: 'DM us!' });
  await setSettings({ autoPaused: true });
  await webhook(comment('C140', 'IGSID140', 'price?'));
  assert.match((await sendsFor('C140'))[0].reason, /paused/);
  const sentLastHour = (await one("select count(*)::int as n from ig_sends where client_id = $1 and source in ('rule','ai') and status = 'sent' and created_at > now() - interval '1 hour'", [clientA])).n;
  assert.ok(sentLastHour >= 1);
  await setSettings({ hourlyCap: sentLastHour });
  await webhook(comment('C141', 'IGSID141', 'price?'));
  assert.match((await sendsFor('C141'))[0].reason, /Hourly limit/);
  assert.equal(posts.length, 0);
});

test('AC5: a blocked word stops rules and AI and flags the conversation for a person', async () => {
  await addRule({ name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'public_reply', replyText: 'DM us!' });
  await setSettings({ blocklist: ['scam'], aiEnabled: true });
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await webhook(comment('C150', 'IGSID150', 'price? this is a scam'));
  await webhook(dm('IGSID151', 'mid.151', 'SCAM seller'));
  assert.equal(posts.length, 0);
  assert.equal(modelCalls.length, 0);
  assert.match((await convOf('IGSID150')).ai_handover_reason, /blocked word: "scam"/);
  assert.ok((await convOf('IGSID151')).ai_handover_reason);
});

// --- rules / settings API ---

test('API: Agents cannot manage rules or settings; invalid rules are refused with a reason', async () => {
  assert.equal((await api('/api/instagram/rules', agentToken)).status, 403);
  assert.equal((await api('/api/instagram/settings', agentToken)).status, 403);
  const bad = async (r) => {
    const res = await api('/api/instagram/rules', tokenA, { method: 'POST', body: JSON.stringify({ name: 'x', keywords: ['a'], ...r }) });
    assert.equal(res.status, 400, JSON.stringify(r));
  };
  // A DM '*' rule is allowed since mc-6: the once-a-day catch-all (mc6InstagramFlows.test.js).
  await bad({ appliesTo: 'comment', action: 'dm_reply', replyText: 'hi' });
  await bad({ appliesTo: 'dm', action: 'public_reply', replyText: 'hi' });
  await bad({ appliesTo: 'comment', action: 'both', replyText: 'hi' }); // no private text
  await bad({ appliesTo: 'dm', mediaId: '1801', action: 'dm_reply', replyText: 'hi' });
  await bad({ appliesTo: 'dm', action: 'dm_reply', replyText: 'x'.repeat(1001) });
  const s = await api('/api/instagram/settings', tokenA, { method: 'PUT', body: JSON.stringify({ autoPaused: false, hourlyCap: 50, dailyCap: 10, blocklist: [], aiEnabled: false }) });
  assert.equal(s.status, 400);
});

test('API: create, list, edit, delete a rule; another client cannot touch it; test box finds the rule', async () => {
  const rule = await addRule({ name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'public_reply', replyText: 'DM us!' });
  const list = await (await api('/api/instagram/rules', tokenA)).json();
  assert.deepEqual(list.rules.map((r) => r.name), ['Price']);
  const edited = await api(`/api/instagram/rules/${rule.id}`, tokenA, { method: 'PUT', body: JSON.stringify({ ...rule, keywords: ['price', 'cost'], enabled: true }) });
  assert.deepEqual((await edited.json()).keywords, ['price', 'cost']);
  assert.equal((await api(`/api/instagram/rules/${rule.id}`, tokenB, { method: 'PUT', body: JSON.stringify(rule) })).status, 404);
  assert.equal((await api(`/api/instagram/rules/${rule.id}`, tokenB, { method: 'DELETE' })).status, 404);
  assert.deepEqual((await (await api('/api/instagram/rules', tokenB)).json()).rules, []);
  await setSettings({ blocklist: ['scam'] });
  const t = async (text) => (await api('/api/instagram/rules/test', tokenA, { method: 'POST', body: JSON.stringify({ appliesTo: 'comment', text }) })).json();
  assert.equal((await t('what is the cost')).rule.name, 'Price');
  assert.equal((await t('hello')).rule, null);
  assert.equal((await t('cost? scam')).blocked, 'scam');
  const one2 = await addRule({ name: 'Launch', appliesTo: 'comment', mediaId: '1801', keywords: ['launch'], action: 'public_reply', replyText: 'Thanks!' });
  assert.equal((await t('launch day')).rule.mediaId, '1801', 'no post picked: post-limited rules still found');
  await api(`/api/instagram/rules/${one2.id}`, tokenA, { method: 'DELETE' });
  assert.equal((await api(`/api/instagram/rules/${rule.id}`, tokenA, { method: 'DELETE' })).status, 204);
  const media = await (await api('/api/instagram/media', tokenA)).json();
  assert.deepEqual(media.media.map((m) => [m.id, m.thumbnail]), [['1801', 'https://cdn.test/1.jpg']]);
});

// --- AC6: AI DM replies ---

test('AC6: AI is off unless Wasi listed the client (legal gate) and the client switched it on', async () => {
  await setSettings({ aiEnabled: true });
  await webhook(dm('IGSID160', 'mid.160', 'Do you deliver to Chennai?'));
  assert.equal(modelCalls.length, 0, 'not listed in AI_IG_LIVE_CLIENTS: no model call');
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await setSettings({ aiEnabled: false });
  await webhook(dm('IGSID161', 'mid.161', 'Do you deliver to Chennai?'));
  assert.equal(modelCalls.length, 0, 'switched off on the Instagram page');
  const view = await (await api('/api/instagram/settings', tokenA)).json();
  assert.deepEqual(view.ai, { allowed: true, agentReady: true, mode: 'live' });
});

test('AC6: listed + on: AI answers a DM from knowledge, prompt says Instagram, usage counted', async () => {
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await setSettings({ aiEnabled: true });
  const used = (await one('select replies_used from ai_agents where client_id = $1', [clientA])).replies_used;
  await webhook(dm('IGSID170', 'mid.170', 'Do you deliver to Chennai?'));
  assert.equal(modelCalls.length, 1);
  assert.match(modelCalls[0].system[0].text, /Instagram assistant/);
  assert.doesNotMatch(modelCalls[0].system[0].text, /WhatsApp/);
  assert.match(modelCalls[0].system[1].text, /Chennai in 3 days/);
  assert.deepEqual(modelCalls[0].messages, [{ role: 'user', content: 'Do you deliver to Chennai?' }]);
  assert.deepEqual(posts[0].body, { recipient: { id: 'IGSID170' }, message: { text: 'We deliver to Chennai in 3 days.' } });
  const [s] = await sendsFor('mid.170');
  assert.deepEqual([s.source, s.status, s.model, s.cost_paise], ['ai', 'sent', 'claude-haiku-4-5', 3]);
  assert.equal((await one('select replies_used from ai_agents where client_id = $1', [clientA])).replies_used, used + 1);
});

test('AC6: a matching DM rule answers instead of the AI', async () => {
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await setSettings({ aiEnabled: true });
  await addRule({ name: 'Catalog', appliesTo: 'dm', keywords: ['catalog'], action: 'dm_reply', replyText: 'Here is our catalog.' });
  await webhook(dm('IGSID180', 'mid.180', 'catalog?'));
  assert.equal(modelCalls.length, 0);
  assert.equal(posts.length, 1);
});

test('AC6: refusal -> handover message, Needs a person, 2 h cooldown; next DM is not answered', async () => {
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await setSettings({ aiEnabled: true });
  modelReply = async () => ({ text: 'NEEDS_HUMAN', tokensIn: 5, tokensOut: 1, costPaise: 1 });
  try {
    await webhook(dm('IGSID190', 'mid.190', 'Who won the match?'));
    assert.equal(posts.length, 1);
    assert.doesNotMatch(posts[0].body.message.text, /NEEDS_HUMAN/);
    const conv = await convOf('IGSID190');
    assert.match(conv.ai_handover_reason, /outside what the assistant was told/);
    assert.ok(new Date(conv.ai_cooldown_until) > new Date(Date.now() + 60 * 60 * 1000));
    await webhook(dm('IGSID190', 'mid.191', 'hello?'));
    assert.equal(modelCalls.length, 1, 'cooldown: no second model call');
  } finally {
    modelReply = async () => ({ text: 'We deliver to Chennai in 3 days.', tokensIn: 10, tokensOut: 8, costPaise: 3, model: 'claude-haiku-4-5' });
  }
});

test('AC6: shadow mode records the draft and sends nothing; model error flags a person', async () => {
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await setSettings({ aiEnabled: true });
  await pool.query("update ai_agents set mode = 'shadow' where client_id = $1", [clientA]);
  try {
    await webhook(dm('IGSID200', 'mid.200', 'Do you deliver to Chennai?'));
    assert.equal(posts.length, 0);
    assert.deepEqual((await sendsFor('mid.200')).map((s) => [s.source, s.status, s.body]), [['ai', 'shadow', 'We deliver to Chennai in 3 days.']]);
  } finally {
    await pool.query("update ai_agents set mode = 'live' where client_id = $1", [clientA]);
  }
  modelReply = async () => { const e = new Error('boom'); e.status = 500; throw e; };
  try {
    await webhook(dm('IGSID201', 'mid.201', 'Price?'));
    assert.equal(posts.length, 0);
    assert.match((await convOf('IGSID201')).ai_handover_reason, /AI error/);
  } finally {
    modelReply = async () => ({ text: 'We deliver to Chennai in 3 days.', tokensIn: 10, tokensOut: 8, costPaise: 3, model: 'claude-haiku-4-5' });
  }
});

test('AC6: a person who replied in the last 15 minutes keeps the AI quiet', async () => {
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await setSettings({ aiEnabled: true });
  await webhook(dm('IGSID210', 'mid.210', 'hi'));
  modelCalls = []; posts = [];
  await pool.query('update ig_conversations set last_human_reply_at = now() where account_id = $1 and ig_user_id = $2', [accountId, 'IGSID210']);
  await webhook(dm('IGSID210', 'mid.211', 'Do you deliver to Chennai?'));
  assert.equal(modelCalls.length, 0);
});
