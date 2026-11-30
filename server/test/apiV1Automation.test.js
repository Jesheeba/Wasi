// Hub API automation switches (build-docs/features/hub-api-automation-toggle.md).
// Test names start with the acceptance criterion they cover (AC1-AC6).
// Disposable test clients only; never the demo or a real account.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const PREFIX = '__test_suite__apiv1_automation_';
let server;
let baseUrl;
const a = {}; // client A: token, id, key, flowId, flowRuleId, textRuleId
const b = {}; // client B: token, id, key

const json = (token) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

async function call(method, path, token, body) {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: json(token), body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function registerWithKey(target, tag) {
  const reg = await call('POST', '/api/auth/register', '', {
    businessName: `${PREFIX}${tag}`,
    email: `test-suite-automation-${tag}-${Date.now()}@wasi.local`,
    password: 'test-suite-password-12345',
  });
  target.token = reg.body.token;
  target.id = reg.body.client?.id;
  assert.ok(target.token && target.id, 'test client registration must succeed');
  const key = await call('POST', '/api/api-keys', target.token, { app_name: `${PREFIX}${tag}` });
  assert.equal(key.status, 201);
  target.key = key.body.key;
}

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${server.address().port}`;
  await registerWithKey(a, 'a');
  await registerWithKey(b, 'b');
  process.env.AUTOMATION_API_CLIENT_IDS = `${a.id}, ${b.id}`;

  // An archived flow with a delay step that leads nowhere (so it can never
  // pass activation: delay_dead_end) and two rules.
  const flow = await call('POST', '/api/automation-flows', a.token, { name: 'NUSI ad reply' });
  a.flowId = flow.body.id;
  const node = await call('POST', `/api/automation-flows/${a.flowId}/nodes`, a.token, { type: 'delay', config: { seconds: 60 } });
  assert.equal(node.status, 201, JSON.stringify(node.body));
  await call('PATCH', `/api/automation-flows/${a.flowId}`, a.token, { status: 'archived' });
  const flowRule = await call('POST', '/api/automation-rules', a.token, { title: 'NUSI - Ad enquiry', trigger: 'info', flow_id: a.flowId });
  const textRule = await call('POST', '/api/automation-rules', a.token, { title: 'NUSI - Auto reply', trigger: 'hi', action: 'Hello from NUSI' });
  a.flowRuleId = flowRule.body.id;
  a.textRuleId = textRule.body.id;
  assert.ok(a.flowRuleId && a.textRuleId);
});

after(async () => {
  for (const c of [a, b]) {
    if (!c.id) continue;
    await pool.query("delete from audit_log where target like $1 || ': %' or target = $1", [c.id]);
    await pool.query('delete from clients where id = $1', [c.id]);
  }
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 GET /rules lists every rule with status, flow and will_run', async () => {
  const res = await call('GET', '/api/v1/automation/rules', a.key);
  assert.equal(res.status, 200);
  const byId = Object.fromEntries(res.body.data.map((r) => [r.id, r]));
  assert.equal(res.body.data.length, 2);
  assert.deepEqual(byId[a.flowRuleId].flow, { id: a.flowId, name: 'NUSI ad reply', status: 'archived' });
  assert.equal(byId[a.flowRuleId].responds_with, 'flow');
  assert.equal(byId[a.textRuleId].responds_with, 'text');
  assert.equal(byId[a.textRuleId].reply_text, 'Hello from NUSI');
  assert.equal(byId[a.textRuleId].status, 'Enabled'); // new rules default to Enabled
  assert.equal(byId[a.textRuleId].will_run, true);
});

test('AC1 a rule created later shows up without any extra step', async () => {
  const created = await call('POST', '/api/automation-rules', a.token, { title: 'NUSI - Later', trigger: 'later', action: 'x' });
  const res = await call('GET', '/api/v1/automation/rules', a.key);
  assert.ok(res.body.data.some((r) => r.id === created.body.id));
  await call('DELETE', `/api/automation-rules/${created.body.id}`, a.token);
});

test('AC2 PATCH /rules/:id switches a rule off and on, and the CRM sees it', async () => {
  const off = await call('PATCH', `/api/v1/automation/rules/${a.textRuleId}`, a.key, { status: 'Disabled' });
  assert.equal(off.status, 200);
  assert.equal(off.body.status, 'Disabled');
  assert.equal(off.body.will_run, false);
  const crm = await call('GET', '/api/automation-rules', a.token);
  assert.equal(crm.body.find((r) => r.id === a.textRuleId).status, 'Disabled');

  const on = await call('PATCH', `/api/v1/automation/rules/${a.textRuleId}`, a.key, { status: 'Enabled' });
  assert.equal(on.body.status, 'Enabled');
  assert.equal(on.body.will_run, true);
  assert.equal(on.body.warning, undefined);
});

test('AC3 enabling a rule whose flow is archived warns and reports will_run false', async () => {
  const res = await call('PATCH', `/api/v1/automation/rules/${a.flowRuleId}`, a.key, { status: 'Enabled' });
  assert.equal(res.status, 200);
  assert.equal(res.body.will_run, false);
  assert.match(res.body.warning, /archived/);
});

test('AC4 activating a broken flow is refused with its issues; draft/archive work', async () => {
  const list = await call('GET', '/api/v1/automation/flows', a.key);
  assert.deepEqual(list.body.data.map((f) => f.id), [a.flowId]);

  const bad = await call('PATCH', `/api/v1/automation/flows/${a.flowId}`, a.key, { status: 'active' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'flow_invalid');
  assert.ok(Array.isArray(bad.body.error.issues) && bad.body.error.issues.length > 0);

  const draft = await call('PATCH', `/api/v1/automation/flows/${a.flowId}`, a.key, { status: 'draft' });
  assert.equal(draft.status, 200);
  assert.equal(draft.body.status, 'draft');
  const archived = await call('PATCH', `/api/v1/automation/flows/${a.flowId}`, a.key, { status: 'archived' });
  assert.equal(archived.body.status, 'archived');
});

test('AC5 another client\'s rule or flow is 404 and untouched; no key is 401', async () => {
  const rule = await call('PATCH', `/api/v1/automation/rules/${a.textRuleId}`, b.key, { status: 'Disabled' });
  assert.equal(rule.status, 404);
  assert.equal(rule.body.error.code, 'not_found');
  const flow = await call('PATCH', `/api/v1/automation/flows/${a.flowId}`, b.key, { status: 'draft' });
  assert.equal(flow.status, 404);
  const list = await call('GET', '/api/v1/automation/rules', b.key);
  assert.deepEqual(list.body.data, []);
  const { rows } = await pool.query('select status from automation_rules where id = $1', [a.textRuleId]);
  assert.equal(rows[0].status, 'Enabled');

  const noKey = await fetch(`${baseUrl}/api/v1/automation/rules`);
  assert.equal(noKey.status, 401);
});

test('AC5 bad id or bad status is a 400 validation error, nothing changes', async () => {
  const badId = await call('PATCH', '/api/v1/automation/rules/not-a-uuid', a.key, { status: 'Disabled' });
  assert.equal(badId.status, 400);
  const badStatus = await call('PATCH', `/api/v1/automation/rules/${a.textRuleId}`, a.key, { status: 'off' });
  assert.equal(badStatus.status, 400);
  const extra = await call('PATCH', `/api/v1/automation/rules/${a.textRuleId}`, a.key, { status: 'Disabled', title: 'x' });
  assert.equal(extra.status, 400);
  const { rows } = await pool.query('select status, title from automation_rules where id = $1', [a.textRuleId]);
  assert.deepEqual(rows[0], { status: 'Enabled', title: 'NUSI - Auto reply' });
});

test('AC7 an account not in AUTOMATION_API_CLIENT_IDS gets 403 on every route and nothing changes', async () => {
  const saved = process.env.AUTOMATION_API_CLIENT_IDS;
  try {
    process.env.AUTOMATION_API_CLIENT_IDS = a.id;
    for (const [method, path, body] of [
      ['GET', '/api/v1/automation/rules'],
      ['GET', '/api/v1/automation/flows'],
      ['PATCH', `/api/v1/automation/rules/${a.textRuleId}`, { status: 'Disabled' }],
      ['PATCH', `/api/v1/automation/flows/${a.flowId}`, { status: 'draft' }],
    ]) {
      const res = await call(method, path, b.key, body);
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.error.code, 'feature_not_enabled');
    }
    assert.equal((await call('GET', '/api/v1/automation/rules', a.key)).status, 200);

    delete process.env.AUTOMATION_API_CLIENT_IDS; // unset = nobody
    assert.equal((await call('GET', '/api/v1/automation/rules', a.key)).status, 403);
  } finally {
    process.env.AUTOMATION_API_CLIENT_IDS = saved;
  }
});

test('AC6 every switch leaves an audit_log row naming the API key', async () => {
  const { rows } = await pool.query(
    "select action, actor_type, actor_id from audit_log where target like $1 || ': %' and actor_type = 'api_key'",
    [a.id]
  );
  const actions = rows.map((r) => r.action);
  assert.ok(actions.includes('automation_rule_disabled'));
  assert.ok(actions.includes('automation_rule_enabled'));
  assert.ok(actions.includes('automation_flow_draft'));
  // Registration also creates a default key, so pick ours by name.
  const { rows: keys } = await pool.query('select id from api_keys where client_id = $1 and app_name = $2', [a.id, `${PREFIX}a`]);
  assert.ok(rows.every((r) => r.actor_id === keys[0].id));
});
