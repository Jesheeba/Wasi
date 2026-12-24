// AI handover pause set by the client + "want help meanwhile?" offer
// (build-docs/features/ai-handover-pause-and-offer.md). Test names start with
// the acceptance criterion (AC) they cover.
//
// Real embedded Postgres (all migrations, incl. 141); nothing reaches a model
// or Meta: model.callModel and messagingService.sendChatMessage are stubbed on
// their module objects, graph.facebook.com is faked through fetch.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const PHONE = '9092766740';
const WABA = `test_waba_offer_${STAMP}`;
const IG = '17841400000000141';
const APP_SECRET = 'test-meta-app-secret';
const SOCIAL_SECRET = 'test-social-app-secret';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool;
let handoverOffer; let gates; let agentService; let chatsRepo; let messagingService; let model; let auto; let instagram;
let clientId; let token; let accountId;

let igPosts = [];
function fakeGraph(u, opts = {}) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b, text: async () => JSON.stringify(b) });
  if (method === 'GET' && /^\/IGSID/.test(p)) return json(200, { username: `user_${p.slice(1)}` });
  if (method === 'POST' && p === `/${IG}/messages`) {
    igPosts.push(opts.body ? JSON.parse(opts.body) : null);
    return json(200, { message_id: `mid.out.${igPosts.length}` });
  }
  return json(200, { success: true });
}

const api = (path, opts = {}, t = token) => realFetch(`${base}${path}`, {
  ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}`, ...(opts.headers || {}) },
});
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const chatRow = (id) => one('select * from chats where id = $1', [id]);
async function waitFor(fn, ms = 5000) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error('waitFor: timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

let sends; let modelCalls; let modelText;
const originals = {};
function stubSend() {
  messagingService.sendChatMessage = async (db, cId, chat, m) => {
    sends.push(m);
    return (await db.query("insert into messages (client_id, chat_id, direction, body, status, sent_at) values ($1, $2, 'out', $3, 'sent', now()) returning *", [cId, chat.id, m.body])).rows[0];
  };
}

async function setAgent(fields) {
  const cols = Object.keys(fields);
  await pool.query(`update ai_agents set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} where client_id = $1`, [clientId, ...cols.map((c) => fields[c])]);
}

// A chat with one inbound message, as the webhook would leave it.
async function makeConversation(body = 'What is the capital of Peru?') {
  const contact = await one("insert into contacts (client_id, name, phone) values ($1, 'Offer test', $2) on conflict (client_id, phone) do update set name = excluded.name returning id", [clientId, `91${PHONE}`]);
  await pool.query('update chats set contact_id = null where client_id = $1 and contact_id = $2', [clientId, contact.id]);
  const chat = await one("insert into chats (client_id, name, contact_id, last_inbound_at) values ($1, 'Offer test', $2, now()) returning *", [clientId, contact.id]);
  const msg = await one("insert into messages (client_id, chat_id, direction, body, sent_at) values ($1, $2, 'in', $3, now()) returning id", [clientId, chat.id, body]);
  return { chat, job: { id: 'job', client_id: clientId, conversation_id: chat.id, inbound_message_id: msg.id, created_at: new Date() } };
}
// One more customer message, a second after everything before it.
let tick = 1;
async function inbound(chatId, body) {
  const at = new Date(Date.now() + 1000 * tick++);
  const msg = await one("insert into messages (client_id, chat_id, direction, body, sent_at) values ($1, $2, 'in', $3, $4) returning id", [clientId, chatId, body, at]);
  return { id: 'job', client_id: clientId, conversation_id: chatId, inbound_message_id: msg.id, created_at: new Date() };
}

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    META_APP_SECRET: APP_SECRET,
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SOCIAL_SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
    AI_PLATFORM_KEY_CLIENT_IDS: '',
  });
  global.fetch = async (url, opts = {}) => (String(url).includes('graph.facebook.com') ? fakeGraph(String(url), opts) : realFetch(url, opts));
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  handoverOffer = require('../src/services/aiAgent/handoverOffer');
  gates = require('../src/services/aiAgent/gates');
  agentService = require('../src/services/aiAgent/agentService');
  chatsRepo = require('../src/repositories/chatsRepo');
  messagingService = require('../src/services/messagingService');
  model = require('../src/services/aiAgent/model');
  auto = require('../src/services/igAutomation');
  instagram = require('../src/services/instagramService');
  Object.assign(originals, { callModel: model.callModel, send: messagingService.sendChatMessage });

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const reg = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'Offer test', email: `offer-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  clientId = reg.client.id; token = reg.token;
  await pool.query("update clients set status = 'active' where id = $1", [clientId]);
  process.env.AI_LIVE_ALLOWLIST = `${clientId}:${PHONE}`;
  process.env.AI_IG_LIVE_CLIENTS = clientId;
  await pool.query(
    `insert into ai_agents (client_id, is_enabled, ai_consent_at, mode, api_key_encrypted, api_key_last4, business_name, knowledge_md, schedule_mode)
     values ($1, true, now(), 'live', $2, 'test', 'Offer Test Co', 'Fees: Rs 12,000.', 'always')`,
    [clientId, encrypt('sk-ant-test-key-offer')]
  );
  await pool.query("insert into wabas (client_id, waba_id, status) values ($1, $2, 'connected')", [clientId, WABA]);
  accountId = (await one(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'offer_test', $3, true) returning id",
    [clientId, IG, encrypt('tok')]
  )).id;
  const s = await api('/api/instagram/settings', { method: 'PUT', body: JSON.stringify({ autoPaused: false, hourlyCap: 200, dailyCap: 1000, blocklist: [], aiEnabled: true }) });
  assert.equal(s.status, 200, await s.text());
});

