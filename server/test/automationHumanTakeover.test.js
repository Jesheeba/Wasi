// A3 automation-human-takeover (build-docs/features/automation-fix-plan.md,
// decision D1): when a person replies, assigns or resolves the chat, or the
// owner answers from their phone, the bot flow for that customer STOPS; the
// "*" catch-all stays quiet while a person is active; a Hand-off step ends the
// run. Test names start with the case IDs in
// build-docs/features/unified-flow-builder/test-cases-*.md.
// Real embedded Postgres and the real signed webhook; sends are recorded, never
// sent (support/automationHarness.js).
const crypto = require('crypto');
process.env.PHONE_CHAT_CLIENT_IDS = '*'; // phone replies: send-from-whatsapp.md
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h;
before(async () => { h = await startHarness('takeover'); });
after(async () => { await h?.stop(); });

// keyword -> Hi -> wait 2 h -> Later
async function delayFlow(trigger) {
  const flow = await h.buildFlow(`delay ${trigger}`, {
    hi: { type: 'send_text', config: { body: 'Hi' } },
    wait: { type: 'delay', config: { duration_minutes: 120 } },
    later: { type: 'send_text', config: { body: 'Later' } },
  }, [['hi', 'wait', 'always'], ['wait', 'later', 'always']]);
  await h.rule(trigger, { flowId: flow.id });
  return flow;
}

const chatOf = async (phone) => h.one('select * from chats where client_id = $1 and contact_id = $2', [h.clientId, (await h.contact(phone)).id]);
const endedReasons = async (phone) => (await h.events(phone)).filter((e) => e.event_type === 'run_ended').map((e) => e.detail.reason);

async function assertStoppedBy(phone, reason) {
  const run = await h.run(phone);
  assert.equal(run.status, 'cancelled', 'the run is over');
  assert.equal(run.due_at, null);
  assert.deepEqual(await endedReasons(phone), [reason]);
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['Hi'], 'the waiting step never sends');
}

async function teamMember() {
  return h.one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *",
    [h.clientId, `takeover-agent-${crypto.randomUUID()}@wasi.local`]);
}

test('TC-0708 / TC-0350: a person replying from the inbox stops the flow', async () => {
  const phone = h.newPhone();
  await delayFlow('reply1');
  await h.inbound(phone, 'reply1');
  assert.equal((await h.run(phone)).status, 'active');
  const res = await h.api(`/api/chats/${(await chatOf(phone)).id}/messages`, { method: 'POST', body: JSON.stringify({ type: 'text', body: 'Hello, this is Priya' }) });
  assert.ok(res.status < 300, `send answered ${res.status}`);
  h.sends = h.sends.filter((s) => s.body !== 'Hello, this is Priya');
  await assertStoppedBy(phone, 'person_replied');
});

test('TC-0709 / TC-0349: assigning the chat stops the flow', async () => {
  const phone = h.newPhone();
  await delayFlow('assign1');
  await h.inbound(phone, 'assign1');
  const member = await teamMember();
  const res = await h.api(`/api/chats/${(await chatOf(phone)).id}/assign`, { method: 'POST', body: JSON.stringify({ teamMemberId: member.id }) });
  assert.equal(res.status, 200);
  await assertStoppedBy(phone, 'assigned');
});

test('TC-0710 / TC-0348 / TC-0711: resolving stops the flow, and the next message starts fresh', async () => {
  const phone = h.newPhone();
  await delayFlow('resolve1');
  await h.inbound(phone, 'resolve1');
  const res = await h.api(`/api/chats/${(await chatOf(phone)).id}/resolve`, { method: 'POST', body: '{}' });
  assert.equal(res.status, 200);
  await assertStoppedBy(phone, 'resolved');
  await h.inbound(phone, 'resolve1');
  assert.equal((await h.run(phone)).status, 'active', 'a new run');
  assert.deepEqual(await h.sentTo(phone), ['Hi', 'Hi'], 'the old run did not eat the message');
});

