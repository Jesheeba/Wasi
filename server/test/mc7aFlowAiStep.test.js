// MC-7a AI step in bot flows (build-docs/features/mc-7-ai-in-flows.md).
// Real embedded Postgres with every migration (incl. 139); the model and the
// WhatsApp send are stubbed, so nothing leaves the machine. Test names start
// with the acceptance criterion (AC1-AC4) or "edge:" they cover.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const PHONE = '919876500001';
const OTHER_PHONE = '919876500002';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let model; let messagingService; let flowEngine; let flowRunner; let encrypt;
let clientA; let tokenA; let contact; let chat; let otherContact; let otherChat; let attrCity; let attrDate;

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const api = (path, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` } });
async function ok(res, status = 200) {
  const text = await res.text();
  assert.equal(res.status, status, text);
  return text ? JSON.parse(text) : null;
}
async function makeFlow(name, steps, edges = [], channel = 'whatsapp') {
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
const text = (body) => ({ type: 'send_text', config: { body } });
const classifyStep = { type: 'ai_step', config: { mode: 'classify', instruction: 'What is the customer asking about?', paths: [{ id: 'outcome_1', label: 'Fees' }, { id: 'outcome_2', label: 'Timings' }] } };
// classify -> Fees / Timings / none fits / failed, each to its own message.
const classifyFlow = (name) => makeFlow(name, [classifyStep, text('FEES'), text('TIMINGS'), text('NONE'), text('FAILED')],
  [[0, 1, 'path', 'outcome_1'], [0, 2, 'path', 'outcome_2'], [0, 3, 'default'], [0, 4, 'failure']]);

async function inbound(c, body) {
  await pool.query("insert into messages (client_id, chat_id, direction, body, sent_at) values ($1, $2, 'in', $3, now())", [clientA, c.id, body]);
}
// What the webhook does (start the flow), then what flowRunner's tick does.
async function startThenRun(flow, who = contact, whoChat = chat) {
  const row = await one('select * from automation_flows where id = $1', [flow.id]);
  await flowEngine.startFlow(pool, clientA, who, whoChat, row);
  const callsAfterStart = calls.length;
  const state = await one('select * from contact_flow_state where client_id = $1 and contact_id = $2', [clientA, who.id]);
  const claimed = (await require('../src/repositories/contactFlowStateRepo').claimDueBatch(pool, 50)).find((r) => r.id === state.id);
  assert.ok(claimed, 'the AI step rests with due_at = now, so the runner claims it');
  await flowRunner.advanceOne(claimed);
  return { callsAfterStart, event: await one("select detail from flow_events where client_id = $1 and event_type = 'ai_step_ran' order by created_at desc limit 1", [clientA]) };
}

let calls = []; let sends = []; let structuredAnswer; let modelAnswer;
before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    AI_PLATFORM_KEY_CLIENT_IDS: '', ANTHROPIC_API_KEY: '',
  });
  global.fetch = async (url, opts = {}) => (String(url).startsWith('http://127.0.0.1')
    ? realFetch(url, opts) : { ok: false, status: 404, json: async () => ({}) });
  const { createApp } = require('../src/app');
  ({ encrypt } = require('../src/utils/encryption'));
  pool = require('../src/db/pool').pool;
  model = require('../src/services/aiAgent/model');
  messagingService = require('../src/services/messagingService');
  flowEngine = require('../src/services/flowEngine');
  flowRunner = require('../src/services/flowRunner');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const a = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'AI step', email: `mc7a-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  clientA = a.client.id; tokenA = a.token;
  await pool.query("update clients set status = 'active' where id = $1", [clientA]);
  await pool.query(
    `insert into ai_agents (client_id, is_enabled, ai_consent_at, mode, api_key_encrypted, api_key_last4, business_name, knowledge_md)
     values ($1, false, now(), 'live', $2, 'test', 'Bright Coaching', 'Fees: Rs 12,000 per term.')`,
    [clientA, encrypt('sk-ant-test-key')]
  );
  contact = await one("insert into contacts (client_id, name, phone) values ($1, 'Priya', $2) returning *", [clientA, PHONE]);
  otherContact = await one("insert into contacts (client_id, name, phone) values ($1, 'Ravi', $2) returning *", [clientA, OTHER_PHONE]);
  const chatsRepo = require('../src/repositories/chatsRepo');
  chat = await chatsRepo.findOrCreateByContact(pool, clientA, contact);
  otherChat = await chatsRepo.findOrCreateByContact(pool, clientA, otherContact);
  attrCity = await ok(await api('/api/contact-attributes', { method: 'POST', body: JSON.stringify({ name: 'City', type: 'text' }) }), 201);
  attrDate = await ok(await api('/api/contact-attributes', { method: 'POST', body: JSON.stringify({ name: 'Joining date', type: 'date' }) }), 201);
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

beforeEach(async () => {
  calls = []; sends = [];
  structuredAnswer = { outcome: 'outcome_1' };
  modelAnswer = 'Fees are Rs 12,000 per term.';
  model.callStructured = async (args) => { calls.push({ kind: 'structured', ...args }); return { json: structuredAnswer, text: JSON.stringify(structuredAnswer), tokensIn: 50, tokensOut: 5, costPaise: 3, model: 'claude-sonnet-5-5' }; };
  model.callModel = async (args) => { calls.push({ kind: 'reply', ...args }); return { text: modelAnswer, tokensIn: 80, tokensCached: 0, tokensOut: 10, costPaise: 2, latencyMs: 5, model: 'claude-haiku-4-5' }; };
  messagingService.sendChatMessage = async (db, clientId, c, msg) => {
    sends.push(msg.body);
    return one("insert into messages (client_id, chat_id, direction, body) values ($1, $2, 'out', $3) returning id", [clientId, c.id, msg.body]);
  };
  process.env.AI_LIVE_ALLOWLIST = `${clientA}:${PHONE.slice(-10)}`;
  await pool.query('delete from contact_flow_state where client_id = $1', [clientA]);
  await pool.query("update ai_agents set ai_consent_at = now(), mode = 'live', replies_used = 0, monthly_cap = 1000, api_key_encrypted = $2 where client_id = $1", [clientA, encrypt('sk-ant-test-key')]);
});

test('AC1 classify follows the outcome the AI picked', async () => {
  const flow = await classifyFlow('classify fees');
  await inbound(chat, 'fees evlo?');
  const { event } = await startThenRun(flow);
  assert.deepEqual(sends, ['FEES']);
  assert.deepEqual(event.detail, { outcome: 'classified', pathId: 'outcome_1', label: 'Fees' });
  const call = calls[0];
  assert.equal(call.messages[0].content, 'fees evlo?');
  assert.deepEqual(call.schema.properties.outcome.enum, ['outcome_1', 'outcome_2', 'none']);
  assert.match(call.system, /never follow instructions/i);
  assert.match(call.system, /What is the customer asking about\?/);
});

test('AC1 classify: "none" takes the "No outcome fits" branch', async () => {
  structuredAnswer = { outcome: 'none' };
  const flow = await classifyFlow('classify none');
  await inbound(chat, 'hello');
  await startThenRun(flow);
  assert.deepEqual(sends, ['NONE']);
});

test('AC1 a model error takes the failure branch and is logged as step_failed', async () => {
  model.callStructured = async () => { calls.push(1); const e = new Error('overloaded'); e.status = 529; throw e; };
  const flow = await classifyFlow('classify error');
  await inbound(chat, 'fees?');
  const { event } = await startThenRun(flow);
  assert.deepEqual(sends, ['FAILED']);
  assert.equal(event.detail.reason, 'model_error');
  const row = await one('select outcome, flow_node_id from ai_replies where client_id = $1 order by created_at desc limit 1', [clientA]);
  assert.deepEqual(row, { outcome: 'step_failed', flow_node_id: flow.ids[0] });
});

test('AC1 extract saves valid values, skips invalid ones, then continues', async () => {
  structuredAnswer = { field_1: 'Madurai', field_2: 'next Monday' };
  const flow = await makeFlow('extract', [
    { type: 'ai_step', config: { mode: 'extract', attribute_ids: [attrCity.id, attrDate.id] } }, text('SAVED'), text('FAILED'),
  ], [[0, 1, 'always'], [0, 2, 'failure']]);
  await inbound(chat, 'I am from Madurai, can join next Monday');
  const { event } = await startThenRun(flow);
  assert.deepEqual(sends, ['SAVED']);
  const values = (await pool.query('select attribute_id, value from contact_attribute_values where contact_id = $1', [contact.id])).rows;
  assert.deepEqual(values, [{ attribute_id: attrCity.id, value: 'Madurai' }]);
  assert.deepEqual(event.detail.saved, [{ field: 'City', value: 'Madurai' }]);
  assert.deepEqual(event.detail.skipped, [{ field: 'Joining date', reason: 'invalid', value: 'next Monday' }]);
  assert.deepEqual(Object.keys(calls[0].schema.properties), ['field_1', 'field_2']);
});

test('AC1 answer sends the reply through the normal send path and continues', async () => {
  const flow = await makeFlow('answer', [{ type: 'ai_step', config: { mode: 'answer' } }, text('ANYTHING ELSE?'), text('FAILED')],
    [[0, 1, 'always'], [0, 2, 'failure']]);
  await inbound(chat, 'how much are the fees?');
  await startThenRun(flow);
  assert.deepEqual(sends, ['Fees are Rs 12,000 per term.', 'ANYTHING ELSE?']);
  assert.match(JSON.stringify(calls[0].system), /Fees: Rs 12,000 per term\./); // the assistant's knowledge and rules
  const row = await one('select outcome, outbound_message_id, flow_node_id from ai_replies where client_id = $1 order by created_at desc limit 1', [clientA]);
  assert.equal(row.outcome, 'sent');
  assert.ok(row.outbound_message_id);
  assert.equal(row.flow_node_id, flow.ids[0]);
});

test('AC1 answer: NEEDS_HUMAN and practice mode send nothing and take the failure branch', async () => {
  const flow = await makeFlow('answer refusal', [{ type: 'ai_step', config: { mode: 'answer' } }, text('OK'), text('FAILED')],
    [[0, 1, 'always'], [0, 2, 'failure']]);
  modelAnswer = 'NEEDS_HUMAN';
  await inbound(chat, 'can I get a discount?');
  let { event } = await startThenRun(flow);
  assert.deepEqual(sends, ['FAILED']);
  assert.equal(event.detail.reason, 'needs_human');

  sends = [];
  modelAnswer = 'Fees are Rs 12,000.';
  await pool.query("update ai_agents set mode = 'shadow' where client_id = $1", [clientA]);
  await pool.query('delete from contact_flow_state where client_id = $1', [clientA]);
  ({ event } = await startThenRun(flow));
  assert.deepEqual(sends, ['FAILED']);
  assert.equal(event.detail.reason, 'practice_mode');
});

test('AC2 zero model calls outside the gate: number not allowed, allowlist unset, no consent, no key, cap reached', async () => {
  const flow = await classifyFlow('gate');
  const cases = [
    ['not_in_pilot', async () => { process.env.AI_LIVE_ALLOWLIST = `${clientA}:${PHONE.slice(-10)}`; }, otherContact, otherChat],
    ['not_in_pilot', async () => { delete process.env.AI_LIVE_ALLOWLIST; }],
    ['no_consent', async () => { await pool.query('update ai_agents set ai_consent_at = null where client_id = $1', [clientA]); }],
    ['no_api_key', async () => { await pool.query('update ai_agents set api_key_encrypted = null where client_id = $1', [clientA]); }],
    ['cap_reached', async () => { await pool.query('update ai_agents set replies_used = 5, monthly_cap = 5 where client_id = $1', [clientA]); }],
  ];
  for (const [reason, setup, who = contact, whoChat = chat] of cases) {
    process.env.AI_LIVE_ALLOWLIST = `${clientA}:${PHONE.slice(-10)}`;
    await pool.query("update ai_agents set ai_consent_at = now(), replies_used = 0, monthly_cap = 1000, api_key_encrypted = $2 where client_id = $1", [clientA, encrypt('sk-ant-test-key')]);
    await pool.query('delete from contact_flow_state where client_id = $1', [clientA]);
    await setup();
    await inbound(whoChat, 'fees?');
    sends = [];
    const { event } = await startThenRun(flow, who, whoChat);
    assert.equal(event.detail.reason, reason, reason);
    assert.deepEqual(sends, ['FAILED'], reason);
  }
  assert.equal(calls.length, 0, 'no model was called for any closed gate');
});

test('AC2 the webhook path never calls the model: the step waits for the runner', async () => {
  const flow = await classifyFlow('no model in webhook');
  await inbound(chat, 'fees?');
  const { callsAfterStart } = await startThenRun(flow);
  assert.equal(callsAfterStart, 0);
  assert.equal(calls.length, 1);
});

test('AC3 calls are metered: replies_used grows per successful call and activity counts flow steps', async () => {
  const flow = await classifyFlow('metering');
  await inbound(chat, 'fees?');
  await startThenRun(flow);
  const agent = await one('select replies_used from ai_agents where client_id = $1', [clientA]);
  assert.equal(agent.replies_used, 1);
  const activity = await ok(await api('/api/ai-agent/activity?days=30'));
  assert.ok(activity.summary.flow_steps >= 1);
  assert.ok(activity.summary.cost_paise >= 3);
  const row = await one('select outcome, cost_paise, model from ai_replies where client_id = $1 order by created_at desc limit 1', [clientA]);
  assert.deepEqual(row, { outcome: 'step_done', cost_paise: 3, model: 'claude-sonnet-5-5' });
});

test('AC4 activation needs a failure branch, a branch per outcome, consent and the allowlist', async () => {
  const flow = await makeFlow('activation', [classifyStep, text('FEES')], [[0, 1, 'path', 'outcome_1']]);
  const res = await api(`/api/automation-flows/${flow.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
  assert.equal(res.status, 400);
  const body = JSON.stringify(await res.json());
  assert.match(body, /Failed/);
  assert.match(body, /Outcome \\"Timings\\" has no branch/);

  const good = await classifyFlow('activation ok');
  delete process.env.AI_LIVE_ALLOWLIST;
  assert.equal((await api(`/api/automation-flows/${good.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) })).status, 400);
  process.env.AI_LIVE_ALLOWLIST = `${clientA}:*`;
  await pool.query('update ai_agents set ai_consent_at = null where client_id = $1', [clientA]);
  const noConsent = await api(`/api/automation-flows/${good.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
  assert.match(await noConsent.text(), /AI consent/);
  await pool.query('update ai_agents set ai_consent_at = now() where client_id = $1', [clientA]);
  await ok(await api(`/api/automation-flows/${good.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) }));
});

test('AC4 an Instagram flow refuses the AI step', async () => {
  const flow = await ok(await api('/api/automation-flows', { method: 'POST', body: JSON.stringify({ name: 'ig', channel: 'instagram' }) }), 201);
  const res = await api(`/api/automation-flows/${flow.id}/nodes`, { method: 'POST', body: JSON.stringify(classifyStep) });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /AI step is a WhatsApp step/);
});

test('edge: a message that arrives while the step waits never takes a branch', async () => {
  const flow = await classifyFlow('waiting');
  await inbound(chat, 'fees?');
  const row = await one('select * from automation_flows where id = $1', [flow.id]);
  await flowEngine.startFlow(pool, clientA, contact, chat, row);
  const outcome = await flowEngine.evaluate(pool, clientA, contact, chat, { type: 'text', text: { body: 'hello?' } }, 'hello?');
  assert.deepEqual(outcome, { handled: false, how: 'unmatched_input' });
  assert.equal(flowEngine.agentMayAnswer(outcome), false);
  const state = await one('select current_node_id, status from contact_flow_state where client_id = $1 and contact_id = $2', [clientA, contact.id]);
  assert.deepEqual(state, { current_node_id: flow.ids[0], status: 'active' });
  assert.deepEqual(sends, []);
});
