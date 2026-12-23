// A2 automation-blocked-account (build-docs/features/automation-fix-plan.md):
// an unpaid, suspended or expired-trial account sends nothing automated; its
// waiting runs, sequences and campaigns are held and carry on once it is
// active again. Test names start with the case IDs in
// build-docs/features/unified-flow-builder/test-cases-*.md.
// Real embedded Postgres and the real signed webhook; sends are recorded,
// never sent (support/automationHarness.js).
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h;
before(async () => { h = await startHarness('blocked'); });
after(async () => { await h?.stop(); });
afterEach(async () => {
  await h.pool.query("update clients set status = 'active' where id = $1", [h.clientId]);
  await h.pool.query("delete from subscriptions where client_id = $1 and plan = 'Zeedra'", [h.clientId]);
});
const setStatus = (status) => h.pool.query('update clients set status = $2 where id = $1', [h.clientId, status]);

async function delayFlow(trigger) {
  const flow = await h.buildFlow(`delay ${trigger}`, {
    hi: { type: 'send_text', config: { body: 'Hi' } },
    wait: { type: 'delay', config: { duration_minutes: 60 } },
    later: { type: 'send_text', config: { body: 'Later' } },
  }, [['hi', 'wait', 'always'], ['wait', 'later', 'always']]);
  await h.rule(trigger, { flowId: flow.id });
}

test('TC-0738 / TC-0745 / TC-0177: a suspended account runs no flow and no text rule for an incoming keyword', async () => {
  const phone = h.newPhone();
  await delayFlow('join');
  await h.rule('price', { action: 'Our price is 500' });
  await setStatus('suspended');
  let evaluated = 0;
  const real = h.flowEngine.evaluate;
  h.flowEngine.evaluate = async (...a) => { evaluated += 1; return real(...a); };
  try {
    await h.inbound(phone, 'join');
    await h.inbound(phone, 'price');
  } finally { h.flowEngine.evaluate = real; }
  assert.deepEqual(await h.sentTo(phone), [], 'nothing sent');
  assert.equal(evaluated, 0, 'rules and flows are not evaluated');
  assert.ok(await h.one("select 1 from messages m join chats c on c.id = m.chat_id join contacts k on k.id = c.contact_id where k.phone = $1 and m.direction = 'in' and m.body = 'price'", [phone]), 'the message is still in the inbox');
});

test('TC-0743: an expired partner trial (pending_setup) runs no automation either', async () => {
  const phone = h.newPhone();
  await delayFlow('trial');
  await setStatus('pending_setup');
  await h.inbound(phone, 'trial');
  assert.deepEqual(await h.sentTo(phone), []);
});

test('TC-0739 / TC-0356: a due wait is held while suspended and continues once the account is active', async () => {
  const phone = h.newPhone();
  await delayFlow('hold');
  await h.inbound(phone, 'hold');
  assert.deepEqual(await h.sentTo(phone), ['Hi']);
  await setStatus('suspended');
  await h.makeDue(phone);
  let run = await h.run(phone);
  assert.deepEqual([run.status, run.due_at !== null], ['active', true], 'held: still waiting and still due, not stalled');
  assert.deepEqual(await h.sentTo(phone), ['Hi']);

  await setStatus('active');
  await h.flowRunner.tick();
  run = await h.run(phone);
  assert.deepEqual(await h.sentTo(phone), ['Hi', 'Later'], 'continues after payment');
  assert.equal(run.status, 'completed');
});

test('TC-0740: a due sequence step is held while suspended', async () => {
  const phone = h.newPhone();
  await h.inbound(phone, 'hello');
  const contact = await h.contact(phone);
  const seq = await h.one("insert into sequences (client_id, name, status) values ($1, 'Drip', 'active') returning id", [h.clientId]);
  await h.pool.query("insert into sequence_steps (client_id, sequence_id, position, delay_minutes, template_name) values ($1, $2, 1, 0, 'day0')", [h.clientId, seq.id]);
  await require('../src/repositories/sequencesRepo').enrol(h.pool, h.clientId, seq.id, [contact.id]);
  await h.pool.query("update sequence_enrolments set next_due_at = now() - interval '1 minute' where contact_id = $1", [contact.id]);
  const before = (await h.one('select next_due_at from sequence_enrolments where contact_id = $1', [contact.id])).next_due_at;

  await setStatus('suspended');
  await require('../src/services/sequenceRunner').tick();
  const held = await h.one('select status, next_due_at from sequence_enrolments where contact_id = $1', [contact.id]);
  assert.deepEqual([held.status, held.next_due_at.getTime()], ['active', before.getTime()], 'not claimed, still due');
  assert.deepEqual(await h.sentTo(phone), []);

  await setStatus('active');
  const claimed = await require('../src/repositories/sequencesRepo').claimDue(h.pool, 50);
  assert.ok(claimed.some((e) => e.contact_id === contact.id), 'claimed once the account is active');
});

