// B1 automation-stuck-runs + B2 automation-no-double-send (build-docs/features/
// automation-fix-plan.md) and the Instagram run cases IGB-052/069/071/095/104/105.
// Names start with the case ids in unified-flow-builder/test-cases-*.md (TC-) and
// instagram-flow-builder/test-cases.md (IGB-).
// Real embedded Postgres, the real signed WhatsApp webhook, two real pools for the
// races. WhatsApp sends are recorded by the harness; Instagram's Graph calls are faked.
const crypto = require('crypto');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h; let repo; let ig; let igSteps; let account; let otherPool; let harnessSend;
let graph = []; let graphAnswer = null; // graphAnswer(call) -> { status, body } to refuse
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(check, what) {
  for (let i = 0; i < 200; i += 1) { const v = await check(); if (v) return v; await sleep(25); }
  throw new Error(`timed out waiting for ${what}`);
}

before(async () => {
  h = await startHarness('runsafety');
  repo = require('../src/repositories/contactFlowStateRepo');
  ig = require('../src/services/instagramService');
  igSteps = require('../src/services/igFlowSteps');
  otherPool = new (require('pg').Pool)({ connectionString: h.pgServer.url });
  harnessSend = h.messagingService.sendChatMessage;
  await h.pool.query('update clients set instagram_enabled = true where id = $1', [h.clientId]);
  account = await h.one(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'runsafety', $3, true) returning *",
    [h.clientId, `1785${h.stamp}`, require('../src/utils/encryption').encrypt('tok')]
  );
  const real = global.fetch;
  global.fetch = async (url, opts = {}) => {
    if (!/graph\.(facebook|instagram)\.com/.test(String(url))) return real(url, opts);
    if ((opts.method || 'GET') !== 'POST') return { ok: true, status: 200, json: async () => ({ username: 'someone' }) };
    const call = { url: String(url), body: opts.body ? JSON.parse(opts.body) : null };
    const refused = await graphAnswer?.(call);
    if (refused) return { ok: false, status: refused.status || 400, json: async () => refused.body };
    graph.push(call);
    return { ok: true, status: 200, json: async () => ({ message_id: `mid.out.${crypto.randomUUID()}` }) };
  };
});
beforeEach(async () => {
  graph = []; graphAnswer = null;
  h.messagingService.sendChatMessage = harnessSend;
  await h.pool.query("delete from ig_sends where client_id = $1 and body = 'filler'", [h.clientId]);
  await h.pool.query('delete from ig_settings where client_id = $1', [h.clientId]);
});
after(async () => { await otherPool?.end(); if (h) h.messagingService.sendChatMessage = harnessSend; await h?.stop(); });

const btn = (id, title = id) => ({ id, title });
const buttonsNode = (body, ...ids) => ({ type: 'send_interactive_buttons', config: { body, buttons: ids.map((i) => btn(i)) } });
const text = (body) => ({ type: 'send_text', config: { body } });
const attribute = (name) => h.one("insert into contact_attributes (client_id, name, type) values ($1, $2, 'text') returning *", [h.clientId, `${name} ${crypto.randomUUID().slice(0, 8)}`]);
const ended = (events) => events.filter((e) => e.event_type === 'run_ended').map((e) => e.detail.reason);
// Every WhatsApp send takes this long, so two webhooks really overlap.
const slowSends = (ms) => { h.messagingService.sendChatMessage = async (...a) => { const r = await harnessSend(...a); await sleep(ms); return r; }; };

// --- Instagram helpers ---
let n = 0;
const person = async (extra = 'now()') => h.one(
  `insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_inbound_at) values ($1, $2, $3, 'visitor', ${extra}) returning *`,
  [h.clientId, account.id, `IGP${h.stamp}${n += 1}`]
);
const comment = (conv) => h.one(
  `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, text, media_id, occurred_at)
   values ($1, $2, $3, 'comment', $4, $5, 'price', 'M1', now()) returning *`,
  [h.clientId, account.id, conv.id, `c.${crypto.randomUUID()}`, conv.ig_user_id]
);
const igChat = async (conv, event = null) => igSteps.igChat(account, await h.one('select * from ig_conversations where id = $1', [conv.id]), event);
const flowRow = (flow) => h.one('select * from automation_flows where id = $1', [flow.id]);
const startIg = async (flow, conv, event = null) => h.flowEngine.startFlow(h.pool, h.clientId, igSteps.igContact(conv), await igChat(conv, event), await flowRow(flow));
const dmIg = async (conv, said, payload) => h.flowEngine.evaluateInstagram(h.pool, h.clientId, igSteps.igContact(conv), await igChat(conv),
  { text: said, raw: { message: { text: said, ...(payload ? { quick_reply: { payload } } : {}) } } });
const igRun = (conv) => h.one('select * from contact_flow_state where ig_conversation_id = $1 order by created_at desc limit 1', [conv.id]);
const igEvents = (conv) => h.all('select event_type, node_id, detail from flow_events where ig_conversation_id = $1 order by created_at, id', [conv.id]);
const igTexts = () => graph.map((g) => g.body?.message?.text).filter(Boolean);
const igDue = async (conv) => { await h.pool.query("update contact_flow_state set due_at = now() - interval '1 minute' where ig_conversation_id = $1 and status = 'active'", [conv.id]); await h.flowRunner.tick(); };