beforeEach(async () => {
  sends = []; modelCalls = []; igPosts = []; modelText = 'NEEDS_HUMAN';
  model.callModel = async (args) => { modelCalls.push(args); return { text: modelText, tokensIn: 10, tokensOut: 5, costPaise: 1, model: 'claude-haiku-4-5', latencyMs: 5 }; };
  messagingService.sendChatMessage = originals.send;
  await setAgent({ mode: 'live', handover_pause_minutes: 120, handover_offer_after: 2, replies_used: 0 });
});

after(async () => {
  model.callModel = originals.callModel; messagingService.sendChatMessage = originals.send;
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  await auto.settle().catch(() => {});
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

// ------------------------------------------------------------- pure units
test('AC1 units: Infinity and "infinity" pause; past does not; a gate stop says "until a person"', () => {
  const now = new Date();
  assert.equal(handoverOffer.isPaused(Infinity, now), true);
  assert.equal(handoverOffer.isPaused('infinity', now), true);
  assert.equal(handoverOffer.isPaused(new Date(now - 1000), now), false);
  assert.equal(handoverOffer.isPaused(new Date(+now + 60000), now), true);
  assert.equal(handoverOffer.isPaused(null, now), false);
  process.env.AI_LIVE_ALLOWLIST = 'c1:9092766740';
  const d = gates.decide({
    agent: { client_id: 'c1', is_enabled: true, ai_consent_at: now, schedule_mode: 'always', timezone: 'Asia/Kolkata', replies_used: 0, monthly_cap: 10 },
    client: { status: 'active' }, chat: { ai_muted: false, ai_cooldown_until: Infinity, last_inbound_at: now }, contactPhone: '919092766740', hasKey: true, now,
  });
  process.env.AI_LIVE_ALLOWLIST = `${clientId}:${PHONE}`;
  assert.equal(d.gate, 'cooldown'); assert.equal(d.detail.until, 'person');
  assert.equal(handoverOffer.answerOf(handoverOffer.OFFER_YES), 'yes');
  assert.equal(handoverOffer.answerOf('flow_test_yes'), null, 'other buttons are not ours');
  const agent = { mode: 'live', handover_offer_after: 2 };
  assert.equal(handoverOffer.shouldOffer(agent, { ai_handover_reason: 'x' }, 2), true);
  assert.equal(handoverOffer.shouldOffer(agent, { ai_handover_reason: 'x' }, 1), false);
  assert.equal(handoverOffer.shouldOffer(agent, { ai_handover_reason: 'x', ai_offer_sent_at: now }, 5), false, 'once per handover');
  assert.equal(handoverOffer.shouldOffer({ ...agent, mode: 'shadow' }, { ai_handover_reason: 'x' }, 5), false);
  assert.equal(handoverOffer.shouldOffer({ ...agent, handover_offer_after: 0 }, { ai_handover_reason: 'x' }, 5), false, 'Off');
});

// ------------------------------------------------------------- WhatsApp pipeline
test('AC1: a refusal pauses for the chosen minutes; "until my team replies" pauses with no end', async () => {
  stubSend();
  await setAgent({ handover_pause_minutes: 30 });
  let { chat, job } = await makeConversation();
  assert.equal((await agentService.handleJob(job)).outcome, 'refused_out_of_scope');
  const until = new Date((await chatRow(chat.id)).ai_cooldown_until).getTime();
  assert.ok(until > Date.now() + 25 * 60000 && until < Date.now() + 35 * 60000, '30 minutes, not 2 hours');

  await setAgent({ handover_pause_minutes: null });
  ({ chat, job } = await makeConversation());
  await agentService.handleJob(job);
  assert.equal((await chatRow(chat.id)).ai_cooldown_until, Infinity);
  const later = await inbound(chat.id, 'hello?');
  modelCalls = [];
  assert.equal((await agentService.handleJob(later)).gate, 'cooldown');
  assert.equal(modelCalls.length, 0, 'no model call while paused until a person');
});

test('AC2 + AC3: default settings - offer once after 2 messages in a row, as buttons', async () => {
  stubSend();
  const { chat, job } = await makeConversation();
  await agentService.handleJob(job); // refusal -> handover message, pause
  assert.equal(sends.length, 1);
  const first = await agentService.handleJob(await inbound(chat.id, 'hello?'));
  assert.equal(first.gate, 'cooldown'); assert.equal(first.offered, undefined, 'one message is not enough');
  const second = await agentService.handleJob(await inbound(chat.id, 'anyone there?'));
  assert.equal(second.offered, true);
  assert.equal(sends.length, 2);
  assert.equal(sends[1].type, 'interactive');
  assert.equal(sends[1].body, handoverOffer.OFFER_TEXT);
  assert.deepEqual(sends[1].buttons.map((b) => b.id), [handoverOffer.OFFER_YES, handoverOffer.OFFER_NO]);
  assert.ok((await chatRow(chat.id)).ai_offer_sent_at);
  await agentService.handleJob(await inbound(chat.id, 'hello??'));
  await agentService.handleJob(await inbound(chat.id, 'hello???'));
  assert.equal(sends.length, 2, 'never a second offer for the same handover');
  assert.equal(modelCalls.length, 1, 'the offer is fixed text, no model call');
});

test('AC3: "Off" never offers; shadow mode never offers', async () => {
  stubSend();
  await setAgent({ handover_offer_after: 0 });
  let { chat, job } = await makeConversation();
  await agentService.handleJob(job);
  for (const t of ['a', 'b', 'c']) await agentService.handleJob(await inbound(chat.id, t));
  assert.equal(sends.length, 1, 'only the handover message');

  await setAgent({ handover_offer_after: 1, mode: 'shadow' });
  ({ chat, job } = await makeConversation());
  await agentService.handleJob(job);
  await agentService.handleJob(await inbound(chat.id, 'a'));
  assert.equal(sends.length, 1, 'shadow sends nothing');
});

test('AC1: a person replying, assigning or resolving ends an until-person pause and re-arms the offer; a timed pause is kept', async () => {
  stubSend();
  await setAgent({ handover_pause_minutes: null });
  const { chat, job } = await makeConversation();
  await agentService.handleJob(job);
  await pool.query('update chats set ai_offer_sent_at = now() where id = $1', [chat.id]);
  const tx = await pool.connect();
  try { await tx.query('begin'); assert.equal(await chatsRepo.markAgentReplyNonFatal(tx, clientId, chat.id), true); await tx.query('commit'); } finally { tx.release(); }
  let c = await chatRow(chat.id);
  assert.equal(c.ai_cooldown_until, null); assert.equal(c.ai_offer_sent_at, null);

  await pool.query("update chats set ai_cooldown_until = 'infinity', ai_offer_sent_at = now() where id = $1", [chat.id]);
  const resolved = await api(`/api/chats/${chat.id}/resolve`, { method: 'POST' });
  assert.ok(resolved.status < 300, await resolved.text());
  c = await chatRow(chat.id);
  assert.equal(c.ai_cooldown_until, null, 'resolve ends it'); assert.equal(c.ai_offer_sent_at, null);

  const timed = new Date(Date.now() + 3600000);
  await pool.query('update chats set ai_cooldown_until = $2 where id = $1', [chat.id, timed]);
  await chatsRepo.personActed(pool, clientId, chat.id);
  assert.equal(new Date((await chatRow(chat.id)).ai_cooldown_until).getTime(), timed.getTime(), 'a timed pause lapses on its own');

  await pool.query("update chats set ai_cooldown_until = 'infinity' where id = $1", [chat.id]);
  const list = await (await api('/api/chats')).json();
  const mine = (list.chats || list).find((x) => x.id === chat.id);
  assert.equal(mine.ai_paused_until_person, true, 'the inbox can tell "until your team replies" apart');
});

// ------------------------------------------------------------- WhatsApp webhook
function tap(id, title) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: WABA, changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { display_phone_number: '917339561631', phone_number_id: 'offer_phone_id' },
      contacts: [{ wa_id: `91${PHONE}`, profile: { name: 'Offer test' } }],
      messages: [{ from: `91${PHONE}`, id: `wamid.offer_${Date.now()}_${Math.random()}`, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title } }, timestamp: String(Math.floor(Date.now() / 1000)) }],
    } }] }],
  });
  return realFetch(`${base}/webhooks/meta`, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex')}` },
  });
}

