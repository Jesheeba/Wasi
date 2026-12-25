// Instagram flow builder, phase 0 (API): step, branch and first-step ids only
// work inside the flow in the URL and the caller's account (IGB-141), and the
// flow responses name the Instagram rules that start each flow.
// Real embedded Postgres; anything to graph.facebook.com is faked.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const realFetch = global.fetch;
let pgServer; let server; let pool; let base; let A; let B; let one; let two; let foreign;

async function call(token, path, method = 'GET', body) {
  const res = await realFetch(`${base}/api/automation-flows${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function ok(...args) {
  const r = await call(...args);
  assert.ok(r.status < 300, `${args[1]}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
async function account(name) {
  const r = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: name, email: `igb-${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  await pool.query("update clients set status = 'active' where id = $1", [r.client.id]);
  return { id: r.client.id, token: r.token };
}
// A flow with two text steps and one branch between them.
async function makeFlow(acc, name, channel = 'instagram') {
  const flow = await ok(acc.token, '', 'POST', { name, channel });
  const step = (body) => ok(acc.token, `/${flow.id}/nodes`, 'POST', { type: 'send_text', config: { body } });
  const a = await step('one');
  const b = await step('two');
  const edge = await ok(acc.token, `/${flow.id}/edges`, 'POST', { from_node_id: a.id, to_node_id: b.id, condition_type: 'always' });
  return { id: flow.id, a: a.id, b: b.id, edge: edge.id };
}
const addRule = (acc, flowId, name, over = {}) => pool.query(
  'insert into ig_rules (client_id, name, applies_to, keywords, action, flow_id, enabled) values ($1, $2, $3, $4, $5, $6, $7)',
  [acc.id, name, over.applies || 'comment', over.keywords || ['fees'], 'start_flow', flowId, over.enabled ?? true]
);

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
  });
  global.fetch = async (url, opts) => (String(url).includes('graph.facebook.com')
    ? { ok: true, status: 200, json: async () => ({ data: [] }) } : realFetch(url, opts));
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  A = await account('a'); B = await account('b');
  one = await makeFlow(A, 'Fees'); two = await makeFlow(A, 'Demo'); foreign = await makeFlow(B, 'Other account');
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('IGB-141: a step id of another flow or account is a 404 and nothing changes', async () => {
  for (const [flowId, stepId] of [[one.id, two.a], [one.id, foreign.a], [foreign.id, one.a], [foreign.id, foreign.a]]) {
    assert.equal((await call(A.token, `/${flowId}/nodes/${stepId}`, 'PATCH', { config: { body: 'hacked' } })).status, 404);
    assert.equal((await call(A.token, `/${flowId}/nodes/${stepId}`, 'DELETE')).status, 404);
  }
  const { rows } = await pool.query("select count(*)::int as n, count(*) filter (where config->>'body' = 'hacked')::int as changed from flow_nodes");
  assert.deepEqual(rows[0], { n: 6, changed: 0 });
});

test('IGB-141: a branch id of another flow or account is a 404 and nothing changes', async () => {
  for (const [flowId, edgeId] of [[one.id, two.edge], [one.id, foreign.edge], [foreign.id, one.edge]]) {
    assert.equal((await call(A.token, `/${flowId}/edges/${edgeId}`, 'PATCH', { priority: 99 })).status, 404);
    assert.equal((await call(A.token, `/${flowId}/edges/${edgeId}`, 'DELETE')).status, 404);
  }
  const { rows } = await pool.query('select count(*)::int as n, max(priority)::int as top from flow_edges');
  assert.deepEqual(rows[0], { n: 3, top: 0 });
});

test('IGB-141: a branch must start and end in this flow; another flow, account or a missing id is a 404', async () => {
  const none = '00000000-0000-4000-8000-000000000000';
  for (const [flowId, from, to] of [[one.id, one.b, two.a], [one.id, two.a, one.b], [one.id, one.b, foreign.a], [one.id, foreign.a, one.b], [two.id, one.a, one.b], [foreign.id, foreign.b, foreign.a], [one.id, one.b, none]]) {
    assert.equal((await call(A.token, `/${flowId}/edges`, 'POST', { from_node_id: from, to_node_id: to, condition_type: 'always' })).status, 404);
  }
  assert.equal((await pool.query('select count(*)::int as n from flow_edges')).rows[0].n, 3);
});

test('IGB-141: a step cannot be added to another account\'s flow', async () => {
  assert.equal((await call(A.token, `/${foreign.id}/nodes`, 'POST', { type: 'end' })).status, 404);
});

test('IGB-141: the first step must be a step of this flow', async () => {
  for (const stepId of [two.a, foreign.a]) {
    assert.equal((await call(A.token, `/${one.id}`, 'PATCH', { entry_node_id: stepId })).status, 404);
  }
  assert.equal((await call(A.token, `/${foreign.id}`, 'PATCH', { entry_node_id: foreign.b })).status, 404);
  assert.equal((await ok(A.token, `/${one.id}`)).entry_node_id, one.a);
  assert.equal((await ok(A.token, `/${one.id}`, 'PATCH', { entry_node_id: one.b })).entry_node_id, one.b);
  await ok(A.token, `/${one.id}`, 'PATCH', { entry_node_id: one.a });
});

test('Steps and branches of the flow itself still change and delete', async () => {
  const f = await makeFlow(A, 'Own');
  assert.equal((await ok(A.token, `/${f.id}/nodes/${f.a}`, 'PATCH', { config: { body: 'new' } })).config.body, 'new');
  assert.deepEqual((await ok(A.token, `/${f.id}/nodes/${f.a}`, 'PATCH', { position: { x: 5, y: 6 } })).position, { x: 5, y: 6 });
  assert.equal((await ok(A.token, `/${f.id}/edges/${f.edge}`, 'PATCH', { priority: 4 })).priority, 4);
  assert.equal((await call(A.token, `/${f.id}/edges/${f.edge}`, 'DELETE')).status, 204);
  assert.equal((await call(A.token, `/${f.id}/nodes/${f.b}`, 'DELETE')).status, 204);
  const graph = await ok(A.token, `/${f.id}`);
  assert.deepEqual([graph.nodes.length, graph.edges.length], [1, 0]);
  await ok(A.token, `/${f.id}`, 'DELETE');
});

test('The flow list and the flow itself name the Instagram rules that start them, this account only', async () => {
  await addRule(A, one.id, 'Fees comments');
  await addRule(A, one.id, 'Mentions', { applies: 'story_mention', keywords: ['*'], enabled: false });
  await addRule(B, foreign.id, 'Secret rule of B');
  await addRule(B, one.id, 'Rule of B on a flow of A'); // cannot happen through the app; must still not leak
  const flows = await ok(A.token, '');
  const names = (f) => f.instagram_rules.map((r) => r.name).sort();
  assert.deepEqual(names(flows.find((f) => f.id === one.id)), ['Fees comments', 'Mentions']);
  assert.deepEqual(names(flows.find((f) => f.id === two.id)), []);
  const graph = await ok(A.token, `/${one.id}`);
  assert.deepEqual(names(graph), ['Fees comments', 'Mentions']);
  const { id, ...rule } = graph.instagram_rules.find((r) => r.name === 'Fees comments');
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(rule, { name: 'Fees comments', applies_to: 'comment', keywords: ['fees'], enabled: true });
  assert.equal(JSON.stringify([flows, graph]).includes('of B'), false);
});
