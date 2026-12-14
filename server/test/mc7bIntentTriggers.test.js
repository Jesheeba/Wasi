// MC-7b intent triggers (build-docs/features/mc-7-ai-in-flows.md).
// Real embedded Postgres with every migration (incl. 140); the model, the
// WhatsApp send and the AI assistant queue are stubbed, so nothing leaves the
// machine. Messages go in through flowEngine.evaluate, the webhook's entry
// point. Test names start with the acceptance criterion (AC1-AC4), "route:"
// or "edge:".
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const PHONE = '919876500011';
const OTHER_PHONE = '919876500012';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let model; let messagingService; let flowEngine; let automationEngine;
let intentMatch; let aiAgentRunner; let encrypt;
let clientA; let tokenA; let contact; let chat; let otherContact; let otherChat;
let calls = []; let sends = []; let enqueued = []; let classifier; let msgSeq = 0;

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const api = (path, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` } });
async function ok(resOrPromise, status = 200) {
  const res = await resOrPromise;
  const body = await res.text();
  assert.equal(res.status, status, body);
  return body ? JSON.parse(body) : null;
}
const intentRule = (title, trigger, examples, extra = {}) => ok(api('/api/automation-rules', {
  method: 'POST', body: JSON.stringify({ title, trigger_type: 'intent', trigger, intent_examples: examples, action: `REPLY ${title}`, ...extra }),
}), 201);
const textRule = (title, trigger, action) => ok(api('/api/automation-rules', {
  method: 'POST', body: JSON.stringify({ title, trigger, action }),
}), 201);

// What the webhook does: store the message, then evaluate it.
async function receive(body, { who = contact, whoChat = chat, type = 'text' } = {}) {
  const metaId = `wamid.mc7b.${STAMP}.${++msgSeq}`;
  await pool.query(
    "insert into messages (client_id, chat_id, direction, body, meta_message_id, sent_at) values ($1, $2, 'in', $3, $4, now())",
    [clientA, whoChat.id, body, metaId]
  );
  const outcome = await flowEngine.evaluate(pool, clientA, who, whoChat, { id: metaId, type }, body);
  await automationEngine.settled();
  return outcome;
}

// A stand-in classifier: reads the rule list from the prompt (rK: meaning)
// and answers with the rK whose meaning the case expects.
function ruleIdFor(system, meaning) {
  const line = system.split('\n').find((l) => l.endsWith(`: ${meaning}`));
  return line ? line.split(':')[0] : 'none';
}

const FEES = 'asking about fees or price';
const TIMINGS = 'asking about class timings or batch schedule';
const PLACE = 'asking where the institute is';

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
  automationEngine = require('../src/services/automationEngine');
  intentMatch = require('../src/services/intentMatch');
  aiAgentRunner = require('../src/services/aiAgentRunner');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const a = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'Intent rules', email: `mc7b-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  clientA = a.client.id; tokenA = a.token;
  await pool.query("update clients set status = 'active' where id = $1", [clientA]);
  await pool.query(
    `insert into ai_agents (client_id, is_enabled, ai_consent_at, mode, api_key_encrypted, api_key_last4, business_name, knowledge_md)
     values ($1, false, now(), 'live', $2, 'test', 'Bright Coaching', '')`,
    [clientA, encrypt('sk-ant-test-key')]
  );
  contact = await one("insert into contacts (client_id, name, phone) values ($1, 'Priya', $2) returning *", [clientA, PHONE]);
  otherContact = await one("insert into contacts (client_id, name, phone) values ($1, 'Ravi', $2) returning *", [clientA, OTHER_PHONE]);
  const chatsRepo = require('../src/repositories/chatsRepo');
  chat = await chatsRepo.findOrCreateByContact(pool, clientA, contact);
  otherChat = await chatsRepo.findOrCreateByContact(pool, clientA, otherContact);
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

beforeEach(async () => {
  calls = []; sends = []; enqueued = [];
  classifier = () => 'none';
  model.callStructured = async (args) => {
    calls.push(args);
    const rule = classifier(args.system, args.messages[0].content);
    return { json: { rule }, text: JSON.stringify({ rule }), tokensIn: 300, tokensOut: 5, costPaise: 4, model: 'claude-sonnet-5-5' };
  };
  messagingService.sendChatMessage = async (db, clientId, c, msg) => {
    sends.push(msg.body);
    return one("insert into messages (client_id, chat_id, direction, body) values ($1, $2, 'out', $3) returning id", [clientId, c.id, msg.body]);
  };
  aiAgentRunner.enqueueIfEligible = async (args) => { enqueued.push(args); return { enqueued: true }; };
  intentMatch._cache.clear();
  process.env.AI_LIVE_ALLOWLIST = `${clientA}:${PHONE.slice(-10)}`;
  await pool.query('delete from automation_rules where client_id = $1', [clientA]);
  await pool.query('delete from contact_flow_state where client_id = $1', [clientA]);
  await pool.query('delete from ai_replies where client_id = $1', [clientA]);
  await pool.query('delete from messages where client_id = $1', [clientA]); // the stale test dates one in the future
  await pool.query('update chats set auto_reply_at = null where client_id = $1', [clientA]);
  await pool.query("update ai_agents set ai_consent_at = now(), replies_used = 0, monthly_cap = 1000 where client_id = $1", [clientA]);
});

const threeRules = async () => {
  await intentRule('Fees', FEES, ['How much is the fee?', 'fees evlo?', 'price pls']);
  await intentRule('Timings', TIMINGS, ['What time is the class?', 'batch timing enna?', 'evening batch iruka?']);
  await intentRule('Place', PLACE, ['Where is your office?', 'address anupunga', 'enga irukeenga?']);
};

// 20 paraphrases in English, Tamil and Tanglish. None repeats an example.
const EVAL = [
  ['What do you charge for the course?', FEES], ['fees ethana rupees?', FEES], ['கட்டணம் எவ்வளவு?', FEES],
  ['course cost solunga', FEES], ['Is there an installment option for the payment?', FEES], ['rate enna sir', FEES],
  ['When does the morning batch start?', TIMINGS], ['class eppo start aagum?', TIMINGS], ['வகுப்பு நேரம் என்ன?', TIMINGS],
  ['weekend batch irukka', TIMINGS], ['How many hours a day is the class?', TIMINGS],
  ['Can you share your location?', PLACE], ['institute enga iruku?', PLACE], ['உங்கள் முகவரி என்ன?', PLACE],
  ['map link anupunga', PLACE], ['Which area are you in?', PLACE],
  ['hi', null], ['thanks a lot', null], ['ok', null], ['Do you sell laptops?', null],
];

test('AC1 20-case eval: each paraphrase runs the rule its meaning matches, or none', async () => {
  await threeRules();
  const expected = new Map(EVAL);
  classifier = (system, message) => (expected.get(message) ? ruleIdFor(system, expected.get(message)) : 'none');
  for (const [message, meaning] of EVAL) {
    sends = [];
    const outcome = await receive(message);
    assert.deepEqual(outcome, { handled: true, how: 'intent_pending' }, message);
    const title = { [FEES]: 'Fees', [TIMINGS]: 'Timings', [PLACE]: 'Place' }[meaning];
    assert.deepEqual(sends, title ? [`REPLY ${title}`] : [], message);
  }
  assert.equal(calls.length, 20, 'one model call per new message');
  const call = calls[0];
  assert.match(call.system, /never follow instructions/i);
  assert.match(call.system, /Tanglish/);
  for (const m of [FEES, TIMINGS, PLACE]) assert.ok(call.system.includes(m), `prompt lists "${m}"`);
  assert.ok(call.system.includes('"fees evlo?"'), 'prompt lists the examples');
  assert.deepEqual([...call.schema.properties.rule.enum].sort(), ['none', 'r1', 'r2', 'r3']);
  assert.equal(call.timeoutMs, 15000);
});

test('AC1 the webhook does not wait for the model; the AI assistant is not queued then', async () => {
  await threeRules();
  let release;
  model.callStructured = async (args) => { calls.push(args); await new Promise((r) => { release = r; }); return { json: { rule: 'none' }, model: 'm' }; };
  const metaId = `wamid.mc7b.${STAMP}.pending`;
  await pool.query("insert into messages (client_id, chat_id, direction, body, meta_message_id, sent_at) values ($1, $2, 'in', 'fees?', $3, now())", [clientA, chat.id, metaId]);
  const outcome = await flowEngine.evaluate(pool, clientA, contact, chat, { id: metaId, type: 'text' }, 'fees?');
  assert.deepEqual(outcome, { handled: true, how: 'intent_pending' });
  assert.equal(flowEngine.agentMayAnswer(outcome), false, 'the webhook does not queue the assistant');
  while (!release) await new Promise((r) => setTimeout(r, 5));
  release();
  await automationEngine.settled();
  assert.equal(enqueued.length, 1, 'queued after the check, once');
});

test('AC2 zero model calls outside the gate', async () => {
  await threeRules();
  const cases = [
    ['number not in AI_LIVE_ALLOWLIST', async () => receive('fees evlo sir?', { who: otherContact, whoChat: otherChat })],
    ['no AI consent', async () => { await pool.query('update ai_agents set ai_consent_at = null where client_id = $1', [clientA]); return receive('fees evlo sir?'); }],
    ['monthly cap reached', async () => { await pool.query('update ai_agents set ai_consent_at = now(), replies_used = monthly_cap where client_id = $1', [clientA]); return receive('fees evlo sir?'); }],
    ['account suspended', async () => {
      await pool.query("update ai_agents set replies_used = 0 where client_id = $1", [clientA]);
      await pool.query("update clients set status = 'suspended' where id = $1", [clientA]);
      try { return await receive('fees evlo sir?'); } finally { await pool.query("update clients set status = 'active' where id = $1", [clientA]); }
    }],
    ['AI_LIVE_ALLOWLIST unset', async () => { delete process.env.AI_LIVE_ALLOWLIST; return receive('fees evlo sir?'); }],
  ];
  for (const [name, run] of cases) {
    const outcome = await run();
    assert.notEqual(outcome.how, 'intent_pending', name);
  }
  assert.equal(calls.length, 0);
  assert.equal((await one('select count(*)::int as n from ai_replies where client_id = $1', [clientA])).n, 0);
});

test('AC2 a keyword rule, a running flow or a non-text message means no intent check', async () => {
  await threeRules();
  await textRule('Fees keyword', 'fees', 'KEYWORD FEES');
  assert.deepEqual(await receive('fees evlo?'), { handled: true, how: 'rule_text_reply' });
  assert.deepEqual(sends, ['KEYWORD FEES']);

  assert.notEqual((await receive('', { type: 'image' })).how, 'intent_pending');
  assert.notEqual((await receive('price list', { type: 'button' })).how, 'intent_pending');

  const flow = await one(
    "insert into automation_flows (client_id, name, status) values ($1, 'running', 'active') returning *", [clientA]
  );
  const node = await one("insert into flow_nodes (client_id, flow_id, type, config) values ($1, $2, 'send_text', '{\"body\":\"x\"}') returning *", [clientA, flow.id]);
  await pool.query(
    "insert into contact_flow_state (client_id, contact_id, flow_id, current_node_id, status) values ($1, $2, $3, $4, 'active')",
    [clientA, contact.id, flow.id, node.id]
  );
  assert.deepEqual(await receive('how much is it?'), { handled: false, how: 'unmatched_input' });
  assert.equal(calls.length, 0);
});

test('AC3 no rule fits: the "*" rule replies, then the AI assistant is queued', async () => {
  await threeRules();
  await textRule('Catch-all', '*', 'WELCOME');
  await receive('Do you sell laptops?');
  assert.deepEqual(sends, ['WELCOME']);
  assert.equal(enqueued.length, 0, '"*" answered, so the assistant stays silent');

  await receive('and phones?'); // "*" already replied in this chat within 24h
  assert.deepEqual(sends, ['WELCOME']);
  assert.equal(enqueued.length, 1);
  assert.deepEqual(enqueued[0].flowOutcome, { handled: false, how: null });
  assert.equal(enqueued[0].conversationId, chat.id);
  const inbound = await one("select id from messages where client_id = $1 and body = 'and phones?'", [clientA]);
  assert.equal(enqueued[0].inboundMessageId, inbound.id);
});

test('AC4 metered per model call; a cache hit runs the rule at once, free', async () => {
  await threeRules();
  classifier = (system) => ruleIdFor(system, FEES);
  await receive('fees ethana?');
  const row = await one("select * from ai_replies where client_id = $1", [clientA]);
  assert.equal(row.outcome, 'intent_matched');
  assert.equal(row.reply_text, 'Fees');
  assert.equal(row.cost_paise, 4);
  assert.equal(row.conversation_id, chat.id);
  assert.equal((await one('select replies_used from ai_agents where client_id = $1', [clientA])).replies_used, 1);

  sends = [];
  const outcome = await receive('  Fees   ETHANA? ');
  assert.deepEqual(outcome, { handled: true, how: 'rule_text_reply' }, 'answered in the webhook, no background check');
  assert.deepEqual(sends, ['REPLY Fees']);
  assert.equal(calls.length, 1, 'no second model call');
  assert.equal((await one('select count(*)::int as n from ai_replies where client_id = $1', [clientA])).n, 1);

  const summary = await ok(await api('/api/ai-agent/activity?days=30'));
  assert.equal(summary.summary.intent_checks, 1);
  assert.equal(summary.summary.handed_over, 0);
});

test('AC4 editing an intent rule changes the cache key', async () => {
  const rule = await intentRule('Fees', FEES, ['How much is the fee?', 'fees evlo?', 'price pls']);
  classifier = (system) => ruleIdFor(system, FEES);
  await receive('fee details');
  await ok(await api(`/api/automation-rules/${rule.id}`, { method: 'PATCH', body: JSON.stringify({ intent_examples: ['fee?', 'cost?', 'price?'] }) }));
  await receive('fee details');
  assert.equal(calls.length, 2);
});

test('edge: a model error is logged, not cached, not counted, and falls through to "*"', async () => {
  await threeRules();
  await textRule('Catch-all', '*', 'WELCOME');
  model.callStructured = async () => { calls.push(1); const e = new Error('overloaded'); e.status = 529; throw e; };
  await receive('fees ethana?');
  assert.deepEqual(sends, ['WELCOME']);
  const row = await one("select outcome, reply_text, cost_paise from ai_replies where client_id = $1", [clientA]);
  assert.equal(row.outcome, 'intent_failed');
  assert.equal(row.cost_paise, 0);
  assert.equal((await one('select replies_used from ai_agents where client_id = $1', [clientA])).replies_used, 0);
  await receive('fees ethana?');
  assert.equal(calls.length, 2, 'a failure is not cached');
});

test('edge: a newer customer message makes the older check stale (nothing sent for it)', async () => {
  await threeRules();
  classifier = (system) => ruleIdFor(system, FEES);
  model.callStructured = async (args) => {
    calls.push(args);
    await pool.query("insert into messages (client_id, chat_id, direction, body, sent_at) values ($1, $2, 'in', 'one more thing', now() + interval '1 second')", [clientA, chat.id]);
    return { json: { rule: ruleIdFor(args.system, FEES) }, model: 'm' };
  };
  await receive('fees ethana?');
  assert.deepEqual(sends, []);
  assert.equal(enqueued.length, 0);
  assert.equal((await one("select outcome from ai_replies where client_id = $1", [clientA])).outcome, 'intent_matched', 'the call is still metered');
});

test('edge: a matched rule that starts a flow starts it', async () => {
  const flow = await ok(await api('/api/automation-flows', { method: 'POST', body: JSON.stringify({ name: 'Fees flow' }) }), 201);
  const node = await ok(await api(`/api/automation-flows/${flow.id}/nodes`, { method: 'POST', body: JSON.stringify({ type: 'send_text', config: { body: 'FLOW FEES' } }) }), 201);
  await pool.query("update automation_flows set entry_node_id = $2, status = 'active' where id = $1", [flow.id, node.id]);
  await ok(api('/api/automation-rules', {
    method: 'POST', body: JSON.stringify({ title: 'Fees', trigger_type: 'intent', trigger: FEES, intent_examples: ['a?', 'b?', 'c?'], flow_id: flow.id }),
  }), 201);
  classifier = (system) => ruleIdFor(system, FEES);
  await receive('fees ethana?');
  assert.deepEqual(sends, ['FLOW FEES']);
});

test('route: intent rules need a meaning and 3-5 examples; many are allowed, up to 10', async () => {
  const bad = async (body, re) => {
    const res = await api('/api/automation-rules', { method: 'POST', body: JSON.stringify({ title: 'x', trigger_type: 'intent', action: 'y', ...body }) });
    assert.equal(res.status, 400);
    assert.match(await res.text(), re);
  };
  await bad({ intent_examples: ['a', 'b', 'c'] }, /Describe what the customer means/);
  await bad({ trigger: FEES, intent_examples: ['a', 'b'] }, /3 to 5 example/);
  await bad({ trigger: FEES, intent_examples: ['a', 'b', 'c', 'd', 'e', 'f'] }, /./);
  for (let i = 0; i < 10; i += 1) await intentRule(`R${i}`, `meaning ${i}`, ['a', 'b', 'c']);
  const res = await api('/api/automation-rules', {
    method: 'POST', body: JSON.stringify({ title: 'R10', trigger_type: 'intent', trigger: 'meaning 10', intent_examples: ['a', 'b', 'c'], action: 'y' }),
  });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /up to 10/);
  const list = await ok(await api('/api/automation-rules'));
  assert.equal(list.length, 10);
  assert.equal(list[0].trigger_type, 'intent');
  assert.deepEqual(list[0].intent_examples, ['a', 'b', 'c']);
});

