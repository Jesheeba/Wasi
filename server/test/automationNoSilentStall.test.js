// Fix plan B3 (build-docs/features/automation-fix-plan.md): a flow that stops
// on its own ("stalled") flags the chat for a person, so the inbox alert
// fires instead of the customer waiting on nothing; a rule that matched but
// could not start its flow writes a rule_skipped event. Real webhook and
// runner on a throwaway embedded Postgres; nothing reaches Meta.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h;
test.before(async () => { h = await startHarness('stall'); });
test.after(async () => { await h?.stop(); });

const chatOf = async (phone) => h.one('select * from chats where client_id = $1 and contact_id = $2', [h.clientId, (await h.contact(phone)).id]);
const types = async (phone) => (await h.events(phone)).map((e) => e.event_type);

test('TC-0410 TC-0481 TC-0554 TC-0622: a text step after the 24h window stalls and flags the chat', async () => {
  const flow = await h.buildFlow('late text', {
    hi: { type: 'send_text', config: { body: 'Hi' } },
    wait: { type: 'delay', config: { duration_minutes: 1500 } },
    later: { type: 'send_text', config: { body: 'Later' } },
  }, [['hi', 'wait', 'always'], ['wait', 'later', 'always']]);
  await h.rule('late1', { flowId: flow.id });
  const phone = h.newPhone();
  await h.inbound(phone, 'late1');
  const chat = await chatOf(phone);
  assert.equal(chat.ai_handover_reason, null, 'nothing flagged while the flow is fine');
  await h.pool.query("update messages set sent_at = now() - interval '25 hours' where chat_id = $1 and direction = 'in'", [chat.id]);
  await h.pool.query("update chats set last_inbound_at = now() - interval '25 hours' where id = $1", [chat.id]);
  const stub = h.messagingService.sendChatMessage;
  h.messagingService.sendChatMessage = h.realSend;
  try { await h.makeDue(phone); } finally { h.messagingService.sendChatMessage = stub; }
  assert.equal((await h.run(phone)).status, 'stalled');
  const after = await chatOf(phone);
  assert.match(after.ai_handover_reason, /^Flow stopped: .*24-hour/);
  assert.ok(after.ai_handover_at);
});

test('TC-0554: a step that goes to a missing flow stalls and flags the chat', async () => {
  const flow = await h.buildFlow('jump nowhere', {
    hi: { type: 'send_text', config: { body: 'Hi' } },
    jump: { type: 'go_to_flow', config: { flow_id: null } },
  }, [['hi', 'jump', 'always']]);
  await h.rule('jump1', { flowId: flow.id });
  const phone = h.newPhone();
  await h.inbound(phone, 'jump1');
  assert.ok((await types(phone)).includes('stalled'));
  assert.match((await chatOf(phone)).ai_handover_reason, /^Flow stopped: The flow this step goes to no longer exists/);
});

test('TC-0767: the stall reason is on the flow event the run history and admin read', async () => {
  const flow = await h.buildFlow('bad step', { hi: { type: 'send_template', config: { template_name: 'no_such_template' } } });
  await h.rule('bad1', { flowId: flow.id });
  const phone = h.newPhone();
  await h.inbound(phone, 'bad1');
  const stalled = (await h.events(phone)).find((e) => e.event_type === 'stalled');
  assert.ok(stalled?.detail?.error, 'the stall says why');
  assert.equal((await chatOf(phone)).ai_handover_reason, `Flow stopped: ${stalled.detail.error}`);
});

test('TC-0069: a rule whose flow is archived writes rule_skipped and sends nothing', async () => {
  const flow = await h.buildFlow('old flow', { hi: { type: 'send_text', config: { body: 'Hi' } } }, [], { status: 'archived' });
  const rule = await h.rule('old1', { flowId: flow.id });
  const phone = h.newPhone();
  await h.inbound(phone, 'old1');
  const skipped = (await h.events(phone)).filter((e) => e.event_type === 'rule_skipped');
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].detail.ruleId, rule.id);
  assert.match(skipped[0].detail.reason, /archived/);
  assert.deepEqual(await h.sentTo(phone), []);
});
