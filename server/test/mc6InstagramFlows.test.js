// MC-6a: bot flows on Instagram (build-docs/features/mc-6-instagram-flows.md).
// Real embedded Postgres (its own instance, every migration applied incl. 137);
// Meta faked by stubbing fetch for graph.facebook.com; any other outside URL is
// answered 404 so nothing leaves the machine. The AI model is stubbed.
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
    body: JSON.stringify({ businessName: 'IG flows', email: `mc6-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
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

// --- AC: matching (pure) ---

test('matchRule: story mention takes any mention rule; DM keyword rules beat "*", which needs catchAll; comments unchanged', () => {
  const r = (o) => ({ enabled: true, media_id: null, keywords: ['price'], applies_to: 'dm', ...o });
  const rules = [r({ id: 'star', keywords: ['*'] }), r({ id: 'price' }), r({ id: 'mention', applies_to: 'story_mention', keywords: ['*'] }), r({ id: 'cstar', applies_to: 'comment', keywords: ['*'] })];
  assert.equal(auto.matchRule(rules, { kind: 'dm', text: 'price please' }, { catchAll: true }).id, 'price', 'keyword before "*" even when "*" is higher priority');
  assert.equal(auto.matchRule(rules, { kind: 'dm', text: 'hello' }, { catchAll: true }).id, 'star');
  assert.equal(auto.matchRule(rules, { kind: 'dm', text: 'hello' }), null, 'no catch-all unless allowed');
  assert.equal(auto.matchRule(rules, { kind: 'story_mention', text: null }).id, 'mention');
  assert.equal(auto.matchRule(rules, { kind: 'comment', text: 'anything' }).id, 'cstar');
});

// --- AC1: Instagram flows are their own channel ---

test('AC1: an Instagram flow refuses WhatsApp-only steps, flags opt-in, and cannot be started by a WhatsApp rule', async () => {
  const flow = await makeFlow(`IG only ${STAMP}`, 'instagram', [{ type: 'send_text', config: { body: 'Hi' } }]);
  assert.equal(flow.channel, 'instagram');
  for (const type of ['send_template', 'send_form', 'send_list']) {
    const res = await api(`/api/automation-flows/${flow.id}/nodes`, { method: 'POST', body: JSON.stringify({ type, config: {} }) });
    assert.equal(res.status, 400, type);
  }
  await ok(await api(`/api/automation-flows/${flow.id}/nodes`, { method: 'POST', body: JSON.stringify({ type: 'action', config: { kind: 'set_opt_in', opt_in_event: 'opted_in' } }) }), 201);
  const graph = await ok(await api(`/api/automation-flows/${flow.id}`));
  assert.ok(graph.issues.some((i) => i.code === 'step_not_on_channel'), JSON.stringify(graph.issues));
  const res = await api('/api/automation-rules', { method: 'POST', body: JSON.stringify({ title: 'wa', trigger: 'hello', flow_id: flow.id }) });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Instagram flow/);
  const wa = await makeFlow(`WA jump ${STAMP}`, 'whatsapp', [{ type: 'go_to_flow', config: { flow_id: flow.id } }]);
  const waGraph = await ok(await api(`/api/automation-flows/${wa.id}`));
  assert.ok(waGraph.issues.some((i) => i.code === 'go_to_flow_channel'), JSON.stringify(waGraph.issues));
});

test('AC2: "Start a flow" rule needs this client\'s Instagram flow; a comment flow must start with text', async () => {
  const wa = await makeFlow(`WA ${STAMP}`, 'whatsapp', [{ type: 'send_text', config: { body: 'Hi' } }]);
  await addRule({ name: 'x', appliesTo: 'dm', keywords: ['hi'], action: 'start_flow', flowId: wa.id }, 400);
  await addRule({ name: 'x', appliesTo: 'dm', keywords: ['hi'], action: 'start_flow' }, 400);
  const buttonsFirst = await makeFlow(`Btn ${STAMP}`, 'instagram', [{ type: 'send_interactive_buttons', config: { body: 'Pick', buttons: [{ id: 'a', title: 'A' }] } }]);
  await addRule({ name: 'x', appliesTo: 'comment', keywords: ['*'], action: 'start_flow', flowId: buttonsFirst.id }, 400);
  await addRule({ name: 'x', appliesTo: 'dm', mediaId: '1801', keywords: ['hi'], action: 'dm_reply', replyText: 'hi' }, 400);
  const rule = await addRule({ name: 'Buttons by DM', appliesTo: 'dm', keywords: ['menu'], action: 'start_flow', flowId: buttonsFirst.id, replyText: 'ignored' });
  assert.equal(rule.action, 'start_flow');
  assert.equal(rule.flowId, buttonsFirst.id);
  assert.equal(rule.flow.name, buttonsFirst.name);
  assert.equal(rule.replyText, null, 'a flow rule keeps only its flow');
  const mentionRule = await addRule({ name: 'Mention', appliesTo: 'story_mention', keywords: ['anything'], action: 'start_flow', flowId: buttonsFirst.id });
  assert.deepEqual(mentionRule.keywords, ['*']);
});

// --- AC3: comment -> private reply -> DM continues ---

test('AC3: a comment starts the flow with its private reply, waits, and the DM back continues it', async () => {
  const flow = await makeFlow(`Comment ${STAMP}`, 'instagram', [
    { type: 'send_text', config: { body: 'Thanks for asking! Reply here and I will share the price.' } },
    { type: 'send_text', config: { body: 'Rs 38 per brick, delivered in Chennai.' } },
  ], [[0, 1]]);
  await activate(flow);
  await addRule({ name: 'Comment flow', appliesTo: 'comment', keywords: ['price'], action: 'start_flow', flowId: flow.id });
  await webhook(comment('C600', 'IGSID600', 'price?'));
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body, { recipient: { comment_id: 'C600' }, message: { text: 'Thanks for asking! Reply here and I will share the price.' } });
  let state = await stateOf('IGSID600');
  assert.equal(state.status, 'active');
  assert.equal(state.contact_id, null);
  const sends = (await pool.query("select source, channel, status from ig_sends where client_id = $1 and source = 'flow'", [clientA])).rows;
  assert.deepEqual(sends.map((s) => [s.channel, s.status]), [['private', 'sent']]);
  await webhook(dm('IGSID600', 'mid.600', 'ok'));
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1].body.recipient, { id: 'IGSID600' });
  assert.equal(posts[1].body.message.text, 'Rs 38 per brick, delivered in Chennai.');
  state = await stateOf('IGSID600');
  assert.equal(state.status, 'completed');
  const events = (await pool.query('select event_type from flow_events where ig_conversation_id = $1 order by created_at', [state.ig_conversation_id])).rows.map((e) => e.event_type);
  assert.ok(events.includes('reply_received'), events.join(','));
});

// --- AC4: buttons by tap and by typed label ---

test('AC4: buttons go as quick replies with the option list written out; a tap or the typed label picks the branch', async () => {
  const flow = await makeFlow(`Menu ${STAMP}`, 'instagram', [
    { type: 'send_interactive_buttons', config: { body: 'What do you need?', buttons: [{ id: 'fees', title: 'Fees' }, { id: 'times', title: 'Batch timings' }] } },
    { type: 'send_text', config: { body: 'Fees are Rs 5000.' } },
    { type: 'send_text', config: { body: 'Batches at 6 pm.' } },
  ], [[0, 1, 'button_id', 'fees'], [0, 2, 'button_id', 'times']]);
  await activate(flow);
  await addRule({ name: 'Menu', appliesTo: 'dm', keywords: ['menu'], action: 'start_flow', flowId: flow.id });
  await webhook(dm('IGSID601', 'mid.601', 'menu'));
  assert.equal(posts[0].body.message.text, 'What do you need?\n\nFees / Batch timings');
  // wf:<step>:<button>, so a tap on an older step's button can't answer a later one (IGB-071).
  const quick = posts[0].body.message.quick_replies.map((q) => [q.title, ...q.payload.split(':')]);
  assert.deepEqual(quick.map(([title, tag, , id]) => [title, tag, id]), [['Fees', 'wf', 'fees'], ['Batch timings', 'wf', 'times']]);
  assert.match(quick[0][2], /^[0-9a-f-]{36}$/);
  // The payload buttons carried before that still works.
  await webhook(dm('IGSID601', 'mid.602', 'Batch timings', { quick_reply: { payload: 'times' } }));
  assert.equal(posts[1].body.message.text, 'Batches at 6 pm.');
  // Typed on a computer (no buttons there): the label still picks.
  await webhook(dm('IGSID602', 'mid.603', 'menu'));
  await webhook(dm('IGSID602', 'mid.604', 'fees'));
  assert.equal(texts().at(-1), 'Fees are Rs 5000.');
});

// --- AC5: story mention, catch-all, AI silence, missing contact, caps ---

test('AC5: a story mention rule starts its flow by DM', async () => {
  const flow = await makeFlow(`Mention ${STAMP}`, 'instagram', [{ type: 'send_text', config: { body: 'Thanks for the mention!' } }]);
  await activate(flow);
  await addRule({ name: 'Mention', appliesTo: 'story_mention', keywords: ['*'], action: 'start_flow', flowId: flow.id });
  await webhook(mention('IGSID603', 'mid.605'));
  assert.deepEqual(texts(), ['Thanks for the mention!']);
});

test('AC5: a DM "*" rule answers once per 24 hours, after keyword rules', async () => {
  await addRule({ name: 'Any DM', appliesTo: 'dm', keywords: ['*'], action: 'dm_reply', replyText: 'Hi! A person will reply soon.', priority: 10 });
  await addRule({ name: 'Price', appliesTo: 'dm', keywords: ['price'], action: 'dm_reply', replyText: 'Rs 38.' });
  await webhook(dm('IGSID604', 'mid.606', 'hello'));
  await webhook(dm('IGSID604', 'mid.607', 'hello again'));
  assert.deepEqual(texts(), ['Hi! A person will reply soon.']);
  await pool.query("update ig_sends set created_at = now() - interval '11 minutes' where client_id = $1", [clientA]); // past the 10-minute per-person gap
  await webhook(dm('IGSID604', 'mid.608', 'price'));
  assert.deepEqual(texts(), ['Hi! A person will reply soon.', 'Rs 38.']);
  await pool.query("update ig_conversations set auto_reply_at = now() - interval '25 hours' where ig_user_id = 'IGSID604'");
  await pool.query("update ig_sends set created_at = now() - interval '11 minutes' where client_id = $1", [clientA]);
  await webhook(dm('IGSID604', 'mid.609', 'anyone?'));
  assert.equal(texts().at(-1), 'Hi! A person will reply soon.');
});

test('AC5: while a flow waits for a button, an unrelated DM gets no AI reply and no "*" reply', async () => {
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await setSettings({ aiEnabled: true });
  const flow = await makeFlow(`Wait ${STAMP}`, 'instagram', [
    { type: 'send_interactive_buttons', config: { body: 'Pick one', buttons: [{ id: 'y', title: 'Yes' }] } },
    { type: 'send_text', config: { body: 'Great.' } },
  ], [[0, 1, 'button_id', 'y']]);
  await activate(flow);
  await addRule({ name: 'Start', appliesTo: 'dm', keywords: ['start'], action: 'start_flow', flowId: flow.id });
  await addRule({ name: 'Any', appliesTo: 'dm', keywords: ['*'], action: 'dm_reply', replyText: 'catch-all' });
  await webhook(dm('IGSID605', 'mid.610', 'start'));
  posts = [];
  await webhook(dm('IGSID605', 'mid.611', 'what is the price?'));
  await auto.settle();
  assert.equal(modelCalls.length, 0);
  assert.deepEqual(texts(), []);
  assert.equal((await stateOf('IGSID605')).status, 'active');
});

test('AC5: tag steps are skipped (logged) with no linked WhatsApp contact; the flow carries on', async () => {
  const tag = await ok(await api('/api/tags', { method: 'POST', body: JSON.stringify({ name: `ig-${STAMP}` }) }), 201);
  const flow = await makeFlow(`Tag ${STAMP}`, 'instagram', [
    { type: 'action', config: { kind: 'add_tag', tag_id: tag.id } },
    { type: 'send_text', config: { body: 'Noted.' } },
  ], [[0, 1]]);
  await activate(flow);
  await addRule({ name: 'Tag', appliesTo: 'dm', keywords: ['tagme'], action: 'start_flow', flowId: flow.id });
  await webhook(dm('IGSID606', 'mid.612', 'tagme'));
  assert.deepEqual(texts(), ['Noted.']);
  const conv = await convOf('IGSID606');
  const skipped = await one("select detail from flow_events where ig_conversation_id = $1 and event_type = 'entered' and detail ? 'skipped'", [conv.id]);
  assert.equal(skipped.detail.skipped, igFlowSteps.NO_CONTACT);
});

test('AC5: a flow step over the cap stops the run, is recorded as not sent, and flags the chat', async () => {
  const flow = await makeFlow(`Cap ${STAMP}`, 'instagram', [
    { type: 'send_text', config: { body: 'One' } },
    { type: 'delay', config: { duration_minutes: 1 } },
    { type: 'send_text', config: { body: 'Two' } },
  ], [[0, 1], [1, 2]]);
  await activate(flow);
  await addRule({ name: 'Cap', appliesTo: 'dm', keywords: ['cap'], action: 'start_flow', flowId: flow.id });
  await webhook(dm('IGSID607', 'mid.613', 'cap'));
  assert.deepEqual(texts(), ['One']);
  const state = await stateOf('IGSID607');
  assert.equal(state.status, 'active');
  assert.ok(state.due_at, 'resting on the delay');
  // AC6 (runner): when the delay is due and the account is now paused, the next step is refused.
  await setSettings({ autoPaused: true });
  await pool.query("update contact_flow_state set due_at = now() - interval '1 second' where id = $1", [state.id]);
  await flowRunner.advanceOne(await claim(state.id));
  const after = await one('select * from contact_flow_state where id = $1', [state.id]);
  assert.equal(after.status, 'stalled');
  const skipped = await one("select reason from ig_sends where client_id = $1 and source = 'flow' and status = 'skipped'", [clientA]);
  assert.match(skipped.reason, /paused/);
  assert.match((await convOf('IGSID607')).ai_handover_reason, /Bot flow stopped/);
});

test('AC6: the flow runner sends the step after a delay on Instagram', async () => {
  const flow = await makeFlow(`Delay ${STAMP}`, 'instagram', [
    { type: 'send_text', config: { body: 'Give me a minute.' } },
    { type: 'delay', config: { duration_minutes: 1 } },
    { type: 'send_text', config: { body: 'Here it is.' } },
  ], [[0, 1], [1, 2]]);
  await activate(flow);
  await addRule({ name: 'Delay', appliesTo: 'dm', keywords: ['later'], action: 'start_flow', flowId: flow.id });
  await webhook(dm('IGSID608', 'mid.614', 'later'));
  const state = await stateOf('IGSID608');
  await pool.query("update contact_flow_state set due_at = now() - interval '1 second' where id = $1", [state.id]);
  await flowRunner.advanceOne(await claim(state.id));
  assert.deepEqual(texts(), ['Give me a minute.', 'Here it is.']);
  assert.equal((await one('select status from contact_flow_state where id = $1', [state.id])).status, 'completed');
});

test('AC6: migration 137 keeps one subject per flow row and one active flow per Instagram chat', async () => {
  const conv = await convOf('IGSID605');
  const flow = await one("select id, entry_node_id from automation_flows where client_id = $1 and channel = 'instagram' limit 1", [clientA]);
  const insert = (convId) => pool.query(
    "insert into contact_flow_state (client_id, flow_id, current_node_id, ig_conversation_id, status) values ($1, $2, $3, $4, 'active')",
    [clientA, flow.id, flow.entry_node_id, convId]
  );
  await assert.rejects(insert(null), /one_subject/);
  await pool.query('delete from contact_flow_state where ig_conversation_id = $1', [conv.id]);
  await insert(conv.id);
  await assert.rejects(insert(conv.id), /one_active_per_ig_conversation/);
  assert.equal(typeof flowEngine.evaluateInstagram, 'function');
});
