// MC-3 more flow steps (build-docs/features/mc-3-flow-steps.md). DB-free: the
// config checks and the randomizer pick are pure; the engine and the
// activation checks run on stubbed repos. Test names start with the
// acceptance criterion (AC1-AC6) or "edge:" they cover.
const test = require('node:test');
const assert = require('node:assert/strict');
// No DB here: the run-still-going check before each step (automation-fix-plan.md A1) answers yes.
require('../src/repositories/contactFlowStateRepo').isRunning = async () => true;
// fix plan A4: steps read the contact's field values; this fake db has none.
require('../src/repositories/contactAttributeValuesRepo').listForContact = async () => [];
const steps = require('../src/utils/flowSteps');
const flowEngine = require('../src/services/flowEngine');
const { validateFlow } = require('../src/services/flowValidation');
const flowNodesRepo = require('../src/repositories/flowNodesRepo');
const flowEdgesRepo = require('../src/repositories/flowEdgesRepo');
const flowEventsRepo = require('../src/repositories/flowEventsRepo');
const automationFlowsRepo = require('../src/repositories/automationFlowsRepo');
const chatsRepo = require('../src/repositories/chatsRepo');
const chatNotesRepo = require('../src/repositories/chatNotesRepo');
const teamMembersRepo = require('../src/repositories/teamMembersRepo');
const clientsRepo = require('../src/repositories/clientsRepo');
const emailService = require('../src/utils/emailService');
const messagingService = require('../src/services/messagingService');

function stubAll(t, pairs) {
  for (const [obj, name, impl] of pairs) {
    const original = obj[name];
    obj[name] = impl;
    t.after(() => { obj[name] = original; });
  }
}

// A flow graph over stubbed repos. Edges: { from, to, type, value }.
function graph(t, nodes, edges, extra = []) {
  const events = [];
  const sends = [];
  stubAll(t, [
    [flowNodesRepo, 'findById', async (db, c, id) => nodes[id] || null],
    [flowEdgesRepo, 'listForNode', async (db, c, id) => edges.filter((e) => e.from === id)
      .map((e) => ({ condition_type: e.type, condition_value: e.value ?? null, to_node_id: e.to }))],
    [flowEventsRepo, 'record', async (db, ev) => { events.push(ev); }],
    [messagingService, 'sendChatMessage', async (db, c, chat, msg) => { sends.push(msg); return {}; }],
    ...extra,
  ]);
  return { events, sends };
}

const contact = { id: 'contact-1', name: 'Priya', phone: '919000000001' };
const chat = { id: 'chat-1' };
const text = (id, body) => ({ id, type: 'send_text', config: { body } });
const run = (start) => flowEngine.runToRest({}, 'c1', contact, chat, 'flow-a', start);

// Deterministic generator for the distribution check (a small LCG).
function seeded(seed) {
  let x = seed;
  return (n) => { x = (x * 1103515245 + 12345) % 2147483648; return x % n; };
}

// --- AC3: randomizer ---
test('AC3 randomizer distribution stays within 5 points of the weights over 1,000 seeded runs', () => {
  const paths = [{ id: 'a', label: 'A', weight: 70 }, { id: 'b', label: 'B', weight: 30 }];
  const rand = seeded(42);
  let a = 0;
  for (let i = 0; i < 1000; i++) if (steps.pickPath(paths, rand).id === 'a') a++;
  assert.ok(a >= 650 && a <= 750, `A picked ${a} times`);
  // a 0% path is never picked
  const zero = [{ id: 'x', label: 'X', weight: 0 }, { id: 'y', label: 'Y', weight: 100 }];
  for (let i = 0; i < 200; i++) assert.equal(steps.pickPath(zero, rand).id, 'y');
});

