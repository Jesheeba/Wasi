// MC-3b webhook step (http_request, build-docs/features/mc-3-flow-steps.md).
// DB-free. A local http server stands in for the client's https endpoint by
// swapping flowHttp.transport.request (so the URL guard still sees the real
// https URL); the DNS guard is tested through safeLookup with a stubbed
// resolver. Nothing leaves this machine.
process.env.SERVER_SECRET = process.env.SERVER_SECRET || 'local-test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
// No DB here: the run-still-going check before each step (automation-fix-plan.md A1) answers yes.
require('../src/repositories/contactFlowStateRepo').isRunning = async () => true;
// fix plan A4: steps read the contact's field values; this fake db has none.
require('../src/repositories/contactAttributeValuesRepo').listForContact = async () => [];
const http = require('http');
const flowHttp = require('../src/utils/flowHttp');
const flowEngine = require('../src/services/flowEngine');
const { validateFlow } = require('../src/services/flowValidation');
const flowNodesRepo = require('../src/repositories/flowNodesRepo');
const flowEdgesRepo = require('../src/repositories/flowEdgesRepo');
const flowEventsRepo = require('../src/repositories/flowEventsRepo');
const contactAttributesRepo = require('../src/repositories/contactAttributesRepo');
const contactAttributeValuesRepo = require('../src/repositories/contactAttributeValuesRepo');
const messagingService = require('../src/services/messagingService');

function stubAll(t, pairs) {
  for (const [obj, name, impl] of pairs) {
    const original = obj[name];
    obj[name] = impl;
    t.after(() => { obj[name] = original; });
  }
}

// A local target. handler(req, body, res). Returns { port, hits }.
async function target(t, handler) {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { hits.push({ method: req.method, url: req.url, headers: req.headers, body }); handler(req, body, res); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));
  const { port } = server.address();
  stubAll(t, [[flowHttp.transport, 'request', (url, opts, cb) => http.request(
    { host: '127.0.0.1', port, path: url.pathname + url.search, method: opts.method, headers: opts.headers }, cb)]]);
  return { port, hits };
}

const contact = { id: 'contact-1', name: 'Priya "P" K', phone: '919000000001' };
const json = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

// --- AC2: SSRF ---
test('AC2 SSRF: localhost, loopback, metadata, private ranges, IPv6 loopback, http and passwords are refused before any request', async (t) => {
  let called = 0;
  stubAll(t, [[flowHttp.transport, 'request', () => { called++; throw new Error('must not be called'); }]]);
  for (const url of ['https://localhost/x', 'https://api.local/x', 'https://127.0.0.1/x', 'https://169.254.169.254/latest/meta-data',
    'https://10.1.2.3/x', 'https://192.168.1.10/x', 'https://172.16.0.5/x', 'https://[::1]/x', 'http://example.com/x', 'https://user:pass@example.com/x']) {
    const r = await flowHttp.callHttp({ method: 'GET', url }, contact);
    assert.equal(r.ok, false, url);
    assert.ok(r.error, url);
  }
  assert.equal(called, 0);
});

test('AC2 SSRF: a host that resolves to a private address is refused inside the lookup the request uses', async (t) => {
  const lookup = (answers) => (host, opts, cb) => cb(null, answers);
  const run = (answers, options = {}) => new Promise((resolve) => {
    flowHttp.transport.lookup = lookup(answers);
    flowHttp.safeLookup('api.example.com', options, (err, address, family) => resolve({ err, address, family }));
  });
  const original = flowHttp.transport.lookup;
  t.after(() => { flowHttp.transport.lookup = original; });
  assert.equal((await run([{ address: '10.0.0.5', family: 4 }])).err.code, 'BLOCKED');
  assert.equal((await run([{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }])).err.code, 'BLOCKED'); // one bad address is enough
  assert.equal((await run([{ address: 'fd00::1', family: 6 }])).err.code, 'BLOCKED');
  const ok = await run([{ address: '93.184.216.34', family: 4 }]);
  assert.equal(ok.err, null);
  assert.equal(ok.address, '93.184.216.34');
  const all = await run([{ address: '93.184.216.34', family: 4 }], { all: true });
  assert.deepEqual(all.address, [{ address: '93.184.216.34', family: 4 }]);
});

test('AC2 SSRF: the real https.request goes through the guarded lookup (DNS rebinding to a private address fails)', async (t) => {
  stubAll(t, [[flowHttp.transport, 'lookup', (host, opts, cb) => cb(null, [{ address: '10.0.0.7', family: 4 }])]]);
  const r = await flowHttp.callHttp({ method: 'GET', url: 'https://rebind.example.com/x' }, contact, { timeoutMs: 3000 });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'That address is not reachable from the internet.');
});