// ------------------------------------------------------------------ B1: stuck runs

const askFlow = async (trigger) => {
  const flow = await h.buildFlow(`ask ${trigger}`, { ask: buttonsNode('Pick one', 'yes', 'no'), ok: text('Thanks') }, [['ask', 'ok', 'button_id', 'yes']]);
  await h.rule(trigger, { flowId: flow.id });
  return flow;
};
const backdate = (phone, sql) => h.contact(phone).then((c) => h.pool.query(`update contact_flow_state set ${sql} where contact_id = $1`, [c.id]));

test('TC-0285: a run waiting for an answer for over 7 days ends as expired; one of 6 days keeps waiting', async () => {
  const [old, young] = [h.newPhone(), h.newPhone()];
  await askFlow('exp1');
  for (const p of [old, young]) await h.inbound(p, 'exp1');
  await backdate(old, "waiting_since = now() - interval '7 days 1 hour'");
  await backdate(young, "waiting_since = now() - interval '6 days'");
  await repo.expireOld(h.pool);
  assert.equal((await h.run(old)).status, 'cancelled');
  assert.deepEqual(ended(await h.events(old)), ['expired']);
  assert.equal((await h.events(old)).at(-1).detail.why, 'no_answer');
  assert.equal((await h.run(young)).status, 'active');
  assert.deepEqual(await h.sentTo(old), ['Pick one'], 'nothing is sent for it');
});

test('TC-0684: a late answer is an ordinary message, even before the sweep ran: rules start fresh', async () => {
  const phone = h.newPhone();
  await askFlow('late1');
  await h.rule('fees', { action: 'Fees are 500' });
  await h.inbound(phone, 'late1');
  await backdate(phone, "waiting_since = now() - interval '8 days'");
  await h.inbound(phone, { buttonId: 'yes', buttonTitle: 'yes' });
  assert.deepEqual(await h.sentTo(phone), ['Pick one'], 'the old question is not answered');
  assert.deepEqual(ended(await h.events(phone)), ['expired']);
  await h.inbound(phone, 'late1');
  assert.deepEqual(await h.sentTo(phone), ['Pick one', 'Pick one'], 'the same keyword starts the flow again');
});

test('TC-0294 / TC-0324 / TC-0292: a run left on an automatic step with no due time ends; waits with a due time, and an Instagram run resting for the first DM, stay', async () => {
  const phone = h.newPhone(); const waiting = h.newPhone();
  const flow = await h.buildFlow('left', { hi: text('Hi'), wait: { type: 'delay', config: { duration_minutes: 20160 } }, later: text('Later') }, [['hi', 'wait', 'always'], ['wait', 'later', 'always']]);
  await h.rule('left1', { flowId: flow.id });
  for (const p of [phone, waiting]) await h.inbound(p, 'left1');
  // What the previous version left behind after a restart in the middle of startFlow.
  await backdate(phone, `status = 'active', current_node_id = '${flow.nodes.hi}', due_at = null, waiting_since = null, updated_at = now() - interval '2 days'`);
  await backdate(waiting, "updated_at = now() - interval '9 days'");
  const conv = await person();
  const igFlow = await h.buildFlow('ig rest', { a: text('Reply YES'), b: text('Here it is') }, [['a', 'b', 'always']], { channel: 'instagram' });
  await startIg(igFlow, conv, await comment(conv));
  await h.pool.query("update contact_flow_state set updated_at = now() - interval '3 days', waiting_since = now() - interval '3 days' where ig_conversation_id = $1", [conv.id]);
  await repo.expireOld(h.pool);
  assert.equal((await h.run(phone)).status, 'cancelled');
  assert.equal((await h.events(phone)).at(-1).detail.why, 'no_next_time');
  assert.equal((await h.run(waiting)).status, 'active', 'a 14 day wait is not stuck');
  assert.equal((await igRun(conv)).status, 'active', 'the Instagram run still waits for the DM');
});

test('B1 first sweep: many old runs end in batches, two sweeps at once end each run once, nothing is sent and nobody is flagged', async () => {
  const phone = h.newPhone();
  const flow = await askFlow('many1');
  await h.inbound(phone, 'many1');
  const sentBefore = h.sends.length;
  const contacts = await h.all("insert into contacts (client_id, name, phone) select $1, 'Old', '88' || (10000000 + g)::text from generate_series(1, 60) g returning id", [h.clientId]);
  await h.pool.query(
    `insert into contact_flow_state (client_id, contact_id, flow_id, current_node_id, waiting_since)
     select $1, unnest($2::uuid[]), $3, $4, now() - interval '30 days'`, [h.clientId, contacts.map((c) => c.id), flow.id, flow.nodes.ask]);
  assert.equal(await repo.expireOld(h.pool, { limit: 25 }), 25, 'one batch');
  const [a, b] = await Promise.all([repo.expireOld(h.pool, { limit: 50 }), repo.expireOld(otherPool, { limit: 50 })]);
  assert.equal(a + b, 35, 'two servers share the rest');
  const { count } = await h.one("select count(*)::int as count from flow_events where event_type = 'run_ended' and contact_id = any($1)", [contacts.map((c) => c.id)]);
  assert.equal(count, 60);
  assert.equal(h.sends.length, sentBefore);
  assert.equal((await h.one('select count(*)::int as c from chats where client_id = $1 and ai_handover_reason is not null', [h.clientId])).c, 0);
  assert.equal((await h.run(phone)).status, 'active');
});

