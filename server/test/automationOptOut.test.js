// A1 automation-optout (build-docs/features/automation-fix-plan.md): STOP ends
// every running flow and sequence, and no flow, keyword rule or "*" answers an
// opt-out. Test names start with the case IDs in
// build-docs/features/unified-flow-builder/test-cases-*.md.
// Real embedded Postgres and the real signed webhook; sends are recorded, never
// sent (support/automationHarness.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h;
before(async () => { h = await startHarness('optout'); });
after(async () => { await h?.stop(); });

// keyword "menu" -> Hi -> wait 2 h -> Later (text) -> Offer (template)
async function delayFlow(trigger) {
  const flow = await h.buildFlow(`delay ${trigger}`, {
    hi: { type: 'send_text', config: { body: 'Hi' } },
    wait: { type: 'delay', config: { duration_minutes: 120 } },
    later: { type: 'send_text', config: { body: 'Later' } },
    offer: { type: 'send_template', config: { templateName: 'offer_template' } },
  }, [['hi', 'wait', 'always'], ['wait', 'later', 'always'], ['later', 'offer', 'always']]);
  await h.rule(trigger, { flowId: flow.id });
  return flow;
}

// keyword -> "Pick one" (buttons, default branch) -> "Default reply"
async function buttonsFlow(trigger, buttons = [{ id: 'b1', title: 'Fees' }]) {
  const flow = await h.buildFlow(`buttons ${trigger}`, {
    ask: { type: 'send_interactive_buttons', config: { body: 'Pick one', buttons } },
    fallback: { type: 'send_text', config: { body: 'Default reply' } },
    picked: { type: 'send_text', config: { body: 'Button path' } },
  }, [['ask', 'fallback', 'default'], ...buttons.map((b) => ['ask', 'picked', 'button_id', b.id])]);
  await h.rule(trigger, { flowId: flow.id });
  return flow;
}

async function assertEndedByOptOut(phone) {
  const run = await h.run(phone);
  assert.equal(run.status, 'cancelled', 'the run is over');
  assert.equal(run.due_at, null, 'nothing left to run later');
  const ended = (await h.events(phone)).filter((e) => e.event_type === 'run_ended');
  assert.deepEqual(ended.map((e) => e.detail.reason), ['opted_out'], 'one run_ended event, reason opted_out');
  assert.equal((await h.contact(phone)).opt_in_status, 'opted_out');
}

test('TC-0161: STOP is recorded and the "*" catch-all does not answer it', async () => {
  const phone = h.newPhone();
  await h.rule('*', { action: 'PROMO REPLY' });
  let evaluated = 0;
  const realEvaluate = h.flowEngine.evaluate;
  h.flowEngine.evaluate = async (...args) => { evaluated += 1; return realEvaluate(...args); };
  try {
    await h.inbound(phone, 'STOP');
  } finally {
    h.flowEngine.evaluate = realEvaluate;
    await h.pool.query("delete from automation_rules where client_id = $1 and trigger = '*'", [h.clientId]);
  }
  assert.equal((await h.contact(phone)).opt_in_status, 'opted_out');
  assert.deepEqual(await h.sentTo(phone), [], 'no reply to STOP');
  assert.equal(evaluated, 0, 'flows and rules never see the STOP message');
});

test('TC-0162 / TC-0345 / TC-0721 / TC-0723: STOP during a wait ends the run; the later text and template are never sent', async () => {
  const phone = h.newPhone();
  await delayFlow('menu');
  await h.inbound(phone, 'menu');
  assert.deepEqual(await h.sentTo(phone), ['Hi']);
  assert.equal((await h.run(phone)).status, 'active', 'resting on the 2-hour wait');

  await h.inbound(phone, 'STOP');
  await assertEndedByOptOut(phone);
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['Hi'], 'nothing after STOP');
});

test('TC-0340 / TC-0720: STOP on a buttons step with a default branch ends the run instead of taking the default branch', async () => {
  const phone = h.newPhone();
  await buttonsFlow('fees');
  await h.inbound(phone, 'fees');
  await h.inbound(phone, 'stop');
  assert.deepEqual(await h.sentTo(phone), ['Pick one'], 'the default reply was not sent');
  await assertEndedByOptOut(phone);
});

test('TC-0503: STOP on a capture step is not saved as the answer and ends the run', async () => {
  const phone = h.newPhone();
  const attr = await h.one("insert into contact_attributes (client_id, name, type) values ($1, $2, 'text') returning id", [h.clientId, `Answer ${h.stamp}`]);
  const flow = await h.buildFlow('capture', {
    ask: { type: 'capture_reply', config: { body: 'Your city?', attribute_id: attr.id } },
    thanks: { type: 'send_text', config: { body: 'Thanks' } },
  }, [['ask', 'thanks', 'always']]);
  await h.rule('city', { flowId: flow.id });
  await h.inbound(phone, 'city');
  await h.inbound(phone, 'STOP');
  assert.deepEqual(await h.sentTo(phone), ['Your city?']);
  const contact = await h.contact(phone);
  assert.equal((await h.one('select count(*)::int as n from contact_attribute_values where contact_id = $1', [contact.id])).n, 0, 'STOP is not stored as the city');
  await assertEndedByOptOut(phone);
});

