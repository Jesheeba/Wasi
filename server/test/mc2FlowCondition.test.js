// MC-2 condition step (build-docs/features/mc-2-flow-condition.md). DB-free:
// the evaluator is pure; the engine and validator run on stubbed repos.
const test = require('node:test');
const assert = require('node:assert/strict');
// No DB here: the run-still-going check before each step (automation-fix-plan.md A1) answers yes.
require('../src/repositories/contactFlowStateRepo').isRunning = async () => true;
// fix plan A4: steps read the contact's field values; this fake db has none.
require('../src/repositories/contactAttributeValuesRepo').listForContact = async () => [];
const { evaluateCondition, checkConditionConfig } = require('../src/utils/flowCondition');
const flowEngine = require('../src/services/flowEngine');
const { validateFlow } = require('../src/services/flowValidation');
const aiFlowBuilder = require('../src/services/aiFlowBuilder');
const flowNodesRepo = require('../src/repositories/flowNodesRepo');
const flowEdgesRepo = require('../src/repositories/flowEdgesRepo');
const flowEventsRepo = require('../src/repositories/flowEventsRepo');
const contactsRepo = require('../src/repositories/contactsRepo');
const contactTagsRepo = require('../src/repositories/contactTagsRepo');
const contactAttributesRepo = require('../src/repositories/contactAttributesRepo');
const contactAttributeValuesRepo = require('../src/repositories/contactAttributeValuesRepo');
const tagsRepo = require('../src/repositories/tagsRepo');
const messagingService = require('../src/services/messagingService');

const TAG = 'tag-vip';
const CITY = { id: 'attr-city', name: 'city', type: 'text' };
const AGE = { id: 'attr-age', name: 'age', type: 'number' };
const JOINED = { id: 'attr-joined', name: 'joined', type: 'date' };
const attributes = new Map([[CITY.id, CITY], [AGE.id, AGE], [JOINED.id, JOINED]]);
const facts = (over = {}) => ({
  tagIds: new Set([TAG]),
  fields: new Map([[CITY.id, 'Chennai'], [AGE.id, '30'], [JOINED.id, '2026-03-01']]),
  attributes,
  optIn: 'opted_in',
  ...over,
});
const one = (rule, f = facts(), now) => evaluateCondition({ match: 'all', rules: [rule] }, f, now).result;

// --- AC1: every subject and operator branches correctly ---
test('AC1 tag has / has_not', () => {
  assert.equal(one({ subject: 'tag', op: 'has', ref: TAG }), true);
  assert.equal(one({ subject: 'tag', op: 'has', ref: 'other' }), false);
  assert.equal(one({ subject: 'tag', op: 'has_not', ref: TAG }), false);
  assert.equal(one({ subject: 'tag', op: 'has_not', ref: 'other' }), true);
});

test('AC1 text field: is / is_not / contains are case- and space-insensitive', () => {
  assert.equal(one({ subject: 'field', op: 'is', ref: CITY.id, value: ' chennai ' }), true);
  assert.equal(one({ subject: 'field', op: 'is_not', ref: CITY.id, value: 'Madurai' }), true);
  assert.equal(one({ subject: 'field', op: 'contains', ref: CITY.id, value: 'NNA' }), true);
  assert.equal(one({ subject: 'field', op: 'contains', ref: CITY.id, value: 'xyz' }), false);
});

test('AC1 number field compares as numbers, not text', () => {
  assert.equal(one({ subject: 'field', op: 'gt', ref: AGE.id, value: '9' }), true); // "30" > "9" is false as text
  assert.equal(one({ subject: 'field', op: 'lt', ref: AGE.id, value: '100' }), true);
  assert.equal(one({ subject: 'field', op: 'is', ref: AGE.id, value: '30.0' }), true);
});

test('AC1 date field gt / lt', () => {
  assert.equal(one({ subject: 'field', op: 'gt', ref: JOINED.id, value: '2026-01-15' }), true);
  assert.equal(one({ subject: 'field', op: 'lt', ref: JOINED.id, value: '2026-01-15' }), false);
});