test('B1: the flow runner itself runs the sweep', async () => {
  const phone = h.newPhone();
  await askFlow('sweep1');
  await h.inbound(phone, 'sweep1');
  await backdate(phone, "waiting_since = now() - interval '8 days'");
  h.flowRunner.SWEEP.lastAt = 0;
  await h.flowRunner.tick();
  assert.equal((await h.run(phone)).status, 'cancelled');
});

// ------------------------------------------------------------- B2: one next step

test('TC-0333 / TC-0670: a double tap on two connections at once runs the branch once', async () => {
  const phone = h.newPhone();
  const flow = await h.buildFlow('double', { ask: buttonsNode('Pick one', 'yes'), a: text('Branch'), next: buttonsNode('Next?', 'more') }, [['ask', 'a', 'button_id', 'yes'], ['a', 'next', 'always'], ['next', 'a', 'button_id', 'more']]);
  await h.rule('double1', { flowId: flow.id });
  await h.inbound(phone, 'double1');
  slowSends(200);
  await Promise.all([1, 2, 3].map(() => h.inbound(phone, { buttonId: 'yes', buttonTitle: 'yes' })));
  assert.deepEqual(await h.sentTo(phone), ['Pick one', 'Branch', 'Next?']);
  const run = await h.run(phone);
  assert.equal(run.status, 'active');
  assert.equal(run.current_node_id, flow.nodes.next);
  const busy = (await h.events(phone)).filter((e) => e.event_type === 'unmatched_input');
  assert.deepEqual(busy.map((e) => e.detail.busy), [true, true], 'the other two are kept in the log, not used as answers');
});

test('TC-0336: three quick texts at a question: one is stored, the rest are not', async () => {
  const phone = h.newPhone();
  const [a1, a2] = [await attribute('city'), await attribute('area')];
  const flow = await h.buildFlow('quick', {
    city: { type: 'capture_reply', config: { body: 'City?', attribute_id: a1.id } }, area: { type: 'capture_reply', config: { body: 'Area?', attribute_id: a2.id } }, bye: text('Bye'),
  }, [['city', 'area', 'always'], ['area', 'bye', 'always']]);
  await h.rule('quick1', { flowId: flow.id });
  await h.inbound(phone, 'quick1');
  slowSends(200);
  await Promise.all(['Chennai', 'please', 'hello?'].map((m) => h.inbound(phone, m)));
  assert.deepEqual(await h.sentTo(phone), ['City?', 'Area?']);
  const values = await h.all('select attribute_id from contact_attribute_values where contact_id = $1', [(await h.contact(phone)).id]);
  assert.deepEqual(values.map((v) => v.attribute_id), [a1.id], 'only the first question has an answer');
});

test('TC-0337: a message arriving while the first messages still go out does not answer the first step', async () => {
  const phone = h.newPhone();
  const attr = await attribute('name');
  const flow = await h.buildFlow('opening', { hi: text('Welcome'), ask: { type: 'capture_reply', config: { body: 'Name?', attribute_id: attr.id } }, bye: text('Bye') }, [['hi', 'ask', 'always'], ['ask', 'bye', 'always']]);
  await h.rule('opening1', { flowId: flow.id });
  slowSends(300);
  const first = h.inbound(phone, 'opening1');
  await until(async () => (await h.run(phone))?.status === 'processing', 'the run to start');
  await h.inbound(phone, 'hello?');
  await first;
  assert.deepEqual(await h.sentTo(phone), ['Welcome', 'Name?']);
  assert.equal((await h.run(phone)).status, 'active');
});

test('TC-0334 / TC-0310: a tap in the second the timeout fires: one branch only', async () => {
  const phone = h.newPhone();
  const flow = await h.buildFlow('timeout', { ask: { type: 'send_interactive_buttons', config: { body: 'Pick one', timeout_minutes: 5, buttons: [btn('yes')] } }, yes: text('Yes path'), late: text('Too late') },
    [['ask', 'yes', 'button_id', 'yes'], ['ask', 'late', 'timeout']]);
  await h.rule('timeout1', { flowId: flow.id });
  await h.inbound(phone, 'timeout1');
  await backdate(phone, "due_at = now() - interval '1 second'");
  slowSends(200);
  await Promise.all([h.flowRunner.tick(), h.inbound(phone, { buttonId: 'yes', buttonTitle: 'yes' }), h.flowRunner.tick()]);
  const sent = await h.sentTo(phone);
  assert.equal(sent.length, 2, sent.join(' | '));
  assert.equal((await h.run(phone)).status, 'completed');
});