test('TC-0736: a Tamil STOP word mid-flow ends the run', async () => {
  const phone = h.newPhone();
  await buttonsFlow('tamil');
  await h.inbound(phone, 'tamil');
  await h.inbound(phone, 'நிறுத்து');
  assert.deepEqual(await h.sentTo(phone), ['Pick one']);
  await assertEndedByOptOut(phone);
});

test('TC-0168: "stop 🙏" and "STOP" with a zero-width space are opt-outs', async () => {
  for (const text of ['stop 🙏', 'STOP\u200B']) {
    const phone = h.newPhone();
    await h.inbound(phone, text);
    assert.equal((await h.contact(phone)).opt_in_status, 'opted_out', JSON.stringify(text));
  }
});

test('TC-0725: tapping a flow button titled "Stop" opts out; the button path is not taken', async () => {
  const phone = h.newPhone();
  await buttonsFlow('quiz', [{ id: 'stop_btn', title: 'Stop' }]);
  await h.inbound(phone, 'quiz');
  await h.inbound(phone, { buttonId: 'stop_btn', buttonTitle: 'Stop' });
  assert.deepEqual(await h.sentTo(phone), ['Pick one'], 'neither "Button path" nor "Default reply"');
  await assertEndedByOptOut(phone);
});

test('TC-0412: a run already claimed by the flow runner sends nothing once the contact opts out', async () => {
  const phone = h.newPhone();
  await delayFlow('claim');
  await h.inbound(phone, 'claim');
  const contact = await h.contact(phone);
  await h.pool.query("update contact_flow_state set due_at = now() - interval '1 minute' where contact_id = $1", [contact.id]);
  const [row] = await require('../src/repositories/contactFlowStateRepo').claimDueBatch(h.pool, 50);
  assert.equal(row.contact_id, contact.id, 'claimed: status processing');
  await h.inbound(phone, 'STOP');
  await h.flowRunner.advanceOne(row);
  assert.deepEqual(await h.sentTo(phone), ['Hi'], 'the in-flight pass sent nothing more');
  await assertEndedByOptOut(phone);
});

test('TC-0368 / TC-0369: STOP stops sequence enrolments at once, and a later START does not restart them', async () => {
  const phone = h.newPhone();
  await h.inbound(phone, 'hello');
  const contact = await h.contact(phone);
  const seq = await h.one("insert into sequences (client_id, name, status) values ($1, 'Drip', 'active') returning id", [h.clientId]);
  await h.pool.query("insert into sequence_steps (client_id, sequence_id, position, delay_minutes, template_name) values ($1, $2, 1, 4320, 'day3')", [h.clientId, seq.id]);
  await require('../src/repositories/sequencesRepo').enrol(h.pool, h.clientId, seq.id, [contact.id]);

  await h.inbound(phone, 'STOP');
  let e = await h.one('select status, next_due_at from sequence_enrolments where contact_id = $1', [contact.id]);
  assert.deepEqual([e.status, e.next_due_at], ['stopped', null], 'stopped at once, not when the step falls due');

  await h.inbound(phone, 'START');
  assert.equal((await h.contact(phone)).opt_in_status, 'opted_in', 'START records the opt-in');
  e = await h.one('select status from sequence_enrolments where contact_id = $1', [contact.id]);
  assert.equal(e.status, 'stopped', 'START does not put the contact back into the sequence');
});

test('A1: an opt-out recorded from the Contacts screen also ends the running flow', async () => {
  const phone = h.newPhone();
  await delayFlow('screen');
  await h.inbound(phone, 'screen');
  const contact = await h.contact(phone);
  const res = await h.api(`/api/contacts/${contact.id}/consent`, { method: 'POST', body: JSON.stringify({ event: 'opted_out', source: 'manual' }) });
  assert.equal(res.status, 201, await res.text());
  await assertEndedByOptOut(phone);
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['Hi']);
});

test('A1: an ordinary message still runs its flow (no regression)', async () => {
  const phone = h.newPhone();
  await buttonsFlow('hello');
  await h.inbound(phone, 'hello');
  await h.inbound(phone, 'something else');
  assert.deepEqual(await h.sentTo(phone), ['Pick one', 'Default reply']);
  assert.equal((await h.contact(phone)).opt_in_status, 'unknown');
});
