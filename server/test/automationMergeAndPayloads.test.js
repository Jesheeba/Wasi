// Fix plan B8 (build-docs/features/automation-fix-plan.md): merged contacts,
// unusual webhook payloads, the runner under a burst, and webhook steps kept
// off Meta's webhook request. Real webhook and runner on a throwaway embedded
// Postgres; nothing reaches Meta.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startHarness } = require('./support/automationHarness');

let h;
let flowHttp;
const httpCalls = [];
test.before(async () => {
  h = await startHarness('b8');
  flowHttp = require('../src/utils/flowHttp');
  flowHttp.callHttp = async (config) => { httpCalls.push(config.url); return { ok: true, status: 200, host: 'example.com', json: {} }; };
});
test.after(async () => { await h?.stop(); });

// A signed webhook with any change value (several messages, statuses, ...).
async function webhook(value, field = 'messages') {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: h.waba, changes: [{ field, value: {
    messaging_product: 'whatsapp', metadata: { display_phone_number: '917339561631', phone_number_id: `pn_${h.waba}` }, ...value,
  } }] }] });
  const res = await h.realFetch(`${h.base}/webhooks/meta`, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', 'test-meta-app-secret').update(body).digest('hex')}` },
  });
  assert.equal(res.status, 200);
}
const text = (from, body) => ({ from, id: `wamid.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } });

async function waitingFlow(trigger) {
  const flow = await h.buildFlow(`b8 ${trigger}`, {
    ask: { type: 'send_interactive_buttons', config: { body: `${trigger}?`, buttons: [{ id: 'y', title: 'Yes' }] } },
    yes: { type: 'send_text', config: { body: 'ok' } },
  }, [['ask', 'yes', 'button_id', 'y']]);
  await h.rule(trigger, { flowId: flow.id });
  return flow;
}
async function merge(dropId, keepId) {
  const { mergeContacts } = require('../src/services/contactMerge');
  const db = await h.pool.connect();
  try {
    await db.query('begin');
    await mergeContacts(db, h.clientId, dropId, keepId);
    await db.query('commit');
  } finally { db.release(); }
}

test('TC-0342: merging two contacts that both have a live run ends the dropped one with a record', async () => {
  await waitingFlow('mrga');
  const [dropPhone, keepPhone] = [h.newPhone(), h.newPhone()];
  await h.inbound(dropPhone, 'mrga');
  await h.inbound(keepPhone, 'mrga');
  const [drop, keep] = [await h.contact(dropPhone), await h.contact(keepPhone)];
  const dropRun = await h.run(dropPhone);
  await merge(drop.id, keep.id);
  const runs = await h.all('select id, status from contact_flow_state where contact_id = $1 order by created_at', [keep.id]);
  assert.equal(runs.length, 2, 'the dropped run and its history stay, under the kept contact');
  assert.equal(runs.find((r) => r.id === dropRun.id).status, 'cancelled');
  assert.equal(runs.filter((r) => r.status === 'active').length, 1, 'the kept contact keeps its own run');
  const ended = await h.one("select detail from flow_events where run_id = $1 and event_type = 'run_ended'", [dropRun.id]);
  assert.equal(ended.detail.reason, 'merged');
});

test('TC-0342: a live run moves to the kept contact when that one has none', async () => {
  await waitingFlow('mrgb');
  const dropPhone = h.newPhone();
  await h.inbound(dropPhone, 'mrgb');
  const keepPhone = h.newPhone();
  await h.inbound(keepPhone, 'hello');
  const [drop, keep] = [await h.contact(dropPhone), await h.contact(keepPhone)];
  await merge(drop.id, keep.id);
  assert.equal((await h.one("select count(*)::int n from contact_flow_state where contact_id = $1 and status = 'active'", [keep.id])).n, 1);
});

test('TC-0343: a follow-up sequence on both contacts stops on the dropped one and keeps its history', async () => {
  const seq = await h.one("insert into sequences (client_id, name, status) values ($1, 'Follow up', 'active') returning id", [h.clientId]);
  const [dropPhone, keepPhone] = [h.newPhone(), h.newPhone()];
  await h.inbound(dropPhone, 'hello');
  await h.inbound(keepPhone, 'hello');
  const [drop, keep] = [await h.contact(dropPhone), await h.contact(keepPhone)];
  for (const c of [drop, keep]) {
    await h.pool.query("insert into sequence_enrolments (client_id, sequence_id, contact_id, status, next_due_at) values ($1, $2, $3, 'active', now() + interval '1 day')", [h.clientId, seq.id, c.id]);
  }
  await merge(drop.id, keep.id);
  const rows = await h.all('select status, reason from sequence_enrolments where contact_id = $1 order by status', [keep.id]);
  assert.deepEqual(rows.map((r) => r.status), ['active', 'stopped']);
  assert.match(rows[1].reason, /Merged/);
});

test('TC-0669: two customers in one webhook each keep their own name', async () => {
  const [a, b] = [h.newPhone(), h.newPhone()];
  await webhook({
    contacts: [{ wa_id: a, profile: { name: 'Anitha' } }, { wa_id: b, profile: { name: 'Bala' } }],
    messages: [text(a, 'hi from a'), text(b, 'hi from b')],
  });
  assert.equal((await h.contact(a)).name, 'Anitha');
  assert.equal((await h.contact(b)).name, 'Bala');
});

test('TC-0685: a message from the business number itself is ignored', async () => {
  await h.pool.query("update wabas set display_phone_number = '+91 73395 61631' where waba_id = $1", [h.waba]);
  await webhook({ contacts: [{ wa_id: '917339561631', profile: { name: 'Us' } }], messages: [text('917339561631', 'echo')] });
  assert.equal(await h.contact('917339561631'), undefined);
});

test('TC-0665: an unknown delivery status is ignored and the rest of the batch still applies', async () => {
  const phone = h.newPhone();
  await h.inbound(phone, 'hello');
  const chat = await h.one('select id from chats where client_id = $1 and contact_id = $2', [h.clientId, (await h.contact(phone)).id]);
  const insert = (wamid) => h.pool.query("insert into messages (client_id, chat_id, direction, body, status, sent_at, meta_message_id) values ($1, $2, 'out', 'x', 'sent', now(), $3)", [h.clientId, chat.id, wamid]);
  await insert('wamid.unknown1');
  await insert('wamid.known1');
  await webhook({ statuses: [
    { id: 'wamid.unknown1', status: 'deleted', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: phone },
    { id: 'wamid.known1', status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: phone },
  ] });
  assert.equal((await h.one("select status from messages where meta_message_id = 'wamid.unknown1'")).status, 'sent');
  assert.equal((await h.one("select status from messages where meta_message_id = 'wamid.known1'")).status, 'delivered');
});

test('TC-0570: a webhook step runs from the runner, not inside Meta\'s webhook request', async () => {
  const flow = await h.buildFlow('b8 http', {
    call: { type: 'http_request', config: { method: 'GET', url: 'https://example.com/hook' } },
    done: { type: 'send_text', config: { body: 'called' } },
  }, [['call', 'done', 'success']]);
  await h.rule('hooknow', { flowId: flow.id });
  const phone = h.newPhone();
  const before = httpCalls.length;
  await h.inbound(phone, 'hooknow');
  assert.equal(httpCalls.length, before, 'nothing called while Meta waits');
  assert.equal((await h.run(phone)).status, 'active');
  await h.flowRunner.tick();
  assert.equal(httpCalls.length, before + 1);
  assert.deepEqual(await h.sentTo(phone), ['called']);
});

test('TC-0315: one runner tick drains more than one batch', async () => {
  const flow = await h.buildFlow('b8 burst', {
    wait: { type: 'delay', config: { duration_minutes: 60 } },
    done: { type: 'send_text', config: { body: 'burst' } },
  }, [['wait', 'done', 'always']]);
  await h.rule('burst', { flowId: flow.id });
  const phones = Array.from({ length: 60 }, () => h.newPhone());
  for (const p of phones) await h.inbound(p, 'burst');
  await h.pool.query("update contact_flow_state set due_at = now() - interval '2 minutes' where flow_id = $1 and status = 'active'", [flow.id]);
  await h.flowRunner.tick();
  const left = await h.one("select count(*)::int n from contact_flow_state where flow_id = $1 and status = 'active'", [flow.id]);
  assert.equal(left.n, 0, '60 due runs need 3 batches of 25');
});

test('TC-0121: QR code text changed in WhatsApp Manager is copied into Wasi', async () => {
  const { encrypt } = require('../src/utils/encryption');
  await h.pool.query('update wabas set access_token_encrypted = $2, phone_number_id = $3 where waba_id = $1', [h.waba, encrypt('tok'), `pn_${h.waba}`]);
  await h.pool.query("insert into whatsapp_qr_codes (client_id, code, prefilled_message, deep_link_url) values ($1, 'QR1', 'old text', 'https://wa.me/message/QR1')", [h.clientId]);
  const fetchBefore = global.fetch;
  global.fetch = async (url, opts) => (/message_qrdls/.test(String(url))
    ? { ok: true, status: 200, json: async () => ({ data: [{ code: 'QR1', prefilled_message: 'new text from Meta' }] }), text: async () => '' }
    : fetchBefore(url, opts));
  try {
    const list = await (await h.api('/api/whatsapp-tools/qr-codes')).json();
    assert.equal(list.find((q) => q.code === 'QR1').prefilled_message, 'new text from Meta');
    assert.equal((await h.one("select prefilled_message from whatsapp_qr_codes where code = 'QR1'")).prefilled_message, 'new text from Meta');
  } finally { global.fetch = fetchBefore; }
});