test('B2: two runners on two connections never claim the same due run, and the limit holds', async () => {
  const flow = await h.buildFlow('claims', { w: { type: 'delay', config: { duration_minutes: 5 } } });
  const contacts = await h.all("insert into contacts (client_id, name, phone) select $1, 'Due', '77' || (10000000 + g)::text from generate_series(1, 40) g returning id", [h.clientId]);
  await h.pool.query(`insert into contact_flow_state (client_id, contact_id, flow_id, current_node_id, due_at)
     select $1, unnest($2::uuid[]), $3, $4, now() - interval '1 minute'`, [h.clientId, contacts.map((c) => c.id), flow.id, flow.nodes.w]);
  const got = (await Promise.all([repo.claimDueBatch(h.pool, 15), repo.claimDueBatch(otherPool, 15)])).flat();
  assert.ok(got.length <= 30);
  assert.equal(new Set(got.map((r) => r.id)).size, got.length);
  await h.pool.query('delete from contact_flow_state where flow_id = $1', [flow.id]);
});

test('IGB-069: two Instagram messages at the same moment give one next step', async () => {
  const conv = await person();
  const flow = await h.buildFlow('ig double', { ask: buttonsNode('Pick one', 'yes'), a: text('Branch A'), next: buttonsNode('More?', 'yes') }, [['ask', 'a', 'button_id', 'yes'], ['a', 'next', 'always'], ['next', 'a', 'button_id', 'yes']], { channel: 'instagram' });
  await startIg(flow, conv);
  graphAnswer = async () => { await sleep(150); return null; };
  const out = await Promise.all([dmIg(conv, 'yes'), dmIg(conv, 'yes')]);
  assert.equal(igTexts().filter((t) => t === 'Branch A').length, 1);
  assert.equal(igTexts().length, 3);
  assert.deepEqual(out.map((o) => o.outcome.how).sort(), ['flow_continued', 'unmatched_input'], 'the AI stays silent for the second one');
});

// --------------------------------------------------------- B2: restart in the middle

// The process "stops" while a step's message is out but not saved: the send never answers.
function stopAfterSending(body) {
  let release;
  const never = new Promise((r) => { release = r; });
  h.messagingService.sendChatMessage = async (...a) => { const r = await harnessSend(...a); if (a[3].body === body) await never; return r; };
  return () => { h.messagingService.sendChatMessage = harnessSend; release(); };
}
const leaseOver = (phone) => backdate(phone, "updated_at = now() - interval '6 minutes'");

test('TC-0320 / IGB-105: stopped after sending: after the lease the run goes on without sending that message again', async () => {
  const phone = h.newPhone();
  const flow = await h.buildFlow('crash', { w: { type: 'delay', config: { duration_minutes: 5 } }, a: text('Once'), b: text('After'), ask: buttonsNode('Pick one', 'yes') }, [['w', 'a', 'always'], ['a', 'b', 'always'], ['b', 'ask', 'always']]);
  await h.rule('crash1', { flowId: flow.id });
  await h.inbound(phone, 'crash1');
  await backdate(phone, "due_at = now() - interval '1 minute'");
  const wake = stopAfterSending('Once');
  const dead = h.flowRunner.tick();
  await until(async () => (await h.sentTo(phone)).includes('Once'), 'the message to go out');
  await h.flowRunner.tick();
  assert.deepEqual(await h.sentTo(phone), ['Once'], 'the claim still holds');
  await leaseOver(phone);
  await h.flowRunner.tick();
  assert.deepEqual(await h.sentTo(phone), ['Once', 'After', 'Pick one']);
  assert.ok((await h.events(phone)).some((e) => e.detail.interrupted), 'the interrupted step is in the log');
  assert.equal((await h.run(phone)).current_node_id, flow.nodes.ask);
  wake(); await dead; // the first pass wakes up again: it lost the run
  assert.deepEqual(await h.sentTo(phone), ['Once', 'After', 'Pick one']);
  assert.equal((await h.run(phone)).status, 'active');
});

test('TC-0324 / TC-0325 / IGB-104: stopped while the flow was starting, and again while an answer was handled', async () => {
  const phone = h.newPhone();
  const flow = await h.buildFlow('restart', { hi: text('Hello'), ask: buttonsNode('Pick one', 'yes'), done: text('Done'), last: text('Last') }, [['hi', 'ask', 'always'], ['ask', 'done', 'button_id', 'yes'], ['done', 'last', 'always']]);
  await h.rule('restart1', { flowId: flow.id });
  let wake = stopAfterSending('Pick one');
  const starting = h.inbound(phone, 'restart1');
  await until(async () => (await h.sentTo(phone)).length === 2, 'both messages');
  await leaseOver(phone);
  await h.flowRunner.tick();
  assert.deepEqual(await h.sentTo(phone), ['Hello', 'Pick one'], 'nothing twice');
  assert.equal((await h.run(phone)).current_node_id, flow.nodes.ask);
  assert.equal((await h.run(phone)).status, 'active', 'it rests at the question');
  wake(); await starting;

  wake = stopAfterSending('Done');
  const answering = h.inbound(phone, { buttonId: 'yes', buttonTitle: 'yes' });
  await until(async () => (await h.sentTo(phone)).includes('Done'), 'the branch');
  await h.inbound(phone, { buttonId: 'yes', buttonTitle: 'yes' }); // they tap again: nothing
  await leaseOver(phone);
  await h.flowRunner.tick();
  wake(); await answering;
  assert.deepEqual(await h.sentTo(phone), ['Hello', 'Pick one', 'Done', 'Last']);
  assert.equal((await h.run(phone)).status, 'completed');
});