test('AC4 + AC5: "I\'ll wait" sends nothing and keeps the pause; "Yes, please" lets the AI answer; a "yes" keyword rule never fires on either', async () => {
  stubSend();
  await pool.query("insert into automation_rules (client_id, title, trigger, action, status) values ($1, 'yes rule', 'yes', 'RULE REPLY', 'Enabled')", [clientId]);
  const { chat } = await makeConversation('first question');
  await pool.query("update chats set ai_handover_reason = 'x', ai_handover_at = now(), ai_cooldown_until = 'infinity', ai_offer_sent_at = now() where id = $1", [chat.id]);

  assert.equal((await tap(handoverOffer.OFFER_NO, "I'll wait")).status, 200);
  let c = await chatRow(chat.id);
  assert.equal(c.ai_cooldown_until, Infinity, 'still paused');
  assert.equal((await one('select count(*)::int as n from ai_jobs where conversation_id = $1', [chat.id])).n, 0, 'nothing for the AI');
  assert.ok(await one("select 1 from messages where chat_id = $1 and direction = 'in' and body = $2", [chat.id, "I'll wait"]), 'the tap is still in the inbox');

  modelText = 'The course fee is Rs 12,000.';
  assert.equal((await tap(handoverOffer.OFFER_YES, 'Yes, please')).status, 200);
  c = await chatRow(chat.id);
  assert.equal(c.ai_cooldown_until, null, 'pause lifted');
  await waitFor(async () => (await one("select 1 from ai_jobs where conversation_id = $1 and status in ('done', 'failed')", [chat.id])));
  assert.deepEqual(sends.map((m) => m.body), ['The course fee is Rs 12,000.'], 'AI answered; the keyword rule did not fire');
  await pool.query('delete from automation_rules where client_id = $1', [clientId]);
});