test('AC3 randomizer config checks: path count, ids, shares summing to 100', () => {
  const p = (id, weight) => ({ id, label: id.toUpperCase(), weight });
  assert.deepEqual(steps.checkRandomizerConfig({ paths: [p('a', 50), p('b', 50)] }), []);
  assert.match(steps.checkRandomizerConfig({ paths: [p('a', 100)] })[0], /2 to 5 paths/);
  assert.match(steps.checkRandomizerConfig({ paths: [p('a', 60), p('b', 30)] })[0], /add up to 90%/);
  assert.match(steps.checkRandomizerConfig({ paths: [p('a', 50.5), p('b', 49.5)] })[0], /whole number/);
  assert.match(steps.checkRandomizerConfig({ paths: [p('a', 50), p('a', 50)] })[0], /its own id/);
});

test('AC1 randomizer follows the picked path and logs path_chosen', async (t) => {
  const nodes = {
    r: { id: 'r', type: 'randomizer', config: { paths: [{ id: 'a', label: 'Offer A', weight: 0 }, { id: 'b', label: 'Offer B', weight: 100 }] } },
    sa: text('sa', 'A'), sb: text('sb', 'B'),
  };
  const { events, sends } = graph(t, nodes, [{ from: 'r', to: 'sa', type: 'path', value: 'a' }, { from: 'r', to: 'sb', type: 'path', value: 'b' }]);
  const rest = await run('r');
  assert.deepEqual(sends.map((s) => s.body), ['B']);
  assert.equal(rest.status, 'completed');
  assert.deepEqual(events.find((e) => e.eventType === 'path_chosen').detail, { pathId: 'b', label: 'Offer B' });
});

test('edge: a picked path with no branch ends the flow quietly', async (t) => {
  const nodes = { r: { id: 'r', type: 'randomizer', config: { paths: [{ id: 'a', label: 'A', weight: 100 }, { id: 'b', label: 'B', weight: 0 }] } } };
  const { sends } = graph(t, nodes, []);
  assert.deepEqual(await run('r'), { nodeId: 'r', status: 'completed' });
  assert.deepEqual(sends, []);
});

// --- AC1 / AC4: go to flow ---
function flows(t, byId) {
  return [automationFlowsRepo, 'findById', async (db, c, id) => byId[id] || null];
}

test('AC1 go_to_flow continues in the target flow and reports its flow id', async (t) => {
  const nodes = { g: { id: 'g', type: 'go_to_flow', config: { flow_id: 'flow-b' } }, b1: text('b1', 'Welcome to B') };
  const { events, sends } = graph(t, nodes, [], [flows(t, { 'flow-b': { id: 'flow-b', name: 'B', status: 'active', entry_node_id: 'b1' } })]);
  const rest = await run('g');
  assert.deepEqual(sends.map((s) => s.body), ['Welcome to B']);
  assert.deepEqual(rest, { nodeId: 'b1', status: 'completed', flowId: 'flow-b' });
  const jump = events.find((e) => e.eventType === 'flow_jumped');
  assert.equal(jump.flowId, 'flow-a');
  assert.equal(jump.detail.toFlowId, 'flow-b');
  // events after the jump are logged against the new flow
  assert.equal(events.find((e) => e.nodeId === 'b1').flowId, 'flow-b');
});

test('edge: go_to_flow to a draft, missing or entry-less flow stalls with the reason', async (t) => {
  const nodes = { g: { id: 'g', type: 'go_to_flow', config: { flow_id: 'flow-b' } } };
  const { events } = graph(t, nodes, [], [flows(t, { 'flow-b': { id: 'flow-b', name: 'B', status: 'draft', entry_node_id: 'b1' } })]);
  assert.deepEqual(await run('g'), { nodeId: 'g', status: 'stalled' });
  assert.match(events.at(-1).detail.error, /"B" is not active/);
  nodes.g.config.flow_id = 'gone';
  await run('g');
  assert.match(events.at(-1).detail.error, /no longer exists/);
});