test('B2: stopped after the run was taken but before anything went out: the step is done, once', async () => {
  const phone = h.newPhone();
  const flow = await h.buildFlow('before', { ask: buttonsNode('Pick one', 'yes'), done: text('Done') }, [['ask', 'done', 'button_id', 'yes']]);
  await h.rule('before1', { flowId: flow.id });
  await h.inbound(phone, 'before1');
  const c = await h.contact(phone);
  const run = await h.run(phone);
  await repo.advance(h.pool, { clientId: h.clientId, contactId: c.id, expectedNodeId: run.current_node_id, expectedVersion: run.version, nodeId: run.current_node_id, status: 'processing',
    context: { at: { nodeId: flow.nodes.done, flowId: flow.id, started: false } } });
  await leaseOver(phone);
  await h.flowRunner.tick();
  assert.deepEqual(await h.sentTo(phone), ['Pick one', 'Done']);
});

test('TC-0321: a step that takes longer than the lease keeps its run while the process is alive', async () => {
  const phone = h.newPhone();
  const flow = await h.buildFlow('slow', { w: { type: 'delay', config: { duration_minutes: 5 } }, a: text('Slow'), b: text('End') }, [['w', 'a', 'always'], ['a', 'b', 'always']]);
  await h.rule('slow1', { flowId: flow.id });
  await h.inbound(phone, 'slow1');
  await backdate(phone, "due_at = now() - interval '1 minute'");
  const was = repo.HEARTBEAT.ms; repo.HEARTBEAT.ms = 40;
  const wake = stopAfterSending('Slow');
  const pass = h.flowRunner.tick();
  try {
    await until(async () => (await h.sentTo(phone)).includes('Slow'), 'the slow step');
    await leaseOver(phone);
    await sleep(250); // the heartbeat renews the claim
    await h.flowRunner.tick();
    assert.deepEqual(await h.sentTo(phone), ['Slow'], 'nobody else took it');
  } finally { repo.HEARTBEAT.ms = was; wake(); await pass; }
  assert.deepEqual(await h.sentTo(phone), ['Slow', 'End']);
  assert.equal((await h.run(phone)).status, 'completed');
});

test('IGB-104: Instagram, stopped after the private reply: the run rests for their DM, which continues it', async () => {
  const conv = await person('null');
  const flow = await h.buildFlow('ig crash', { a: text('Reply YES to get it'), b: text('Here it is') }, [['a', 'b', 'always']], { channel: 'instagram' });
  const event = await comment(conv);
  let wake; const never = new Promise((r) => { wake = r; });
  let out = 0;
  graphAnswer = async () => { out += 1; await never; return null; };
  const starting = startIg(flow, conv, event);
  await until(() => out === 1, 'the private reply');
  graphAnswer = null;
  await h.pool.query("update contact_flow_state set updated_at = now() - interval '6 minutes' where ig_conversation_id = $1", [conv.id]);
  await h.flowRunner.tick();
  assert.equal(graph.length, 0, 'no second private reply, no DM outside the window');
  assert.equal((await igRun(conv)).status, 'active');
  await h.pool.query('update ig_conversations set last_inbound_at = now() where id = $1', [conv.id]);
  assert.equal((await dmIg(conv, 'yes please')).outcome.how, 'flow_continued');
  assert.deepEqual(igTexts(), ['Here it is']);
  wake(); await starting;
  assert.deepEqual(igTexts().sort(), ['Here it is', 'Reply YES to get it']);
  assert.equal((await igRun(conv)).status, 'completed');
});

test('IGB-104: Instagram, stopped in a team alert before the first text: that text still goes out as the private reply', async () => {
  const conv = await person('null');
  const flow = await h.buildFlow('ig crash alert', { note: { type: 'notify_team', config: { message: 'New lead' } }, a: text('Reply YES to get it') }, [['note', 'a', 'always']], { channel: 'instagram' });
  const event = await comment(conv);
  const { rows: [run] } = await h.pool.query("insert into contact_flow_state (client_id, ig_conversation_id, flow_id, current_node_id, status, context, updated_at) values ($1, $2, $3, $4, 'processing', $5, now() - interval '6 minutes') returning id",
    [h.clientId, conv.id, flow.id, flow.nodes.note, JSON.stringify({ at: { nodeId: flow.nodes.note, flowId: flow.id, started: true, eventId: event.id } })]);
  assert.ok(run);
  await h.flowRunner.tick();
  assert.deepEqual(graph.map((g) => g.body.recipient), [{ comment_id: event.provider_id }]);
  assert.deepEqual(igTexts(), ['Reply YES to get it']);
});

