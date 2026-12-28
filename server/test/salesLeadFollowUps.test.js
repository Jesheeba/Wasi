// Sales leads, steps 3 to 6 (build-docs/features/sales-leads.md): demo form,
// stage messages, follow-ups, replies and STOP, webinar, survey, report.
// Meta and Resend are faked. Local database only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const crypto = require('crypto');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const SENDER = '00000000-0000-0000-0000-0000000005a1';
Object.assign(process.env, {
  DEV_CLIENT_ID: SENDER, PAYMENT_REMINDER_WABA_ID: '', RESEND_API_KEY: 'test', EMAIL_FROM: 'Wasi <t@wasi.local>',
  SUPPORT_TICKET_WHATSAPP_TO: '919000000009', META_APP_SECRET: 'test-app-secret', SUPPORT_WHATSAPP_NUMBER: '',
});
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');
const runner = require('../src/services/salesLeadRunner');
const messagesRepo = require('../src/repositories/salesLeadMessagesRepo');
const { TEMPLATES, SEQUENCES } = require('../src/services/salesLeadTexts');
const { callTimes } = require('../src/services/salesCalls');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const RUN = String(Date.now()).slice(-6);
const L = '/api/admin/sales-leads';
const P = '/api/book-demo';
const HOUR = 3600_000;
const realFetch = global.fetch;
let server, base, admin, support, n = 0;
let wa, mail, metaError, mailStatus;

global.fetch = async (url, opts) => {
  const u = String(url);
  const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
  if (u.includes('api.resend.com')) {
    mail.push({ ...JSON.parse(opts.body), key: opts.headers['Idempotency-Key'] });
    return mailStatus === 200 ? answer(200, {}) : answer(mailStatus, { message: 'mail refused' });
  }
  if (u.includes('graph.facebook.com')) {
    const body = JSON.parse(opts.body);
    if (u.includes('message_templates')) return answer(200, { id: `t${body.name}`, status: 'PENDING', category: body.category });
    if (metaError) return answer(400, { error: { message: 'refused', code: metaError } });
    wa.push(body);
    return answer(200, { messages: [{ id: `wamid.${crypto.randomUUID()}` }] });
  }
  return realFetch(url, opts);
};

