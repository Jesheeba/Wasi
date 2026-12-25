// Instagram automations: drafts, "Go live", pause, copies and the checks before going live
// (routes/igAutomations.js, services/igAutomationDrafts.js, services/igAutomationChecks.js,
// migration 166). Real embedded Postgres; file storage faked; nothing reaches Meta.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const realFetch = global.fetch;
const uid = () => crypto.randomUUID();
let pgServer; let server; let pool; let base; let A; let B; let agent;
let storageStatus = 200;

async function call(token, url, method = 'GET', body, root = '/api/instagram/automations') {
  const res = await realFetch(`${base}${root}${url}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
async function ok(...args) {
  const r = await call(...args);
  assert.ok(r.status < 300, `${args[2] || 'GET'} ${args[1]}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const all = async (sql, params) => (await pool.query(sql, params)).rows;
const oldApi = (token, url, method, body) => call(token, url, method, body, '/api/automation-flows');

async function account(name) {
  const r = await (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: name, email: `igd-${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  await pool.query("update clients set status = 'active' where id = $1", [r.client.id]);
  const ig = await one("insert into ig_accounts (client_id, ig_user_id, access_token_encrypted) values ($1, $2, 'x') returning id", [r.client.id, `ig_${name}_${STAMP}`]);
  return { id: r.client.id, token: r.token, account: ig.id };
}

const start = (over = {}) => ({ kind: 'dm', mediaId: null, words: ['fees'], publicReply: { on: false, texts: [] }, ...over });
const text = (body, over = {}) => ({ id: uid(), type: 'send_text', config: { body, ...over } });
const go = (from, to, type = 'always', value) => ({ from: from.id, to: to?.id ?? null, type, ...(value && { value }) });
// A document from steps (the first is the first step) and branches.
const doc = (steps, edges = [], over = {}) => ({ name: 'Fees', starts: [start()], entry: steps[0]?.id ?? null, steps, edges, ...over });
const create = (d, token = A.token) => ok(token, '', 'POST', { doc: d });
const publish = (v, token = A.token) => call(token, `/${v.id}/publish`, 'POST', { version: v.version });
async function live(d) {
  const r = await publish(await create(d));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}
const codes = (v, step) => v.problems.filter((p) => step === undefined || p.stepId === (step?.id ?? null)).map((p) => p.code);
// Somebody inside (or finished) on a step.
async function person(flowId, stepId, status = 'active') {
  const conv = await one('insert into ig_conversations (client_id, account_id, ig_user_id) values ($1, $2, $3) returning id', [A.id, A.account, uid()]);
  return one('insert into contact_flow_state (client_id, ig_conversation_id, flow_id, current_node_id, status) values ($1, $2, $3, $4, $5) returning *', [A.id, conv.id, flowId, stepId, status]);
}

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SUPABASE_URL: 'https://storage.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  });
  global.fetch = async (url, opts) => {
    if (String(url).startsWith(base)) return realFetch(url, opts);
    if (!String(url).startsWith('https://storage.test')) throw new Error(`unexpected call to ${url}`);
    return new Response(JSON.stringify(storageStatus === 200 ? { signedURL: '/object/sign/x?token=t' } : { message: 'Object not found' }), { status: storageStatus });
  };
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  const { signTeamMemberToken } = require('../src/utils/auth');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  A = await account('a'); B = await account('b');
  agent = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *", [A.id, `igd-agent-${STAMP}@wasi.local`]));
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('migration 166 goes down and up again, and writes today\'s limits for accounts without settings', async () => {
  const { runner } = require('node-pg-migrate');
  const migrate = (direction) => runner({
    databaseUrl: pgServer.url, dir: path.join(__dirname, '..', 'src', 'db', 'migrations'), direction, migrationsTable: 'pgmigrations',
    ...(direction === 'down' ? { file: '166_ig_automation_drafts' } : { count: Infinity }), log: () => {}, logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const columns = () => one("select count(*)::int as n from information_schema.columns where (table_name, column_name) in (('automation_flows', 'draft'), ('automation_flows', 'draft_version'), ('automation_flows', 'published_at'), ('flow_nodes', 'removed_at'), ('contact_flow_state', 'start_event_id'), ('flow_events', 'run_id'))");
  await pool.query('delete from ig_settings where client_id = $1', [A.id]);
  await pool.query('insert into ig_settings (client_id, hourly_cap, daily_cap) values ($1, 5, 50) on conflict (client_id) do update set hourly_cap = 5, daily_cap = 50', [B.id]);
  await migrate('down');
  assert.equal((await columns()).n, 0);
  await migrate('up');
  assert.equal((await columns()).n, 6);
  const limits = (id) => one('select hourly_cap, daily_cap from ig_settings where client_id = $1', [id]);
  assert.deepEqual([await limits(A.id), await limits(B.id)], [{ hourly_cap: 30, daily_cap: 200 }, { hourly_cap: 5, daily_cap: 50 }]);
  const { rows } = await pool.query("select has_column_privilege('wasi_app', 'automation_flows', 'draft', 'select, update') and has_column_privilege('wasi_app', 'flow_nodes', 'removed_at', 'select, update') and has_column_privilege('wasi_app', 'contact_flow_state', 'start_event_id', 'select, insert') and has_column_privilege('wasi_app', 'flow_events', 'run_id', 'select, insert') as ok");
  assert.equal(rows[0].ok, true);
});

test('IGB-109: a draft may be unfinished, saving needs the current version, and live rows stay as they are', async () => {
  const empty = await create({});
  assert.deepEqual([empty.name, empty.status, empty.publishedAt], ['New automation', 'draft', null]);
  assert.deepEqual(codes(empty), ['no_start', 'no_steps']);
  assert.deepEqual(await all('select 1 from flow_nodes where flow_id = $1', [empty.id]), []);

  const s = text('Fees are 500');
  const v = await live(doc([s]));
  assert.deepEqual([v.status, v.hasUnpublishedChanges], ['live', false]);
  const changed = { ...v.doc, steps: [{ ...s, config: { body: 'Fees are 600' } }], starts: [start({ id: v.doc.starts[0].id, words: ['price'] })] };
  const saved = await ok(A.token, `/${v.id}`, 'PUT', { version: v.version, doc: changed });
  assert.deepEqual([saved.version, saved.hasUnpublishedChanges, saved.status], [v.version + 1, true, 'live']);
  const second = await call(A.token, `/${v.id}`, 'PUT', { version: v.version, doc: { ...changed, name: 'Second tab' } });
  assert.deepEqual([second.status, second.body.code, second.body.version], [409, 'version_conflict', saved.version]);
  assert.equal((await publish(v)).status, 409);
  assert.equal((await one('select config from flow_nodes where id = $1', [s.id])).config.body, 'Fees are 500');
  assert.deepEqual((await one('select keywords from ig_rules where flow_id = $1', [v.id])).keywords, ['fees']);

  // Two saves at the same moment: one wins.
  const both = await Promise.all([1, 2].map((n) => call(A.token, `/${v.id}`, 'PUT', { version: saved.version, doc: { ...changed, name: `Tab ${n}` } })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);

  const now = both.find((r) => r.status === 200).body;
  assert.equal((await call(A.token, `/${v.id}/discard-draft`, 'POST', { version: v.version })).status, 409);
  const back = await ok(A.token, `/${v.id}/discard-draft`, 'POST', { version: now.version });
  assert.deepEqual([back.hasUnpublishedChanges, back.doc.steps[0].config.body, back.doc.name], [false, 'Fees are 500', 'Fees']);
  assert.equal((await call(A.token, `/${empty.id}/discard-draft`, 'POST', { version: empty.version })).body.code, 'never_live');
});

test('IGB-115: "Go live" writes steps, branches and starts, and keeps their ids the next time', async () => {
  const [a, b, c] = [text('one'), text('two'), text('three')];
  const comment = start({ kind: 'comment', mediaId: '178', words: [' Fees ', 'fees', 'Fee?', ''], publicReply: { on: true, texts: ['Sent!', 'Check your messages', 'Done'] } });
  const ask = { id: uid(), type: 'send_interactive_buttons', config: { body: 'Want it?', buttons: [{ id: 'y', title: 'Yes' }, { id: 'n', title: 'No' }] } };
  const v = await live(doc([ask, a, b], [go(ask, a, 'button_id', 'y'), go(ask, b, 'button_id', 'n'), go(a, b)], { starts: [comment, start()] }));
  const rules = await all('select * from ig_rules where flow_id = $1 order by created_at', [v.id]);
  assert.deepEqual(rules.map((r) => [r.applies_to, r.media_id, r.keywords, r.reply_text, r.reply_variants, r.action, r.enabled]), [
    ['comment', '178', ['fees', 'Fee?'], 'Sent!', ['Check your messages', 'Done'], 'start_flow', true], ['dm', null, ['fees'], null, null, 'start_flow', true]]);
  assert.deepEqual(v.doc.starts.map((s) => s.publicReply), [comment.publicReply, { on: false, texts: [] }]);
  const flow = await one('select * from automation_flows where id = $1', [v.id]);
  assert.deepEqual([flow.status, flow.entry_node_id, flow.draft, flow.published_at !== null], ['active', ask.id, null, true]);
  assert.equal((await one('select count(*)::int as n from flow_edges where flow_id = $1', [v.id])).n, 3);

  // Again with the "No" button, step b and the DM start gone, and step c new.
  const next = { ...v.doc, starts: [v.doc.starts[0]], steps: [{ ...ask, config: { ...ask.config, buttons: [{ id: 'y', title: 'Yes' }] } }, a, c], edges: [go(ask, a, 'button_id', 'y'), go(ask, c, 'button_id', 'n'), go(a, c)] };
  const w = (await publish(await ok(A.token, `/${v.id}`, 'PUT', { version: v.version, doc: next }))).body;
  assert.deepEqual((await all('select id from ig_rules where flow_id = $1', [v.id])).map((r) => r.id), [v.doc.starts[0].id]);
  assert.deepEqual(w.doc.steps.map((s) => s.id).sort(), [ask.id, a.id, c.id].sort());
  assert.deepEqual(w.doc.edges.map((e) => e.type).sort(), ['always', 'button_id'], 'the branch of the removed button is gone');
});

test('IGB-110: two people go live at once: one publishes, the other is told', async () => {
  const v = await create(doc([text('hello')]));
  const both = await Promise.all([publish(v), publish(v), publish(v)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await one('select count(*)::int as n from ig_rules where flow_id = $1', [v.id])).n, 1);
  assert.equal((await one('select draft_version from automation_flows where id = $1', [v.id])).draft_version, v.version + 1);
});

test('IGB-111: a step where somebody finished or stands can be taken out, and comes back when it is put back', async () => {
  const [a, b, c] = [text('a'), text('b'), text('c')];
  const v = await live(doc([a, b, c], [go(a, b), go(b, c)]));
  const done = await person(v.id, b.id, 'completed');
  await person(v.id, c.id);
  const w = await ok(A.token, `/${v.id}`, 'PUT', { version: v.version, doc: { ...v.doc, steps: [a], edges: [] } });
  const x = await publish(w);
  assert.equal(x.status, 200, JSON.stringify(x.body));
  const rows = await all('select id, removed_at is not null as gone from flow_nodes where flow_id = $1', [v.id]);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.gone])), { [a.id]: false, [b.id]: true, [c.id]: true });
  assert.equal((await one('select current_node_id from contact_flow_state where id = $1', [done.id])).current_node_id, b.id);
  assert.deepEqual(x.body.peopleByStep, { [c.id]: 1 });
  // The old editor does not show removed steps either.
  assert.deepEqual((await oldApi(A.token, `/${v.id}`)).body.nodes.map((n) => n.id), [a.id]);
  assert.equal((await oldApi(A.token, `/${v.id}/nodes/${b.id}`, 'PATCH', { config: { body: 'x' } })).status, 404);

  const y = await publish(await ok(A.token, `/${v.id}`, 'PUT', { version: (await ok(A.token, `/${v.id}`)).version, doc: v.doc }));
  assert.equal(y.status, 200);
  assert.equal((await one('select count(*)::int as n from flow_nodes where flow_id = $1 and removed_at is null', [v.id])).n, 3);
});

test('IGB-140: another account\'s automation is a 404 for everything, and its ids inside a document are refused', async () => {
  const mine = await live(doc([text('mine')], [], { starts: [start({ words: ['mine140'] })] }));
  for (const [url, method, body] of [['', 'GET'], ['', 'PUT', { version: mine.version, doc: {} }], ['/publish', 'POST', { version: mine.version }], ['/pause', 'POST', {}], ['/resume', 'POST'], ['/discard-draft', 'POST', { version: mine.version }], ['/duplicate', 'POST'], ['', 'DELETE']]) {
    assert.equal((await call(B.token, `/${mine.id}${url}`, method, body)).status, 404, `${method} ${url}`);
  }
  assert.equal((await call(A.token, '/not-an-id')).status, 404);
  assert.equal((await one('select status from automation_flows where id = $1', [mine.id])).status, 'active');
  const list = await ok(B.token, '');
  assert.equal(JSON.stringify(list).includes(mine.id), false);

  // A file, a field and a start of the other account.
  const file = await one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, $2, 'secret.pdf', 'application/pdf', 'file', 5) returning id", [A.id, `ig/${uid()}.pdf`]);
  const media = { id: uid(), type: 'send_media', config: { file_id: file.id } };
  const foreign = await create(doc([media], [], { starts: [start({ id: mine.doc.starts[0].id })] }), B.token);
  assert.deepEqual([codes(foreign, media), foreign.files], [['file_missing'], {}]);
  const hi = text('hi');
  const w = await publish(await ok(B.token, `/${foreign.id}`, 'PUT', { version: foreign.version, doc: doc([hi], [], { starts: [start({ id: mine.doc.starts[0].id })] }) }), B.token);
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.notEqual(w.body.doc.starts[0].id, mine.doc.starts[0].id);
  assert.deepEqual(await one('select client_id, flow_id, keywords from ig_rules where id = $1', [mine.doc.starts[0].id]), { client_id: A.id, flow_id: mine.id, keywords: ['mine140'] });
});

test('IGB-141: a step id of another automation or account is refused and nothing is written', async () => {
  const mine = await live(doc([text('keep')]));
  const other = await live(doc([text('other')], [], { starts: [start({ words: ['other141'] })] }));
  const taken = { ...mine.doc.steps[0], config: { body: 'hacked' } };
  for (const token of [A.token, B.token]) {
    const r = await publish(await create(doc([text('first'), taken]), token), token);
    assert.deepEqual([r.status, r.body.code], [409, 'step_id_taken']);
  }
  const w = await ok(A.token, `/${other.id}`, 'PUT', { version: other.version, doc: { ...other.doc, name: 'Changed', steps: [...other.doc.steps, taken] } });
  assert.equal((await publish(w)).status, 409);
  assert.deepEqual(await one('select flow_id, config from flow_nodes where id = $1', [taken.id]), { flow_id: mine.id, config: { body: 'keep' } });
  const flow = await one('select name, draft is not null as draft from automation_flows where id = $1', [other.id]);
  assert.deepEqual(flow, { name: 'Fees', draft: true });
  assert.equal((await one('select count(*)::int as n from flow_nodes n join automation_flows f on f.id = n.flow_id where f.published_at is null and f.draft is not null')).n, 0);
});

test('IGB-139: an Agent reads the list and an automation without files, links or secrets, and changes nothing', async () => {
  const file = await one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, $2, 'fees.pdf', 'application/pdf', 'file', 5) returning id", [A.id, `ig/${uid()}.pdf`]);
  const hook = { id: uid(), type: 'http_request', config: { url: 'https://hooks.example.com/secret-path', method: 'POST', headers: [{ name: 'X-Key', value: 'topsecret' }], body: '{"k":1}' } };
  const [hi, pdf, link] = [text('hi'), { id: uid(), type: 'send_media', config: { file_id: file.id } }, { id: uid(), type: 'send_media', config: { media_type: 'image', media_url: 'https://files.example.com/a.png' } }];
  const v = await create(doc([hi, pdf, link, hook], [go(hi, pdf), go(pdf, link), go(link, hook)]));
  assert.deepEqual(v.doc.steps[3].config.headers, [{ name: 'X-Key', saved: true }]);
  assert.deepEqual(v.files[file.id], { id: file.id, name: 'fees.pdf', kind: 'file', bytes: 5 });
  // A header sent back without its value keeps it; it is stored encrypted.
  await ok(A.token, `/${v.id}`, 'PUT', { version: v.version, doc: v.doc });
  const { draft } = await one('select draft from automation_flows where id = $1', [v.id]);
  assert.equal(require('../src/utils/encryption').decrypt(draft.steps[3].config.headers[0].secret), 'topsecret');

  const seen = JSON.stringify([await ok(agent, ''), await ok(agent, `/${v.id}`)]);
  for (const hidden of ['secret', 'X-Key', 'files.example.com', 'hooks.example.com', file.id]) assert.equal(seen.includes(hidden), false, hidden);
  assert.ok(seen.includes('fees.pdf'));
  for (const [url, method, body] of [['', 'POST', { doc: {} }], [`/${v.id}`, 'PUT', { version: v.version + 1, doc: {} }], [`/${v.id}/publish`, 'POST', { version: v.version + 1 }], [`/${v.id}/pause`, 'POST', {}], [`/${v.id}/resume`, 'POST'], [`/${v.id}/duplicate`, 'POST'], [`/${v.id}/discard-draft`, 'POST', { version: 1 }], [`/${v.id}`, 'DELETE']]) {
    assert.equal((await call(agent, url, method, body)).status, 403, `${method} ${url}`);
  }
});

test('IGB-122: pause and delete name the automations that go here; the people inside finish or are taken out', async () => {
  const target = await live(doc([text('target')], [], { starts: [start({ words: ['target122'] }), start({ words: ['off122'], enabled: false })] }));
  const jump = { id: uid(), type: 'go_to_flow', config: { flow_id: target.id } };
  const user = await create(doc([text('user'), jump], [], { name: 'Uses it' }));
  assert.deepEqual((await ok(A.token, `/${target.id}`)).usedBy, [{ id: user.id, name: 'Uses it' }]);
  const run = await person(target.id, target.doc.steps[0].id);
  const listed = async () => (await ok(A.token, '')).automations.find((x) => x.id === target.id);
  assert.deepEqual([(await listed()).status, (await listed()).peopleInside], ['live', 1]);

  const paused = await ok(A.token, `/${target.id}/pause`, 'POST', {});
  assert.deepEqual([paused.status, paused.peopleInside, paused.stopped, paused.usedBy.length, paused.doc.starts[0].enabled], ['paused', 1, 0, 1, undefined]);
  const answering = async () => (await require('../src/services/igAutomation').enabledRules(A.id)).filter((r) => r.flow_id === target.id).map((r) => r.keywords[0]);
  assert.deepEqual(await answering(), []);
  assert.equal((await call(A.token, `/${target.id}/pause`, 'POST', {})).body.code, 'not_live');
  assert.equal((await ok(A.token, `/${target.id}/resume`, 'POST')).status, 'live');
  assert.deepEqual(await answering(), ['target122'], 'a start that was switched off on its own stays off');

  const stopped = await ok(A.token, `/${target.id}/pause`, 'POST', { stopInside: true });
  assert.deepEqual([stopped.stopped, stopped.peopleInside], [1, 0]);
  assert.equal((await one('select status from contact_flow_state where id = $1', [run.id])).status, 'cancelled');
  assert.deepEqual(await one('select event_type, detail, run_id from flow_events where ig_conversation_id = $1', [run.ig_conversation_id]), { event_type: 'run_ended', detail: { reason: 'automation_paused' }, run_id: run.id });

  assert.equal((await call(A.token, `/${user.id}/pause`, 'POST', {})).body.code, 'not_live');
  assert.equal((await call(A.token, `/${user.id}/resume`, 'POST')).body.code, 'never_live');
  assert.deepEqual(await ok(A.token, `/${target.id}`, 'DELETE'), { deleted: true, usedBy: [{ id: user.id, name: 'Uses it' }] });
  assert.equal((await call(A.token, `/${target.id}`)).status, 404);
});

test('A copy is a new draft with its own step ids', async () => {
  const [a, b] = [text('a'), text('b')];
  const v = await live(doc([a, b], [go(a, b)], { starts: [start({ words: ['copy'] })] }));
  const copy = await ok(A.token, `/${v.id}/duplicate`, 'POST');
  assert.deepEqual([copy.name, copy.status, copy.doc.starts[0].id], ['Fees (copy)', 'draft', undefined]);
  assert.ok(copy.doc.steps.every((s) => ![a.id, b.id].includes(s.id)));
  assert.deepEqual([copy.doc.entry, copy.doc.edges[0].from, copy.doc.edges[0].to], [copy.doc.steps[0].id, copy.doc.steps[0].id, copy.doc.steps[1].id]);
  assert.ok(copy.advice.some((x) => x.code === 'same_word' && x.message.includes('"copy"')));
  assert.equal((await publish(copy)).status, 200, 'the same word is advice, not a problem');
});

test('IGB-145: a file that is gone from storage stops "Go live"; storage being down does not', async () => {
  const file = await one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, $2, 'price.pdf', 'application/pdf', 'file', 5) returning id", [A.id, `ig/${uid()}.pdf`]);
  const pdf = { id: uid(), type: 'send_media', config: { file_id: file.id } };
  const v = await create(doc([pdf]));
  try {
    storageStatus = 404;
    const r = await publish(v);
    assert.deepEqual([r.status, r.body.code, r.body.problems.map((p) => [p.stepId, p.code])], [400, 'not_ready', [[pdf.id, 'file_missing']]]);
    assert.equal((await one('select status from automation_flows where id = $1', [v.id])).status, 'draft');
    storageStatus = 503;
    assert.equal((await publish(v)).status, 200);
    await ok(A.token, `/${v.id}/pause`, 'POST', {});
    storageStatus = 404;
    assert.equal((await call(A.token, `/${v.id}/resume`, 'POST')).status, 400);
  } finally { storageStatus = 200; }
});

const comment = { starts: [start({ kind: 'comment' })] };
test('IGB-055: after a comment every way must come to a text before a file, and only one message without an answer', async () => {
  const file = (over) => ({ id: uid(), type: 'send_media', config: { media_type: 'image', media_url: 'https://files.example.com/a.png', ...over } });
  const check = { id: uid(), type: 'condition', config: { match: 'all', rules: [{ subject: 'has_whatsapp_number', op: 'is_set' }] } };
  const [pic, hi, after1] = [file(), text('hi'), file()];
  const v = await create(doc([check, pic, hi, after1], [go(check, pic, 'true'), go(check, hi, 'false'), go(hi, after1)], comment));
  assert.deepEqual([codes(v, pic), codes(v, hi), codes(v, after1)], [['file_first'], [], []]);
  // The same automation started by a message may begin with the file.
  assert.deepEqual(codes(await create(doc([file()]))), []);

  // Followers skip an invitation, so what comes after it can be the first thing they get.
  const [invite, next] = [text('Follow us?', { skip_followers: true }), file()];
  const w = await create(doc([invite, next], [go(invite, next)], comment));
  assert.deepEqual([codes(w, next), w.advice.filter((x) => x.stepId === invite.id).map((x) => x.code)], [['file_first'], ['invite_first']]);

  const wait = { id: uid(), type: 'delay', config: { duration_minutes: 60 } };
  assert.deepEqual(codes(await create(doc([wait, hi], [go(wait, hi)], comment)), wait), ['message_first']);
  // Nobody answers the question: the "no answer" branch may not send either.
  const ask = { id: uid(), type: 'capture_reply', config: { body: 'Your name?', timeout_minutes: 60 } };
  const late = text('Still there?');
  assert.deepEqual(codes(await create(doc([ask, hi, late], [go(ask, hi), go(ask, late, 'timeout')], comment)), late), ['needs_answer_first']);
});

test('IGB-074: waits add up since their last answer', async () => {
  const wait = (hours) => ({ id: uid(), type: 'delay', config: { duration_minutes: hours * 60 } });
  const [hi, w1, mid, w2, last] = [text('hi'), wait(20), text('mid'), wait(10), text('last')];
  const v = await create(doc([hi, w1, mid, w2, last], [go(hi, w1), go(w1, mid), go(mid, w2), go(w2, last)]));
  assert.deepEqual([codes(v, mid), codes(v, last)], [[], ['waits_too_long']]);
  // With a question between them the count starts again.
  const ask = { id: uid(), type: 'capture_reply', config: { body: 'Your name?' } };
  assert.deepEqual(codes(await create(doc([hi, w1, ask, w2, last], [go(hi, w1), go(w1, ask), go(ask, w2), go(w2, last)]))), []);
  assert.deepEqual(codes(await create(doc([hi, mid], [go(hi, mid), go(mid, hi)]))).includes('loop'), true);
  const long = wait(24);
  assert.deepEqual(codes(await create(doc([long, last], [go(long, last)])), long), ['wait_too_long']);
});

test('IGB-045, IGB-048: letters are counted as sent, with the button names and the person\'s name', async () => {
  const names = Array.from({ length: 13 }, (_, i) => ({ id: `b${i}`, title: `கட்டணம்விவரம்${i}`.slice(0, 20) }));
  const end = text('ok');
  const ask = (body) => ({ id: uid(), type: 'send_interactive_buttons', config: { body, buttons: names } });
  const made = async (step) => codes(await create(doc([step, end], names.map((b) => go(step, end, 'button_id', b.id)))), step);
  assert.deepEqual(await made(ask('x')), []);
  assert.deepEqual(await made(ask('x'.repeat(600))), ['text_too_long']);
  const named = async (n) => codes(await create(doc([text(`${'x'.repeat(n)}{{customer_name}}`)])));
  assert.deepEqual([await named(970), await named(971)], [[], ['text_too_long']]);
});

test('The other blocking checks: start, buttons without a way on, unnamed and double buttons, and Instagram not connected', async () => {
  const bare = await create(doc([text('')], [], { starts: [start({ kind: 'comment', words: [], publicReply: { on: true, texts: [] } })] }));
  assert.deepEqual(codes(bare).sort(), ['no_words', 'public_reply_empty', 'text_empty']);
  assert.equal(bare.problems.find((p) => p.code === 'no_words').start, 0);
  assert.equal((await publish(bare)).status, 400);
  const ask = { id: uid(), type: 'send_interactive_buttons', config: { body: 'Pick', buttons: [{ id: '1', title: 'Yes' }, { id: '2', title: 'yes' }, { id: '3', title: '' }] } };
  assert.deepEqual(codes(await create(doc([ask])), ask).sort(), ['button_empty', 'button_empty', 'button_twice', 'button_unnamed'].sort());
  await pool.query("update ig_accounts set status = 'expired' where client_id = $1", [B.id]);
  const off = await create(doc([text('hi')]), B.token);
  assert.deepEqual(codes(off), ['not_connected']);
  await pool.query("update ig_accounts set status = 'active' where client_id = $1", [B.id]);
  // Mistakes in the document itself are a 400, not a server error.
  for (const bad of [{ steps: [{ id: 'x', type: 'send_text' }] }, { steps: [{ id: uid(), type: 'unknown' }] }, { steps: [{ id: uid(), type: 'send_media', config: { file_id: 'x' } }] }, { starts: [{ kind: 'nope' }] }, { edges: [{ from: uid(), type: 'nope' }] }]) {
    assert.equal((await call(A.token, '', 'POST', { doc: bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await create(doc([text('a\u0000b\ud83d')]))).doc.steps[0].config.body, 'ab');
});

test('IGB-151: old rules and flows stay as they are; a flow with unpublished changes is closed in the old editor', async () => {
  const flow = (await oldApi(A.token, '', 'POST', { name: 'Old flow', channel: 'instagram' })).body;
  const n = (await oldApi(A.token, `/${flow.id}/nodes`, 'POST', { type: 'send_text', config: { body: 'old' } })).body;
  await oldApi(A.token, `/${flow.id}`, 'PATCH', { entry_node_id: n.id, status: 'active' });
  await pool.query("insert into ig_rules (client_id, name, applies_to, keywords, action, reply_text, enabled) values ($1, 'Old rule', 'comment', '{timing}', 'public_reply', 'We open at 9', true)", [A.id]);
  const snapshot = async () => JSON.stringify([
    await all("select * from ig_rules where client_id = $1 and name = 'Old rule'", [A.id]), await all('select * from flow_nodes where flow_id = $1', [flow.id]),
    await one('select name, status, entry_node_id, published_at from automation_flows where id = $1', [flow.id])]);
  const was = await snapshot();

  const { automations } = await ok(A.token, '');
  const seen = (id) => automations.find((x) => x.id === id);
  assert.deepEqual([seen(flow.id).status, seen(flow.id).kind], ['nothing_starts', 'automation']);
  const rule = automations.find((x) => x.name === 'Old rule');
  assert.deepEqual([rule.kind, rule.status, rule.starts[0].words], ['rule', 'live', ['timing']]);
  const v = await ok(A.token, `/${flow.id}`);
  assert.equal(v.doc.steps[0].config.body, 'old');
  await ok(A.token, `/${flow.id}/pause`, 'POST', {});
  const on = await ok(A.token, `/${flow.id}/resume`, 'POST');
  const saved = await ok(A.token, `/${flow.id}`, 'PUT', { version: on.version, doc: { ...v.doc, name: 'New name' } });
  assert.equal(await snapshot(), was);

  for (const [url, method, body] of [['', 'PATCH', { name: 'x' }], [`/nodes/${n.id}`, 'PATCH', { config: { body: 'x' } }], ['/nodes', 'POST', { type: 'end' }]]) {
    const r = await oldApi(A.token, `/${flow.id}${url}`, method, body);
    assert.deepEqual([r.status, r.body.code], [409, 'has_unpublished_changes']);
  }
  const list = (await oldApi(A.token, '')).body;
  assert.equal('draft' in list.find((f) => f.id === flow.id), false);
  await ok(A.token, `/${flow.id}/discard-draft`, 'POST', { version: saved.version });
  // An edit in the old editor makes an open new editor out of date.
  const w = await ok(A.token, `/${flow.id}`);
  assert.equal((await oldApi(A.token, `/${flow.id}/nodes/${n.id}`, 'PATCH', { config: { body: 'newer' } })).status, 200);
  assert.equal((await call(A.token, `/${flow.id}`, 'PUT', { version: w.version, doc: w.doc })).status, 409);
});

test('The list says "Not sending" when automatic replies are off or no account is connected', async () => {
  const v = await live(doc([text('hello')]));
  const status = async () => (await ok(A.token, '')).automations.find((x) => x.id === v.id).status;
  assert.equal(await status(), 'live');
  await pool.query('update ig_settings set auto_paused = true where client_id = $1', [A.id]);
  assert.equal(await status(), 'not_sending');
  await pool.query('update ig_settings set auto_paused = false where client_id = $1', [A.id]);
});

// --- Found by QA ---

const rules = (token, url, method, body) => call(token, url, method, body, '/api/instagram/rules');
const ruleForm = (over = {}) => ({ name: 'Start', appliesTo: 'comment', keywords: ['fees'], action: 'start_flow', enabled: true, replyText: null, replyVariants: null, ...over });
const has = (list, step, code) => list.some((x) => x.stepId === (step?.id ?? null) && x.code === code);
const jumpTo = (id) => ({ id: uid(), type: 'go_to_flow', config: { flow_id: id } });
const put = (v, d) => ok(A.token, `/${v.id}`, 'PUT', { version: v.version, doc: d });
const wait = (hours) => ({ id: uid(), type: 'delay', config: { duration_minutes: hours * 60 } });

test('QA 1: the Rules tab does not change a start while there are unpublished changes; otherwise it is a new version', async () => {
  const v = await live(doc([text('one')], [], { starts: [start({ words: ['qa1'] })] }));
  const w = await live(doc([text('two')], [], { starts: [start({ words: ['qa1b'] })] }));
  const id = v.doc.starts[0].id;
  const form = (flowId, over) => ruleForm({ appliesTo: 'dm', keywords: ['qa1'], flowId, ...over });
  assert.equal((await rules(A.token, `/${id}`, 'PUT', form(v.id, { name: 'Renamed' }))).status, 200);
  assert.equal((await publish(v)).status, 409, 'an open tab is out of date');
  const version = async (x) => (await one('select draft_version from automation_flows where id = $1', [x.id])).draft_version;
  const draft = await put({ ...v, version: await version(v) }, v.doc);
  const before = [await version(v), await version(w)];
  for (const [url, method, body] of [[`/${id}`, 'PUT', form(v.id, { enabled: false })], [`/${id}`, 'PUT', form(w.id)], [`/${w.doc.starts[0].id}`, 'PUT', form(v.id)], [`/${id}`, 'DELETE'], ['', 'POST', form(v.id)]]) {
    const r = await rules(A.token, url, method, body);
    assert.deepEqual([r.status, r.body.code], [409, 'has_unpublished_changes'], `${method} ${url}`);
  }
  assert.deepEqual([await version(v), await version(w)], before, 'a refused edit changes no version');
  assert.equal((await one('select flow_id, enabled from ig_rules where id = $1', [id])).enabled, true);
  await ok(A.token, `/${v.id}/discard-draft`, 'POST', { version: draft.version });
  assert.equal((await rules(A.token, `/${id}`, 'DELETE')).status, 204);
  assert.equal((await rules(A.token, `/${id}`, 'PUT', form(v.id))).status, 404);
});

test('QA 2: a comment start is refused for an automation that begins with a file, allowed when it begins with buttons', async () => {
  const file = { id: uid(), type: 'send_media', config: { media_type: 'image', media_url: 'https://files.example.com/a.png' } };
  const v = await live(doc([file], [], { starts: [start({ words: ['qa2'] })] }));
  const r = await rules(A.token, '', 'POST', ruleForm({ flowId: v.id }));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /first thing must be a message/);
  const off = await rules(A.token, '', 'POST', ruleForm({ flowId: v.id, enabled: false }));
  assert.equal(off.status, 201);
  assert.equal((await rules(A.token, `/${off.body.id}`, 'PUT', ruleForm({ flowId: v.id }))).status, 400);
  const ask = { id: uid(), type: 'send_interactive_buttons', config: { body: 'Pick', buttons: [{ id: 'y', title: 'Yes' }] } };
  const end = text('ok');
  const w = await live(doc([ask, end], [go(ask, end, 'button_id', 'y')], { starts: [start({ words: ['qa2b'] })] }));
  assert.equal((await rules(A.token, '', 'POST', ruleForm({ flowId: w.id, keywords: ['qa2c'] }))).status, 201);
});

test('QA 3: switching a start in the Rules tab keeps its public reply', async () => {
  const reply = { on: true, texts: ['Sent!', 'Check your messages'] };
  const v = await live(doc([text('hi')], [], { starts: [start({ kind: 'comment', words: ['qa3'], publicReply: reply })] }));
  const form = ruleForm({ keywords: ['qa3'], flowId: v.id });
  assert.equal((await rules(A.token, `/${v.doc.starts[0].id}`, 'PUT', { ...form, enabled: false })).status, 200);
  assert.equal((await rules(A.token, `/${v.doc.starts[0].id}`, 'PUT', form)).status, 200);
  assert.deepEqual((await ok(A.token, `/${v.id}`)).doc.starts[0].publicReply, reply);
  const other = await live(doc([text('hi')], [], { starts: [start({ words: ['qa3b'] })] }));
  await rules(A.token, `/${v.doc.starts[0].id}`, 'PUT', { ...form, flowId: other.id });
  assert.equal((await one('select reply_text from ig_rules where id = $1', [v.doc.starts[0].id])).reply_text, null, 'another automation: not its reply');
});

test('QA 4: a step cannot become another kind of step under the same id', async () => {
  const a = text('stays');
  const v = await live(doc([a], [], { starts: [start({ words: ['qa4'] })] }));
  const next = text('next');
  const r = await publish(await put(v, { ...v.doc, steps: [{ id: a.id, type: 'capture_reply', config: { body: 'Name?' } }, next], edges: [go(a, next)] }));
  assert.deepEqual([r.status, r.body.code, r.body.stepId], [409, 'step_type_changed', a.id]);
  assert.deepEqual(await all('select type, config from flow_nodes where flow_id = $1', [v.id]), [{ type: 'send_text', config: { body: 'stays' } }]);
});

test('QA 5: rings and waits are followed into other automations; a question in between is fine', async () => {
  const b1 = text('B');
  let b = await live(doc([b1], [], { name: 'B', starts: [start({ words: ['qa5b'] })] }));
  const [a1, a2] = [text('A'), jumpTo(b.id)];
  const a = await live(doc([a1, a2], [go(a1, a2)], { name: 'A', starts: [start({ words: ['qa5a'] })] }));
  // B back to A: a ring. As a draft only it does not count for A.
  const back = jumpTo(a.id);
  const ring = await put(b, { ...b.doc, steps: [b1, back], edges: [go(b1, back)] });
  assert.deepEqual(codes(ring).filter((c) => c !== 'loop'), []);
  assert.ok(ring.problems.some((p) => p.code === 'loop' && [b1.id, back.id].includes(p.stepId)));
  assert.deepEqual(codes(await ok(A.token, `/${a.id}`)), []);
  // With a comment start too: the first message waits only the first time.
  const comment = await put(ring, { ...ring.doc, starts: [start({ kind: 'comment', words: ['qa5c'] })], steps: [b1, back], edges: [go(b1, back)] });
  assert.ok(codes(comment).includes('loop'));
  // "Back to the main menu" after a question.
  const ask = { id: uid(), type: 'capture_reply', config: { body: 'Anything else?' } };
  const menu = await put(comment, { ...b.doc, steps: [b1, ask, back], edges: [go(b1, ask), go(ask, back)] });
  assert.deepEqual(codes(menu), []);
  // A ring that is wholly over there is named on the step that leads to it.
  b = (await publish(menu)).body;
  await pool.query("insert into flow_edges (client_id, flow_id, from_node_id, to_node_id, condition_type) values ($1, $2, $3, $3, 'timeout')", [A.id, b.id, ask.id]);
  await pool.query("update flow_nodes set config = config || '{\"timeout_minutes\": 5}' where id = $1", [ask.id]);
  assert.deepEqual((await ok(A.token, `/${a.id}`)).problems.map((p) => [p.stepId, p.code]), [[a2.id, 'loop']]);

  const [w1, far] = [wait(20), text('far')];
  const c = await live(doc([w1, far], [go(w1, far)], { starts: [start({ words: ['qa5w'] })] }));
  const [w2, j] = [wait(10), jumpTo(c.id)];
  const d = await create(doc([text('hi'), w2, j], [], { starts: [start({ words: ['qa5x'] })] }));
  const e = await put(d, { ...d.doc, edges: [go(d.doc.steps[0], w2), go(w2, j)] });
  assert.deepEqual(e.problems.map((p) => [p.stepId, p.code]), [[j.id, 'waits_too_long']]);
});

test('QA 6: "Go to" needs an automation that is live; a paused one is advice', async () => {
  const target = await create(doc([text('T')], [], { name: 'T', starts: [start({ words: ['qa6'] })] }));
  const jump = jumpTo(target.id);
  const hi = text('hi');
  const user = await create(doc([hi, jump], [go(hi, jump)], { starts: [start({ words: ['qa6b'] })] }));
  assert.ok(has(user.problems, jump, 'go_to_not_live'));
  const t = (await publish(target)).body;
  assert.deepEqual(codes(await ok(A.token, `/${user.id}`)), []);
  await ok(A.token, `/${t.id}/pause`, 'POST', {});
  const now = await ok(A.token, `/${user.id}`);
  assert.deepEqual([codes(now), has(now.advice, jump, 'go_to_paused')], [[], true]);
  assert.equal((await publish(user)).status, 200);
  await ok(A.token, `/${t.id}`, 'DELETE');
  assert.ok(has((await ok(A.token, `/${user.id}`)).problems, jump, 'go_to_flow_not_found'));
});

test('QA 7: a rule of an old flow that is not active still takes the word, and the advice says so', async () => {
  const flow = await one("insert into automation_flows (client_id, name, status, channel) values ($1, 'Old seven', 'archived', 'instagram') returning id", [A.id]);
  await pool.query("insert into ig_rules (client_id, name, applies_to, keywords, action, flow_id, enabled) values ($1, 'r', 'dm', '{qa7}', 'start_flow', $2, true)", [A.id, flow.id]);
  const paused = await live(doc([text('x')], [], { name: 'New seven', starts: [start({ words: ['qa7'] })] }));
  await ok(A.token, `/${paused.id}/pause`, 'POST', {});
  const v = await create(doc([text('x')], [], { starts: [start({ words: ['qa7'] })] }));
  const said = v.advice.filter((x) => x.code === 'same_word').map((x) => x.message);
  assert.equal(said.length, 1, 'a paused published automation does not take the word');
  assert.match(said[0], /"Old seven".*not active.*no answer/);
});

test('QA 8: {{variables}} count as long as they can get, and a message of only variables is pointed out', async () => {
  const made = async (body) => create(doc([text(body)]));
  const x = (n) => 'x'.repeat(n);
  for (const [body, long] of [[`${x(970)}{{Customer_Name}}`, false], [`${x(971)}{{Customer_Name}}`, true], [`${x(971)}{{customer_name|you}}`, true],
    [`${x(960)}{{customer_name|${x(40)}}}`, false], [`${x(961)}{{customer_name|${x(40)}}}`, true], [`${x(991)}{{customer_phone|${x(10)}}}`, true]]) {
    assert.deepEqual(codes(await made(body)), long ? ['text_too_long'] : [], body.replace(/x{9,}/g, 'x..'));
  }
  const empty = async (body) => (await made(body)).advice.some((a) => a.code === 'may_be_empty');
  assert.deepEqual([await empty('{{customer_name}} {{customer_phone}}'), await empty('{{customer_name|friend}}'), await empty('Hi {{customer_name}}')], [true, false, false]);
});

test('QA 9: unknown {{variables}} are found in public replies, button names and the text for asking again; not in WhatsApp button names', async () => {
  const end = text('ok');
  const ask = { id: uid(), type: 'send_interactive_buttons', config: { body: 'Pick', buttons: [{ id: 'y', title: '{{nope1}}' }] } };
  const q = { id: uid(), type: 'capture_reply', config: { body: 'Name?', retry_body: 'Again {{nope2}}' } };
  const v = await create(doc([ask, q, end], [go(ask, q, 'button_id', 'y'), go(q, end)], { starts: [start({ kind: 'comment', words: ['qa9'], publicReply: { on: true, texts: ['Hi {{customer_name}}', 'See {{nope3}}'] } })] }));
  assert.ok(has(v.problems, ask, 'unknown_variable') && has(v.problems, q, 'unknown_variable'));
  const reply = v.problems.find((p) => p.stepId === null && p.code === 'unknown_variable');
  assert.deepEqual([reply.start, reply.message.includes('nope3')], [0, true]);
  const { validateFlow } = require('../src/services/flowValidation');
  const node = { id: ask.id, type: ask.type, config: ask.config };
  const found = async (channel) => (await validateFlow(pool, A.id, [node], [], channel)).some((i) => i.code === 'unknown_variable');
  assert.deepEqual([await found('whatsapp'), await found('instagram')], [false, true]);
});

test('QA 10: an uploaded file\'s step gets the type of its file, so the old editor accepts it', async () => {
  const files = [];
  for (const [kind, name] of [['file', 'a.pdf'], ['image', 'a.png']]) files.push((await one('insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, $2, $3, $4, $5, 5) returning id', [A.id, `ig/${uid()}`, name, 'x/y', kind])).id);
  const [pdf, pic] = [{ id: uid(), type: 'send_media', config: { file_id: files[0] } }, { id: uid(), type: 'send_media', config: { file_id: files[1], media_type: 'video' } }];
  const v = await create(doc([pdf, pic], [go(pdf, pic)], { starts: [start({ words: ['qa10'] })] }));
  assert.deepEqual(v.doc.steps.map((s) => s.config.media_type), ['document', 'image']);
  // A draft stored before this was filled in.
  await pool.query("update automation_flows set draft = draft #- '{steps,0,config,media_type}' where id = $1", [v.id]);
  assert.equal((await publish(v)).status, 200);
  assert.deepEqual((await oldApi(A.token, `/${v.id}`)).body.issues, []);
});

test('QA 11: STOP words cannot start anything from a message; words asking for a person can, comments are free', async () => {
  const made = async (over) => codes(await create(doc([text('hi')], [], { starts: [start(over)] })));
  assert.deepEqual(await made({ words: ['Stop'] }), ['stop_word']);
  assert.deepEqual(await made({ kind: 'story', words: ['price', 'வேண்டாம்'] }), ['stop_word']);
  assert.deepEqual([await made({ kind: 'comment', words: ['stop'] }), await made({ words: ['agent', 'start', 'stop smoking'] })], [[], []]);
});

test('QA 12: after pause or turn on again, an open tab must load the automation before it can go live', async () => {
  const v = await live(doc([text('hi')], [], { starts: [start({ words: ['qa12'] })] }));
  const paused = await ok(A.token, `/${v.id}/pause`, 'POST', {});
  assert.deepEqual([(await publish(v)).status, paused.version], [409, v.version + 1]);
  assert.equal((await ok(A.token, `/${v.id}`)).status, 'paused');
  const on = await ok(A.token, `/${v.id}/resume`, 'POST');
  assert.equal(on.version, paused.version + 1);
  assert.equal((await publish(paused)).status, 409);
});
