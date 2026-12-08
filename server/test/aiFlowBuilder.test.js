// AI flow builder (build-docs/features/agentic-flow-builder.md). Test names
// start with the acceptance criterion (AC) they cover.
//
// Real Postgres (TEST_DATABASE_URL), disposable __test_suite__ clients deleted
// in after(). Nothing reaches Anthropic or Meta: model.callStructured is
// stubbed on its module object, and messagingService.sendChatMessage throws if
// anything tries to send.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const authTokensRepo = require('../src/repositories/authTokensRepo');
const messagingService = require('../src/services/messagingService');
const model = require('../src/services/aiAgent/model');
const aiFlowBuilder = require('../src/services/aiFlowBuilder');

const SUITE = '__test_suite__aiflow_';
const PASSWORD = 'test-suite-password-12345';
const stamp = Date.now();
let server, base, token, clientId, otherToken, otherClientId;
let attributeId, otherAttributeId, tagId;
const teamMemberIds = [];

const api = (path, opts = {}, t = token) => fetch(`${base}${path}`, {
  ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}`, ...(opts.headers || {}) },
});
const json = async (path, opts, t) => { const r = await api(path, opts, t); return { status: r.status, body: await r.json().catch(() => null) }; };
const generate = (description = 'When someone says ADMISSION ask their name then send the fees template.', t) =>
  json('/api/automation-flows/generate', { method: 'POST', body: JSON.stringify({ description }) }, t);

async function register(email, name) {
  await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessName: name, email, password: PASSWORD }) });
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  return { token: login.token, id: rows[0].id };
}

async function teamMemberToken(role) {
  const created = await json('/api/team-members', { method: 'POST', body: JSON.stringify({ name: `${SUITE}${role}`, email: `${SUITE}${role}-${Date.now()}@wasi.local`, role }) });
  teamMemberIds.push(created.body.id);
  const invite = await authTokensRepo.create('team_member', created.body.id, 'team_invite', 60);
  const res = await fetch(`${base}/api/auth/team/accept-invite`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invite, password: PASSWORD }) });
  return (await res.json()).token;
}

// A valid draft using this client's real ids.
function goodDraft(over = {}) {
  return {
    name: 'Admissions',
    entry: 'n1',
    trigger_keyword: 'ADMISSION',
    not_supported: [],
    nodes: [
      { key: 'n1', type: 'capture_reply', config: { body: 'What is your name?', attribute_id: attributeId, timeout_minutes: 120 } },
      { key: 'n2', type: 'send_template', config: { template_name: `${SUITE}fees`, template_params: [{ param: 'name', source: 'contact_name', value: '' }, { param: 'course', source: 'static', value: 'Class 10' }] } },
      { key: 'n3', type: 'send_interactive_buttons', config: { body: 'Anything else?', buttons: [{ id: 'btn_1', title: 'Talk to us' }, { id: 'btn_2', title: 'No thanks' }] } },
      { key: 'n4', type: 'action', config: { action: 'assign_tag', tag_id: tagId } },
      { key: 'n5', type: 'action', config: { action: 'human_handoff' } },
      { key: 'n6', type: 'end', config: {} },
    ],
    edges: [
      { from: 'n1', to: 'n2', condition_type: 'always', condition_value: null },
      { from: 'n1', to: 'n5', condition_type: 'timeout', condition_value: null },
      { from: 'n2', to: 'n3', condition_type: 'always', condition_value: null },
      { from: 'n3', to: 'n4', condition_type: 'button_id', condition_value: 'btn_1' },
      { from: 'n3', to: 'n6', condition_type: 'button_id', condition_value: 'btn_2' },
      { from: 'n4', to: 'n5', condition_type: 'always', condition_value: null },
    ],
    ...over,
  };
}

const original = { callStructured: model.callStructured, send: messagingService.sendChatMessage };
let calls;
// Each queued answer is a draft object, null (refusal), an Error (thrown), or
// a function of the call's args returning one of those.
function stubModel(...answers) {
  model.callStructured = async (args) => {
    calls.push(JSON.parse(JSON.stringify(args)));
    const queued = answers.length > 1 ? answers.shift() : answers[0];
    const a = typeof queued === 'function' ? queued(args) : queued;
    if (a instanceof Error) throw a;
    if (a === null) return { json: null, text: '', stopReason: 'refusal', tokensIn: 100, tokensOut: 0, costPaise: 1 };
    return { json: a, text: JSON.stringify(a), stopReason: 'end_turn', tokensIn: 4000, tokensOut: 2000, costPaise: 246 };
  };
}
const flowCount = async (id = clientId) => (await pool.query('select count(*)::int as n from automation_flows where client_id = $1', [id])).rows[0].n;
const callRows = async () => (await pool.query('select outcome, cost_paise, tokens_in from ai_builder_calls where client_id = $1 order by created_at', [clientId])).rows;

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  ({ token, id: clientId } = await register(`test-suite-aiflow-${stamp}@wasi.local`, `${SUITE}client`));
  ({ token: otherToken, id: otherClientId } = await register(`test-suite-aiflow-other-${stamp}@wasi.local`, `${SUITE}other`));
  await pool.query(
    "insert into message_templates (client_id, name, language, category, status, body) values ($1, $2, 'en', 'UTILITY', 'approved', 'Hi {{name}}, the fees for {{course}} are Rs 12,000.'), ($1, $3, 'en', 'MARKETING', 'pending', 'Pending one')",
    [clientId, `${SUITE}fees`, `${SUITE}pending`]
  );
  attributeId = (await pool.query("insert into contact_attributes (client_id, name, type) values ($1, 'Full name', 'text') returning id", [clientId])).rows[0].id;
  otherAttributeId = (await pool.query("insert into contact_attributes (client_id, name, type) values ($1, 'Secret', 'text') returning id", [otherClientId])).rows[0].id;
  tagId = (await pool.query("insert into tags (client_id, name) values ($1, 'Admission lead') returning id", [clientId])).rows[0].id;
  await pool.query("insert into contacts (client_id, name, phone) values ($1, 'Private Person', '919876500001')", [clientId]);
});

beforeEach(async () => {
  calls = [];
  model.callStructured = original.callStructured;
  messagingService.sendChatMessage = async () => { throw new Error('the AI flow builder must never send'); };
  process.env.AI_BUILDER_CLIENT_IDS = clientId;
  process.env.ANTHROPIC_API_KEY = 'test-platform-key';
  delete process.env.AI_FLOW_BUILDER_MONTHLY_CAP;
  await pool.query('delete from ai_builder_calls where client_id = $1', [clientId]);
});

after(async () => {
  model.callStructured = original.callStructured;
  messagingService.sendChatMessage = original.send;
  await new Promise((r) => server.close(r));
  await pool.query('delete from auth_tokens where subject_id = any($1::uuid[])', [teamMemberIds]).catch(() => {});
  await pool.query('delete from clients where id = any($1::uuid[])', [[clientId, otherClientId]]);
  await pool.end();
});

test('AC1 a valid description becomes a draft flow the editor can open', async () => {
  stubModel(goodDraft());
  const res = await generate();
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.name, 'Admissions');
  const graph = await json(`/api/automation-flows/${res.body.flowId}`);
  assert.equal(graph.status, 200);
  assert.equal(graph.body.status, 'draft');
  assert.equal(graph.body.nodes.length, 6);
  assert.equal(graph.body.edges.length, 6);
  const byType = (t) => graph.body.nodes.filter((n) => n.type === t);
  assert.equal(graph.body.entry_node_id, byType('capture_reply')[0].id);
  assert.deepEqual(byType('send_template')[0].config, {
    templateName: `${SUITE}fees`,
    paramMappings: { name: { source: 'contact_field', field: 'name' }, course: { source: 'static', value: 'Class 10' } },
  });
  assert.deepEqual(byType('capture_reply')[0].config, { body: 'What is your name?', attribute_id: attributeId, timeout_minutes: 120 });
  assert.ok(graph.body.nodes.every((n) => n.position && Number.isFinite(n.position.x)));
  assert.deepEqual(graph.body.issues, [], 'a checked draft passes the editor validation');
  assert.deepEqual(res.body.issues, []);
});

test('AC1 the model is called with Sonnet 5.5 and the schema, and only names/ids of business data', async () => {
  stubModel(goodDraft());
  await generate();
  const [c] = calls;
  assert.equal(c.model, 'claude-sonnet-5-5');
  assert.equal(c.apiKey, 'test-platform-key');
  assert.deepEqual(c.schema, aiFlowBuilder.SCHEMA);
  assert.match(c.system, new RegExp(`${SUITE}fees`));
  assert.doesNotMatch(c.system, new RegExp(`${SUITE}pending`), 'only approved templates are offered');
  assert.doesNotMatch(JSON.stringify(c), /919876500001|Private Person/, 'no contact data reaches the model');
  assert.doesNotMatch(c.system, new RegExp(otherAttributeId), 'no other client data');
  assert.match(c.messages[0].content, /<request>\nWhen someone says ADMISSION/);
});

test('AC2 nothing is activated, sent, or rule-created', async () => {
  stubModel(goodDraft());
  const rulesBefore = (await pool.query('select count(*)::int as n from automation_rules where client_id = $1', [clientId])).rows[0].n;
  const res = await generate();
  assert.equal(res.status, 201);
  const flow = (await pool.query('select status from automation_flows where id = $1', [res.body.flowId])).rows[0];
  assert.equal(flow.status, 'draft');
  const rulesAfter = (await pool.query('select count(*)::int as n from automation_rules where client_id = $1', [clientId])).rows[0].n;
  assert.equal(rulesAfter, rulesBefore);
  assert.equal(res.body.triggerKeyword, 'admission', 'keyword is only suggested');
});

test('AC3/AC4 an unknown template is repaired once; still wrong -> 422, nothing saved', async () => {
  const bad = goodDraft();
  bad.nodes[1].config.template_name = 'made_up_template';
  stubModel(bad, bad);
  const before = await flowCount();
  const res = await generate();
  assert.equal(res.status, 422);
  assert.ok(res.body.details.some((d) => /made_up_template/.test(d)));
  assert.equal(calls.length, 2, 'exactly one repair attempt');
  assert.match(calls[1].messages[2].content, /made_up_template/, 'the repair call is told what was wrong');
  assert.equal(calls[1].messages[1].role, 'assistant');
  assert.equal(await flowCount(), before, 'zero rows written');
  const rows = await callRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].outcome, 'invalid');
  assert.equal(rows[0].tokens_in, 8000, 'both calls are costed');
});

test('AC3 a repair that fixes the draft is saved', async () => {
  const bad = goodDraft();
  bad.nodes[1].config.template_name = 'made_up_template';
  stubModel(bad, goodDraft());
  const res = await generate();
  assert.equal(res.status, 201);
  assert.equal(calls.length, 2);
  assert.equal((await callRows())[0].outcome, 'ok');
});

test('AC3/AC6 another client\'s attribute id is never saved (tenant isolation)', async () => {
  const bad = goodDraft();
  bad.nodes[0].config.attribute_id = otherAttributeId;
  stubModel(bad);
  const before = await flowCount();
  const res = await generate();
  assert.equal(res.status, 422);
  assert.equal(await flowCount(), before);
});

test('AC4 a refusal is not repaired and saves nothing', async () => {
  stubModel(null);
  const res = await generate();
  assert.equal(res.status, 422);
  assert.equal(calls.length, 1);
  assert.match(res.body.details[0], /declined/);
});

test('AC5 unsupported asks are listed back; a keyword already in use is flagged', async () => {
  await pool.query("insert into automation_rules (client_id, title, trigger, action) values ($1, 'Existing', 'admission', 'hi')", [clientId]);
  stubModel(goodDraft({ not_supported: ['Taking the fee payment is not possible in a flow.'] }));
  const res = await generate();
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.notSupported, ['Taking the fee payment is not possible in a flow.']);
  assert.equal(res.body.keywordInUse, true);
  await pool.query("delete from automation_rules where client_id = $1 and title = 'Existing'", [clientId]);
});

test('AC6 Agents get 403; accounts off the allowlist get feature_not_enabled', async () => {
  stubModel(goodDraft());
  const agent = await teamMemberToken('Agent');
  assert.equal((await generate(undefined, agent)).status, 403);
  const other = await generate(undefined, otherToken);
  assert.equal(other.status, 403);
  assert.equal(other.body.code, 'feature_not_enabled');
  assert.deepEqual((await json('/api/automation-flows/ai-builder', {}, otherToken)).body, { enabled: false });
  assert.equal(calls.length, 0);
});

test('AC6 Managers may use it', async () => {
  stubModel(goodDraft());
  const manager = await teamMemberToken('Manager');
  const res = await generate(undefined, manager);
  assert.equal(res.status, 201);
  const row = (await pool.query('select actor_type, actor_id from ai_builder_calls where client_id = $1', [clientId])).rows[0];
  assert.equal(row.actor_type, 'team_member');
  assert.ok(row.actor_id);
});

test('AC7 the monthly cap returns 429; a model error is not counted', async () => {
  process.env.AI_FLOW_BUILDER_MONTHLY_CAP = '1';
  stubModel(new Error('boom'));
  const failed = await generate();
  assert.equal(failed.status, 503);
  assert.equal((await callRows()).length, 0, 'model error not counted');

  stubModel(goodDraft());
  assert.equal((await generate()).status, 201);
  const status = await json('/api/automation-flows/ai-builder');
  assert.deepEqual(status.body, { enabled: true, used: 1, cap: 1 });
  const capped = await generate();
  assert.equal(capped.status, 429);
  assert.equal(capped.body.code, 'monthly_cap_reached');
  assert.equal(calls.length, 2, 'no model call once capped');
});

test('no key at all -> 503 no_ai_key, no model call', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  stubModel(goodDraft());
  const res = await generate();
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'no_ai_key');
  assert.equal(calls.length, 0);
});

test('a too-short description is a 400 before anything else', async () => {
  stubModel(goodDraft());
  assert.equal((await generate('hi')).status, 400);
  assert.equal(calls.length, 0);
});

test('checkDraft rejects broken graphs', () => {
  const ctx = { templates: [{ name: 'fees', params: ['name'] }], attributes: [{ id: 'a1' }], tags: [], forms: [] };
  const base = { name: 'X', entry: 'n1', edges: [] };
  const errs = (draft) => aiFlowBuilder.checkDraft({ ...base, ...draft }, ctx).join(' | ');
  assert.match(errs({ nodes: [{ key: 'n1', type: 'send_interactive_buttons', config: { body: 'b', buttons: [{ id: 'btn_1', title: 'A' }] } }, { key: 'n2', type: 'end', config: {} }],
    edges: [{ from: 'n1', to: 'n2', condition_type: 'button_id', condition_value: 'btn_9' }] }), /btn_9/);
  assert.match(errs({ nodes: [{ key: 'n1', type: 'capture_reply', config: { body: 'q', attribute_id: 'a1' } }, { key: 'n2', type: 'end', config: {} }],
    edges: [{ from: 'n1', to: 'n2', condition_type: 'timeout', condition_value: null }] }), /no timeout_minutes/);
  assert.match(errs({ nodes: [{ key: 'n1', type: 'send_text', config: { body: 'hi' } }, { key: 'n2', type: 'end', config: {} }],
    edges: [{ from: 'n1', to: 'n2', condition_type: 'keyword', condition_value: 'x' }] }), /cannot start from a send_text/);
  assert.match(errs({ nodes: [{ key: 'n1', type: 'send_template', config: { template_name: 'fees', template_params: [] } }] }), /param "name" has no value/);
  assert.match(errs({ nodes: [{ key: 'n1', type: 'send_text', config: { body: 'a' } }, { key: 'n2', type: 'end', config: {} }, { key: 'n3', type: 'end', config: {} }],
    edges: [{ from: 'n1', to: 'n2', condition_type: 'always', condition_value: null }, { from: 'n1', to: 'n3', condition_type: 'always', condition_value: null }] }), /more than one "always"/);
  assert.match(errs({ nodes: [{ key: 'n1', type: 'send_interactive_buttons', config: { body: 'b', buttons: [{ id: 'btn_1', title: 'This title is far too long' }] } }] }), /1 to 20 characters/);
  assert.match(errs({ entry: 'zz', nodes: [{ key: 'n1', type: 'end', config: {} }] }), /first step "zz"/);
  assert.match(errs({ nodes: [{ key: 'n1', type: 'delay', config: { duration_minutes: 0 } }] }), /duration_minutes/);
  assert.equal(errs({ nodes: [{ key: 'n1', type: 'send_text', config: { body: 'hello' } }] }), '');
});

// --- Step 4: change a flow with AI --------------------------------------
const change = (flowId, description = 'Add a Location button that sends our address.', t) =>
  json(`/api/automation-flows/${flowId}/ai-change`, { method: 'POST', body: JSON.stringify({ description }) }, t);
const currentFlowIn = (args) => JSON.parse(args.messages[0].content.match(/<flow>\n([\s\S]*?)\n<\/flow>/)[1]);
const snapshot = async (flowId) => JSON.stringify({
  flow: (await pool.query('select * from automation_flows where id = $1', [flowId])).rows,
  nodes: (await pool.query('select * from flow_nodes where flow_id = $1 order by id', [flowId])).rows,
  edges: (await pool.query('select * from flow_edges where flow_id = $1 order by id', [flowId])).rows,
});

// An active flow built from goodDraft, with a field the AI schema does not
// carry (templateLanguage), a hand-placed step and a rule that starts it.
async function activeFlowWithRule() {
  stubModel(goodDraft());
  const flowId = (await generate()).body.flowId;
  await pool.query("update flow_nodes set config = config || '{\"templateLanguage\":\"en\"}' where flow_id = $1 and type = 'send_template'", [flowId]);
  await pool.query("update flow_nodes set position = '{\"x\":7,\"y\":9}' where flow_id = $1 and type = 'capture_reply'", [flowId]);
  await pool.query("update automation_flows set status = 'active' where id = $1", [flowId]);
  const ruleId = (await pool.query("insert into automation_rules (client_id, title, trigger, flow_id) values ($1, 'Admissions', 'admission', $2) returning id", [clientId, flowId])).rows[0].id;
  await pool.query('delete from ai_builder_calls where client_id = $1', [clientId]);
  calls = [];
  return { flowId, ruleId };
}

// The model's answer: the current flow plus a third button and its reply.
const addLocationButton = (args) => {
  const f = currentFlowIn(args);
  const buttons = f.nodes.find((n) => n.type === 'send_interactive_buttons');
  buttons.config.buttons.push({ id: 'btn_3', title: 'Location' });
  f.nodes.push({ key: 'n7', type: 'send_text', config: { body: 'We are at 12 Main Road, Madurai.' } });
  f.edges.push({ from: buttons.key, to: 'n7', condition_type: 'button_id', condition_value: 'btn_3' });
  return { ...f, trigger_keyword: null, not_supported: [] };
};

test('Step4 AC1/AC2/AC3/AC6 a change is saved as a new draft copy; the original flow and its rule are untouched', async () => {
  const { flowId, ruleId } = await activeFlowWithRule();
  const before = await snapshot(flowId);
  const rulesBefore = (await pool.query('select count(*)::int as n from automation_rules where client_id = $1', [clientId])).rows[0].n;
  stubModel(addLocationButton);

  const res = await change(flowId);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.notEqual(res.body.flowId, flowId);
  assert.equal(res.body.name, 'Admissions (AI edit)');
  assert.equal(res.body.originalFlowId, flowId);
  assert.equal(await snapshot(flowId), before, 'the original flow, nodes and edges are byte-identical');
  assert.equal((await pool.query('select count(*)::int as n from automation_rules where client_id = $1', [clientId])).rows[0].n, rulesBefore);
  assert.deepEqual(res.body.rulesUsingOriginal.map((r) => r.id), [ruleId]);

  // AC2: the changes are worked out by the server.
  const buttonsKey = currentFlowIn(calls[0]).nodes.find((n) => n.type === 'send_interactive_buttons').key;
  assert.deepEqual(res.body.changes, [
    'Added step n7 (send_text: "We are at 12 Main Road, Madurai.")',
    `Changed step ${buttonsKey} (send_interactive_buttons: "Anything else?")`,
    '1 branch added or removed',
  ]);
  assert.deepEqual(res.body.issues, []);

  // AC3: untouched steps keep their stored config (incl. templateLanguage) and position.
  const copy = await json(`/api/automation-flows/${res.body.flowId}`);
  assert.equal(copy.body.status, 'draft');
  assert.equal(copy.body.nodes.length, 7);
  assert.equal(copy.body.edges.length, 7);
  assert.equal(copy.body.nodes.find((n) => n.type === 'send_template').config.templateLanguage, 'en');
  assert.deepEqual(copy.body.nodes.find((n) => n.type === 'capture_reply').position, { x: 7, y: 9 });
  assert.equal(copy.body.entry_node_id, copy.body.nodes.find((n) => n.type === 'capture_reply').id);

  // The model saw the current flow, ids only, no contact data.
  assert.equal(calls.length, 1);
  assert.match(calls[0].system, /changing an existing flow/);
  assert.match(calls[0].messages[0].content, /<request>\nAdd a Location button/);
  assert.doesNotMatch(JSON.stringify(calls[0]), /919876500001|Private Person/);
  assert.deepEqual(await callRows(), [{ outcome: 'ok', cost_paise: 246, tokens_in: 4000 }]);
  assert.equal(res.body.usage.used, 1);
});

test('Step4 AC4 no change -> 422 and counted; a draft still failing checks -> 422 after one repair; nothing saved', async () => {
  const { flowId } = await activeFlowWithRule();
  const before = await snapshot(flowId);
  const flowsBefore = await flowCount();

  stubModel((args) => ({ ...currentFlowIn(args), trigger_keyword: null, not_supported: ['Flows cannot take payments.'] }));
  const same = await change(flowId, 'Take a payment for the fees.');
  assert.equal(same.status, 422);
  assert.deepEqual(same.body.details, ['The AI made no changes to the flow.', 'Flows cannot take payments.']);

  const broken = (args) => {
    const f = addLocationButton(args);
    f.nodes.find((n) => n.type === 'send_template').config.template_name = 'no_such_template';
    return f;
  };
  stubModel(broken, broken);
  calls = [];
  const bad = await change(flowId);
  assert.equal(bad.status, 422);
  assert.equal(calls.length, 2, 'one repair call');
  assert.match(bad.body.details.join(' '), /no_such_template/);

  assert.equal(await flowCount(), flowsBefore);
  assert.equal(await snapshot(flowId), before);
  assert.deepEqual((await callRows()).map((r) => r.outcome), ['invalid', 'invalid']);
});

test('Step4 AC5 another client\'s flow, or an unknown id: 404, no model call, nothing counted', async () => {
  const { flowId } = await activeFlowWithRule();
  stubModel(addLocationButton);
  process.env.AI_BUILDER_CLIENT_IDS = `${clientId},${otherClientId}`;
  assert.equal((await change(flowId, undefined, otherToken)).status, 404);
  assert.equal((await change('00000000-0000-0000-0000-000000000000')).status, 404);
  assert.equal(calls.length, 0);
  assert.deepEqual(await callRows(), []);
  assert.equal((await pool.query('select count(*)::int as n from ai_builder_calls where client_id = $1', [otherClientId])).rows[0].n, 0);
});

test('Step4 AC4 gates: Agents 403, allowlist off 403, cap 429, model error 503 and not counted', async () => {
  const { flowId } = await activeFlowWithRule();
  stubModel(addLocationButton);
  const agent = await teamMemberToken('Agent');
  assert.equal((await change(flowId, undefined, agent)).status, 403);

  process.env.AI_BUILDER_CLIENT_IDS = '';
  const off = await change(flowId);
  assert.equal(off.status, 403);
  assert.equal(off.body.code, 'feature_not_enabled');
  process.env.AI_BUILDER_CLIENT_IDS = clientId;

  stubModel(new Error('overloaded'));
  assert.equal((await change(flowId)).status, 503);
  assert.deepEqual(await callRows(), []);

  process.env.AI_FLOW_BUILDER_MONTHLY_CAP = '1';
  stubModel(addLocationButton);
  calls = [];
  assert.equal((await change(flowId)).status, 201);
  const capped = await change(flowId);
  assert.equal(capped.status, 429);
  assert.equal(capped.body.code, 'monthly_cap_reached');
  assert.equal(calls.length, 1, 'no model call past the cap');
});

test('Step4 fromNodeConfig is the inverse of toNodeConfig for every step type', () => {
  for (const n of goodDraft().nodes) {
    assert.deepEqual(aiFlowBuilder.fromNodeConfig({ type: n.type, config: aiFlowBuilder.toNodeConfig(n) }), n.config, n.type);
  }
  const extra = [
    { key: 'a', type: 'send_text', config: { body: 'Hi' } },
    { key: 'b', type: 'delay', config: { duration_minutes: 30 } },
    { key: 'c', type: 'action', config: { action: 'set_opt_in', opt_in_event: 'opted_out' } },
    { key: 'd', type: 'send_form', config: { form_id: 'f', body: 'Fill this', cta: 'Open', timeout_minutes: 10 } },
    { key: 'e', type: 'send_template', config: { template_name: 't', template_params: [{ param: 'p', source: 'contact_phone', value: '' }, { param: 'q', source: 'attribute', value: 'attr' }] } },
  ];
  for (const n of extra) {
    assert.deepEqual(aiFlowBuilder.fromNodeConfig({ type: n.type, config: aiFlowBuilder.toNodeConfig(n) }), n.config, n.type);
  }
});