test('AC2 SSRF: a redirect is not followed (the internal address is never called)', async (t) => {
  const { hits } = await target(t, (req, body, res) => {
    if (req.url === '/start') { res.writeHead(302, { Location: 'https://169.254.169.254/latest' }); res.end(); } else json(res, 200, { secret: true });
  });
  const r = await flowHttp.callHttp({ method: 'GET', url: 'https://api.example.com/start' }, contact);
  assert.equal(r.ok, false);
  assert.equal(r.status, 302);
  assert.match(r.error, /redirect, which is not followed/);
  assert.deepEqual(hits.map((h) => h.url), ['/start']);
});

// --- Failure modes ---
test('edge: timeout, oversize answer and a 5xx are failures with a reason', async (t) => {
  await target(t, (req, body, res) => {
    if (req.url === '/slow') return; // never answers
    if (req.url === '/big') { res.writeHead(200); res.end('x'.repeat(flowHttp.MAX_BYTES + 10)); return; }
    json(res, 503, { error: 'down' });
  });
  const slow = await flowHttp.callHttp({ method: 'GET', url: 'https://api.example.com/slow' }, contact, { timeoutMs: 200 });
  assert.match(slow.error, /No answer within/);
  const big = await flowHttp.callHttp({ method: 'GET', url: 'https://api.example.com/big' }, contact);
  assert.match(big.error, /larger than 64 KB/);
  const down = await flowHttp.callHttp({ method: 'GET', url: 'https://api.example.com/down' }, contact);
  assert.deepEqual([down.ok, down.status, down.error], [false, 503, 'The address answered 503.']);
});

test('AC1 POST sends the JSON body with placeholders escaped, decrypted headers, and the phone in the URL', async (t) => {
  const { hits } = await target(t, (req, body, res) => json(res, 200, { ok: true }));
  const headers = flowHttp.sealHeaders([{ name: 'X-Api-Key', value: 'sk_live_123' }]);
  const r = await flowHttp.callHttp({
    method: 'POST', url: 'https://api.example.com/leads?phone={{customer_phone}}', headers,
    body: '{"name": "{{customer_name}}", "source": "wasi"}',
  }, contact);
  assert.equal(r.ok, true);
  assert.equal(hits[0].url, '/leads?phone=919000000001');
  assert.equal(hits[0].headers['x-api-key'], 'sk_live_123');
  assert.equal(hits[0].headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(hits[0].body), { name: 'Priya "P" K', source: 'wasi' });
});

// --- Secrets ---
test('AC1 header values are stored encrypted, never returned, and kept when sent back without a value', () => {
  const sealed = flowHttp.sealHeaders([{ name: 'Authorization', value: 'Bearer abc' }]);
  assert.ok(sealed[0].secret && !JSON.stringify(sealed).includes('Bearer abc'));
  const masked = flowHttp.maskNode({ type: 'http_request', config: { url: 'https://x.example', headers: sealed } });
  assert.deepEqual(masked.config.headers, [{ name: 'Authorization', saved: true }]);
  assert.ok(!JSON.stringify(masked).includes(sealed[0].secret));
  const kept = flowHttp.sealHeaders([{ name: 'Authorization', saved: true }], sealed);
  assert.equal(kept[0].secret, sealed[0].secret);
  const renamed = flowHttp.sealHeaders([{ name: 'X-Token', saved: true }], sealed);
  assert.deepEqual(renamed, [{ name: 'X-Token' }]); // a renamed header needs its value again
  assert.equal(flowHttp.maskNode({ type: 'send_text', config: { body: 'x' } }).config.body, 'x');
});