test('B2: an AI step or a webhook step cut off in the middle takes its Failed branch and is not run again', async () => {
  for (const [name, step, sentence] of [
    ['cutai', { type: 'ai_step', config: { mode: 'answer' } }, 'AI failed'],
    ['cuthook', { type: 'http_request', config: { method: 'POST', url: 'https://example.invalid/never-called' } }, 'Hook failed'],
  ]) {
    const phone = h.newPhone();
    const flow = await h.buildFlow(name, { ask: buttonsNode('Pick one', 'yes'), step, bad: text(sentence) }, [['ask', 'step', 'button_id', 'yes'], ['step', 'bad', 'failure']]);
    await h.rule(name, { flowId: flow.id });
    await h.inbound(phone, name);
    const at = JSON.stringify({ at: { nodeId: flow.nodes.step, flowId: flow.id, started: true } });
    await backdate(phone, `status = 'processing', context = '${at}', updated_at = now() - interval '6 minutes'`);
    await h.flowRunner.tick();
    assert.deepEqual(await h.sentTo(phone), ['Pick one', sentence]);
    const event = (await h.events(phone)).find((e) => ['ai_step_ran', 'http_requested'].includes(e.event_type));
    assert.match(JSON.stringify(event.detail), /restarted while this step/);
  }
});

test('IGB-061: a STOP stored while the flow is about to send ends the run; it is not stalled and nobody is called', async () => {
  const conv = await person();
  const flow = await h.buildFlow('ig stop race', { ask: buttonsNode('Pick one', 'yes'), a: text('Here') }, [['ask', 'a', 'button_id', 'yes']], { channel: 'instagram' });
  await startIg(flow, conv);
  await h.pool.query('update ig_conversations set opted_out_at = now() where id = $1', [conv.id]);
  await dmIg(conv, 'yes');
  assert.deepEqual(igTexts().filter((t) => t === 'Here'), []);
  assert.equal((await igRun(conv)).status, 'cancelled');
  assert.deepEqual(ended(await igEvents(conv)), ['opted_out']);
  assert.equal((await h.one('select ai_handover_reason as r from ig_conversations where id = $1', [conv.id])).r, null);
});

// ------------------------------------------------------------------ old taps

test('IGB-071: a tap on an earlier step\'s button never answers the current step; new and already sent payloads both work', async () => {
  const conv = await person();
  const flow = await h.buildFlow('ig old tap', {
    one: buttonsNode('First?', 'btn_1', 'btn_2'), two: buttonsNode('Second?', 'btn_1', 'btn_2'), end1: text('Second answered 1'),
  }, [['one', 'two', 'button_id', 'btn_1'], ['two', 'end1', 'button_id', 'btn_1']], { channel: 'instagram' });
  await startIg(flow, conv);
  const firstPayload = graph[0].body.message.quick_replies[0].payload;
  await dmIg(conv, 'btn_1', firstPayload);
  assert.equal((await igRun(conv)).current_node_id, flow.nodes.two);
  const old = await dmIg(conv, 'btn_1', firstPayload); // same button id, earlier step
  assert.equal(old.outcome.how, 'unmatched_input');
  assert.equal((await igRun(conv)).current_node_id, flow.nodes.two);
  assert.equal((await igEvents(conv)).at(-1).detail.earlierStep, flow.nodes.one);
  assert.equal((await dmIg(conv, 'btn_1', 'btn_1')).outcome.how, 'flow_continued', 'a payload sent by the previous version still works');
  assert.equal(igTexts().at(-1), 'Second answered 1');
});

test('IGB-071: an old tap is not stored as the answer to a question', async () => {
  const conv = await person();
  const attr = await attribute('ig city');
  const flow = await h.buildFlow('ig old tap ask', { one: buttonsNode('First?', 'go'), ask: { type: 'capture_reply', config: { body: 'City?', attribute_id: attr.id } }, bye: text('Bye') },
    [['one', 'ask', 'button_id', 'go'], ['ask', 'bye', 'always']], { channel: 'instagram' });
  await startIg(flow, conv);
  const { payload } = graph[0].body.message.quick_replies[0];
  await dmIg(conv, 'go', payload);
  await dmIg(conv, 'go', payload);
  assert.equal((await igRun(conv)).current_node_id, flow.nodes.ask);
  await dmIg(conv, 'Madurai');
  assert.equal(igTexts().at(-1), 'Bye');
});

