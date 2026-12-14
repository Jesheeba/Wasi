// MC-1 flow actions: tags and fields (build-docs/features/mc-1-flow-tags-fields.md).
// DB-free: repos are stubbed on their cached module objects, and the repo SQL
// is checked against a recording fake db (same pattern as flowValidation.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const flowEngine = require('../src/services/flowEngine');
const { validateFlow } = require('../src/services/flowValidation');
const aiFlowBuilder = require('../src/services/aiFlowBuilder');
const tagsRepo = require('../src/repositories/tagsRepo');
const contactTagsRepo = require('../src/repositories/contactTagsRepo');
const contactAttributesRepo = require('../src/repositories/contactAttributesRepo');
const contactAttributeValuesRepo = require('../src/repositories/contactAttributeValuesRepo');

const CLIENT = 'client-1';
const CONTACT = { id: 'contact-1', name: 'Priya' };
const TAG = { id: 'tag-vip', name: 'VIP' };
const CITY = { id: 'attr-city', name: 'city', type: 'text' };
const AGE = { id: 'attr-age', name: 'age', type: 'number' };

function stubAll(map) {
  const restores = [];
  for (const [obj, name, impl] of map) {
    const original = obj[name];
    obj[name] = impl;
    restores.push(() => { obj[name] = original; });
  }
  return () => restores.forEach((r) => r());
}

// Records every repo call the action makes.
function withRepos(t) {
  const calls = [];
  const restore = stubAll([
    [tagsRepo, 'findById', async (db, c, id) => (id === TAG.id ? TAG : null)],
    [contactAttributesRepo, 'findById', async (db, c, id) => ({ [CITY.id]: CITY, [AGE.id]: AGE }[id] || null)],
    [contactTagsRepo, 'attach', async (...a) => { calls.push(['attach', a[2], a[3]]); }],
    [contactTagsRepo, 'removeMany', async (...a) => { calls.push(['removeMany', a[2], a[3]]); return 1; }],
    [contactAttributeValuesRepo, 'upsert', async (...a) => { calls.push(['upsert', a[2], a[3], a[4]]); }],
    [contactAttributeValuesRepo, 'remove', async (...a) => { calls.push(['remove', a[2], a[3]]); return true; }],
  ]);
  t.after(restore);
  return calls;
}

const run = (config, contact = CONTACT) => flowEngine.executeAction({}, CLIENT, contact, { id: 'n1', type: 'action', config });

// --- AC1/AC4: add_tag, and the old assign_tag alias, attach (never overwrite the primary tag) ---
test('AC1 add_tag attaches the tag to the contact', async (t) => {
  const calls = withRepos(t);
  await run({ kind: 'add_tag', tag_id: TAG.id });
  assert.deepEqual(calls, [['attach', CONTACT.id, TAG.id]]);
});

test('AC4 a stored assign_tag step behaves like add_tag', async (t) => {
  const calls = withRepos(t);
  await run({ kind: 'assign_tag', tag_id: TAG.id });
  assert.deepEqual(calls, [['attach', CONTACT.id, TAG.id]]);
});

test('AC1 attach SQL adds the chip and sets the primary tag only when the contact has none', async () => {
  const sql = [];
  const db = { query: async (q, p) => { sql.push({ q, p }); return { rows: [], rowCount: 1 }; } };
  await contactTagsRepo.attach(db, CLIENT, CONTACT.id, TAG.id);
  assert.match(sql[0].q, /insert into contact_tags[\s\S]*on conflict \(contact_id, tag_id\) do nothing/);
  assert.match(sql[1].q, /update contacts set tag_id = \$3 where client_id = \$1 and id = \$2 and tag_id is null/);
  assert.deepEqual(sql[1].p, [CLIENT, CONTACT.id, TAG.id]);
});

// --- AC2: remove_tag uses the bulk path that also clears the primary tag ---
test('AC2 remove_tag detaches the tag and clears it as primary', async (t) => {
  const calls = withRepos(t);
  await run({ kind: 'remove_tag', tag_id: TAG.id });
  assert.deepEqual(calls, [['removeMany', [CONTACT.id], TAG.id]]);
});

// --- AC3: set_field / clear_field ---
test('AC3 set_field stores the value, with {{customer_name}} filled in', async (t) => {
  const calls = withRepos(t);
  await run({ kind: 'set_field', attribute_id: CITY.id, value: 'Chennai' });
  await run({ kind: 'set_field', attribute_id: CITY.id, value: 'Hi {{customer_name}}' });
  assert.deepEqual(calls, [['upsert', CONTACT.id, CITY.id, 'Chennai'], ['upsert', CONTACT.id, CITY.id, 'Hi Priya']]);
});

test('AC3 set_field with a value that does not fit the field type stalls with a readable reason', async (t) => {
  const calls = withRepos(t);
  await assert.rejects(run({ kind: 'set_field', attribute_id: AGE.id, value: 'twenty' }), /"twenty" is not a valid number for "age"/);
  assert.deepEqual(calls, []);
});

test('AC3 set_field with an empty value is refused, nothing written', async (t) => {
  const calls = withRepos(t);
  await assert.rejects(run({ kind: 'set_field', attribute_id: CITY.id, value: '   ' }), /No value to save into "city"/);
  assert.deepEqual(calls, []);
});

test('AC3 clear_field removes the stored value', async (t) => {
  const calls = withRepos(t);
  await run({ kind: 'clear_field', attribute_id: CITY.id });
  assert.deepEqual(calls, [['remove', CONTACT.id, CITY.id]]);
});