test('TC-0702 / TC-0703: the owner replying from their phone stops the flow, and the answer is not captured', async () => {
  const phone = h.newPhone();
  const attr = await h.one("insert into contact_attributes (client_id, name, type) values ($1, $2, 'text') returning *", [h.clientId, `city ${phone}`]);
  const flow = await h.buildFlow('capture', {
    ask: { type: 'capture_reply', config: { body: 'Which city?', attribute_id: attr.id } },
    done: { type: 'send_text', config: { body: 'Thanks' } },
  }, [['ask', 'done', 'always']]);
  await h.rule('city1', { flowId: flow.id });
  await h.inbound(phone, 'city1');
  assert.equal((await h.run(phone)).status, 'active', 'waiting for the answer');

  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: h.waba, changes: [{ field: 'smb_message_echoes', value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '917339561631', phone_number_id: `pn_${h.waba}` },
    message_echoes: [{ from: '917339561631', to: phone, id: `wamid.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Which area exactly?' } }],
  } }] }] });
  const sig = `sha256=${crypto.createHmac('sha256', 'test-meta-app-secret').update(body).digest('hex')}`;
  assert.equal((await h.realFetch(`${h.base}/webhooks/meta`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig } })).status, 200);

  assert.equal((await h.run(phone)).status, 'cancelled');
  assert.deepEqual(await endedReasons(phone), ['person_replied_from_phone']);
  await h.inbound(phone, 'Anna Nagar');
  const stored = await h.one('select * from contact_attribute_values where contact_id = $1 and attribute_id = $2', [(await h.contact(phone)).id, attr.id]);
  assert.equal(stored, undefined, 'the answer to the owner is not stored by the bot');
  assert.ok(!(await h.sentTo(phone)).includes('Thanks'));
});

test('TC-0090 / TC-0091: "*" stays quiet while a person is active, and answers otherwise', async () => {
  await h.rule('*', { action: 'CATCH ALL' });
  try {
    const recent = h.newPhone();
    await h.inbound(recent, 'hello there');
    assert.deepEqual(await h.sentTo(recent), ['CATCH ALL'], 'control: nobody active, "*" answers');

    const replied = h.newPhone();
    await h.inbound(replied, 'first');
    h.sends = h.sends.filter((s) => s.body !== 'CATCH ALL');
    const chat = await chatOf(replied);
    await h.pool.query("update chats set last_agent_reply_at = now() - interval '5 minutes', auto_reply_at = null where id = $1", [chat.id]);
    await h.inbound(replied, 'are you there?');
    assert.deepEqual(await h.sentTo(replied), [], 'a person replied 5 min ago');

    const assigned = h.newPhone();
    await h.inbound(assigned, 'first');
    h.sends = h.sends.filter((s) => s.body !== 'CATCH ALL');
    const member = await teamMember();
    await h.pool.query('update chats set assigned_team_member_id = $2, auto_reply_at = null where id = $1', [(await chatOf(assigned)).id, member.id]);
    await h.inbound(assigned, 'anyone?');
    assert.deepEqual(await h.sentTo(assigned), [], 'the chat is assigned');
  } finally {
    await h.pool.query("delete from automation_rules where client_id = $1 and trigger = '*'", [h.clientId]);
  }
});

test('TC-0351 / TC-0549: a Hand-off step ends the run; later steps never send', async () => {
  const phone = h.newPhone();
  const flow = await h.buildFlow('handoff', {
    hi: { type: 'send_text', config: { body: 'Hi' } },
    hand: { type: 'action', config: { kind: 'human_handoff', reason: 'Wants a call' } },
    after: { type: 'send_text', config: { body: 'Bot again' } },
  }, [['hi', 'hand', 'always'], ['hand', 'after', 'always']]);
  await h.rule('hand1', { flowId: flow.id });
  await h.inbound(phone, 'hand1');
  assert.deepEqual(await h.sentTo(phone), ['Hi']);
  assert.equal((await h.run(phone)).status, 'completed');
  assert.equal((await chatOf(phone)).ai_handover_reason, 'Wants a call');
});

test('TC-0785: a reply from the Instagram app stops that conversation\'s flow; Wasi\'s own echo does not', async () => {
  const ig = require('../src/services/instagramService');
  const { encrypt } = require('../src/utils/encryption');
  ig.ECHO_CHECK.delayMs = 20;
  await h.pool.query('update clients set instagram_enabled = true where id = $1', [h.clientId]);
  const igUserId = `1785${h.stamp}`;
  const account = await h.one(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'takeover_test', $3, true) returning *",
    [h.clientId, igUserId, encrypt('tok')]
  );
  const flow = await h.buildFlow('ig wait', { wait: { type: 'delay', config: { duration_minutes: 120 } } }, [], { channel: 'instagram' });
  async function waitingConversation(customer) {
    const conv = await h.one('insert into ig_conversations (client_id, account_id, ig_user_id) values ($1, $2, $3) returning *', [h.clientId, account.id, customer]);
    await h.pool.query("insert into contact_flow_state (client_id, ig_conversation_id, flow_id, current_node_id, status, due_at) values ($1, $2, $3, $4, 'active', now() + interval '2 hours')",
      [h.clientId, conv.id, flow.id, flow.nodes.wait]);
    return conv;
  }
  const echo = (customer, mid) => ({ id: igUserId, time: Date.now(), messaging: [{ sender: { id: igUserId }, recipient: { id: customer }, timestamp: Date.now(), message: { mid, text: 'hi from the app', is_echo: true } }] });
  const runOf = (conv) => h.one('select status from contact_flow_state where ig_conversation_id = $1', [conv.id]);

  const human = await waitingConversation('customer_a');
  await ig.handleInstagramEntry(echo('customer_a', 'mid.app'));
  await Promise.all([...ig.ECHO_CHECK.pending]);
  assert.equal((await runOf(human)).status, 'cancelled');
  const ev = await h.one("select detail from flow_events where ig_conversation_id = $1 and event_type = 'run_ended'", [human.id]);
  assert.equal(ev.detail.reason, 'person_replied_from_instagram');

  const ours = await waitingConversation('customer_b');
  await h.pool.query("insert into ig_sends (client_id, account_id, conversation_id, channel, body, source, status, provider_id) values ($1, $2, $3, 'dm', 'flow text', 'rule', 'sent', 'mid.ours')",
    [h.clientId, account.id, ours.id]);
  await ig.handleInstagramEntry(echo('customer_b', 'mid.ours'));
  await Promise.all([...ig.ECHO_CHECK.pending]);
  assert.equal((await runOf(ours)).status, 'active', 'our own send coming back is not a person');
});

test('A3: an untouched chat keeps its flow (no regression)', async () => {
  const phone = h.newPhone();
  await delayFlow('plain1');
  await h.inbound(phone, 'plain1');
  await h.makeDue(phone);
  assert.deepEqual(await h.sentTo(phone), ['Hi', 'Later']);
  assert.deepEqual(await endedReasons(phone), []);
});
