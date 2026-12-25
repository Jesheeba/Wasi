// Fix plan B7 (build-docs/features/automation-fix-plan.md): a send refused
// because of the WhatsApp number itself (not connected, expired login,
// unregistered, locked, restricted, payment, quality) pauses the run at that
// step instead of stopping it. The chat is flagged once with the reason; the
// step is tried again after 15 min, 1 h, 3 h, then every 6 h, so the run goes
// on by itself once the number is fixed. After 7 days it stops (D2).
// Real webhook and runner on a throwaway embedded Postgres; nothing reaches Meta.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h;
let stub;
const failures = new Map(); // body -> { code, metaCode, times }
test.before(async () => {
  h = await startHarness('numberhealth');
  stub = h.messagingService.sendChatMessage;
  h.messagingService.sendChatMessage = async (db, clientId, chat, m) => {
    const f = failures.get(m.body);
    if (f && f.times > 0) {
      f.times -= 1;
      const err = new h.messagingService.MessagingError(`refused ${f.metaCode || f.code}`, f.code || 'send_failed');
      if (f.metaCode) err.metaError = { code: f.metaCode };
      throw err;
    }
    return stub(db, clientId, chat, m);
  };
});
test.after(async () => { await h?.stop(); });

const chatOf = async (phone) => h.one('select * from chats where client_id = $1 and contact_id = $2', [h.clientId, (await h.contact(phone)).id]);
const minutesUntilDue = async (phone) => (new Date((await h.run(phone)).due_at).getTime() - Date.now()) / 60_000;

async function threeTexts(trigger) {
  const flow = await h.buildFlow(`number ${trigger}`, {
    a: { type: 'send_text', config: { body: `${trigger} one` } },
    b: { type: 'send_text', config: { body: `${trigger} two` } },
    c: { type: 'send_text', config: { body: `${trigger} three` } },
  }, [['a', 'b', 'always'], ['b', 'c', 'always']]);
  await h.rule(trigger, { flowId: flow.id });
}

test('TC-0357: a disconnected number pauses the run, the chat says why once, and it resumes after reconnecting', async () => {
  await threeTexts('nhda');
  failures.set('nhda two', { code: 'waba_not_connected', times: 2 });
  const phone = h.newPhone();
  await h.inbound(phone, 'nhda');
  assert.deepEqual(await h.sentTo(phone), ['nhda one']);
  assert.equal((await h.run(phone)).status, 'active', 'paused, not stopped');
  const first = await minutesUntilDue(phone);
  assert.ok(first > 14 && first <= 15.05, `tried again after about 15 min, got ${first}`);
  assert.match((await chatOf(phone)).ai_handover_reason, /^Flow paused: No WhatsApp number is connected/);
  assert.ok((await h.events(phone)).some((e) => /No WhatsApp number/.test(e.detail?.held || '')));

  // Still disconnected: waits longer, and the chat is not flagged again.
  await h.pool.query('update chats set ai_handover_reason = null where id = $1', [(await chatOf(phone)).id]);
  await h.makeDue(phone);
  const second = await minutesUntilDue(phone);
  assert.ok(second > 59 && second <= 60.05, `then after about an hour, got ${second}`);
  assert.equal((await chatOf(phone)).ai_handover_reason, null);
  assert.equal((await h.events(phone)).filter((e) => e.detail?.held).length, 1);

  // Reconnected: the paused step and the rest go out in order.
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['nhda one', 'nhda two', 'nhda three']);
  assert.equal((await h.run(phone)).status, 'completed');
});

for (const [tc, metaCode, reason] of [
  ['TC-0642', 133010, /isn't registered on the WhatsApp Business Platform/],
  ['TC-0643', 131031, /locked/],
  ['TC-0643', 368, /temporarily restricted/],
  ['TC-0644', 131048, /quality rating/],
  ['TC-0357', 190, /connection has expired/],
]) {
  test(`${tc}: Meta error ${metaCode} pauses the run with the reason`, async () => {
    const trigger = `nh${metaCode}`;
    await threeTexts(trigger);
    failures.set(`${trigger} two`, { metaCode, times: 1 });
    const phone = h.newPhone();
    await h.inbound(phone, trigger);
    assert.equal((await h.run(phone)).status, 'active');
    assert.match((await chatOf(phone)).ai_handover_reason, reason);
    await h.makeDue(phone);
    assert.deepEqual(await h.sentTo(phone), [`${trigger} one`, `${trigger} two`, `${trigger} three`]);
  });
}

test('TC-0642: after 7 days paused the run stops and the chat says so', async () => {
  await threeTexts('nhdb');
  failures.set('nhdb two', { metaCode: 133010, times: 99 });
  const phone = h.newPhone();
  await h.inbound(phone, 'nhdb');
  const c = await h.contact(phone);
  await h.pool.query(`update contact_flow_state set context = jsonb_set(context, '{heldSince}', to_jsonb(to_char((now() - interval '7 days 1 minute') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
    where contact_id = $1 and status = 'active'`, [c.id]);
  await h.makeDue(phone);
  assert.equal((await h.run(phone)).status, 'stalled');
  assert.deepEqual(await h.sentTo(phone), ['nhdb one']);
  assert.match((await chatOf(phone)).ai_handover_reason, /^Flow stopped: WhatsApp could not send for 7 days/);
});
