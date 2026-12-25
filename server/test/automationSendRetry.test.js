// Fix plan B6 (build-docs/features/automation-fix-plan.md): a flow send Meta
// could not take for a moment is tried again at the same step after 1, 2 and
// 4 minutes, and later steps wait for it. After that the run stalls and the
// chat is flagged (B3). Flow sends never use the background retry queue,
// which sent later steps first. Real webhook and runner on a throwaway
// embedded Postgres; nothing reaches Meta.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h;
let stub;
// body -> how many more times its send fails, and how
const failures = new Map();
test.before(async () => {
  h = await startHarness('sendretry');
  stub = h.messagingService.sendChatMessage;
  h.messagingService.sendChatMessage = async (db, clientId, chat, m) => {
    const f = failures.get(m.body);
    if (f && f.times > 0) {
      f.times -= 1;
      throw Object.assign(new h.messagingService.MessagingError(f.message, 'send_failed'), { metaError: f.metaError });
    }
    return stub(db, clientId, chat, m);
  };
});
test.after(async () => { await h?.stop(); });

const TRANSIENT = { message: 'Meta Graph API error (500): Something went wrong', metaError: { code: 131000 } };
const chatOf = async (phone) => h.one('select * from chats where client_id = $1 and contact_id = $2', [h.clientId, (await h.contact(phone)).id]);
const minutesUntilDue = async (phone) => (new Date((await h.run(phone)).due_at).getTime() - Date.now()) / 60_000;

async function threeTexts(trigger) {
  const flow = await h.buildFlow(`retry ${trigger}`, {
    a: { type: 'send_text', config: { body: `${trigger} one` } },
    b: { type: 'send_text', config: { body: `${trigger} two` } },
    c: { type: 'send_text', config: { body: `${trigger} three` } },
  }, [['a', 'b', 'always'], ['b', 'c', 'always']]);
  await h.rule(trigger, { flowId: flow.id });
}

test('TC-0411: a step Meta could not take holds the run, later steps wait, and it goes out in order', async () => {
  await threeTexts('rtya');
  failures.set('rtya two', { ...TRANSIENT, times: 1 });
  const phone = h.newPhone();
  await h.inbound(phone, 'rtya');
  assert.deepEqual(await h.sentTo(phone), ['rtya one'], 'step three must not overtake step two');
  assert.equal((await h.run(phone)).status, 'active');
  const wait = await minutesUntilDue(phone);
  assert.ok(wait > 0.5 && wait <= 1.05, `first retry after about 1 minute, got ${wait}`);
  assert.ok((await h.events(phone)).some((e) => e.detail?.retrying && e.detail.attempt === 1));
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['rtya one', 'rtya two', 'rtya three']);
  assert.equal((await h.run(phone)).status, 'completed');
  assert.equal((await chatOf(phone)).ai_handover_reason, null);
});

test('TC-0328: flow sends skip the background queue', async () => {
  await threeTexts('rtyq');
  const phone = h.newPhone();
  await h.inbound(phone, 'rtyq');
  const mine = h.sends.filter((s) => s.body?.startsWith('rtyq'));
  assert.equal(mine.length, 3);
  assert.ok(mine.every((s) => s.retryTransient === false));
});

test('TC-0328: retried after 1, 2 and 4 minutes, then the run stops and the chat is flagged', async () => {
  await threeTexts('rtyb');
  failures.set('rtyb two', { ...TRANSIENT, times: 99 });
  const phone = h.newPhone();
  await h.inbound(phone, 'rtyb');
  for (const minutes of [1, 2, 4]) {
    const wait = await minutesUntilDue(phone);
    assert.ok(wait > minutes - 0.5 && wait <= minutes + 0.05, `retry after about ${minutes} min, got ${wait}`);
    await h.makeDue(phone);
  }
  assert.equal((await h.run(phone)).status, 'stalled');
  assert.deepEqual(await h.sentTo(phone), ['rtyb one']);
  assert.match((await chatOf(phone)).ai_handover_reason, /Flow stopped: WhatsApp could not take this message after 4 tries/);
});

test('TC-0328: an error that is not temporary stops the run at once', async () => {
  await threeTexts('rtyc');
  failures.set('rtyc two', { message: 'Meta Graph API error (400): Invalid parameter', metaError: { code: 100 }, times: 1 });
  const phone = h.newPhone();
  await h.inbound(phone, 'rtyc');
  assert.equal((await h.run(phone)).status, 'stalled');
  assert.deepEqual(await h.sentTo(phone), ['rtyc one']);
  assert.ok(!(await h.events(phone)).some((e) => e.detail?.retrying));
});