test('AC1 is_set / is_empty, and comparisons on an unset field are false', () => {
  const f = facts({ fields: new Map() });
  assert.equal(one({ subject: 'field', op: 'is_empty', ref: CITY.id }, f), true);
  assert.equal(one({ subject: 'field', op: 'is_set', ref: CITY.id }, f), false);
  assert.equal(one({ subject: 'field', op: 'is_not', ref: CITY.id, value: 'x' }, f), false);
  assert.equal(one({ subject: 'field', op: 'is_set', ref: CITY.id }), true);
});

test('AC1 opt-in status is / is_not; a missing status counts as unknown', () => {
  assert.equal(one({ subject: 'opt_in', op: 'is', value: 'opted_in' }), true);
  assert.equal(one({ subject: 'opt_in', op: 'is_not', value: 'opted_out' }), true);
  assert.equal(one({ subject: 'opt_in', op: 'is', value: 'unknown' }, facts({ optIn: null })), true);
});

test('AC1 time inside / outside is read in India time', () => {
  const rule = { subject: 'time', op: 'inside', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' };
  const monday10amIST = new Date('2026-12-14T04:30:00Z'); // Mon 10:00 IST
  const monday8pmIST = new Date('2026-12-14T14:30:00Z'); // Mon 20:00 IST
  const sunday10amIST = new Date('2026-12-13T04:30:00Z');
  assert.equal(one(rule, facts(), monday10amIST), true);
  assert.equal(one(rule, facts(), monday8pmIST), false);
  assert.equal(one(rule, facts(), sunday10amIST), false);
  assert.equal(one({ ...rule, op: 'outside' }, facts(), monday8pmIST), true);
});

test('AC1 match all vs any', () => {
  const rules = [{ subject: 'tag', op: 'has', ref: TAG }, { subject: 'opt_in', op: 'is', value: 'opted_out' }];
  assert.equal(evaluateCondition({ match: 'all', rules }, facts()).result, false);
  assert.equal(evaluateCondition({ match: 'any', rules }, facts()).result, true);
  assert.equal(evaluateCondition({ match: 'all', rules: [] }, facts()).result, false);
});

test('edge: a deleted field evaluates false (except is_empty logic does not throw)', () => {
  const f = facts({ attributes: new Map() });
  assert.equal(one({ subject: 'field', op: 'is', ref: CITY.id, value: 'Chennai' }, f), false);
});

// --- AC2: static checks ---
test('AC2 config checks name each problem', () => {
  const look = { tagIds: new Set([TAG]), attributes };
  assert.deepEqual(checkConditionConfig({ match: 'all', rules: [{ subject: 'tag', op: 'has', ref: TAG }] }, look), []);
  assert.match(checkConditionConfig({ match: 'all', rules: [] }, look)[0], /at least one check/);
  assert.match(checkConditionConfig({ rules: [{ subject: 'tag', op: 'has', ref: TAG }] }, look)[0], /all or any/);
  assert.match(checkConditionConfig({ match: 'all', rules: [{ subject: 'tag', op: 'has', ref: 'gone' }] }, look)[0], /tag no longer exists/);
  assert.match(checkConditionConfig({ match: 'all', rules: [{ subject: 'field', op: 'gt', ref: CITY.id, value: '3' }] }, look)[0], /number or date/);
  assert.match(checkConditionConfig({ match: 'all', rules: [{ subject: 'field', op: 'is', ref: AGE.id, value: 'abc' }] }, look)[0], /not a number/);
  assert.match(checkConditionConfig({ match: 'all', rules: [{ subject: 'field', op: 'is', ref: CITY.id, value: '' }] }, look)[0], /enter a value/);
  assert.match(checkConditionConfig({ match: 'all', rules: [{ subject: 'opt_in', op: 'is', value: 'maybe' }] }, look)[0], /opt-in status/);
  assert.match(checkConditionConfig({ match: 'all', rules: [{ subject: 'time', op: 'inside', days: [], start: '09:00', end: '18:00' }] }, look)[0], /at least one day/);
  assert.match(checkConditionConfig({ match: 'all', rules: [{ subject: 'time', op: 'inside', days: [1], start: '18:00', end: '09:00' }] }, look)[0], /after the start/);
  assert.match(checkConditionConfig({ match: 'all', rules: Array(11).fill({ subject: 'tag', op: 'has', ref: TAG }) }, look)[0], /at most 10/);
});

// --- Engine: branching, run log, missing branch, loop guard ---
function stubAll(t, pairs) {
  for (const [obj, name, impl] of pairs) {
    const original = obj[name];
    obj[name] = impl;
    t.after(() => { obj[name] = original; });
  }
}

function graph(t, nodes, edges, contactRow) {
  const events = [];
  const sends = [];
  stubAll(t, [
    [flowNodesRepo, 'findById', async (db, c, id) => nodes[id] || null],
    [flowEdgesRepo, 'listForNode', async (db, c, id) => edges.filter((e) => e.from === id).map((e) => ({ condition_type: e.type, to_node_id: e.to }))],
    [flowEventsRepo, 'record', async (db, ev) => { events.push(ev); }],
    [contactsRepo, 'findById', async () => contactRow],
    [contactTagsRepo, 'listForContact', async () => [{ id: TAG }]],
    [contactAttributesRepo, 'list', async () => [CITY]],
    [contactAttributeValuesRepo, 'listForContact', async () => [{ attributeId: CITY.id, value: 'Chennai' }]],
    [messagingService, 'sendChatMessage', async (db, c, chat, msg) => { sends.push(msg.body); return {}; }],
  ]);
  return { events, sends };
}

const condNode = (rules) => ({ id: 'cond', type: 'condition', config: { match: 'all', rules } });
const text = (id, body) => ({ id, type: 'send_text', config: { body } });
const contact = { id: 'contact-1', name: 'Priya' };

test('AC1 engine follows the Yes branch when the checks pass, and logs the evaluation (AC3)', async (t) => {
  const nodes = { cond: condNode([{ subject: 'tag', op: 'has', ref: TAG }, { subject: 'field', op: 'is', ref: CITY.id, value: 'chennai' }]), yes: text('yes', 'VIP Chennai'), no: text('no', 'Others') };
  const { events, sends } = graph(t, nodes, [{ from: 'cond', to: 'yes', type: 'true' }, { from: 'cond', to: 'no', type: 'false' }], { id: contact.id, tag_id: null, opt_in_status: 'unknown' });
  const r = await flowEngine.runToRest({}, 'c1', contact, { id: 'chat' }, 'f1', 'cond');
  assert.deepEqual(sends, ['VIP Chennai']);
  assert.equal(r.status, 'completed');
  const ev = events.find((e) => e.eventType === 'condition_evaluated');
  assert.equal(ev.detail.result, true);
  assert.deepEqual(ev.detail.checks.map((c) => [c.subject, c.actual, c.pass]), [['tag', true, true], ['field', 'Chennai', true]]);
});

test('AC1 engine follows the No branch when the checks fail', async (t) => {
  const nodes = { cond: condNode([{ subject: 'opt_in', op: 'is', value: 'opted_in' }]), yes: text('yes', 'Y'), no: text('no', 'N') };
  const { sends } = graph(t, nodes, [{ from: 'cond', to: 'yes', type: 'true' }, { from: 'cond', to: 'no', type: 'false' }], { id: contact.id, opt_in_status: 'opted_out' });
  await flowEngine.runToRest({}, 'c1', contact, { id: 'chat' }, 'f1', 'cond');
  assert.deepEqual(sends, ['N']);
});

test('edge: a primary-only tag counts too', async (t) => {
  const nodes = { cond: condNode([{ subject: 'tag', op: 'has', ref: 'primary-tag' }]), yes: text('yes', 'Y') };
  const { sends } = graph(t, nodes, [{ from: 'cond', to: 'yes', type: 'true' }], { id: contact.id, tag_id: 'primary-tag' });
  await flowEngine.runToRest({}, 'c1', contact, { id: 'chat' }, 'f1', 'cond');
  assert.deepEqual(sends, ['Y']);
});

test('edge: no branch for the outcome ends the flow quietly', async (t) => {
  const nodes = { cond: condNode([{ subject: 'opt_in', op: 'is', value: 'opted_in' }]) };
  const { sends } = graph(t, nodes, [], { id: contact.id, opt_in_status: 'unknown' });
  const r = await flowEngine.runToRest({}, 'c1', contact, { id: 'chat' }, 'f1', 'cond');
  assert.deepEqual(sends, []);
  assert.deepEqual(r, { nodeId: 'cond', status: 'completed' });
});

test('edge: a condition that loops back on itself stalls at the step limit instead of spinning', async (t) => {
  const nodes = { cond: condNode([{ subject: 'tag', op: 'has', ref: TAG }]) };
  const { events } = graph(t, nodes, [{ from: 'cond', to: 'cond', type: 'true' }], { id: contact.id });
  const r = await flowEngine.runToRest({}, 'c1', contact, { id: 'chat' }, 'f1', 'cond');
  assert.equal(r.status, 'stalled');
  assert.equal(events.filter((e) => e.eventType === 'condition_evaluated').length, flowEngine.MAX_STEPS_PER_RUN);
  assert.match(events.at(-1).detail.error, /loops back on itself/);
});

test('edge-legality: a condition only takes true/false branches', () => {
  assert.equal(flowEngine.isEdgeTypeLegalForNode('condition', 'true'), true);
  assert.equal(flowEngine.isEdgeTypeLegalForNode('condition', 'false'), true);
  assert.equal(flowEngine.isEdgeTypeLegalForNode('condition', 'always'), false);
  assert.equal(flowEngine.isEdgeTypeLegalForNode('send_text', 'true'), false);
});

// --- AC2: activation validation ---
test('AC2 validation refuses a condition without both branches or with a broken check', async (t) => {
  stubAll(t, [
    [tagsRepo, 'list', async () => [{ id: TAG }]],
    [contactAttributesRepo, 'list', async () => [CITY]],
  ]);
  const node = condNode([{ subject: 'tag', op: 'has', ref: TAG }]);
  const other = { id: 'x', type: 'end', config: {} };
  const both = [{ id: 'e1', from_node_id: 'cond', to_node_id: 'x', condition_type: 'true' }, { id: 'e2', from_node_id: 'cond', to_node_id: 'x', condition_type: 'false' }];
  assert.deepEqual(await validateFlow({}, 'c1', [node, other], both), []);
  const onlyYes = await validateFlow({}, 'c1', [node, other], [both[0]]);
  assert.deepEqual(onlyYes.map((i) => i.code), ['condition_branch_missing']);
  assert.match(onlyYes[0].message, /"No" branch/);
  const broken = await validateFlow({}, 'c1', [condNode([{ subject: 'tag', op: 'has', ref: 'gone' }]), other], both);
  assert.deepEqual(broken.map((i) => i.code), ['condition_invalid']);
});

// --- Impact: AI flow builder ---
test('AI flow builder checks and round-trips a condition step', () => {
  const ctx = { templates: [], attributes: [CITY], tags: [{ id: TAG, name: 'VIP' }], forms: [] };
  const base = {
    name: 'Branch', entry: 'n1', trigger_keyword: null, not_supported: [],
    nodes: [
      { key: 'n1', type: 'condition', config: { match: 'any', rules: [{ subject: 'tag', op: 'has', ref: TAG }, { subject: 'time', op: 'inside', days: [1, 2], start: '09:00', end: '18:00' }] } },
      { key: 'n2', type: 'send_text', config: { body: 'Yes' } },
      { key: 'n3', type: 'send_text', config: { body: 'No' } },
    ],
    edges: [
      { from: 'n1', to: 'n2', condition_type: 'true', condition_value: null },
      { from: 'n1', to: 'n3', condition_type: 'false', condition_value: null },
    ],
  };
  assert.deepEqual(aiFlowBuilder.checkDraft(base, ctx), []);
  const missingNo = { ...base, edges: [base.edges[0]] };
  assert.ok(aiFlowBuilder.checkDraft(missingNo, ctx).some((e) => /exactly one "false" edge/.test(e)));
  const cfg = aiFlowBuilder.toNodeConfig(base.nodes[0]);
  assert.deepEqual(aiFlowBuilder.fromNodeConfig({ type: 'condition', config: cfg }), base.nodes[0].config);
});