test('AC4 a go_to_flow loop (A -> B -> A) stops at the step limit and logs, never spins', async (t) => {
  const nodes = {
    ga: { id: 'ga', type: 'go_to_flow', config: { flow_id: 'flow-b' } },
    gb: { id: 'gb', type: 'go_to_flow', config: { flow_id: 'flow-a' } },
  };
  const { events } = graph(t, nodes, [], [flows(t, {
    'flow-a': { id: 'flow-a', name: 'A', status: 'active', entry_node_id: 'ga' },
    'flow-b': { id: 'flow-b', name: 'B', status: 'active', entry_node_id: 'gb' },
  })]);
  const rest = await run('ga');
  assert.equal(rest.status, 'stalled');
  assert.equal(events.filter((e) => e.eventType === 'flow_jumped').length, flowEngine.MAX_STEPS_PER_RUN);
  assert.match(events.at(-1).detail.error, /loops back on itself/);
});

// --- AC1: media and list ---
test('AC1 send_media sends through the media path with the caption filled in', async (t) => {
  const nodes = { m: { id: 'm', type: 'send_media', config: { media_type: 'document', media_url: 'https://cdn.example.com/fees.pdf', caption: 'Hi {{customer_name}}, our fees', filename: 'fees.pdf' } } };
  const { sends } = graph(t, nodes, []);
  assert.equal((await run('m')).status, 'completed');
  assert.deepEqual(sends, [{ type: 'document', mediaUrl: 'https://cdn.example.com/fees.pdf', caption: 'Hi Priya, our fees', filename: 'fees.pdf', retryTransient: false }]);
});

test('edge: a media send refused outside the 24h window stalls with the reason', async (t) => {
  const nodes = { m: { id: 'm', type: 'send_media', config: { media_type: 'image', media_url: 'https://cdn.example.com/a.png' } } };
  const { events } = graph(t, nodes, [], [[messagingService, 'sendChatMessage', async () => {
    throw Object.assign(new Error('The 24-hour window is closed.'), { code: 'session_window_closed' });
  }]]);
  assert.deepEqual(await run('m'), { nodeId: 'm', status: 'stalled' });
  assert.equal(events.at(-1).detail.code, 'session_window_closed');
});

test('AC1 send_list sends one section and waits; a row tap routes like a button', async (t) => {
  const config = { body: 'Pick a batch', button: 'See batches', section_title: 'Batches', rows: [{ id: 'r1', title: 'Morning', description: '7 am' }, { id: 'r2', title: 'Evening' }] };
  const nodes = { l: { id: 'l', type: 'send_list', config } };
  const { sends } = graph(t, nodes, []);
  const rest = await run('l');
  assert.equal(rest.status, 'active');
  assert.ok(rest.waitingSince);
  assert.deepEqual(sends[0], {
    type: 'interactive', body: 'Pick a batch', button: 'See batches',
    sections: [{ title: 'Batches', rows: [{ id: 'r1', title: 'Morning', description: '7 am' }, { id: 'r2', title: 'Evening' }] }],
    retryTransient: false, // flows retry in the run (fix plan B6)
  });
  const event = flowEngine.normalizeInboundEvent({ interactive: { list_reply: { id: 'r2', title: 'Evening' } } }, 'Evening');
  assert.deepEqual(event, { kind: 'button_click', buttonId: 'r2', buttonTitle: 'Evening', text: 'Evening' });
  const edges = [{ condition_type: 'button_id', condition_value: 'r1' }, { condition_type: 'button_id', condition_value: 'r2' }];
  assert.equal(flowEngine.resolveInboundEdge(edges, event).condition_value, 'r2');
});