async function api(path, { method = 'GET', body, token = null, ip = '10.0.0.1' } = {}) {
  const res = await realFetch(`${base}${path}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* a page */ }
  return { status: res.status, body: json, text };
}
const post = (path, body, over) => api(path, { method: 'POST', body, ...over });
const mobile = () => { n += 1; return `9${RUN}${String(n).padStart(3, '0')}`; };
const newIp = () => { n += 1; return `10.1.${Math.floor(n / 250)}.${n % 250}`; };
const lastCode = () => wa.filter((m) => m.template?.name === 'wasi_lead_code').pop().template.components[0].parameters[0].text;
const card = async (phone) => (await pool.query('select * from sales_leads where phone = $1', [`91${phone}`])).rows[0];
const sentRows = async (id) => (await pool.query('select key, channel, status, error from sales_lead_messages where lead_id = $1 order by created_at', [id])).rows;
const templatesSent = () => wa.map((m) => m.template.name);

async function bookingForm(phone, over = {}) {
  assert.equal((await post(`${P}/code`, { phone }, { ip: newIp() })).status, 200);
  return post(`${P}/verify`, { name: 'Test Lead Form', phone, code: lastCode(), ...over });
}
// A lead that entered its stage some hours ago.
async function lead(stage, hoursAgo, over = {}) {
  const phone = `91${mobile()}`;
  const f = { name: 'Test Lead Seq', phone, email: `test-leads-f${n}-${RUN}@wasi.local`, consent: true, source: 'phone', ...over };
  const { rows: [l] } = await pool.query(
    `insert into sales_leads (name, phone, email, source, stage, stage_since, whatsapp_consent_at)
     values ($1, $2, $3, $4, $5, $6, case when $7 then now() end) returning *`,
    [f.name, f.phone, f.email, f.source, stage, new Date(NOON - hoursAgo * HOUR), f.consent]);
  return l;
}
// Noon in India on a fixed day, far from the 9 am and 8 pm limits.
const NOON = Date.UTC(2026, 11, 28, 6, 30);
const tickAt = (hours) => runner.tick(new Date(NOON + hours * HOUR));
const switches = (on, since = NOON - 1000 * HOUR) => messagesRepo.saveSettings({
  sequences: Object.fromEntries(on.map((id) => [id, new Date(since).toISOString()])), webinar: {}, survey: {} });
const inbound = async (phone, text) => {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: `waba${RUN}`, changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: `pn${RUN}` }, contacts: [{ wa_id: phone, profile: { name: 'Test Lead' } }],
    messages: [{ id: `wamid.in.${crypto.randomUUID()}`, from: phone, type: 'text', text: { body: text }, timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }] });
  return webhook(raw);
};
const webhook = async (raw) => {
  const sig = crypto.createHmac('sha256', process.env.META_APP_SECRET).update(raw).digest('hex');
  const res = await realFetch(`${base}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${sig}` }, body: raw });
  assert.equal(res.status, 200);
};

before(async () => {
  wa = []; mail = []; mailStatus = 200;
  await pool.query("insert into clients (id, name, email, status, tenant_slug) values ($1, '__test_suite__sender', $2, 'active', $3)", [SENDER, `test-leads-sender-${RUN}@wasi.local`, `test-leads-sender-${RUN}`]);
  await pool.query("insert into wabas (client_id, waba_id, phone_number_id, display_phone_number, access_token_encrypted, status) values ($1, $2, $3, '+91 90000 00001', $4, 'connected')", [SENDER, `waba${RUN}`, `pn${RUN}`, encrypt('t')]);
  for (const name of [...TEMPLATES.map((t) => t.name), 'wasi_support_ticket']) {
    await pool.query("insert into message_templates (client_id, name, category, language, body, status) values ($1, $2, 'Marketing', 'en', 'x', 'approved')", [SENDER, name]);
  }
  server = createApp().listen(0);
  await new Promise((r) => { server.once('listening', r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email, password) => (await post('/api/admin/auth/login', { email, password })).body.token;
  admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  await post('/api/admin/admin-users', { name: 'Leads support', email: `test-leads-support-${RUN}@wasi.local`, password: 'test-suite-password-1', role: 'support' }, { token: admin });
  support = await login(`test-leads-support-${RUN}@wasi.local`, 'test-suite-password-1');
  assert.ok(admin && support);
});
beforeEach(async () => { wa = []; mail = []; metaError = null; mailStatus = 200; await pool.query("delete from sales_leads where name like 'Test Lead%'"); await switches([]); });
after(async () => {
  global.fetch = realFetch;
  await pool.query("delete from sales_leads where name like 'Test Lead%'");
  await switches([]);
  await pool.query('delete from sales_lead_codes');
  await pool.query('delete from clients where email like $1 or id = $2', [`test-leads-%-${RUN}@wasi.local`, SENDER]);
  await pool.query('delete from admin_users where email like $1', [`test-leads-%-${RUN}@wasi.local`]);
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool.end();
});

/* ------------------------------------------------------------- demo form */

test('AC1, AC4: a code proves the number, the lead is saved, and a picked time moves it to New and tells the team', async () => {
  const phone = mobile();
  const page = (await api(P)).body;
  assert.deepEqual(page, { ready: true, whatsapp: '919000000001' });
  const form = await bookingForm(phone, { business_name: 'Anbu Textiles', whatsapp_consent: true });
  assert.equal(form.status, 200);
  let l = await card(phone);
  assert.equal(l.stage, 'didnt_book');
  assert.ok(l.whatsapp_consent_at);
  const { status, body } = await post(`${P}/time`, { token: form.body.token, at: form.body.times[3] });
  assert.equal(status, 200);
  assert.match(body.when, /\d/);
  l = await card(phone);
  assert.equal(l.stage, 'new');
  assert.equal(l.requested_call_at.toISOString(), form.body.times[3]);
  for (let i = 0; i < 40 && !(mail.length && templatesSent().includes('wasi_support_ticket')); i += 1) await new Promise((r) => { setTimeout(r, 25); });
  assert.match(mail[0].html, /Test Lead Form asked for a demo/);
  assert.ok(templatesSent().includes('wasi_support_ticket'));
});

test('edge: nothing is saved before the code is right; five wrong tries end it; a used code is spent', async () => {
  const phone = mobile();
  await post(`${P}/code`, { phone }, { ip: newIp() });
  const right = lastCode();
  const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) assert.equal((await post(`${P}/verify`, { name: 'Test Lead X', phone, code: wrong })).status, 400);
  assert.equal((await post(`${P}/verify`, { name: 'Test Lead X', phone, code: right })).status, 400, 'sixth try, even with the right code');
  assert.equal(await card(phone), undefined);
  const other = mobile();
  assert.equal((await bookingForm(other)).status, 200);
  assert.equal((await post(`${P}/verify`, { name: 'Test Lead X', phone: other, code: lastCode() })).status, 400, 'used once');
  const old = mobile();
  await post(`${P}/code`, { phone: old }, { ip: newIp() });
  await pool.query("update sales_lead_codes set created_at = now() - interval '11 minutes' where phone = $1", [`91${old}`]);
  assert.equal((await post(`${P}/verify`, { name: 'Test Lead X', phone: old, code: lastCode() })).status, 400, 'too old');
});

test('edge: codes are limited per number and per address, also at the same moment, and go to Indian mobiles only', async () => {
  const phone = mobile();
  const same = await Promise.all([1, 2, 3, 4, 5].map(() => post(`${P}/code`, { phone }, { ip: newIp() })));
  assert.equal(same.filter((r) => r.status === 200).length, 3);
  const ip = newIp();
  const spread = await Promise.all([1, 2, 3, 4, 5, 6, 7].map(() => post(`${P}/code`, { phone: mobile() }, { ip })));
  assert.equal(spread.filter((r) => r.status === 200).length, 5);
  assert.equal((await post(`${P}/code`, { phone: '+14155550123' }, { ip: newIp() })).status, 400);
  assert.equal((await post(`${P}/code`, { phone: mobile(), website: 'spam' }, { ip: newIp() })).status, 400);
});

test('edge: only offered times are taken, and only with a real, unexpired link', async () => {
  const { body } = await bookingForm(mobile());
  assert.equal((await post(`${P}/time`, { token: body.token, at: '2027-01-03T03:00:00.000Z' })).status, 409);
  assert.equal((await post(`${P}/time`, { token: body.token.replace(/.$/, (c) => (c === '0' ? '1' : '0')), at: body.times[0] })).status, 400);
  // Fri 25 Dec 2026, 1 pm India: 3 pm is the first of the day, then Monday.
  const times = callTimes(Date.UTC(2026, 11, 25, 7, 30));
  assert.deepEqual(times.slice(0, 3), ['2026-12-25T09:30:00.000Z', '2026-12-25T10:30:00.000Z', '2026-12-28T05:30:00.000Z']);
  assert.ok(new Date(times.at(-1)) <= new Date(Date.UTC(2027, 0, 8, 7, 30)));
});

test('AC1: the same person again keeps one card; Lost comes back; ticking the box again lifts an earlier STOP', async () => {
  const l = await lead('lost', 100);
  await pool.query('update sales_leads set opted_out_at = now() where id = $1', [l.id]);
  const phone = l.phone.slice(2);
  await bookingForm(phone, { name: 'Test Lead Again' });
  let c = await card(phone);
  assert.deepEqual([c.id, c.stage, c.name], [l.id, 'didnt_book', 'Test Lead Again']);
  assert.ok(c.opted_out_at, 'still stopped without the tick');
  await bookingForm(phone, { name: 'Test Lead Again', whatsapp_consent: true });
  c = await card(phone);
  assert.equal(c.opted_out_at, null);
  // An email alone does not open a card that has a different number.
  await bookingForm(mobile(), { email: l.email });
  assert.equal((await card(phone)).name, 'Test Lead Again');
});

test('edge: without the approved code message the form says so and offers WhatsApp', async () => {
  await pool.query("update message_templates set status = 'pending' where client_id = $1 and name = 'wasi_lead_code'", [SENDER]);
  assert.equal((await api(P)).body.ready, false);
  assert.equal((await post(`${P}/code`, { phone: mobile() }, { ip: newIp() })).status, 503);
  await pool.query("update message_templates set status = 'approved' where client_id = $1 and name = 'wasi_lead_code'", [SENDER]);
});

/* -------------------------------------------------------- stage messages */

const offer = async (id, stage) => (await api(`${L}/${id}/stage-message?stage=${stage}`, { token: admin })).body.offer;
const move = (id, body) => post(`${L}/${id}/stage`, body, { token: admin });

test('AC3: a stage message goes only when chosen, once, forward or to Lost, never to webinar or survey leads', async () => {
  const l = await lead('new', 1);
  const o = await offer(l.id, 'contacted');
  assert.match(o.whatsapp.text, /^Hi Test Lead Seq, thank you for speaking/);
  assert.equal(o.whatsapp.blocked, null);
  const done = await move(l.id, { stage: 'contacted', send: { whatsapp: true, email: { subject: 'My subject', body: 'Hello <b>you</b>\n\n- one\n- two' } } });
  assert.deepEqual(done.body.sent.map((s) => s.sent), [true, true]);
  assert.deepEqual(templatesSent(), ['wasi_lead_contacted']);
  assert.equal(mail[0].subject, 'My subject');
  assert.match(mail[0].html, /Hello &lt;b&gt;you&lt;\/b&gt;/);
  assert.match(mail[0].html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(mail[0].headers['List-Unsubscribe'], /unsubscribe\?lead=/);

  await move(l.id, { stage: 'new' });
  assert.equal(await offer(l.id, 'contacted'), null, 'once per stage');
  await move(l.id, { stage: 'demo_done' }); // without choosing to send
  assert.equal(wa.length, 1);
  assert.equal(await offer(l.id, 'not_attended'), null, 'backwards');
  assert.ok(await offer(l.id, 'lost'));
  assert.equal(await offer((await lead('webinar', 1, { source: 'webinar' })).id, 'contacted'), null);
});

test('AC9: WhatsApp never goes without permission, even when asked for', async () => {
  const l = await lead('new', 1, { consent: false });
  assert.equal((await offer(l.id, 'contacted')).whatsapp.blocked, 'No WhatsApp permission');
  await move(l.id, { stage: 'contacted', send: { whatsapp: true } });
  assert.equal(wa.length, 0);
});

/* ------------------------------------------------------------ follow-ups */

test('AC7: every follow-up goes at its time and once, WhatsApp or email as planned', async () => {
  for (const [id, s] of Object.entries(SEQUENCES)) {
    await switches([id]);
    const l = await lead(s.stage, 0);
    for (const step of s.steps) {
      const at = step.afterHours;
      await tickAt(at - 0.1);
      const before = (await sentRows(l.id)).length;
      await tickAt(at + 0.1);
      await tickAt(at + 0.2);
      const rows = await sentRows(l.id);
      assert.equal(rows.length, before + 1, `${step.key} goes once, at its hour`);
      assert.deepEqual([rows.at(-1).key, rows.at(-1).channel, rows.at(-1).status], [step.key, step.channel, 'sent']);
    }
    await tickAt(400);
    assert.equal((await sentRows(l.id)).length, s.steps.length);
  }
});

test('AC7: nothing goes while off, to leads from before the switch, at night, or after the card moved', async () => {
  const l = await lead('didnt_book', 2);
  await tickAt(0);
  await switches(['A'], NOON - HOUR);
  await tickAt(0); // the lead is older than the switch
  await switches(['A']);
  await tickAt(9); // 9 pm
  await tickAt(-3.1); // 8:54 am
  assert.equal((await sentRows(l.id)).length, 0);
  await move(l.id, { stage: 'contacted' });
  await tickAt(0);
  assert.equal((await sentRows(l.id)).length, 0);
});

test('AC7: after a long stop only the latest due step goes, and very late ones are left out', async () => {
  await switches(['A']);
  const both = await lead('didnt_book', 30); // A1 (1 h) and A2 (24 h) are both due
  const late = await lead('didnt_book', 60); // A1 is 59 h late (left out), A2 is 36 h late
  const old = await lead('didnt_book', 300);
  await tickAt(0);
  assert.deepEqual((await sentRows(both.id)).map((r) => r.key), ['A2']);
  assert.deepEqual((await sentRows(late.id)).map((r) => r.key), ['A2']);
  assert.equal((await sentRows(old.id)).length, 0);
  await tickAt(0.1);
  assert.equal((await sentRows(both.id)).length, 1, 'the missed one does not follow');
});

test('edge: no permission sends the email instead; nothing possible leaves the reason on the card', async () => {
  await switches(['A', 'D']);
  const mailOnly = await lead('didnt_book', 1.5, { consent: false });
  const none = await lead('didnt_book', 1.5, { consent: false, email: null });
  const sleepy = await lead('demo_done', 49, { email: null });
  await tickAt(0);
  assert.deepEqual((await sentRows(mailOnly.id)).map((r) => [r.key, r.channel, r.status]), [['A1', 'email', 'sent']]);
  const [skipped] = await sentRows(none.id);
  assert.deepEqual([skipped.status, skipped.error], ['skipped', 'No WhatsApp permission. Email: No email address']);
  assert.equal((await sentRows(sleepy.id))[0].error, 'No email address');
  assert.equal(wa.length, 0);
});

test('edge: a short outage is tried again, three times in all; a refusal is not; two passes at once send once', async () => {
  await switches(['A']);
  const l = await lead('didnt_book', 25);
  mailStatus = 503;
  await tickAt(0);
  assert.equal((await sentRows(l.id))[0].status, 'retry');
  await tickAt(24 * 365);
  await tickAt(24 * 365);
  await tickAt(24 * 365);
  assert.equal((await sentRows(l.id))[0].status, 'failed');
  assert.equal(mail.length, 3);
  assert.equal(new Set(mail.map((m) => m.key)).size, 1, 'one key, so Resend cannot send it twice');
  metaError = 131026;
  const refused = await lead('didnt_book', 1.5);
  await tickAt(0);
  assert.equal((await sentRows(refused.id))[0].status, 'failed');
  metaError = null;
  const twice = await lead('didnt_book', 1.5);
  await Promise.all([tickAt(0), tickAt(0), tickAt(0)]);
  assert.equal((await sentRows(twice.id)).length, 1);
  assert.equal(templatesSent().filter((t) => t === 'wasi_lead_a1').length, 1);
});

test('AC10: someone who paid gets no payment reminder', async () => {
  await switches(['S']);
  const { rows: [c] } = await pool.query("insert into clients (name, email, status, tenant_slug) values ('__test_suite__paid', $1, 'active', $2) returning id", [`test-leads-paid-${RUN}@wasi.local`, `test-leads-paid-${RUN}`]);
  const l = await lead('signed_up', 4);
  await pool.query('update sales_leads set client_id = $2 where id = $1', [l.id, c.id]);
  await tickAt(0);
  assert.equal((await sentRows(l.id)).length, 0);
  assert.equal((await pool.query('select stage from sales_leads where id = $1', [l.id])).rows[0].stage, 'won');
});

/* ------------------------------------------------------ replies and STOP */

test('AC8: a reply pauses, Resume continues, STOP ends both channels; customers and strangers are untouched', async () => {
  await switches(['A']);
  const l = await lead('didnt_book', 1.5);
  await inbound(l.phone, 'yes, tell me more');
  await inbound(l.phone, 'hello?');
  let one = (await api(`${L}/${l.id}`, { token: support })).body;
  assert.equal(one.pause_reason, 'reply');
  assert.equal(one.events.filter((e) => e.type === 'replied').length, 1);
  await tickAt(0);
  assert.equal((await sentRows(l.id)).length, 0);
  await post(`${L}/${l.id}/follow-ups`, { paused: false }, { token: support });
  await tickAt(0);
  assert.equal((await sentRows(l.id)).length, 1);
  await inbound(l.phone, 'STOP');
  await tickAt(24);
  assert.equal((await sentRows(l.id)).length, 1);
  assert.equal((await offer(l.id, 'contacted')).email.blocked, 'They asked us to stop');
  one = (await api(`${L}/${l.id}`, { token: support })).body;
  assert.equal(one.events[0].type, 'opted_out');

  const customer = await lead('won', 5);
  await inbound(customer.phone, 'hi');
  assert.equal((await pool.query('select paused_at from sales_leads where id = $1', [customer.id])).rows[0].paused_at, null);
});

test('AC8: opening the unsubscribe link changes nothing, the button does, and a changed link is refused', async () => {
  await switches(['A']);
  const l = await lead('didnt_book', 25);
  await tickAt(0);
  const path = new URL(mail[0].html.match(/https:[^"]*unsubscribe[^"]*/)[0].replace(/&amp;/g, '&'));
  const link = path.pathname + path.search;
  assert.match((await api(link)).text, /<form method="post">/);
  assert.equal((await pool.query('select opted_out_at from sales_leads where id = $1', [l.id])).rows[0].opted_out_at, null);
  assert.equal((await post(link.replace(l.id, crypto.randomUUID()))).status, 400);
  assert.equal((await post(link)).status, 200);
  assert.ok((await pool.query('select opted_out_at from sales_leads where id = $1', [l.id])).rows[0].opted_out_at);
});

test('AC2: delivery and read reach the card, and never go back', async () => {
  await switches(['A']);
  const l = await lead('didnt_book', 1.5);
  await tickAt(0);
  const { rows: [m] } = await pool.query('select meta_message_id from sales_lead_messages where lead_id = $1', [l.id]);
  const status = (s) => webhook(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: `waba${RUN}`, changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: `pn${RUN}` }, statuses: [{ id: m.meta_message_id, status: s, recipient_id: l.phone, timestamp: '1' }] } }] }] }));
  await status('read');
  await status('delivered');
  assert.equal((await sentRows(l.id))[0].status, 'read');
});

/* ------------------------------------- settings, webinar, survey, report */

const OFF = { sequences: { A: false, S: false, C: false, D: false }, webinar: { open: false, title: '', when: '', link: '' }, survey: { open: false, title: '', questions: [] } };
const save = (body, token = admin) => api(`${L}/settings`, { method: 'PUT', body, token });

test('AC11: only full-access admins change settings; switching on needs email; on-since is kept', async () => {
  assert.equal((await save(OFF, support)).status, 403);
  assert.equal((await post(`${L}/templates`, {}, { token: support })).status, 403);
  delete process.env.RESEND_API_KEY;
  assert.equal((await save({ ...OFF, sequences: { ...OFF.sequences, A: true } })).status, 409);
  process.env.RESEND_API_KEY = 'test';
  const first = (await save({ ...OFF, sequences: { ...OFF.sequences, A: true } })).body.sequences.A.on_since;
  assert.ok(first);
  assert.equal((await save({ ...OFF, sequences: { ...OFF.sequences, A: true, C: true } })).body.sequences.A.on_since, first);
  assert.equal((await save({ ...OFF, webinar: { ...OFF.webinar, open: true } })).status, 400);
});

test('messages not yet at Meta are submitted once', async () => {
  await pool.query("delete from message_templates where client_id = $1 and name in ('wasi_lead_a1', 'wasi_lead_code')", [SENDER]);
  assert.equal((await api(`${L}/settings`, { token: admin })).body.templates.filter((t) => t.status === 'not_submitted').length, 2);
  const { body } = await post(`${L}/templates`, {}, { token: admin });
  assert.deepEqual(body.failed, []);
  assert.equal(body.templates.filter((t) => t.status === 'pending').length, 2);
  await post(`${L}/templates`, {}, { token: admin });
  const { rows } = await pool.query('select count(*)::int as n from message_templates where client_id = $1', [SENDER]);
  assert.equal(rows[0].n, TEMPLATES.length + 1);
  await pool.query("update message_templates set status = 'approved' where client_id = $1", [SENDER]);
});

test('AC1: webinar and survey forms save leads only while open, and cannot change a known card', async () => {
  const who = (over = {}) => ({ name: 'Test Lead Web', phone: mobile(), email: `test-leads-w${n}-${RUN}@wasi.local`, ...over });
  assert.deepEqual((await api(`${P}/webinar`)).body, { open: false });
  assert.equal((await post(`${P}/webinar`, who())).status, 409);
  const questions = [{ text: 'How many people answer?', options: ['1', '2 to 5'] }, { text: 'What is hard?', options: [] }];
  await save({ ...OFF, webinar: { open: true, title: 'WhatsApp for schools', when: 'Sat 10 Jan, 11 am', link: 'https://meet.example/x' }, survey: { open: true, title: 'Survey', questions } });
  assert.equal((await api(`${P}/webinar`)).body.link, undefined, 'the link comes after registering');
  const person = who();
  assert.equal((await post(`${P}/webinar`, person)).body.link, 'https://meet.example/x');
  assert.equal((await card(person.phone)).stage, 'webinar');
  assert.equal((await card(person.phone)).whatsapp_consent_at, null, 'an unproved number gives no permission');
  assert.equal((await post(`${P}/survey`, { ...person, name: 'Test Lead Hijack', answers: ['1', 'time'] })).status, 200);
  const l = await card(person.phone);
  assert.deepEqual([l.name, l.stage], ['Test Lead Web', 'webinar']);
  const { events } = (await api(`${L}/${l.id}`, { token: admin })).body;
  assert.deepEqual(events[0].detail.answers[1], { q: 'What is hard?', a: 'time' });
  assert.equal((await post(`${P}/survey`, { ...who(), answers: ['99', ''] })).status, 409, 'not one of the choices');
  await tickAt(0);
  assert.equal((await sentRows(l.id)).length, 0);
});

test('report: counts who went on, from the history', async () => {
  const before = (await api(`${L}/report?days=7`, { token: support })).body;
  const add = async (stage) => (await post(L, { name: 'Test Lead Rep', phone: mobile(), source: 'phone', stage }, { token: admin })).body.id;
  await move(await add('demo_done'), { stage: 'won' });
  await add('demo_done');
  await add('not_attended');
  const { body } = await api(`${L}/report?days=7`, { token: support });
  const diff = (id) => { const [a, b] = [before, body].map((r) => r.rates.find((x) => x.id === id)); return [b.total - a.total, b.ok - a.ok]; };
  assert.deepEqual(diff('D'), [2, 1]);
  assert.deepEqual(diff('attended'), [3, 2]);
  assert.deepEqual(diff('C'), [1, 0]);
  assert.equal(body.new_leads - before.new_leads, 3);
});
