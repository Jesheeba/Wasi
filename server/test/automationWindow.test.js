// Fix plan B4 (build-docs/features/automation-fix-plan.md): the 24-hour
// window. A free-form step reached after the window closed sends its fallback
// template and ends the run; with no fallback it stalls and flags the chat
// (B3). Go live refuses a wait over 23 h before a free-form step with no
// fallback. A customer's call opens the window (Meta's calling pricing page).
// Real webhook and runner on a throwaway embedded Postgres; nothing reaches Meta.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h;
let stub;
test.before(async () => {
  h = await startHarness('window');
  await h.pool.query("insert into message_templates (client_id, name, language, category, status, body) values ($1, 'win_back', 'en', 'UTILITY', 'approved', 'We missed you, reply to continue')", [h.clientId]);
  // The harness send, plus the real window rule for free-form messages.
  stub = h.messagingService.sendChatMessage;
  h.messagingService.sendChatMessage = async (db, clientId, chat, m) => {
    if (m.type !== 'template' && !(await h.messagingService.canSendFreeform(db, clientId, chat.id))) {
      throw new h.messagingService.MessagingError('Outside the 24-hour customer service window.', 'session_window_closed');
    }
    return stub(db, clientId, chat, m);
  };
});
test.after(async () => { await h?.stop(); });

const chatOf = async (phone) => h.one('select * from chats where client_id = $1 and contact_id = $2', [h.clientId, (await h.contact(phone)).id]);
const ageWindow = (chatId, hours) => Promise.all([
  h.pool.query(`update messages set sent_at = now() - interval '${hours} hours' where chat_id = $1 and direction = 'in'`, [chatId]),
  h.pool.query(`update chats set last_inbound_at = now() - interval '${hours} hours' where id = $1`, [chatId]),
]);