test('IGB-071 on WhatsApp: the tapped message decides the step (button ids stay as they are)', async () => {
  const phone = h.newPhone();
  const flow = await h.buildFlow('wa old tap', { one: buttonsNode('First?', 'btn_1'), two: buttonsNode('Second?', 'btn_1'), end1: text('End') }, [['one', 'two', 'button_id', 'btn_1'], ['two', 'end1', 'button_id', 'btn_1']]);
  await h.rule('oldtap1', { flowId: flow.id });
  await h.inbound(phone, 'oldtap1');
  assert.deepEqual(h.sends.at(-1).buttons, [btn('btn_1')]);
  const contact = await h.contact(phone);
  const chat = await h.one('select * from chats where contact_id = $1', [contact.id]);
  await h.pool.query("update messages set meta_message_id = 'wamid.' || id where chat_id = $1 and direction = 'out'", [chat.id]);
  const { meta_message_id: firstMid } = await h.one("select meta_message_id from messages where chat_id = $1 and body = 'First?'", [chat.id]);
  const tap = (contextId) => h.flowEngine.evaluate(h.pool, h.clientId, contact, chat,
    { type: 'interactive', context: { id: contextId }, interactive: { type: 'button_reply', button_reply: { id: 'btn_1', title: 'One' } } }, 'One');
  assert.equal((await tap(firstMid)).how, 'flow_continued');
  assert.deepEqual(await tap(firstMid), { handled: false, how: 'unmatched_input' });
  assert.equal((await h.run(phone)).current_node_id, flow.nodes.two);
  assert.equal((await tap('wamid.not-ours')).how, 'flow_continued', 'unknown message: matched by button id as before');
});

// ------------------------------------------------ the first message could not go out

test('IGB-052: the comment was deleted before the reply: the run ends with the reason, startFlow says so, no retry', async () => {
  const conv = await person('null');
  const flow = await h.buildFlow('ig deleted', { a: text('Reply YES'), b: text('Here') }, [['a', 'b', 'always']], { channel: 'instagram' });
  let calls = 0;
  graphAnswer = () => { calls += 1; return { status: 400, body: { error: { message: 'The comment does not exist', code: 100 } } }; };
  const out = await startIg(flow, conv, await comment(conv));
  assert.equal(out.started, false);
  assert.equal(out.reason, 'first_message_failed');
  assert.match(out.error, /comment does not exist/);
  assert.equal((await igRun(conv)).status, 'stalled');
  assert.match((await igEvents(conv)).at(-1).detail.error, /comment does not exist/);
  await igDue(conv);
  assert.equal(calls, 1, 'no loop');
  assert.equal((await h.one('select count(*)::int as c from ig_sends where conversation_id = $1', [conv.id])).c, 1, 'one line in History');
});

test('IGB-052: a later message failing is still a started flow; WhatsApp rule outcome stays rule_started_flow', async () => {
  const conv = await person();
  const flow = await h.buildFlow('ig later', { a: text('One'), b: text('Two') }, [['a', 'b', 'always']], { channel: 'instagram' });
  graphAnswer = (c) => (c.body.message.text === 'Two' ? { status: 400, body: { error: { message: 'Refused', code: 100 } } } : null);
  assert.equal((await startIg(flow, conv)).started, true);

  const phone = h.newPhone();
  const wa = await h.buildFlow('wa refused', { a: text('Hi') });
  await h.rule('refused1', { flowId: wa.id });
  await h.inbound(phone, 'hello');
  h.messagingService.sendChatMessage = async () => { throw new Error('Meta said no'); };
  const contact = await h.contact(phone);
  const chat = await h.one('select * from chats where contact_id = $1', [contact.id]);
  assert.deepEqual(await h.flowEngine.evaluate(h.pool, h.clientId, contact, chat, {}, 'refused1'), { handled: true, how: 'rule_started_flow' });
});

// --------------------------------------------------------- limit in the middle of a run

// Room for exactly `k` more automatic messages this hour (earlier tests' sends are moved out of it).
async function room(k) {
  await h.pool.query("update ig_sends set created_at = now() - interval '2 days' where client_id = $1", [h.clientId]);
  await h.pool.query("insert into ig_sends (client_id, account_id, channel, body, source, status) select $1, $2, 'dm', 'filler', 'rule', 'sent' from generate_series(1, $3::int)", [h.clientId, account.id, 10 - k]);
  await h.pool.query('insert into ig_settings (client_id, hourly_cap, daily_cap) values ($1, 10, 200) on conflict (client_id) do update set hourly_cap = 10', [h.clientId]);
}
const makeRoom = () => room(10);

test('IGB-095: the hourly limit in the middle of a run holds it, and it goes on when there is room', async () => {
  const conv = await person();
  const flow = await h.buildFlow('ig limit', { ask: buttonsNode('Pick one', 'yes'), a: text('Here'), next: buttonsNode('More?', 'yes') }, [['ask', 'a', 'button_id', 'yes'], ['a', 'next', 'always']], { channel: 'instagram' });
  await startIg(flow, conv);
  await room(0);
  assert.equal((await dmIg(conv, 'yes')).outcome.how, 'flow_continued');
  let run = await igRun(conv);
  assert.equal(run.status, 'active');
  assert.ok(new Date(run.due_at) > new Date(), 'tried again later');
  assert.equal((await dmIg(conv, 'yes')).outcome.how, 'unmatched_input', 'a message meanwhile does not answer the unsent step');
  await igDue(conv); await igDue(conv);
  const held = (await igEvents(conv)).filter((e) => e.detail.held);
  assert.equal(held.length, 1, 'one line in the log, not one per try');
  assert.match(held[0].detail.held, /Hourly limit/);
  assert.equal((await h.one("select count(*)::int as c from ig_sends where conversation_id = $1 and status <> 'sent'", [conv.id])).c, 0);
  assert.equal((await h.one('select ai_handover_reason as r from ig_conversations where id = $1', [conv.id])).r, null, 'nobody is called for this');
  await makeRoom();
  await igDue(conv);
  assert.equal(igTexts().filter((t) => t === 'Here').length, 1);
  run = await igRun(conv);
  assert.equal(run.current_node_id, flow.nodes.next, 'and the flow goes on');
  assert.ok(run.waiting_since);
});

