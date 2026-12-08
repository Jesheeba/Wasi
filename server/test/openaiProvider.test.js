// OpenAI as a second AI provider (build-docs/features/openai-provider.md).
// Test names start with the acceptance criterion (AC) they cover.
//
// Real Postgres (TEST_DATABASE_URL), one disposable __test_suite__ client
// deleted in after(). Nothing reaches OpenAI, Anthropic or Meta: global.fetch
// is stubbed for api.openai.com only (the app's own local requests pass
// through), and messagingService.sendChatMessage is stubbed.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const messagingService = require('../src/services/messagingService');
const model = require('../src/services/aiAgent/model');
const openai = require('../src/services/aiAgent/openai');
const agentService = require('../src/services/aiAgent/agentService');

const SUITE = '__test_suite__openai_';
const PASSWORD = 'test-suite-password-12345';
const PHONE = '9092766740';
const KEY = 'sk-proj-test-secret-OPENAI-9876';
const stamp = Date.now();
let server, base, token, clientId;

// ---------------------------------------------------------- fetch stub
const realFetch = global.fetch;
let openaiCalls; // { path, body, auth }
let answers; // queue: object (200 JSON), { status, body }, or Error (thrown)
global.fetch = async (url, opts = {}) => {
  if (!String(url).startsWith('https://api.openai.com/')) return realFetch(url, opts);
  openaiCalls.push({ path: String(url).replace('https://api.openai.com/v1', ''), body: JSON.parse(opts.body), auth: opts.headers.Authorization });
  const a = answers.length > 1 ? answers.shift() : answers[0];
  if (a instanceof Error) throw a;
  const status = a && a.status && a.body ? a.status : 200;
  const body = status === 200 ? a : a.body;
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
};
const respond = (...a) => { answers = a; };
const textOut = (t, usage = { input_tokens: 900, output_tokens: 40 }) => ({
  status: 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: t }] }], usage,
});
const callOut = (name, args, id = 'call_1') => ({
  status: 'completed', output: [{ type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) }], usage: { input_tokens: 3000, output_tokens: 100 },
});

