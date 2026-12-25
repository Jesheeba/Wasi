// MC-6b: Instagram chats linked to WhatsApp contacts ("Ask for WhatsApp number",
// inbox link, tag steps on the linked contact, long-delay check)
// (build-docs/features/mc-6-instagram-flows.md). Same harness as
// mc6InstagramFlows.test.js: real embedded Postgres with every migration
// (incl. 138), Meta faked, any other outside URL answered 404.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000006';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let auto; let model; let flowRunner; let igFlowSteps; let flowEngine;
let clientA; let tokenA; let accountId;

let posts = [];
function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if (method === 'GET' && /^\/IGSID/.test(p)) return json(200, { username: `user_${p.slice(1)}` });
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
const mention = (sender, mid) => dm(sender, mid, undefined, { attachments: [{ type: 'story_mention', payload: { url: 'https://cdn.test/story.jpg' } }] });
const api = (path, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` } });
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const convOf = (sender) => one('select * from ig_conversations where account_id = $1 and ig_user_id = $2', [accountId, sender]);
const stateOf = async (sender) => one('select s.* from contact_flow_state s join ig_conversations c on c.id = s.ig_conversation_id where c.ig_user_id = $1 order by s.created_at desc limit 1', [sender]);
// The runner's own claim (status -> processing), as its tick does; this database is the test's own.
const claim = async (id) => (await require('../src/repositories/contactFlowStateRepo').claimDueBatch(pool, 50)).find((r) => r.id === id);
const texts = () => posts.map((p) => p.body?.message?.text).filter(Boolean);

async function ok(res, status = 200) {
  const text = await res.text();
  assert.equal(res.status, status, text);
  return text ? JSON.parse(text) : null;
}
async function makeFlow(name, channel, steps, edges = []) {
  const flow = await ok(await api('/api/automation-flows', { method: 'POST', body: JSON.stringify({ name, channel }) }), 201);
  const ids = [];
  for (const s of steps) ids.push((await ok(await api(`/api/automation-flows/${flow.id}/nodes`, { method: 'POST', body: JSON.stringify(s) }), 201)).id);
  for (const [from, to, type = 'always', value] of edges) {
    await ok(await api(`/api/automation-flows/${flow.id}/edges`, {
      method: 'POST', body: JSON.stringify({ from_node_id: ids[from], to_node_id: ids[to], condition_type: type, ...(value ? { condition_value: value } : {}) }),
    }), 201);
  }
  return { ...flow, ids };
}
const activate = async (flow) => ok(await api(`/api/automation-flows/${flow.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) }));
const addRule = async (r, status = 201) => ok(await api('/api/instagram/rules', { method: 'POST', body: JSON.stringify(r) }), status);
async function setSettings(over = {}) {
  const body = { autoPaused: false, hourlyCap: 200, dailyCap: 1000, blocklist: [], aiEnabled: false, ...over };
  return ok(await api('/api/instagram/settings', { method: 'PUT', body: JSON.stringify(body) }));
}

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
    AI_IG_LIVE_CLIENTS: '',
  });
  global.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.includes('graph.facebook.com')) return fakeGraph(s, opts);
    if (s.startsWith('http://127.0.0.1')) return realFetch(url, opts);
    return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0), headers: new Map() };
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  auto = require('../src/services/igAutomation');
  model = require('../src/services/aiAgent/model');
  flowRunner = require('../src/services/flowRunner');
  igFlowSteps = require('../src/services/igFlowSteps');
  flowEngine = require('../src/services/flowEngine');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const a = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'IG link', email: `mc6b-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  clientA = a.client.id; tokenA = a.token;
  await pool.query("update clients set status = 'active' where id = $1", [clientA]);
  accountId = (await one(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning id",
    [clientA, IG, encrypt('tok')]
  )).id;
  await pool.query(
    `insert into ai_agents (client_id, is_enabled, ai_consent_at, mode, api_key_encrypted, api_key_last4, business_name, knowledge_md, schedule_mode)
     values ($1, true, now(), 'live', $2, 'test', 'RD Interlock Bricks', 'Price: Rs 38 per brick.', 'always')`,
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
beforeEach(async () => {
  posts = [];
  modelCalls = [];
  model.callModel = async (args) => { modelCalls.push(args); return { text: 'Rs 38 per brick.', tokensIn: 1, tokensOut: 1, costPaise: 1, model: 'claude-haiku-4-5' }; };
  await pool.query('delete from ig_rules where client_id = $1', [clientA]);
  await pool.query('delete from contact_flow_state where client_id = $1', [clientA]);
  await setSettings();
  process.env.AI_IG_LIVE_CLIENTS = '';
});

const ASK = 'What is your WhatsApp number?';
let n = 0;
const sender = () => `IGSID7${String(++n).padStart(3, '0')}`;
const mid = () => `mid.b.${STAMP}.${++n}`;
const tagOf = (contactId) => one('select t.id from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = $1', [contactId]);
async function askFlow(name, { timeout = false, tagId } = {}) {
  const steps = [
    { type: 'ask_whatsapp_number', config: { body: ASK } },
    tagId ? { type: 'action', config: { kind: 'add_tag', tag_id: tagId } } : { type: 'send_text', config: { body: 'Got it.' } },
    { type: 'send_text', config: { body: 'Thanks!' } },
  ];
  const edges = [[0, 1], [1, 2]];
  if (timeout) { steps.push({ type: 'send_text', config: { body: 'No problem, we can talk here.' } }); edges.push([0, 3, 'timeout']); }
  const flow = await makeFlow(`${name} ${STAMP}`, 'instagram', steps, edges);
  await activate(flow);
  const keyword = name.toLowerCase().replace(/\W/g, '');
  await addRule({ name, appliesTo: 'dm', keywords: [keyword], action: 'start_flow', flowId: flow.id });
  return { flow, keyword };
}

test('parseWhatsappNumber: adds 91 to an Indian mobile, keeps a typed country code, refuses what is not a full number', () => {
  const p = (t) => igFlowSteps.parseWhatsappNumber(t);
  assert.equal(p('98765 43210'), '919876543210');
  assert.equal(p('my number is 098765-43210 thanks'), '919876543210');
  assert.equal(p('+65 9123 4567'), '6591234567');
  assert.equal(p('0044 7700 900123'), '447700900123');
  assert.equal(p('1234567890'), null, 'a bare 10-digit number that is not an Indian mobile is not guessed');
  assert.equal(p('12345'), null);
  assert.equal(p('yes please'), null);
  assert.equal(p(''), null);
});

test('AC3: "Ask for WhatsApp number" is Instagram only, needs a "number given" branch, and long Instagram delays are refused', async () => {
  const wa = await ok(await api('/api/automation-flows', { method: 'POST', body: JSON.stringify({ name: `WA ${STAMP}` }) }), 201);
  const r = await api(`/api/automation-flows/${wa.id}/nodes`, { method: 'POST', body: JSON.stringify({ type: 'ask_whatsapp_number', config: { body: ASK } }) });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /Instagram step/);

  const dead = await makeFlow(`Dead ${STAMP}`, 'instagram', [{ type: 'ask_whatsapp_number', config: { body: '' } }]);
  const res = await api(`/api/automation-flows/${dead.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
  assert.equal(res.status, 400);
  const codes = JSON.stringify(await res.json());
  assert.match(codes, /ask_number_dead_end/);
  assert.match(codes, /ask_number_body_missing/);

  const long = await makeFlow(`Long ${STAMP}`, 'instagram', [{ type: 'delay', config: { duration_minutes: 24 * 60 } }, { type: 'send_text', config: { body: 'hi' } }], [[0, 1]]);
  const lr = await api(`/api/automation-flows/${long.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
  assert.equal(lr.status, 400);
  assert.match(JSON.stringify(await lr.json()), /instagram_delay_too_long/);
  const okDelay = await makeFlow(`Ok ${STAMP}`, 'instagram', [{ type: 'delay', config: { duration_minutes: 23 * 60 } }, { type: 'send_text', config: { body: 'hi' } }], [[0, 1]]);
  await activate(okDelay);
  const waLong = await makeFlow(`WA long ${STAMP}`, 'whatsapp', [{ type: 'delay', config: { duration_minutes: 3 * 24 * 60 } }, { type: 'send_text', config: { body: 'hi' } }], [[0, 1]]);
  // WhatsApp has no delay limit, but a text after a wait over 23 h needs a
  // fallback template (automation-fix-plan.md B4).
  const wr = await api(`/api/automation-flows/${waLong.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
  assert.equal(wr.status, 400);
  const waCodes = JSON.stringify(await wr.json());
  assert.match(waCodes, /window_closed_after_wait/);
  assert.doesNotMatch(waCodes, /instagram_delay_too_long/);
});

test('AC4: a new number creates the contact, links the chat, and later tag steps act on that contact', async () => {
  const tag = await ok(await api('/api/tags', { method: 'POST', body: JSON.stringify({ name: `lead-${STAMP}` }) }), 201);
  const { keyword } = await askFlow('Join', { tagId: tag.id });
  const s = sender();
  await webhook(dm(s, mid(), keyword));
  assert.deepEqual(texts(), [ASK]);
  const conv0 = await convOf(s);
  const view = await ok(await api(`/api/instagram/conversations/${conv0.id}`));
  assert.equal(view.flow.name, `Join ${STAMP}`, 'the inbox shows the flow the person is in');
  assert.equal(view.contact, null);

  await webhook(dm(s, mid(), 'sure, 98765 11111'));
  const contact = await one('select * from contacts where client_id = $1 and phone = $2', [clientA, '919876511111']);
  assert.ok(contact, 'contact created with the 91 number');
  assert.equal(contact.opt_in_status, 'unknown', 'no consent is recorded for a typed number');
  assert.equal(contact.name, `user_${s}`, 'named after the Instagram handle');
  const conv = await convOf(s);
  assert.equal(conv.contact_id, contact.id);
  assert.equal(conv.whatsapp_phone, '919876511111');
  assert.ok(await tagOf(contact.id), 'the tag step after the question tagged the linked contact');
  assert.deepEqual(texts(), [ASK, 'Thanks!']);
  const ev = await one("select detail from flow_events where ig_conversation_id = $1 and event_type = 'reply_captured'", [conv.id]);
  assert.equal(ev.detail.whatsappNumber.outcome, 'created_and_linked');
  const after = await ok(await api(`/api/instagram/conversations/${conv.id}`));
  assert.deepEqual(after.contact, { id: contact.id, name: contact.name, phone: '919876511111' });
  assert.equal(after.flow, null, 'flow finished');

  // A later run that runs a tag step uses the link without asking again.
  const tag2 = await ok(await api('/api/tags', { method: 'POST', body: JSON.stringify({ name: `again-${STAMP}` }) }), 201);
  const again = await makeFlow(`Again ${STAMP}`, 'instagram', [{ type: 'action', config: { kind: 'add_tag', tag_id: tag2.id } }, { type: 'send_text', config: { body: 'Tagged.' } }], [[0, 1]]);
  await activate(again);
  await addRule({ name: 'Again', appliesTo: 'dm', keywords: ['again'], action: 'start_flow', flowId: again.id });
  await webhook(dm(s, mid(), 'again'));
  assert.ok(await one('select 1 from contact_tags where contact_id = $1 and tag_id = $2', [contact.id, tag2.id]));
});

test('AC4: a number that already belongs to a contact is not linked automatically; a person links it from the inbox', async () => {
  const tag = await ok(await api('/api/tags', { method: 'POST', body: JSON.stringify({ name: `vip-${STAMP}` }) }), 201);
  const existing = await one("insert into contacts (client_id, name, phone, status) values ($1, 'Priya', '9876522222', 'Active') returning *", [clientA]);
  const { keyword } = await askFlow('Vip', { tagId: tag.id });
  const s = sender();
  await webhook(dm(s, mid(), keyword));
  await webhook(dm(s, mid(), '+91 98765 22222'));
  const conv = await convOf(s);
  assert.equal(conv.contact_id, null, 'not linked: anyone can type someone else\'s number');
  assert.equal(conv.whatsapp_phone, '919876522222');
  assert.equal(await tagOf(existing.id), undefined, 'the tag step was skipped, the existing contact is untouched');
  assert.equal((await one('select count(*)::int as n from contacts where client_id = $1 and phone like $2', [clientA, '%9876522222'])).n, 1, 'no second contact');
  assert.deepEqual(texts(), [ASK, 'Thanks!'], 'the flow carried on');

  const view = await ok(await api(`/api/instagram/conversations/${conv.id}`));
  assert.equal(view.whatsappPhone, '919876522222');
  assert.deepEqual(view.suggestedContact, { id: existing.id, name: 'Priya', phone: '9876522222' });
  assert.equal(view.contact, null);

  await ok(await api(`/api/instagram/conversations/${conv.id}/contact`, { method: 'PUT', body: JSON.stringify({ contactId: existing.id }) }));
  assert.equal((await convOf(s)).contact_id, existing.id);
  const linked = await ok(await api(`/api/instagram/conversations/${conv.id}`));
  assert.equal(linked.contact.id, existing.id);
  assert.equal(linked.suggestedContact, null);
  assert.ok(await one("select 1 from audit_log where action = 'ig_contact_linked' and target like $1", [`${clientA}:%`]));

  await ok(await api(`/api/instagram/conversations/${conv.id}/contact`, { method: 'PUT', body: JSON.stringify({ contactId: null }) }));
  assert.equal((await convOf(s)).contact_id, null);
  assert.ok(await one("select 1 from audit_log where action = 'ig_contact_unlinked' and target like $1", [`${clientA}:%`]));
});

test('AC4: linking refuses another account\'s contact, a bad id and an unknown conversation', async () => {
  const other = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'Other', email: `mc6b-other-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const theirs = await one("insert into contacts (client_id, name, phone, status) values ($1, 'Theirs', '919000000001', 'Active') returning id", [other.client.id]);
  const s = sender();
  await webhook(dm(s, mid(), 'hello'));
  const conv = await convOf(s);
  const put = (id, body) => api(`/api/instagram/conversations/${id}/contact`, { method: 'PUT', body: JSON.stringify(body) });
  assert.equal((await put(conv.id, { contactId: theirs.id })).status, 404);
  assert.equal((await put(conv.id, { contactId: 'nope' })).status, 400);
  assert.equal((await put(crypto.randomUUID(), { contactId: null })).status, 404);
  assert.equal((await convOf(s)).contact_id, null);
});

test('edge: a reply that is not a number is asked again once, then the "no reply" branch runs', async () => {
  const { keyword } = await askFlow('Num', { timeout: true });
  const s = sender();
  await webhook(dm(s, mid(), keyword));
  await webhook(dm(s, mid(), 'why do you need it'));
  assert.match(texts()[1], /doesn't look like a WhatsApp number/);
  assert.equal((await stateOf(s)).status, 'active', 'still waiting for a number');
  assert.equal(modelCalls.length, 0, 'the AI stays silent while the step owns the reply');
  await webhook(dm(s, mid(), 'no'));
  assert.deepEqual(texts().slice(2), ['No problem, we can talk here.']);
  assert.equal((await convOf(s)).whatsapp_phone, null);
  assert.equal((await stateOf(s)).status, 'completed');
});

test('edge: with no "no reply" branch, the second non-number ends the run quietly', async () => {
  const { keyword } = await askFlow('Quiet');
  const s = sender();
  await webhook(dm(s, mid(), keyword));
  await webhook(dm(s, mid(), 'hmm'));
  await webhook(dm(s, mid(), 'still no'));
  assert.equal(texts().length, 2, 'the question and one re-ask, nothing else');
  assert.equal((await stateOf(s)).status, 'completed');
});

test('edge: a linked chat keeps its link when a different new number is given; deleting the contact unlinks', async () => {
  const { keyword } = await askFlow('Keep');
  const s = sender();
  await webhook(dm(s, mid(), keyword));
  await webhook(dm(s, mid(), '98765 33333'));
  const first = (await convOf(s)).contact_id;
  assert.ok(first);
  await webhook(dm(s, mid(), keyword));
  await webhook(dm(s, mid(), '98765 44444'));
  const conv = await convOf(s);
  assert.equal(conv.contact_id, first, 'link unchanged');
  assert.equal(conv.whatsapp_phone, '919876544444', 'the new number is still saved on the chat');
  assert.equal(await one('select id from contacts where client_id = $1 and phone = $2', [clientA, '919876544444']), undefined, 'no contact for the second number');

  await ok(await api(`/api/contacts/${first}`, { method: 'DELETE' }), 204);
  assert.equal((await convOf(s)).contact_id, null, 'the conversation stays, unlinked');
});

test('edge: merging duplicate contacts moves the Instagram link to the kept contact', async () => {
  const { mergeContacts } = require('../src/services/contactMerge');
  const drop = await one("insert into contacts (client_id, name, phone, status) values ($1, 'Short', '9876555555', 'Active') returning id", [clientA]);
  const keep = await one("insert into contacts (client_id, name, phone, status) values ($1, 'Full', '919876555555', 'Active') returning id", [clientA]);
  const s = sender();
  await webhook(dm(s, mid(), 'hello'));
  await pool.query('update ig_conversations set contact_id = $2 where id = $1', [(await convOf(s)).id, drop.id]);
  const db = await pool.connect();
  try {
    await db.query('begin');
    await mergeContacts(db, clientA, drop.id, keep.id);
    await db.query('commit');
  } finally { db.release(); }
  assert.equal((await convOf(s)).contact_id, keep.id);
});

test('edge: the "no reply" timeout on the number question runs from the flow runner', async () => {
  const flow = await makeFlow(`Timeout ${STAMP}`, 'instagram', [
    { type: 'ask_whatsapp_number', config: { body: ASK, timeout_minutes: 30 } },
    { type: 'send_text', config: { body: 'Thanks!' } },
    { type: 'send_text', config: { body: 'Still here if you need us.' } },
  ], [[0, 1], [0, 2, 'timeout']]);
  await activate(flow);
  await addRule({ name: 'Timeout', appliesTo: 'dm', keywords: ['later'], action: 'start_flow', flowId: flow.id });
  const s = sender();
  await webhook(dm(s, mid(), 'later'));
  const state = await stateOf(s);
  assert.ok(state.due_at, 'the wait has a deadline');
  await pool.query("update contact_flow_state set due_at = now() - interval '1 minute' where id = $1", [state.id]);
  await flowRunner.advanceOne(await claim(state.id));
  assert.deepEqual(texts(), [ASK, 'Still here if you need us.']);
});