test('edge: list and media config checks use Meta limits', () => {
  assert.deepEqual(steps.checkListConfig({ body: 'x', button: 'Go', rows: [{ id: 'r1', title: 'A' }] }), []);
  assert.ok(steps.checkListConfig({ body: 'x', button: 'Go', rows: [] }).some((p) => /1 to 10 options/.test(p)));
  assert.ok(steps.checkListConfig({ body: 'x', button: 'Go', rows: Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, title: 'A' })) }).some((p) => /1 to 10/.test(p)));
  assert.ok(steps.checkListConfig({ body: 'x', button: 'A button text over 20', rows: [{ id: 'r1', title: 'A' }] }).some((p) => /1 to 20/.test(p)));
  assert.ok(steps.checkListConfig({ body: 'x', button: 'Go', rows: [{ id: 'r1', title: 'A row title over 24 chars' }] }).some((p) => /1 to 24/.test(p)));
  assert.ok(steps.checkListConfig({ body: 'x', button: 'Go', rows: [{ id: 'r1', title: 'A' }, { id: 'r1', title: 'B' }] }).some((p) => /own id/.test(p)));
  assert.deepEqual(steps.checkMediaConfig({ media_type: 'video', media_url: 'https://x.example/v.mp4' }), []);
  assert.ok(steps.checkMediaConfig({ media_type: 'gif', media_url: 'https://x.example/a' }).some((p) => /image, video or document/.test(p)));
  assert.ok(steps.checkMediaConfig({ media_type: 'image', media_url: 'http://x.example/a.png' }).some((p) => /https/.test(p)));
});

// --- AC1: notify team ---
function notifyStubs(t, { member = null, ownerEmail = 'owner@example.com', emailFails = false } = {}) {
  const notes = [];
  const emails = [];
  return {
    notes, emails,
    pairs: [
      [teamMembersRepo, 'findById', async (db, c, id) => (member && member.id === id ? member : null)],
      [clientsRepo, 'findById', async () => ({ email: ownerEmail })],
      [chatNotesRepo, 'create', async (db, c, chatId, note) => { notes.push({ chatId, ...note }); return note; }],
      [emailService, 'sendEmail', async (mail) => { if (emailFails) throw new Error('Resend down'); emails.push(mail); return { sent: true }; }],
    ],
  };
}

test('AC1 notify_team writes an internal note mentioning the member and emails them; nothing goes to the customer', async (t) => {
  const member = { id: 'tm-1', email: 'ravi@example.com' };
  const s = notifyStubs(t, { member });
  const nodes = { n: { id: 'n', type: 'notify_team', config: { message: '{{customer_name}} asked for <a> call', team_member_id: 'tm-1' } } };
  const { sends } = graph(t, nodes, [], s.pairs);
  assert.equal((await run('n')).status, 'completed');
  assert.deepEqual(sends, []);
  assert.deepEqual(s.notes, [{ chatId: 'chat-1', body: 'Bot flow: Priya asked for <a> call', mentions: ['tm-1'] }]);
  assert.equal(s.emails[0].to, 'ravi@example.com');
  assert.match(s.emails[0].html, /Priya asked for &lt;a&gt; call/); // escaped in the email
});

test('edge: notify_team with nobody chosen emails the owner; a mail failure does not stop the flow', async (t) => {
  const s = notifyStubs(t, { emailFails: true });
  const nodes = { n: { id: 'n', type: 'notify_team', config: { message: 'New lead' } }, after: text('after', 'Thanks') };
  const { sends } = graph(t, nodes, [{ from: 'n', to: 'after', type: 'always' }], s.pairs);
  assert.equal((await run('n')).status, 'completed');
  assert.deepEqual(sends.map((m) => m.body), ['Thanks']);
  assert.deepEqual(s.notes[0].mentions, []);
});

test('edge: notify_team for a removed team member stalls with the reason', async (t) => {
  const s = notifyStubs(t);
  const nodes = { n: { id: 'n', type: 'notify_team', config: { message: 'x', team_member_id: 'gone' } } };
  const { events } = graph(t, nodes, [], s.pairs);
  assert.equal((await run('n')).status, 'stalled');
  assert.match(events.at(-1).detail.error, /no longer exists/);
  assert.deepEqual(s.notes, []);
});