test('IGB-075: when Instagram\'s window closed meanwhile, the held run ends with that reason', async () => {
  const conv = await person();
  const flow = await h.buildFlow('ig limit late', { ask: buttonsNode('Pick one', 'yes'), a: text('Here') }, [['ask', 'a', 'button_id', 'yes']], { channel: 'instagram' });
  await startIg(flow, conv);
  await room(0);
  await dmIg(conv, 'yes');
  await h.pool.query("update ig_conversations set last_inbound_at = now() - interval '25 hours' where id = $1", [conv.id]);
  await igDue(conv);
  assert.equal((await igRun(conv)).status, 'stalled');
  assert.match((await igEvents(conv)).at(-1).detail.error, /24 hours/);
});

test('IGB-095: a comment\'s first message held by the limit goes out later as that comment\'s private reply; a file\'s caption is not held back', async () => {
  const conv = await person('null');
  const flow = await h.buildFlow('ig limit first', { a: text('Reply YES'), f: { type: 'send_media', config: { media_type: 'image', media_url: 'https://cdn.test/a.jpg', caption: 'Our menu' } } }, [['a', 'f', 'always']], { channel: 'instagram' });
  const event = await comment(conv);
  await room(0);
  const out = await startIg(flow, conv, event);
  assert.equal(out.started, true);
  assert.match(out.held, /Hourly limit/);
  await makeRoom();
  await igDue(conv);
  assert.deepEqual(graph[0].body.recipient, { comment_id: event.provider_id });
  await h.pool.query('update ig_conversations set last_inbound_at = now() where id = $1', [conv.id]);
  await room(1); // the file takes it, its caption goes with it
  await dmIg(conv, 'yes');
  assert.equal(graph.length, 3);
  assert.equal(igTexts().at(-1), 'Our menu');
  assert.equal((await igRun(conv)).status, 'completed');
});

// ---------------------------------------------------- "take this person out of the flow"

test('TC-0286: a manager takes a person out of an Instagram flow; an Agent and another account cannot', async () => {
  const conv = await person();
  const flow = await h.buildFlow('ig cancel', { ask: buttonsNode('Pick one', 'yes') }, [], { channel: 'instagram' });
  await startIg(flow, conv);
  const path = `/api/instagram/conversations/${conv.id}/flow/cancel`;
  const agent = await h.one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *", [h.clientId, `rs-${crypto.randomUUID()}@wasi.local`]);
  const agentToken = require('../src/utils/auth').signTeamMemberToken(agent);
  const denied = await h.api(path, { method: 'POST', body: '{}', headers: { Authorization: `Bearer ${agentToken}` } });
  assert.equal(denied.status, 403);
  const other = await (await h.realFetch(`${h.base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'Other', email: `other-${h.stamp}@wasi.local`, password: 'test-suite-password-12345' }) })).json();
  await h.pool.query("update clients set status = 'active', instagram_enabled = true where id = $1", [other.client.id]);
  assert.equal((await h.api(path, { method: 'POST', body: '{}', headers: { Authorization: `Bearer ${other.token}` } })).status, 404);
  assert.equal((await igRun(conv)).status, 'active');

  const res = await h.api(path, { method: 'POST', body: '{}' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ended: true });
  assert.equal((await igRun(conv)).status, 'cancelled');
  assert.equal((await igEvents(conv)).at(-1).detail.reason, 'taken_out_by_team');
  assert.deepEqual(await (await h.api(path, { method: 'POST', body: '{}' })).json(), { ended: false });
});

test('TC-0286 on WhatsApp: the repository function for the chat screen ends that contact\'s run only', async () => {
  const [a, b] = [h.newPhone(), h.newPhone()];
  await askFlow('out1');
  for (const p of [a, b]) await h.inbound(p, 'out1');
  const chat = await h.one('select id from chats where contact_id = $1', [(await h.contact(a)).id]);
  assert.equal(await repo.endForChat(h.pool, crypto.randomUUID(), chat.id, 'taken_out_by_team'), 0, 'another client');
  assert.equal(await repo.endForChat(h.pool, h.clientId, chat.id, 'taken_out_by_team'), 1);
  assert.equal((await h.run(a)).status, 'cancelled');
  assert.equal((await h.run(b)).status, 'active');
});