// ------------------------------------------------------------- settings
test('settings: only the listed pause values, 0-5 messages; Owner/Admin only; Manager can still save the rest', async () => {
  const put = (b, t) => api('/api/ai-agent', { method: 'PUT', body: JSON.stringify(b) }, t);
  assert.equal((await put({ handover_pause_minutes: 45 })).status, 400);
  assert.equal((await put({ handover_offer_after: 6 })).status, 400);
  const ok = await put({ handover_pause_minutes: null, handover_offer_after: 3 });
  assert.equal(ok.status, 200, await ok.clone().text());
  const view = await ok.json();
  assert.equal(view.handover_pause_minutes, null); assert.equal(view.handover_offer_after, 3);

  const { signTeamMemberToken } = require('../src/utils/auth');
  const mgr = await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Mgr', $2, 'Manager', 'active') returning *", [clientId, `offer-mgr-${STAMP}@wasi.local`]);
  const mt = signTeamMemberToken(mgr);
  assert.equal((await put({ handover_offer_after: 1 }, mt)).status, 403);
  assert.equal((await put({ monthly_cap: 900 }, mt)).status, 200, 'other settings unchanged for Managers');
});

// ------------------------------------------------------------- Instagram
const sign = (raw) => `sha256=${crypto.createHmac('sha256', SOCIAL_SECRET).update(raw).digest('hex')}`;
async function igWebhook(sender, mid, text, extra = {}) {
  // Node's clock can run a few ms behind Postgres's: without a gap this DM looks older than our last send.
  await new Promise((r) => setTimeout(r, 50));
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), messaging: [{ sender: { id: sender }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, text, ...extra } }] }] });
  const r = await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sign(raw) }, body: raw });
  await auto.settle();
  return r;
}
const convOf = (sender) => one('select * from ig_conversations where account_id = $1 and ig_user_id = $2', [accountId, sender]);