// --- AC5: human handoff sets "needs a person" ---
test('AC5 human_handoff sets the chat\'s needs-a-person reason (custom or default)', async (t) => {
  const updates = [];
  const nodes = {
    h: { id: 'h', type: 'action', config: { kind: 'human_handoff', reason: 'Wants a refund' } },
    d: { id: 'd', type: 'action', config: { kind: 'human_handoff' } },
  };
  graph(t, nodes, [], [[chatsRepo, 'update', async (db, c, id, fields) => { updates.push({ id, ...fields }); return {}; }]]);
  await run('h');
  await run('d');
  assert.equal(updates[0].id, 'chat-1');
  assert.equal(updates[0].ai_handover_reason, 'Wants a refund');
  assert.ok(updates[0].ai_handover_at instanceof Date);
  assert.equal(updates[1].ai_handover_reason, 'The bot flow handed this chat to your team');
});

// --- AC6 (engine half): edge legality per step ---
test('AC6 edge legality for the new steps', () => {
  const legal = flowEngine.isEdgeTypeLegalForNode;
  assert.ok(legal('send_media', 'always') && !legal('send_media', 'timeout'));
  assert.ok(legal('notify_team', 'always'));
  assert.ok(legal('send_list', 'button_id') && legal('send_list', 'default') && legal('send_list', 'timeout') && !legal('send_list', 'always'));
  assert.ok(legal('randomizer', 'path') && !legal('randomizer', 'always'));
  assert.ok(!legal('go_to_flow', 'always'));
});

// --- Activation checks ---
test('activation checks catch broken new steps', async (t) => {
  stubAll(t, [
    flows(t, { 'flow-b': { id: 'flow-b', name: 'B', status: 'draft' }, 'flow-old': { id: 'flow-old', name: 'Old', status: 'archived' } }),
    [teamMembersRepo, 'findById', async () => null],
  ]);
  const end = { id: 'end', type: 'end', config: {} };
  const check = async (node, edges = []) => (await validateFlow({}, 'c1', [{ flow_id: 'flow-a', ...node }, end], edges)).map((i) => i.code);
  assert.deepEqual(await check({ id: 'g', type: 'go_to_flow', config: { flow_id: 'flow-b' } }), []); // draft target: stalls at run time, not blocked
  assert.deepEqual(await check({ id: 'g', type: 'go_to_flow', config: {} }), ['go_to_flow_missing']);
  assert.deepEqual(await check({ id: 'g', type: 'go_to_flow', config: { flow_id: 'flow-a' } }), ['go_to_flow_self']);
  assert.deepEqual(await check({ id: 'g', type: 'go_to_flow', config: { flow_id: 'flow-old' } }), ['go_to_flow_archived']);
  assert.deepEqual(await check({ id: 'g', type: 'go_to_flow', config: { flow_id: 'nope' } }), ['go_to_flow_not_found']);
  const paths = [{ id: 'a', label: 'A', weight: 50 }, { id: 'b', label: 'B', weight: 50 }];
  assert.deepEqual(await check({ id: 'r', type: 'randomizer', config: { paths } }, [{ id: 'e', from_node_id: 'r', to_node_id: 'end', condition_type: 'path', condition_value: 'a' }]), ['randomizer_path_missing']);
  assert.deepEqual(await check({ id: 'r', type: 'randomizer', config: { paths: [paths[0]] } }), ['randomizer_invalid']);
  assert.deepEqual(await check({ id: 'n', type: 'notify_team', config: { message: 'x', team_member_id: 'gone' } }), ['notify_team_member_not_found']);
  assert.deepEqual(await check({ id: 'n', type: 'notify_team', config: {} }), ['notify_team_invalid']);
  assert.deepEqual(await check({ id: 'm', type: 'send_media', config: { media_type: 'image', media_url: 'ftp://x' } }), ['send_media_invalid']);
  const list = { id: 'l', type: 'send_list', config: { body: 'x', button: 'Go', rows: [{ id: 'r1', title: 'Morning' }] } };
  const unrouted = await validateFlow({}, 'c1', [list, end], []);
  assert.deepEqual(unrouted.map((i) => i.code), ['unrouted_button']);
  assert.match(unrouted[0].message, /^Option "Morning"/);
});
