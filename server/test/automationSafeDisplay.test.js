// Fix plan A5 (build-docs/features/automation-fix-plan.md): a contact the
// business blocked on WhatsApp gets nothing from any sender, and blocking a
// contact ends their running flow. The List view escapes step values. Real
// webhook and runners on a throwaway embedded Postgres; nothing reaches Meta.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHarness } = require('./support/automationHarness');

let h;
test.before(async () => {
  h = await startHarness('blocked');
  await h.pool.query("insert into message_templates (client_id, name, language, category, status, body) values ($1, 'blk_tpl', 'en', 'UTILITY', 'approved', 'Hello')", [h.clientId]);
});
test.after(async () => { await h?.stop(); });

async function blockedContact() {
  const phone = h.newPhone();
  await h.inbound(phone, 'hello');
  const contact = await h.contact(phone);
  const chat = await h.one('select * from chats where client_id = $1 and contact_id = $2', [h.clientId, contact.id]);
  await h.pool.query('update contacts set whatsapp_blocked_at = now() where id = $1', [contact.id]);
  return { phone, contact, chat };
}
// Runs fn with the real sendChatMessage (its checks run before any Meta call).
async function withRealSend(fn) {
  const stub = h.messagingService.sendChatMessage;
  h.messagingService.sendChatMessage = h.realSend;
  try { return await fn(); } finally { h.messagingService.sendChatMessage = stub; }
}

test('TC-0734: every send to a business-blocked contact is refused with contact_blocked, before any message row', async () => {
  const { chat } = await blockedContact();
  for (const m of [{ type: 'text', body: 'x' }, { type: 'template', templateName: 'blk_tpl', templateLanguage: 'en' }]) {
    await assert.rejects(h.realSend(h.pool, h.clientId, chat, m), (err) => err.code === 'contact_blocked');
  }
  assert.equal((await h.one("select count(*)::int as n from messages where chat_id = $1 and direction = 'out'", [chat.id])).n, 0);
});

test('TC-0734: a campaign skips a blocked recipient', async () => {
  const { contact } = await blockedContact();
  const b = await h.one("insert into broadcasts (client_id, title, status, template_name) values ($1, 'Promo', 'Scheduled', 'blk_tpl') returning *", [h.clientId]);
  const r = await h.one('insert into broadcast_recipients (broadcast_id, client_id, contact_id) values ($1, $2, $3) returning id', [b.id, h.clientId, contact.id]);
  await withRealSend(() => require('../src/services/broadcastRunner').processBroadcast(b));
  const row = await h.one('select status, error_reason from broadcast_recipients where id = $1', [r.id]);
  assert.equal(row.status, 'skipped');
  assert.match(row.error_reason, /blocked/);
});

test('TC-0734: a sequence stops for a blocked contact', async () => {
  const { contact } = await blockedContact();
  const seq = await h.one("insert into sequences (client_id, name, status) values ($1, 'Drip blk', 'active') returning id", [h.clientId]);
  await h.pool.query("insert into sequence_steps (client_id, sequence_id, position, delay_minutes, template_name) values ($1, $2, 1, 0, 'blk_tpl')", [h.clientId, seq.id]);
  await require('../src/repositories/sequencesRepo').enrol(h.pool, h.clientId, seq.id, [contact.id]);
  await h.pool.query("update sequence_enrolments set next_due_at = now() - interval '1 minute' where contact_id = $1", [contact.id]);
  await withRealSend(() => require('../src/services/sequenceRunner').tick());
  const e = await h.one('select status, reason from sequence_enrolments where contact_id = $1', [contact.id]);
  assert.deepEqual([e.status, e.reason], ['stopped', 'Contact blocked']);
});

test('TC-0716/0344: blocking a contact mid-flow ends the run, so the delay never sends', async () => {
  const flow = await h.buildFlow('blk flow', {
    a: { type: 'send_text', config: { body: 'Hi' } },
    b: { type: 'delay', config: { duration_minutes: 60 } },
    c: { type: 'send_text', config: { body: 'Later message' } },
  }, [['a', 'b', 'always'], ['b', 'c', 'always']]);
  await h.rule('blkflow', { flowId: flow.id });
  const phone = h.newPhone();
  await h.inbound(phone, 'blkflow');
  assert.equal((await h.run(phone)).status, 'active');
  const contact = await h.contact(phone);
  const chat = await h.one('select id from chats where contact_id = $1', [contact.id]);
  // The block route asks Meta first; answer it as Meta does on success.
  const fetchBefore = global.fetch;
  global.fetch = async (url, opts) => (String(url).includes('/block_users')
    ? { ok: true, status: 200, json: async () => ({ block_users: { added_users: [{ input: contact.phone, wa_id: contact.phone }] } }), text: async () => '' }
    : fetchBefore(url, opts));
  const { encrypt } = require('../src/utils/encryption');
  await h.pool.query("update wabas set access_token_encrypted = $2, phone_number_id = 'pn_blk' where client_id = $1", [h.clientId, encrypt('tok')]);
  let res;
  try { res = await h.api(`/api/chats/${chat.id}/block`, { method: 'POST' }); } finally {
    global.fetch = fetchBefore;
    await h.pool.query('update wabas set access_token_encrypted = null, phone_number_id = null where client_id = $1', [h.clientId]);
  }
  assert.equal(res.status, 200, await res.clone().text());
  const run = await h.run(phone);
  assert.equal(run.status, 'cancelled');
  const ended = (await h.events(phone)).find((e) => e.event_type === 'run_ended');
  assert.equal(ended.detail.reason, 'contact_blocked');
  await h.pool.query("update contact_flow_state set due_at = now() - interval '1 minute' where contact_id = $1", [contact.id]);
  await h.flowRunner.tick();
  assert.ok(!(await h.sentTo(phone)).includes('Later message'));
});

test('TC-0942/0943: the List view escapes delay minutes and randomizer weights', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
  const body = src.slice(src.indexOf('function nodeConfigSummary('), src.indexOf('function findNode('));
  assert.match(body, /escapeHtml\(String\(c\.duration_minutes \?\? '\?'\)\)/);
  assert.match(body, /escapeHtml\(String\(p\.weight\)\)/);
  // eslint-free check that no raw ${c.x} / ${p.x} value is left unescaped in the summary
  assert.deepEqual(body.match(/\$\{(?:c|p|b|r)\.[a-z_]+\b(?![^}]*\))\}/g) || [], []);
});

test('no regression: an unblocked contact is sent to normally', async () => {
  const { contact, chat } = await blockedContact();
  await h.pool.query('update contacts set whatsapp_blocked_at = null where id = $1', [contact.id]);
  await assert.rejects(h.realSend(h.pool, h.clientId, chat, { type: 'text', body: 'x' }), (err) => err.code !== 'contact_blocked');
});