test('AC6: Instagram - pause setting, offer as quick replies after 2 DMs, "I\'ll wait" quiet, "Yes" answers, a rule never fires on the tap', async () => {
  await setAgent({ handover_pause_minutes: null });
  await api('/api/instagram/rules', { method: 'POST', body: JSON.stringify({ name: 'Yes', appliesTo: 'dm', keywords: ['yes'], action: 'dm_reply', replyText: 'RULE REPLY' }) });
  await igWebhook('IGSID141', 'mid.141.1', 'Who won the match?');
  let conv = await convOf('IGSID141');
  assert.equal(conv.ai_cooldown_until, Infinity, 'paused until a person');
  assert.equal(igPosts.length, 1, 'handover message');

  await igWebhook('IGSID141', 'mid.141.2', 'hello?');
  assert.equal(igPosts.length, 1, 'one DM is not enough');
  await igWebhook('IGSID141', 'mid.141.3', 'anyone?');
  assert.equal(igPosts.length, 2);
  assert.equal(igPosts[1].message.text, handoverOffer.OFFER_TEXT);
  assert.deepEqual(igPosts[1].message.quick_replies.map((q) => q.payload), [handoverOffer.OFFER_YES, handoverOffer.OFFER_NO]);
  await igWebhook('IGSID141', 'mid.141.4', 'hello??');
  await igWebhook('IGSID141', 'mid.141.5', 'hello???');
  assert.equal(igPosts.length, 2, 'once per handover');

  await igWebhook('IGSID141', 'mid.141.6', "I'll wait", { quick_reply: { payload: handoverOffer.OFFER_NO } });
  assert.equal(igPosts.length, 2, 'nothing sent, no rule reply');
  assert.equal((await convOf('IGSID141')).ai_cooldown_until, Infinity);

  modelText = 'We are open 9 to 6.';
  modelCalls = [];
  await igWebhook('IGSID141', 'mid.141.7', 'Yes, please', { quick_reply: { payload: handoverOffer.OFFER_YES } });
  conv = await convOf('IGSID141');
  assert.equal(conv.ai_cooldown_until, null);
  assert.equal(modelCalls.length, 1);
  assert.deepEqual(igPosts.slice(2).map((p) => p.message.text), ['We are open 9 to 6.'], 'AI answered; no rule reply');
  await pool.query('delete from ig_rules where client_id = $1', [clientId]);
});

test('AC6: Instagram - a person replying ends an until-person pause; the conversation view flags it', async () => {
  await setAgent({ handover_pause_minutes: null });
  await igWebhook('IGSID142', 'mid.142.1', 'Who won the match?');
  const conv = await convOf('IGSID142');
  const view = await (await api(`/api/instagram/conversations/${conv.id}`)).json();
  assert.equal(view.aiPausedUntilPerson, true);
  await pool.query('update ig_conversations set ai_offer_sent_at = now() where id = $1', [conv.id]);
  const account = await one('select * from ig_accounts where id = $1', [accountId]);
  const event = await one("select * from ig_events where conversation_id = $1 and kind = 'dm' order by created_at desc limit 1", [conv.id]);
  const row = await instagram.send(account, { channel: 'dm', body: 'Hi, Priya here.', event, conversation: conv, source: 'human' });
  assert.equal(row.status, 'sent');
  const after = await convOf('IGSID142');
  assert.equal(after.ai_cooldown_until, null); assert.equal(after.ai_offer_sent_at, null);
});