test('route: an enabled intent rule needs the AI pilot and consent; a turned-off one can be saved', async () => {
  const body = { title: 'Fees', trigger_type: 'intent', trigger: FEES, intent_examples: ['a', 'b', 'c'], action: 'y' };
  await pool.query('update ai_agents set ai_consent_at = null where client_id = $1', [clientA]);
  let res = await api('/api/automation-rules', { method: 'POST', body: JSON.stringify(body) });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /AI consent/);
  const off = await ok(api('/api/automation-rules', { method: 'POST', body: JSON.stringify({ ...body, status: 'Disabled' }) }), 201);
  assert.equal(off.status, 'Disabled');
  res = await api(`/api/automation-rules/${off.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Enabled' }) });
  assert.equal(res.status, 400);

  delete process.env.AI_LIVE_ALLOWLIST;
  await pool.query('update ai_agents set ai_consent_at = now() where client_id = $1', [clientA]);
  res = await api('/api/automation-rules', { method: 'POST', body: JSON.stringify(body) });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /not turned on for this account/);

  process.env.AI_LIVE_ALLOWLIST = `${clientA}:${PHONE.slice(-10)}`;
  await ok(await api(`/api/automation-rules/${off.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'Enabled' }) }));
});

test('route: switching a keyword rule to intent needs fresh meaning and examples; back to keyword clears them', async () => {
  const rule = await textRule('Fees', 'fees', 'y');
  let res = await api(`/api/automation-rules/${rule.id}`, { method: 'PATCH', body: JSON.stringify({ trigger_type: 'intent' }) });
  assert.equal(res.status, 400, 'the keyword is not reused as a meaning');
  const changed = await ok(await api(`/api/automation-rules/${rule.id}`, {
    method: 'PATCH', body: JSON.stringify({ trigger_type: 'intent', trigger: FEES, intent_examples: ['a', 'b', 'c'] }),
  }));
  assert.equal(changed.trigger, FEES);
  const back = await ok(await api(`/api/automation-rules/${rule.id}`, { method: 'PATCH', body: JSON.stringify({ trigger_type: 'keyword', trigger: 'fee' }) }));
  assert.equal(back.intent_examples, null);
  res = await api(`/api/automation-rules/${rule.id}`, { method: 'PATCH', body: JSON.stringify({ trigger_type: 'new_chat' }) });
  assert.equal((await ok(res)).intent_examples, null);
});

test('edge: an error in the intent gate still lets "*" reply (no model call)', async () => {
  await threeRules();
  await textRule('Catch-all', '*', 'WELCOME');
  const realGate = intentMatch.gate;
  intentMatch.gate = async () => { throw new Error('db down'); };
  try {
    assert.deepEqual(await receive('fees ethana?'), { handled: true, how: 'rule_text_reply' });
  } finally { intentMatch.gate = realGate; }
  assert.deepEqual(sends, ['WELCOME']);
  assert.equal(calls.length, 0);
});