const api = (p, opts = {}) => fetch(`${base}${p}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
const json = async (p, opts) => { const r = await api(p, opts); return { status: r.status, body: await r.json().catch(() => null) }; };
const post = (p, body) => json(p, { method: 'POST', body: JSON.stringify(body || {}) });
const agentRow = async () => (await pool.query('select * from ai_agents where client_id = $1', [clientId])).rows[0];

const originalSend = messagingService.sendChatMessage;
let sends;

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  const email = `test-suite-openai-${stamp}@wasi.local`;
  await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessName: `${SUITE}client`, email, password: PASSWORD }) });
  token = (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }).then((r) => r.json())).token;
  clientId = (await pool.query('select id from clients where email = $1', [email])).rows[0].id;
  process.env.AI_LIVE_ALLOWLIST = `${clientId}:${PHONE}`;
  process.env.AI_PLATFORM_KEY_CLIENT_IDS = '';
  process.env.AI_BUILDER_CLIENT_IDS = clientId;
  delete process.env.ANTHROPIC_API_KEY; // builders must use the account's own (OpenAI) key
});

beforeEach(() => { openaiCalls = []; answers = [{}]; sends = []; messagingService.sendChatMessage = originalSend; });

after(async () => {
  global.fetch = realFetch;
  messagingService.sendChatMessage = originalSend;
  delete process.env.AI_BUILDER_CLIENT_IDS;
  await new Promise((r) => server.close(r));
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [clientId, clientId]).catch(() => {});
  await pool.query('delete from clients where id = $1', [clientId]);
  await pool.end();
});

// ---------------------------------------------------------- pure units
test('AC6: the key decides the provider; a model id never crosses providers', () => {
  assert.equal(model.providerOf('sk-ant-api03-x'), 'anthropic');
  assert.equal(model.providerOf('sk-proj-x'), 'openai');
  assert.equal(model.providerOf('sk-x'), 'openai');
  assert.equal(model.providerOf('test-platform-key'), 'anthropic', 'non-sk keys stay on Anthropic');
  assert.equal(model.modelFor('sk-proj-x', 'claude-haiku-4-5'), 'gpt-6-luna');
  assert.equal(model.modelFor('sk-proj-x', 'claude-sonnet-5-5', 'builder'), 'gpt-6.2-sol');
  assert.equal(model.modelFor('sk-proj-x', 'gpt-6.1-terra'), 'gpt-6.1-terra');
  assert.equal(model.modelFor('sk-ant-x', 'gpt-6-luna'), 'claude-haiku-4-5');
  assert.equal(model.modelFor('sk-ant-x', 'gpt-6.2-sol', 'builder'), 'claude-sonnet-5-5');
  assert.equal(model.modelFor('sk-ant-x', 'claude-haiku-5-5'), 'claude-haiku-5-5');
  for (const m of model.modelsFor('openai')) assert.match(m, /^gpt-/);
  for (const m of model.modelsFor('anthropic')) assert.match(m, /^claude-/);
});

test('AC4: Anthropic-shaped history converts to Responses input and back', () => {
  const items = openai.toInput([
    { role: 'user', content: 'Set up my tags' },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'call_9', name: 'get_account', input: { a: 1 } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_9', content: '{"tags":[]}' }] },
  ]);
  assert.deepEqual(items, [
    { role: 'user', content: 'Set up my tags' },
    { role: 'assistant', content: 'Looking.' },
    { type: 'function_call', call_id: 'call_9', name: 'get_account', arguments: '{"a":1}' },
    { type: 'function_call_output', call_id: 'call_9', output: '{"tags":[]}' },
  ], 'thinking dropped, tool ids reused as call ids');

  assert.deepEqual(openai.fromOutput(callOut('get_account', { x: 2 })), { content: [{ type: 'tool_use', id: 'call_1', name: 'get_account', input: { x: 2 } }], stopReason: 'tool_use' });
  assert.equal(openai.fromOutput(textOut('hi')).stopReason, 'end_turn');
  assert.equal(openai.fromOutput({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }).stopReason, 'max_tokens');
  assert.equal(openai.fromOutput({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }).stopReason, 'refusal');
  const bad = openai.fromOutput({ output: [{ type: 'function_call', call_id: 'c', name: 'n', arguments: '{oops' }] });
  assert.deepEqual(bad.content[0].input, { _invalid_arguments: '{oops' }, 'invalid tool arguments never throw');
});

test('AC2/AC6: callModel sends gpt-6-luna to /responses with the key only in the header, retries a 500 once, prices the reply', async () => {
  respond({ status: 500, body: { error: { message: 'boom' } } }, textOut('The fee is Rs 12,000.'));
  const r = await model.callModel({ apiKey: KEY, model: 'claude-haiku-4-5', system: 'RULES', messages: [{ role: 'user', content: 'fees?' }] });
  assert.equal(openaiCalls.length, 2, 'one retry');
  const req = openaiCalls[1];
  assert.equal(req.path, '/responses'); assert.equal(req.auth, `Bearer ${KEY}`);
  assert.equal(req.body.model, 'gpt-6-luna'); assert.equal(req.body.instructions, 'RULES');
  assert.equal(req.body.max_output_tokens, 1500); assert.equal(req.body.store, false); assert.deepEqual(req.body.reasoning, { effort: 'low' });
  assert.doesNotMatch(JSON.stringify(req.body), /OPENAI-9876/, 'key never in the body');
  assert.equal(r.text, 'The fee is Rs 12,000.'); assert.equal(r.stopReason, 'end_turn'); assert.equal(r.model, 'gpt-6-luna');
  assert.equal(r.tokensIn, 900); assert.equal(r.tokensOut, 40); assert.equal(r.costPaise, model.costPaise('gpt-6-luna', 900, 40));
});

test('AC1: a rejected key is classified without leaking the provider message; a 401 is not retried', async () => {
  respond({ status: 401, body: { error: { message: 'Incorrect API key provided: sk-proj-***' } } });
  const err = await model.countTokens({ apiKey: KEY, model: 'gpt-6-luna', text: 'x' }).catch((e) => e);
  assert.equal(model.describeError(err), 'invalid_api_key');
  assert.equal(openaiCalls.length, 1);
  assert.equal(openaiCalls[0].path, '/responses/input_tokens');
  assert.equal(model.describeError(new openai.OpenAIError(429, 'x')), 'rate_limited_by_provider');
  assert.equal(model.describeError(new openai.OpenAIError(502, 'x')), 'provider_error_502');
});

test('AC3: callStructured asks for a JSON schema answer on gpt-6.2-sol; a refusal gives no json', async () => {
  respond(textOut('{"name":"Hi"}'));
  const r = await model.callStructured({ apiKey: KEY, model: 'claude-sonnet-5-5', system: 's', messages: [{ role: 'user', content: 'u' }], schema: { type: 'object' } });
  assert.equal(openaiCalls[0].body.model, 'gpt-6.2-sol');
  assert.deepEqual(openaiCalls[0].body.text.format, { type: 'json_schema', name: 'answer', schema: { type: 'object' }, strict: false });
  assert.deepEqual(r.json, { name: 'Hi' }); assert.equal(r.model, 'gpt-6.2-sol');
  respond({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] });
  const no = await model.callStructured({ apiKey: KEY, system: 's', messages: [{ role: 'user', content: 'u' }], schema: {} });
  assert.equal(no.json, null); assert.equal(no.stopReason, 'refusal');
});

// ---------------------------------------------------------- API + DB
test('AC1: saving an OpenAI key validates it with OpenAI, stores it encrypted and switches the models; a bad key stores nothing', async () => {
  assert.equal((await json('/api/ai-agent')).status, 200);
  respond({ status: 401, body: { error: { message: 'bad key' } } });
  const bad = await json('/api/ai-agent/api-key', { method: 'PUT', body: JSON.stringify({ apiKey: 'sk-proj-wrong-000000000000' }) });
  assert.equal(bad.status, 400); assert.match(bad.body.error, /OpenAI/);
  assert.equal((await agentRow()).api_key_encrypted, null, 'nothing stored');

  respond({ object: 'response.input_tokens', input_tokens: 3 });
  const saved = await json('/api/ai-agent/api-key', { method: 'PUT', body: JSON.stringify({ apiKey: KEY }) });
  assert.equal(saved.status, 200);
  assert.equal(openaiCalls.at(-1).path, '/responses/input_tokens'); assert.equal(openaiCalls.at(-1).body.model, 'gpt-6-luna');
  assert.doesNotMatch(JSON.stringify(saved.body), /OPENAI-9876/, 'key never returned');
  assert.doesNotMatch((await agentRow()).api_key_encrypted, /OPENAI-9876/, 'encrypted at rest');
  assert.equal((await agentRow()).model, 'gpt-6-luna', 'reply model reset to the provider default');

  const view = (await json('/api/ai-agent')).body;
  assert.equal(view.key_provider, 'openai');
  assert.deepEqual(view.models, ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol']);
  assert.equal((await json('/api/ai-agent', { method: 'PUT', body: JSON.stringify({ model: 'claude-haiku-4-5' }) })).status, 400, 'a Claude model cannot be chosen for an OpenAI key');
  assert.equal((await json('/api/ai-agent', { method: 'PUT', body: JSON.stringify({ model: 'gpt-6.1-terra' }) })).status, 200);
  await pool.query("update ai_agents set model = 'gpt-6-luna' where client_id = $1", [clientId]);
});

test('AC2: with an OpenAI key an assistant reply goes through /responses on gpt-6-luna and ai_replies records that model and its cost', async () => {
  respond({ object: 'response.input_tokens', input_tokens: 20 });
  assert.equal((await post('/api/ai-agent/consent', { granted: true })).status, 200);
  assert.equal((await post('/api/ai-agent/knowledge', { kind: 'qa', question: 'What are the fees?', answer: 'The course fee is Rs 12,000.' })).status, 201);
  assert.equal((await agentRow()).knowledge_tokens, 20, 'knowledge counted by OpenAI');
  await pool.query("update ai_agents set is_enabled = true, mode = 'live', schedule_mode = 'always', business_name = 'Acme' where client_id = $1", [clientId]);

  const contact = (await pool.query('insert into contacts (client_id, name, phone) values ($1, $2, $3) returning id', [clientId, `${SUITE}contact`, `91${PHONE}`])).rows[0];
  const at = new Date(Date.now() - 60000);
  const chat = (await pool.query('insert into chats (client_id, name, contact_id, last_inbound_at) values ($1, $2, $3, $4) returning *', [clientId, `${SUITE}chat`, contact.id, at])).rows[0];
  const msg = (await pool.query("insert into messages (client_id, chat_id, direction, body, sent_at) values ($1, $2, 'in', 'What are the fees?', $3) returning id", [clientId, chat.id, at])).rows[0];
  messagingService.sendChatMessage = async (db, cId, c, m) => {
    sends.push(m.body);
    return (await db.query("insert into messages (client_id, chat_id, direction, body, status, sent_at) values ($1, $2, 'out', $3, 'sent', now()) returning *", [cId, c.id, m.body])).rows[0];
  };

  openaiCalls = [];
  respond(textOut('The course fee is Rs 12,000.'));
  const out = await agentService.handleJob({ id: 'job', client_id: clientId, conversation_id: chat.id, inbound_message_id: msg.id, created_at: new Date() });
  assert.equal(out.outcome, 'sent');
  assert.deepEqual(sends, ['The course fee is Rs 12,000.']);
  assert.equal(openaiCalls.length, 1); assert.equal(openaiCalls[0].body.model, 'gpt-6-luna');
  assert.equal(typeof openaiCalls[0].body.instructions, 'string', 'system blocks joined into one string');
  assert.match(openaiCalls[0].body.instructions, /NEEDS_HUMAN[\s\S]*Rs 12,000/, 'rules and knowledge in the instructions');
  assert.doesNotMatch(JSON.stringify(openaiCalls[0].body), new RegExp(PHONE), 'no phone number sent to the model');
  const r = (await pool.query('select model, cost_paise, tokens_in, tokens_out from ai_replies where conversation_id = $1', [chat.id])).rows[0];
  assert.equal(r.model, 'gpt-6-luna'); assert.equal(r.cost_paise, model.costPaise('gpt-6-luna', 900, 40));

  // A failed OpenAI call is recorded under the model the key uses, not a Claude id.
  const msg2 = (await pool.query("insert into messages (client_id, chat_id, direction, body, sent_at) values ($1, $2, 'in', 'timings?', now()) returning id", [clientId, chat.id])).rows[0];
  await pool.query('update chats set ai_handover_reason = null, ai_cooldown_until = null where id = $1', [chat.id]);
  respond({ status: 401, body: { error: { message: 'revoked' } } });
  const failed = await agentService.handleJob({ id: 'job2', client_id: clientId, conversation_id: chat.id, inbound_message_id: msg2.id, created_at: new Date() });
  assert.equal(failed.outcome, 'model_error'); assert.equal(failed.reason, 'invalid_api_key');
  const e = (await pool.query("select model from ai_replies where conversation_id = $1 and outcome = 'model_error'", [chat.id])).rows[0];
  assert.equal(e.model, 'gpt-6-luna');
});

test('AC3: Describe a flow and Change with AI draft through OpenAI on gpt-6.2-sol and record it in ai_builder_calls', async () => {
  const draft = (extra = []) => ({
    name: 'Welcome', entry: 'n1', trigger_keyword: null, not_supported: [],
    nodes: [{ key: 'n1', type: 'send_text', config: { body: 'Hello and welcome!' } }, ...extra.map((x) => x.node)],
    edges: extra.map((x) => x.edge),
  });
  respond(textOut(JSON.stringify(draft()), { input_tokens: 4000, output_tokens: 600 }));
  const made = await post('/api/automation-flows/generate', { description: 'Say hello and welcome to anyone who writes in.' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(openaiCalls[0].body.model, 'gpt-6.2-sol');
  assert.equal(openaiCalls[0].body.text.format.type, 'json_schema');

  respond(textOut(JSON.stringify(draft([{ node: { key: 'n2', type: 'action', config: { action: 'human_handoff' } }, edge: { from: 'n1', to: 'n2', condition_type: 'always', condition_value: null } }])), { input_tokens: 4000, output_tokens: 700 }));
  const changed = await post(`/api/automation-flows/${made.body.flowId}/ai-change`, { description: 'After the greeting, hand the chat to a person.' });
  assert.equal(changed.status, 201, JSON.stringify(changed.body));
  assert.equal(openaiCalls[1].body.model, 'gpt-6.2-sol');

  const rows = (await pool.query("select model, outcome, cost_paise from ai_builder_calls where client_id = $1 and feature = 'flow' order by created_at", [clientId])).rows;
  assert.deepEqual(rows.map((x) => [x.model, x.outcome]), [['gpt-6.2-sol', 'ok'], ['gpt-6.2-sol', 'ok']]);
  assert.equal(rows[0].cost_paise, model.costPaise('gpt-6.2-sol', 4000, 600));
});

test('AC4: the setup assistant tool loop works on OpenAI: tool call answered, result sent back with the same call id, final text shown', async () => {
  const sid = (await post('/api/setup-agent/sessions')).body.id;
  assert.ok(sid);
  respond(callOut('get_account', {}, 'call_A'), textOut('Your account has no tags yet.', { input_tokens: 3500, output_tokens: 50 }));
  const res = await post(`/api/setup-agent/sessions/${sid}/messages`, { message: 'What should I set up first?' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.reply, 'Your account has no tags yet.');
  assert.equal(openaiCalls.length, 2);
  assert.equal(openaiCalls[0].body.model, 'gpt-6.2-sol');
  assert.ok(openaiCalls[0].body.tools.some((t) => t.type === 'function' && t.name === 'get_account' && t.parameters), 'tools sent as functions');
  const second = openaiCalls[1].body.input;
  const call = second.find((i) => i.type === 'function_call');
  const output = second.find((i) => i.type === 'function_call_output');
  assert.equal(call.call_id, 'call_A'); assert.equal(output.call_id, 'call_A');
  assert.ok(output.output.length > 0, 'the tool result goes back');
  const row = (await pool.query("select model from ai_builder_calls where client_id = $1 and feature = 'setup'", [clientId])).rows[0];
  assert.equal(row.model, 'gpt-6.2-sol');
});