test('TC-0741: a sending campaign is held while the account is suspended', async () => {
  const b = await h.one("insert into broadcasts (client_id, title, status) values ($1, 'Promo', 'Sending') returning id", [h.clientId]);
  const repo = require('../src/repositories/broadcastsRepo');
  await setStatus('suspended');
  assert.ok(!(await repo.listActive(h.pool)).some((r) => r.id === b.id), 'not picked up while suspended');
  await setStatus('active');
  assert.ok((await repo.listActive(h.pool)).some((r) => r.id === b.id), 'picked up again once active');
  await h.pool.query('delete from broadcasts where id = $1', [b.id]);
});

test('TC-0748: a queued retry is not sent for a suspended account', async () => {
  const phone = h.newPhone();
  await h.inbound(phone, 'hello');
  const contact = await h.contact(phone);
  const chat = await h.one('select id from chats where contact_id = $1', [contact.id]);
  const msg = await h.one(
    `insert into messages (client_id, chat_id, direction, body, status, sent_at, send_request, next_retry_at)
     values ($1, $2, 'out', 'queued', 'pending', now(), $3, now()) returning *`,
    [h.clientId, chat.id, JSON.stringify({ fn: 'sendTextMessage', args: [phone, 'queued'] })]
  );
  await setStatus('suspended');
  let graphCalls = 0;
  const fetchBefore = global.fetch;
  global.fetch = async (u, o) => { if (String(u).includes('graph.facebook.com')) graphCalls += 1; return fetchBefore(u, o); };
  try {
    assert.equal(await require('../src/services/messageRetryRunner').processRow(msg), 'failed');
  } finally { global.fetch = fetchBefore; }
  assert.equal(graphCalls, 0, 'Meta is never called');
  const row = await h.one('select status, error_reason from messages where id = $1', [msg.id]);
  assert.equal(row.status, 'failed');
  assert.match(row.error_reason, /not active/);
});

test('TC-0746: an Instagram send is refused for a suspended account', async () => {
  const { encrypt } = require('../src/utils/encryption');
  const account = await h.one(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'blocked_test', $3, true) returning *",
    [h.clientId, `1784${h.stamp}`, encrypt('tok')]
  );
  await setStatus('suspended');
  let graphCalls = 0;
  const fetchBefore = global.fetch;
  global.fetch = async (u, o) => { if (String(u).includes('graph.facebook.com')) graphCalls += 1; return fetchBefore(u, o); };
  let row;
  try {
    row = await require('../src/services/instagramService').send(account, { channel: 'dm', body: 'hi', conversation: { id: null, ig_user_id: '123' } });
  } catch (err) {
    row = { status: 'threw', error: err.message };
  } finally { global.fetch = fetchBefore; }
  assert.equal(graphCalls, 0, 'Meta is never called');
  assert.notEqual(row?.status, 'sent', JSON.stringify(row));
});

test('A2: the real send function refuses a blocked account (account_blocked)', async () => {
  const phone = h.newPhone();
  await h.inbound(phone, 'hello');
  const chat = await h.one('select c.* from chats c join contacts k on k.id = c.contact_id where k.phone = $1', [phone]);
  await setStatus('suspended');
  await assert.rejects(h.realSend(h.pool, h.clientId, chat, { type: 'text', body: 'x' }), (err) => err.code === 'account_blocked');
});

test('TC-0747: an API-only partner tenant runs no flows, and an old waiting run ends', async () => {
  const phone = h.newPhone();
  await delayFlow('old');
  await h.inbound(phone, 'old');
  assert.deepEqual(await h.sentTo(phone), ['Hi']);
  await h.pool.query("insert into subscriptions (client_id, plan, status) values ($1, 'Zeedra', 'active')", [h.clientId]);

  await h.makeDue(phone);
  const run = await h.run(phone);
  assert.equal(run.status, 'cancelled');
  assert.deepEqual((await h.events(phone)).filter((e) => e.event_type === 'run_ended').map((e) => e.detail.reason), ['api_only_plan']);

  await h.inbound(phone, 'old');
  assert.deepEqual(await h.sentTo(phone), ['Hi'], 'no new run either');
});

test('A2: an active account is unaffected (no regression)', async () => {
  const phone = h.newPhone();
  await delayFlow('fine');
  await h.inbound(phone, 'fine');
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['Hi', 'Later']);
});