test('edge: config checks', () => {
  const ok = { method: 'POST', url: 'https://api.example.com/x', headers: flowHttp.sealHeaders([{ name: 'X-Key', value: 'v' }]), body: '{"a": "{{customer_name}}"}', save: [{ path: 'order.status', attribute_id: 'a1' }] };
  assert.deepEqual(flowHttp.checkHttpConfig(ok, new Set(['a1'])), []);
  const has = (c, re) => flowHttp.checkHttpConfig({ ...ok, ...c }, new Set(['a1'])).some((p) => re.test(p));
  assert.ok(has({ method: 'PUT' }, /GET or POST/));
  assert.ok(has({ url: 'http://api.example.com' }, /https:\/\//));
  assert.ok(has({ url: 'https://10.0.0.1/x' }, /not reachable/));
  assert.ok(has({ body: '{bad json' }, /not valid JSON/));
  assert.ok(has({ headers: [{ name: 'Host', secret: 'x' }] }, /set by Wasi/));
  assert.ok(has({ headers: [{ name: 'X-Key' }] }, /has no value/));
  assert.ok(has({ save: [{ path: 'a b', attribute_id: 'a1' }] }, /not a valid answer path/));
  assert.ok(has({ save: [{ path: 'a', attribute_id: 'gone' }] }, /no longer exists/));
});

// --- Engine ---
// Run as flowRunner does (inRunner): from the webhook a webhook step waits for the
// runner instead (fix plan B8, automationMergeAndPayloads TC-0570).
const RUNNER_CHAT = { id: 'chat', inRunner: true };
function graph(t, nodes, edges) {
  const events = [];
  const sends = [];
  stubAll(t, [
    [flowNodesRepo, 'findById', async (db, c, id) => nodes[id] || null],
    [flowEdgesRepo, 'listForNode', async (db, c, id) => edges.filter((e) => e.from === id).map((e) => ({ condition_type: e.type, to_node_id: e.to }))],
    [flowEventsRepo, 'record', async (db, ev) => { events.push(ev); }],
    [messagingService, 'sendChatMessage', async (db, c, chat, msg) => { sends.push(msg.body); return {}; }],
  ]);
  return { events, sends };
}
const CITY = { id: 'attr-city', name: 'city', type: 'text' };
const AGE = { id: 'attr-age', name: 'age', type: 'number' };
const webhook = (save, extra = {}) => ({ id: 'h', type: 'http_request', config: { method: 'GET', url: 'https://api.example.com/lookup', save, ...extra } });
const branches = [{ from: 'h', to: 'ok', type: 'success' }, { from: 'h', to: 'bad', type: 'failure' }];
const texts = { ok: { id: 'ok', type: 'send_text', config: { body: 'OK' } }, bad: { id: 'bad', type: 'send_text', config: { body: 'Sorry' } } };

test('AC1 engine: success saves mapped values (skipping a wrong type), follows Succeeded, and logs no bodies', async (t) => {
  await target(t, (req, body, res) => json(res, 200, { customer: { city: 'Chennai', age: 'thirty' }, token: 'resp-secret' }));
  const saved = [];
  stubAll(t, [
    [contactAttributesRepo, 'findById', async (db, c, id) => ({ [CITY.id]: CITY, [AGE.id]: AGE }[id] || null)],
    [contactAttributeValuesRepo, 'upsert', async (db, c, contactId, attrId, value) => { saved.push([attrId, value]); }],
  ]);
  const { events, sends } = graph(t, { h: webhook([{ path: 'customer.city', attribute_id: CITY.id }, { path: 'customer.age', attribute_id: AGE.id }, { path: 'missing.x', attribute_id: CITY.id }]), ...texts }, branches);
  await flowEngine.runToRest({}, 'c1', contact, RUNNER_CHAT, 'f1', 'h');
  assert.deepEqual(sends, ['OK']);
  assert.deepEqual(saved, [[CITY.id, 'Chennai']]);
  const ev = events.find((e) => e.eventType === 'http_requested');
  assert.deepEqual(ev.detail, {
    method: 'GET', host: 'api.example.com', status: 200, ok: true, error: null, saved: ['city'],
    skipped: [{ path: 'customer.age', reason: 'not a valid number' }, { path: 'missing.x', reason: 'not in the answer' }],
  });
  assert.ok(!JSON.stringify(events).includes('resp-secret'));
});

test('AC1 engine: a 500, or a non-JSON answer when values must be saved, follows Failed', async (t) => {
  await target(t, (req, body, res) => {
    if (req.url === '/text') { res.writeHead(200); res.end('hello'); } else json(res, 500, {});
  });
  const { events, sends } = graph(t, { h: webhook([]), ...texts }, branches);
  await flowEngine.runToRest({}, 'c1', contact, RUNNER_CHAT, 'f1', 'h');
  const nodes2 = { h: webhook([{ path: 'a', attribute_id: CITY.id }], { url: 'https://api.example.com/text' }), ...texts };
  const g2 = graph(t, nodes2, branches);
  await flowEngine.runToRest({}, 'c1', contact, RUNNER_CHAT, 'f1', 'h');
  assert.deepEqual(sends, ['Sorry']);
  assert.deepEqual(g2.sends, ['Sorry']);
  assert.match(g2.events.find((e) => e.eventType === 'http_requested').detail.error, /not JSON/);
  assert.equal(events.find((e) => e.eventType === 'http_requested').detail.status, 500);
});

test('edge: a failure with no Failed branch ends the flow; edge legality', async (t) => {
  const { sends } = graph(t, { h: webhook([], { url: 'https://127.0.0.1/x' }) }, []);
  assert.deepEqual(await flowEngine.runToRest({}, 'c1', contact, RUNNER_CHAT, 'f1', 'h'), { nodeId: 'h', status: 'completed' });
  assert.deepEqual(sends, []);
  assert.ok(flowEngine.isEdgeTypeLegalForNode('http_request', 'success'));
  assert.ok(flowEngine.isEdgeTypeLegalForNode('http_request', 'failure'));
  assert.ok(!flowEngine.isEdgeTypeLegalForNode('http_request', 'always'));
});

test('activation check: a broken webhook blocks activation', async (t) => {
  stubAll(t, [[contactAttributesRepo, 'list', async () => [CITY]]]);
  const issues = await validateFlow({}, 'c1', [webhook([{ path: 'x', attribute_id: 'gone' }], { url: 'https://localhost/x' })], []);
  assert.deepEqual(issues.map((i) => i.code), ['http_request_invalid', 'http_request_invalid']);
});