// keyword -> Hi -> wait 25 h -> <step>
async function lateFlow(trigger, step) {
  const flow = await h.buildFlow(`late ${trigger}`, {
    hi: { type: 'send_text', config: { body: 'Hi' } },
    wait: { type: 'delay', config: { duration_minutes: 1500 } },
    step,
  }, [['hi', 'wait', 'always'], ['wait', 'step', 'always']], { status: 'draft' });
  await h.rule(trigger, { flowId: flow.id });
  return flow;
}
const activate = (flowId) => h.api(`/api/automation-flows/${flowId}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });

for (const [tc, step] of [
  ['TC-0601', { type: 'send_text', config: { body: 'Later' } }],
  ['TC-0607', { type: 'send_media', config: { media_type: 'image', url: 'https://example.com/a.png' } }],
  ['TC-0608', { type: 'send_list', config: { body: 'Pick', button: 'Options', rows: [{ id: 'r1', title: 'One' }] } }],
  ['TC-0609', { type: 'capture_reply', config: { body: 'Your city?' } }],
]) {
  test(`${tc}: outside the window the step sends its fallback template and the run ends`, async () => {
    const trigger = `win${tc.slice(-3)}`;
    const flow = await lateFlow(trigger, { ...step, config: { ...step.config, window_template: { templateName: 'win_back' } } });
    await h.pool.query("update automation_flows set status = 'active' where id = $1", [flow.id]);
    const phone = h.newPhone();
    await h.inbound(phone, trigger);
    await ageWindow((await chatOf(phone)).id, 26);
    await h.makeDue(phone);
    assert.deepEqual(await h.sentTo(phone), ['Hi', 'win_back']);
    assert.equal((await h.run(phone)).status, 'completed');
    assert.equal((await chatOf(phone)).ai_handover_reason, null, 'a sent fallback needs no person');
    assert.ok((await h.events(phone)).some((e) => e.detail?.windowFallback === 'win_back'));
  });
}

test('TC-0602: a timeout branch over 24 h that sends text uses the fallback too', async () => {
  const flow = await h.buildFlow('late timeout', {
    ask: { type: 'send_interactive_buttons', config: { body: 'Ready?', buttons: [{ id: 'y', title: 'Yes' }], timeout_minutes: 1800 } },
    yes: { type: 'send_text', config: { body: 'Great' } },
    nudge: { type: 'send_text', config: { body: 'Still there?', window_template: { templateName: 'win_back' } } },
  }, [['ask', 'yes', 'button_id', 'y'], ['ask', 'nudge', 'timeout']]);
  await h.rule('wint1', { flowId: flow.id });
  const phone = h.newPhone();
  await h.inbound(phone, 'wint1');
  await ageWindow((await chatOf(phone)).id, 31);
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['Ready?', 'win_back']);
  assert.equal((await h.run(phone)).status, 'completed');
});

test('TC-0601: with no fallback the run stalls and the chat is flagged for a person', async () => {
  const flow = await lateFlow('winnf', { type: 'send_text', config: { body: 'Later' } });
  await h.pool.query("update automation_flows set status = 'active' where id = $1", [flow.id]);
  const phone = h.newPhone();
  await h.inbound(phone, 'winnf');
  await ageWindow((await chatOf(phone)).id, 26);
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['Hi']);
  assert.equal((await h.run(phone)).status, 'stalled');
  assert.match((await chatOf(phone)).ai_handover_reason, /^Flow stopped: .*24-hour/);
});

test('TC-0298 TC-0313 TC-0458 TC-0510 TC-0606 TC-0618: go live refuses a long wait before a free-form step with no fallback', async () => {
  const cases = [
    { type: 'send_text', config: { body: 'Later' } },
    { type: 'send_interactive_buttons', config: { body: 'Ready?', buttons: [{ id: 'y', title: 'Yes' }] } },
    { type: 'send_form', config: { form_id: null } },
  ];
  for (const [i, step] of cases.entries()) {
    const flow = await lateFlow(`wingl${i}`, step);
    const res = await activate(flow.id);
    assert.equal(res.status, 400, step.type);
    const { issues } = await res.json();
    assert.ok(issues.some((x) => x.code === 'window_closed_after_wait'), `${step.type}: ${JSON.stringify(issues)}`);
  }
  // A 30 h timeout branch straight to text, through a tag action.
  const flow = await h.buildFlow('late timeout check', {
    ask: { type: 'send_interactive_buttons', config: { body: 'Ready?', buttons: [{ id: 'y', title: 'Yes' }], timeout_minutes: 1800 } },
    yes: { type: 'send_text', config: { body: 'Great' } },
    tag: { type: 'condition', config: { match: 'all', checks: [{ type: 'opted_in' }] } },
    nudge: { type: 'send_text', config: { body: 'Still there?' } },
  }, [['ask', 'yes', 'button_id', 'y'], ['ask', 'tag', 'timeout'], ['tag', 'nudge', 'true'], ['tag', 'nudge', 'false']], { status: 'draft' });
  const issues = (await (await activate(flow.id)).json()).issues || [];
  assert.ok(issues.some((x) => x.code === 'window_closed_after_wait'), JSON.stringify(issues));
});

test('TC-0618: a fallback template, a 23 h wait or a template step passes the window check', async () => {
  const ok = [
    await lateFlow('winok1', { type: 'send_text', config: { body: 'Later', window_template: { templateName: 'win_back' } } }),
    await lateFlow('winok2', { type: 'send_template', config: { templateName: 'win_back' } }),
    await h.buildFlow('short wait', {
      hi: { type: 'send_text', config: { body: 'Hi' } },
      wait: { type: 'delay', config: { duration_minutes: 1380 } },
      later: { type: 'send_text', config: { body: 'Later' } },
    }, [['hi', 'wait', 'always'], ['wait', 'later', 'always']], { status: 'draft' }),
  ];
  for (const flow of ok) {
    const res = await activate(flow.id);
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body.issues));
  }
});

test('TC-0618: a fallback template that is missing or not approved is a go-live issue', async () => {
  await h.pool.query("insert into message_templates (client_id, name, language, category, status, body) values ($1, 'win_pending', 'en', 'UTILITY', 'pending', 'x')", [h.clientId]);
  for (const [name, code] of [['win_gone', 'window_template_not_found'], ['win_pending', 'window_template_not_approved']]) {
    const flow = await lateFlow(`winbad${code.length}`, { type: 'send_text', config: { body: 'Later', window_template: { templateName: name } } });
    const issues = (await (await activate(flow.id)).json()).issues || [];
    assert.ok(issues.some((x) => x.code === code), `${name}: ${JSON.stringify(issues)}`);
  }
});

test('TC-0615 TC-0800: a call from the customer reopens the window for free text', async () => {
  const phone = h.newPhone();
  await h.inbound(phone, 'hello');
  const chat = await chatOf(phone);
  await ageWindow(chat.id, 30);
  assert.equal(await h.messagingService.canSendFreeform(h.pool, h.clientId, chat.id), false);
  await require('../src/repositories/chatsRepo').noteInboundCall(h.pool, h.clientId, chat.id, new Date());
  assert.equal(await h.messagingService.canSendFreeform(h.pool, h.clientId, chat.id), true);
});