test('clear_field repo SQL is scoped to client, contact and field', async () => {
  let seen;
  const db = { query: async (q, p) => { seen = { q, p }; return { rowCount: 1 }; } };
  assert.equal(await contactAttributeValuesRepo.remove(db, CLIENT, CONTACT.id, CITY.id), true);
  assert.match(seen.q, /delete from contact_attribute_values where client_id = \$1 and contact_id = \$2 and attribute_id = \$3/);
});

// --- Edge cases: deleted tag/field, missing contact ---
test('edge: a deleted tag or field stalls the step instead of silently skipping', async (t) => {
  const calls = withRepos(t);
  await assert.rejects(run({ kind: 'add_tag', tag_id: 'gone' }), /tag this step uses no longer exists/);
  await assert.rejects(run({ kind: 'remove_tag' }), /tag this step uses no longer exists/);
  await assert.rejects(run({ kind: 'set_field', attribute_id: 'gone', value: 'x' }), /contact field this step uses no longer exists/);
  await assert.rejects(run({ kind: 'clear_field', attribute_id: 'gone' }), /contact field this step uses no longer exists/);
  assert.deepEqual(calls, []);
});

test('edge: a chat with no contact stalls the step', async (t) => {
  withRepos(t);
  await assert.rejects(run({ kind: 'add_tag', tag_id: TAG.id }, null), /no contact to update/);
});

// --- AC5 (server half): activation validation agrees with the runtime rules ---
async function issuesFor(config, t) {
  withRepos(t);
  const node = { id: 'n1', type: 'action', config };
  return (await validateFlow({}, CLIENT, [node], [])).map((i) => i.code);
}

test('AC5 validation accepts each correctly configured kind', async (t) => {
  assert.deepEqual(await issuesFor({ kind: 'add_tag', tag_id: TAG.id }, t), []);
  assert.deepEqual(await issuesFor({ kind: 'assign_tag', tag_id: TAG.id }, t), []);
  assert.deepEqual(await issuesFor({ kind: 'remove_tag', tag_id: TAG.id }, t), []);
  assert.deepEqual(await issuesFor({ kind: 'set_field', attribute_id: AGE.id, value: '42' }, t), []);
  assert.deepEqual(await issuesFor({ kind: 'set_field', attribute_id: CITY.id, value: '{{customer_name}}' }, t), []);
  assert.deepEqual(await issuesFor({ kind: 'clear_field', attribute_id: CITY.id }, t), []);
  assert.deepEqual(await issuesFor({ kind: 'human_handoff' }, t), []);
});

test('AC5 validation blocks broken action steps before activation', async (t) => {
  assert.deepEqual(await issuesFor({ kind: 'add_tag' }, t), ['action_tag_missing']);
  assert.deepEqual(await issuesFor({ kind: 'remove_tag', tag_id: 'gone' }, t), ['action_tag_not_found']);
  assert.deepEqual(await issuesFor({ kind: 'set_field', value: 'x' }, t), ['action_field_missing']);
  assert.deepEqual(await issuesFor({ kind: 'clear_field', attribute_id: 'gone' }, t), ['action_field_not_found']);
  assert.deepEqual(await issuesFor({ kind: 'set_field', attribute_id: CITY.id, value: '' }, t), ['action_value_missing']);
  assert.deepEqual(await issuesFor({ kind: 'set_field', attribute_id: AGE.id, value: 'abc' }, t), ['action_value_invalid']);
  assert.deepEqual(await issuesFor({ kind: 'set_opt_in', opt_in_event: 'maybe' }, t), ['action_opt_in_invalid']);
  assert.deepEqual(await issuesFor({ kind: 'teleport' }, t), ['action_kind_unknown']);
});

// --- Impact: the AI flow builder knows the new kinds ---
test('AI flow builder accepts and round-trips the new action kinds', () => {
  const ctx = { templates: [], attributes: [CITY], tags: [TAG], forms: [] };
  const draft = {
    name: 'Tagging', entry: 'n1', trigger_keyword: null, not_supported: [],
    nodes: [
      { key: 'n1', type: 'action', config: { action: 'add_tag', tag_id: TAG.id } },
      { key: 'n2', type: 'action', config: { action: 'set_field', attribute_id: CITY.id, value: 'Chennai' } },
      { key: 'n3', type: 'action', config: { action: 'remove_tag', tag_id: 'gone' } },
    ],
    edges: [
      { from: 'n1', to: 'n2', condition_type: 'always', condition_value: null },
      { from: 'n2', to: 'n3', condition_type: 'always', condition_value: null },
    ],
  };
  const errors = aiFlowBuilder.checkDraft(draft, ctx);
  assert.deepEqual(errors.filter((e) => e.includes('n1') || e.includes('n2')), []);
  assert.ok(errors.some((e) => e.includes('tag "gone" does not exist')));
  const cfg = aiFlowBuilder.toNodeConfig(draft.nodes[1]);
  assert.deepEqual(cfg, { kind: 'set_field', attribute_id: CITY.id, value: 'Chennai' });
  assert.deepEqual(aiFlowBuilder.fromNodeConfig({ type: 'action', config: cfg }), draft.nodes[1].config);
  assert.deepEqual(aiFlowBuilder.fromNodeConfig({ type: 'action', config: { kind: 'assign_tag', tag_id: TAG.id } }), { action: 'add_tag', tag_id: TAG.id });
});
