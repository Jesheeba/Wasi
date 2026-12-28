// Sales leads, step 2 (build-docs/features/sales-leads.md): Wasi's own Google
// account, booked demo calls, their messages, and email sent through Gmail.
// Google and Meta are faked. Local database only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const crypto = require('crypto');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const SENDER = '00000000-0000-0000-0000-0000000005a3';
Object.assign(process.env, {
  DEV_CLIENT_ID: SENDER, PAYMENT_REMINDER_WABA_ID: '', RESEND_API_KEY: '', EMAIL_FROM: '',
  SUPPORT_TICKET_WHATSAPP_TO: '919000000009', SUPPORT_TICKET_EMAIL_TO: '', SUPPORT_WHATSAPP_NUMBER: '',
  GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'test-client-secret', APP_URL: 'https://wasi.test',
});
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');
const { sendEmail } = require('../src/utils/emailService');
const { validateTemplateText } = require('../src/utils/templateParams');
const { message } = require('../src/utils/gmail');
const runner = require('../src/services/salesLeadRunner');
const messagesRepo = require('../src/repositories/salesLeadMessagesRepo');
const { TEMPLATES, CALL_MESSAGES } = require('../src/services/salesLeadTexts');
const { callTimes } = require('../src/services/salesCalls');
const { signState } = require('../src/routes/ads');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');
const { fakeWasiGoogle } = require('./helpers/fakeWasiGoogle');

const RUN = String(Date.now()).slice(-6);
const L = '/api/admin/sales-leads';
const P = '/api/book-demo';
const MIN = 60_000;
const HOUR = 60 * MIN;
const realFetch = global.fetch;
let server, base, admin, support, g, wa, metaError, n = 0;

global.fetch = async (url, opts) => {
  const u = String(url);
  assert.ok(!u.includes('api.resend.com'), 'Resend must not be used');
  if (u.includes('graph.facebook.com')) {
    if (metaError) return { ok: false, status: 400, json: async () => ({ error: { message: 'refused', code: metaError } }) };
    wa.push(JSON.parse(opts.body));
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${crypto.randomUUID()}` }] }) };
  }
  return (await g.fetch(url, opts)) || realFetch(url, opts);
};

async function api(path, { method = 'GET', body, token = admin, ip = '10.0.0.1' } = {}) {
  const res = await realFetch(`${base}${path}`, {
    method, redirect: 'manual', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* a redirect */ }
  return { status: res.status, body: json, text, headers: res.headers };
}
const post = (path, body, over) => api(path, { method: 'POST', body, ...over });
const mobile = () => { n += 1; return `9${RUN}${String(n).padStart(3, '0')}`; };
const row = async (id) => (await pool.query('select * from sales_leads where id = $1', [id])).rows[0];
const messages = async (id) => (await pool.query('select key, channel, status, error from sales_lead_messages where lead_id = $1 order by key, channel', [id])).rows;
const events = async (id) => (await pool.query('select type, detail from sales_lead_events where lead_id = $1 order by created_at, id', [id])).rows;
const templatesSent = () => wa.map((m) => m.template.name);
const settle = () => new Promise((r) => { setTimeout(r, 250); }); // work done after the visitor's answer

async function connect() {
  await pool.query('update sales_settings set google_email = $1, google_token_encrypted = $2, google_broken_at = null', [g.email, encrypt(`rt-SECRET-${crypto.randomUUID()}`)]);
}
async function lead(over = {}) {
  const f = { name: 'Test Lead Call', email: `test-calls-${++n}-${RUN}@wasi.local`, stage: 'new', consent: true, source: 'phone', ...over };
  const { rows: [l] } = await pool.query(
    `insert into sales_leads (name, phone, email, source, stage, whatsapp_consent_at) values ($1, $2, $3, $4, $5, case when $6 then now() end) returning *`,
    [f.name, `91${mobile()}`, f.email, f.source, f.stage, f.consent]);
  return l;
}
const at = (ms) => new Date(Math.ceil((Date.now() + ms) / MIN) * MIN).toISOString();
const book = (l, when, over = {}, opts = {}) => post(`${L}/${l.id}/call`, { at: when, ...over }, opts);
async function verified(phone = mobile()) {
  assert.equal((await post(`${P}/code`, { phone }, { ip: `10.2.0.${++n % 250}` })).status, 200);
  const code = wa.filter((m) => m.template.name === 'wasi_lead_code').pop().template.components[0].parameters[0].text;
  const r = await post(`${P}/verify`, { name: 'Test Lead Web', email: `test-calls-w${n}-${RUN}@wasi.local`, phone, code, whatsapp_consent: true });
  assert.equal(r.status, 200);
  return { ...r.body, phone, id: r.body.token.split('.')[0] };
}
// Moves a booked call so that `ms` are left until it starts.
const startsIn = (id, ms, bookedAgo = 48 * HOUR) => pool.query('update sales_leads set call_at = $2, call_booked_at = $3 where id = $1',
  [id, new Date(Date.now() + ms), new Date(Date.now() - bookedAgo)]);

before(async () => {
  g = fakeWasiGoogle(); wa = [];
  await pool.query("insert into clients (id, name, email, status, tenant_slug) values ($1, '__test_suite__sender', $2, 'active', $3)", [SENDER, `test-calls-sender-${RUN}@wasi.local`, `test-calls-${RUN}`]);
  await pool.query("insert into wabas (client_id, waba_id, phone_number_id, display_phone_number, access_token_encrypted, status) values ($1, $2, $3, '+91 90000 00001', $4, 'connected')", [SENDER, `wc${RUN}`, `pc${RUN}`, encrypt('t')]);
  for (const name of [...TEMPLATES.map((t) => t.name), 'wasi_support_ticket']) {
    await pool.query("insert into message_templates (client_id, name, category, language, body, status) values ($1, $2, 'Utility', 'en', 'x', 'approved')", [SENDER, name]);
  }
  server = createApp().listen(0);
  await new Promise((r) => { server.once('listening', r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const login = async (email, password) => (await post('/api/admin/auth/login', { email, password }, { token: null })).body.token;
  admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  await post('/api/admin/admin-users', { name: 'Calls support', email: `test-calls-support-${RUN}@wasi.local`, password: 'test-suite-password-1', role: 'support' });
  support = await login(`test-calls-support-${RUN}@wasi.local`, 'test-suite-password-1');
  assert.ok(admin && support);
});
beforeEach(async () => {
  g = fakeWasiGoogle(); wa = []; metaError = null;
  await pool.query("delete from sales_leads where name like 'Test Lead%'");
  await pool.query('delete from sales_lead_codes');
  await connect();
});
after(async () => {
  global.fetch = realFetch;
  await pool.query("delete from sales_leads where name like 'Test Lead%'");
  await pool.query('delete from sales_lead_codes');
  await pool.query("update sales_settings set google_email = null, google_token_encrypted = null, google_broken_at = null, sequences = '{}'");
  await pool.query('delete from clients where email like $1 or id = $2', [`test-calls-%-${RUN}@wasi.local`, SENDER]);
  await pool.query('delete from admin_users where email like $1', [`test-calls-%-${RUN}@wasi.local`]);
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool.end();
});

/* ---------------------------------------------------------- the connection */

test('AC11, AC13: connecting needs a full-access admin, their own sign-in, every box, and both parts working', async () => {
  await pool.query('update sales_settings set google_email = null, google_token_encrypted = null');
  assert.equal((await post(`${L}/google/connect`, {}, { token: support })).status, 403);
  assert.equal((await api(`${L}/google`, { method: 'DELETE', token: support })).status, 403);
  const url = new URL((await post(`${L}/google/connect`, {})).body.url);
  assert.equal(url.searchParams.get('redirect_uri'), 'https://wasi.test/api/admin-calendar/callback');
  assert.deepEqual(url.searchParams.get('scope').split(' ').map((s) => s.split('/').pop()), ['openid', 'email', 'calendar.events', 'calendar.freebusy', 'gmail.send']);
  const state = url.searchParams.get('state');

  const back = await api(`/api/admin-calendar/callback?code=c1&state=${state}`, { token: null });
  assert.equal(back.status, 302);
  assert.equal(back.headers.get('referrer-policy'), 'no-referrer');
  assert.match(back.headers.get('location'), /^https:\/\/wasi\.test\/admin\/\?google=finish&code=c1&state=.*#leads$/);
  assert.match((await api('/api/admin-calendar/callback?error=access_denied', { token: null })).headers.get('location'), /google=cancelled/);

  const finish = (body, over) => post(`${L}/google/finish`, body, over);
  assert.equal((await finish({ code: 'c1', state }, { token: support })).status, 403);
  assert.equal((await finish({ code: 'c1', state: signState(crypto.randomUUID(), { p: 'wasi_google' }) })).status, 400);
  assert.equal((await finish({ code: 'c1', state: signState(JSON.parse(Buffer.from(state.split('.')[0], 'base64url')).c, { p: 'gsheets' }) })).status, 400);
  g.scopes = ['calendar.events', 'calendar.freebusy'];
  assert.match((await finish({ code: 'c1', state })).body.error, /tick all the boxes/);
  g.scopes.push('gmail.send');
  g.fail.mail = 'refused';
  assert.match((await finish({ code: 'c1', state })).body.error, /mail API has not been used/);
  assert.equal((await api(`${L}/google`)).body.connected, false);
  g.fail = {};
  const ok = await finish({ code: 'c1', state });
  assert.deepEqual(ok.body, { configured: true, connected: true, email: 'support@wasi.local', broken: false });
  assert.equal(g.mail.length, 1);

  const { rows: [s] } = await pool.query('select google_token_encrypted from sales_settings');
  assert.ok(!s.google_token_encrypted.includes('rt-SECRET'));
  for (const r of [ok, await api(`${L}/settings`), await api(`${L}/google`), await api(L)]) assert.ok(!/rt-SECRET|token_encrypted/.test(r.text));
});

test('disconnect forgets the account; Google is told unless a client sheet uses the same one', async () => {
  await api(`${L}/google`, { method: 'DELETE' });
  assert.equal(g.revoked.length, 1);
  assert.equal((await api(`${L}/google`)).body.connected, false);
  await connect();
  await pool.query("insert into google_sheets_connections (client_id, google_email, refresh_token_encrypted, spreadsheet_id) values ($1, $2, 'x', 's')", [SENDER, g.email.toUpperCase()]);
  await api(`${L}/google`, { method: 'DELETE' });
  assert.equal(g.revoked.length, 1);
  await pool.query('delete from google_sheets_connections where client_id = $1', [SENDER]);
});

/* -------------------------------------------------------------------- mail */

test('AC13: mail goes out from the connected address; other letters survive and a value cannot add a header', async () => {
  const subject = `உங்கள் டெமோ - ${'நாளை '.repeat(20)}`.trim();
  const html = `<p>வணக்கம் ${'x'.repeat(300)}</p>`;
  assert.deepEqual(await sendEmail({ to: 'a@b.test', subject, html, replyTo: 'c@d.test\r\nBcc: e@f.test' }), { sent: true });
  const [m] = g.mail;
  assert.equal(m.headers.From, 'Wasi <support@wasi.local>');
  assert.equal(m.headers.To, 'a@b.test');
  assert.equal(m.headers.Subject, subject);
  assert.equal(m.html, html);
  assert.equal(m.headers.Bcc, undefined);
  assert.ok(message({ from: 'a@b.c', to: 'a@b.c', subject, html }).split('\r\n').every((l) => l.length <= 78 || l.startsWith('Content')));
  await sendEmail({ to: ['a@b.test', 'g@h.test'], subject: 'Hi\r\nBcc: e@f.test', html });
  assert.equal(g.mail[1].headers.To, 'a@b.test, g@h.test');
  assert.equal(g.mail[1].headers.Bcc, undefined);
});

test('AC13: an expired access token is replaced; removed access is shown, and mail says it is not set up', async () => {
  await sendEmail({ to: 'a@b.test', subject: 's', html: 'h' });
  for (let i = 0; i < 200; i += 1) g.expired.add(`Bearer at-${i}`);
  g.expired.delete('Bearer at-2'); // the next one Google gives
  await sendEmail({ to: 'a@b.test', subject: 's', html: 'h' });
  assert.equal(g.mail.length, 2);

  await connect();
  g.refreshFails = 'invalid_grant';
  await assert.rejects(sendEmail({ to: 'a@b.test', subject: 's', html: 'h' }), /Google refused/);
  assert.equal((await api(`${L}/google`)).body.broken, true);
  assert.deepEqual(await sendEmail({ to: 'a@b.test', subject: 's', html: 'h' }), { sent: false, reason: 'not_configured' });
  assert.equal((await api('/api/admin/alerting-status')).body.resendConfigured, false);
  await connect(); g.refreshFails = null;
  assert.equal((await api('/api/admin/alerting-status')).body.resendConfigured, true);
});

test('AC13: a lost answer from Gmail is not sent twice; a clear "busy" is tried again; steps wait while Google is off', async () => {
  const NOON = new Date(Date.UTC(2026, 11, 28, 6, 30));
  const follow = async () => {
    const l = await lead({ stage: 'signed_up', consent: false });
    await pool.query('update sales_leads set stage_since = $2 where id = $1', [l.id, new Date(NOON - 4 * HOUR)]);
    return l;
  };
  await messagesRepo.saveSettings({ sequences: { S: new Date(NOON - 100 * HOUR).toISOString() }, webinar: {}, survey: {} });
  const a = await follow();
  g.fail.mail = 'lost';
  await runner.tick(NOON);
  assert.equal((await messages(a.id))[0].status, 'failed');
  await runner.tick(new Date(NOON.getTime() + HOUR));
  assert.equal(g.mail.length, 1);
  assert.match(g.mail[0].headers['List-Unsubscribe'], /unsubscribe\?lead=/);

  const b = await follow();
  await pool.query('update sales_settings set google_broken_at = now()');
  await runner.tick(NOON);
  assert.deepEqual(await messages(b.id), []);
  await connect();
  await runner.tick(NOON);
  assert.equal((await messages(b.id))[0].status, 'sent');
  await messagesRepo.saveSettings({ sequences: {}, webinar: {}, survey: {} });
});

/* ------------------------------------------------------------ the website */

test('AC4, AC5: the website offers only free times and books one with a Meet link and an invite', async () => {
  const all = callTimes();
  const other = await lead();
  assert.equal((await book(other, all[1], { confirm: false })).status, 200);
  g.busy.push([Date.parse(all[3]) + 30 * MIN, Date.parse(all[3]) + 40 * MIN]);
  const form = await verified();
  assert.equal(form.books, true);
  assert.deepEqual(form.times, all.filter((t, i) => i !== 1 && i !== 3));
  assert.deepEqual((await post(`${P}/time`, { token: form.token, at: all[3] })).status, 409);

  const r = await post(`${P}/time`, { token: form.token, at: all[0] });
  const l = await row(form.id);
  assert.deepEqual([r.status, r.body.booked, r.body.link], [200, true, l.call_link]);
  assert.match(l.call_link, /^https:\/\/meet\.google\.com\//);
  assert.deepEqual([l.stage, l.call_at.toISOString(), l.requested_call_at, l.call_no], ['new', all[0], null, 1]);
  const event = g.events.get(l.call_event_id);
  assert.deepEqual([event.attendees[0].email, Date.parse(event.end.dateTime) - Date.parse(event.start.dateTime)], [l.email, 45 * MIN]);
  assert.ok(g.calls.includes('POST ?conferenceDataVersion=1&sendUpdates=all'));
  await settle();
  // Confirmation on both channels, and the team is told.
  assert.ok(templatesSent().includes('wasi_demo_booked') && templatesSent().includes('wasi_support_ticket'));
  const sent = wa.find((m) => m.template.name === 'wasi_demo_booked').template.components[0].parameters;
  assert.deepEqual(sent.map((p) => p.parameter_name), ['name', 'time', 'link']);
  const mail = g.mail.find((m) => m.headers.To === l.email);
  assert.ok(mail.html.includes(l.call_link) && !/Unsubscribe/.test(mail.html) && !mail.headers['List-Unsubscribe']);
  assert.match(g.mail.find((m) => m.headers.To === 'support@sirahdigital.in').headers.Subject, /^\[Wasi demo\] Test Lead Web/);

  // Pressing again, even with another time, is the same booking.
  const again = await post(`${P}/time`, { token: form.token, at: all[5] });
  assert.equal(again.body.link, l.call_link);
  assert.equal((await row(l.id)).call_no, 1);
});

test('AC4: two people taking one time together give one call', async () => {
  const when = callTimes()[2];
  const forms = [await verified(), await verified(), await verified()];
  const results = await Promise.all(forms.map((f) => post(`${P}/time`, { token: f.token, at: when })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
  assert.ok(!results.find((r) => r.status === 409).body.times.includes(when));
  assert.equal(g.events.size, 1);
  assert.equal((await pool.query('select count(*)::int as n from sales_leads where call_at = $1', [when])).rows[0].n, 1);
});

test('AC4: the same visitor again moves the call; the old time is free again', async () => {
  const [first, , , second] = callTimes();
  const a = await verified();
  await post(`${P}/time`, { token: a.token, at: first });
  await settle();
  const b = await verified(a.phone);
  assert.equal(b.id, a.id);
  await pool.query("update sales_leads set call_booked_at = now() - interval '1 minute' where id = $1", [a.id]);
  assert.equal((await post(`${P}/time`, { token: b.token, at: second })).body.booked, true);
  assert.equal(g.events.size, 1);
  assert.equal([...g.events.values()][0].start.dateTime, second);
  assert.ok((await verified()).times.includes(first));
  assert.deepEqual((await events(a.id)).filter((e) => e.type.startsWith('call_')).map((e) => e.type), ['call_booked', 'call_moved']);
});

test('Google off or failing: the wish is kept and nobody is told a demo is booked', async () => {
  const off = async () => {
    const form = await verified();
    const r = await post(`${P}/time`, { token: form.token, at: form.times[0] });
    await settle();
    return { form, r, l: await row(form.id) };
  };
  g.fail.create = 'refused';
  let x = await off();
  assert.deepEqual([x.form.books, x.r.body.booked, x.l.call_at, x.l.call_link], [true, false, null, null]);
  assert.equal(x.l.requested_call_at.toISOString(), x.form.times[0]);
  g.fail = { busy: 'down' };
  x = await off();
  assert.deepEqual([x.form.books, x.r.body.booked], [false, false]);
  await pool.query('update sales_settings set google_token_encrypted = null');
  x = await off();
  assert.deepEqual([x.form.books, x.r.body.booked], [false, false]);
  assert.ok(!templatesSent().includes('wasi_demo_booked'));
  assert.equal(g.events.size, 0);
});

/* ---------------------------------------------------------------- the team */

test('AC2, AC5: the team books, moves and cancels one event; the card keeps the history', async () => {
  const l = await lead({ stage: 'not_attended' });
  const first = at(30 * HOUR); const second = at(31 * HOUR);
  const r = await book(l, first, {}, { token: support });
  assert.deepEqual([r.status, r.body.stage, r.body.sent.map((s) => s.sent)], [200, 'new', [true, true]]);
  assert.equal((await book(l, first)).body.call_no, 1); // the same time again changes nothing
  const link = r.body.call_link;
  const moved = await book(l, second, { confirm: false });
  assert.deepEqual([moved.body.call_no, moved.body.call_link, moved.body.sent], [2, link, []]);
  assert.equal(g.events.size, 1);
  assert.equal([...g.events.values()][0].start.dateTime, second);
  assert.equal((await api(`${L}/${l.id}`, { method: 'DELETE' })).status, 409);

  const c = await api(`${L}/${l.id}/call`, { method: 'DELETE' });
  assert.deepEqual([c.body.removed, c.body.call_at, g.events.size], [true, null, 0]);
  assert.equal((await api(`${L}/${l.id}/call`, { method: 'DELETE' })).status, 409);
  assert.deepEqual((await events(l.id)).map((e) => e.type), ['call_booked', 'stage', 'call_moved', 'call_cancelled']);

  // Deleted by hand in Google Calendar: moving makes a new event.
  await book(l, first, { confirm: false });
  g.events.clear();
  assert.equal((await book(l, second, { confirm: false })).status, 200);
  assert.equal(g.events.size, 1);
  // Google does not answer the cancel: it is off the card, and the team is told.
  g.fail.remove = 'refused';
  assert.deepEqual((await api(`${L}/${l.id}/call`, { method: 'DELETE' })).body.removed, false);
});

test('AC4: the team may overlap only when it says so, and never take the same start', async () => {
  const a = await lead(); const b = await lead();
  const start = at(50 * HOUR);
  const plus = (m) => new Date(Date.parse(start) + m * MIN).toISOString();
  await book(a, start, { confirm: false });
  assert.deepEqual((await book(b, plus(30), { confirm: false })).body.code, 'overlap');
  assert.equal((await book(b, start, { confirm: false, book_anyway: true })).body.code, 'clash');
  assert.equal((await book(b, plus(30), { confirm: false, book_anyway: true })).status, 200);
  // Its own old time does not stand in the way of a small move.
  await api(`${L}/${b.id}/call`, { method: 'DELETE' });
  assert.equal((await book(a, plus(15), { confirm: false })).status, 200);
  assert.equal((await book(b, plus(60), { confirm: false })).status, 200);

  assert.equal((await book(b, at(-HOUR))).status, 400);
  assert.equal((await book(b, at(91 * 24 * HOUR))).status, 400);
  assert.equal((await book(await lead({ stage: 'won' }), at(80 * HOUR))).status, 409);
  assert.equal((await book({ id: crypto.randomUUID() }, at(80 * HOUR))).status, 404);
});

test('AC5: a lost answer does not make two events; a refusal leaves the call as it was', async () => {
  const l = await lead();
  g.fail.create = 'lost';
  assert.equal((await book(l, at(30 * HOUR), { confirm: false })).status, 200);
  assert.equal(g.events.size, 1);
  const was = await row(l.id);
  g.fail.move = 'refused';
  const r = await book(l, at(40 * HOUR), { confirm: false });
  assert.equal(r.status, 502);
  const now = await row(l.id);
  assert.deepEqual([now.call_at, now.call_link, now.call_no], [was.call_at, was.call_link, 1]);

  // Cut off by a restart: it becomes a request, and no invite is left behind.
  await pool.query("update sales_leads set call_link = null, updated_at = now() - interval '11 minutes' where id = $1", [l.id]);
  await runner.tick(new Date());
  const cut = await row(l.id);
  assert.deepEqual([cut.call_at, cut.requested_call_at, g.events.size], [null, was.call_at, 0]);
});

/* --------------------------------------------------------------- reminders */

test('AC6: reminders go once each at 1 day, 1 hour and 5 minutes; moving starts them again', async () => {
  const l = await lead();
  await book(l, at(30 * HOUR), { confirm: false });
  const run = async (ms) => { await startsIn(l.id, ms); wa = []; g.mail = []; await runner.tick(new Date()); await runner.tick(new Date()); return [templatesSent(), g.mail.length]; };
  assert.deepEqual(await run(25 * HOUR), [[], 0]);
  assert.deepEqual(await run(24 * HOUR - MIN), [['wasi_demo_1_day'], 1]);
  assert.deepEqual(await run(10 * HOUR), [[], 0]);
  assert.deepEqual(await run(59 * MIN), [['wasi_demo_1_hour'], 1]);
  assert.deepEqual(await run(4 * MIN), [['wasi_demo_5_minutes'], 0]);
  assert.deepEqual(await run(-MIN), [[], 0]);
  await startsIn(l.id, 5 * HOUR);
  await book(l, at(26 * HOUR), { confirm: false });
  assert.deepEqual(await run(59 * MIN), [['wasi_demo_1_hour'], 1]);
  assert.deepEqual((await messages(l.id)).map((m) => `${m.key} ${m.channel}`), [
    'call_1d#1 email', 'call_1d#1 whatsapp', 'call_1h#1 email', 'call_1h#1 whatsapp', 'call_1h#2 email', 'call_1h#2 whatsapp', 'call_5m#1 whatsapp']);
});

test('AC6, AC8, AC9: late bookings skip passed reminders; stage, STOP and permission are respected', async () => {
  const one = async (over, ms, bookedAgo) => {
    const l = await lead(over);
    await book(l, at(200 * HOUR + (n += 1) * HOUR), { confirm: false });
    await startsIn(l.id, ms, bookedAgo);
    return l;
  };
  const late = await one({}, 55 * MIN, 10 * MIN); // booked 65 minutes ahead: the hour reminder is due
  const later = await one({}, 55 * MIN, 2 * MIN); // booked 57 minutes ahead: it is not
  const moved = await one({}, 58 * MIN);
  await pool.query("update sales_leads set stage = 'demo_done' where id = $1", [moved.id]);
  const stopped = await one({}, 57 * MIN);
  await pool.query("update sales_leads set opted_out_at = now(), paused_at = now(), pause_reason = 'reply' where id = $1", [stopped.id]);
  const noConsent = await one({ consent: false }, 56 * MIN);
  await runner.tick(new Date());
  const got = async (l) => (await messages(l.id)).map((m) => `${m.channel} ${m.status}`);
  assert.deepEqual(await got(late), ['email sent', 'whatsapp sent']);
  assert.deepEqual(await got(later), []);
  assert.deepEqual(await got(moved), []);
  assert.deepEqual(await got(stopped), ['email sent', 'whatsapp skipped']);
  assert.deepEqual(await got(noConsent), ['email sent', 'whatsapp skipped']);
});

test('AC6: a failed reminder is tried again only while the same call stands', async () => {
  const l = await lead({ email: null });
  await book(l, at(30 * HOUR), { confirm: false });
  await startsIn(l.id, 24 * HOUR - MIN);
  metaError = 131000; // a passing fault at Meta
  await runner.tick(new Date());
  const [, m] = await messages(l.id);
  assert.equal(m.status, 'retry');
  metaError = null;
  await pool.query("update sales_lead_messages set next_try_at = now() - interval '1 minute' where lead_id = $1 and status = 'retry'", [l.id]);
  await pool.query('update sales_leads set call_no = 2 where id = $1', [l.id]);
  await runner.tick(new Date());
  assert.ok(!(await messages(l.id)).some((x) => x.key === 'call_1d#1' && x.status === 'sent'));
  await pool.query('update sales_leads set call_no = 1 where id = $1', [l.id]);
  await runner.tick(new Date());
  assert.ok((await messages(l.id)).some((x) => x.key === 'call_1d#1' && x.status === 'sent'));
});

test('the call texts pass our own template check, go to Meta as Utility, and count in the report', async () => {
  for (const [key, m] of Object.entries(CALL_MESSAGES)) {
    const t = TEMPLATES.find((x) => x.name === m.template);
    assert.equal(t.category, 'Utility', key);
    assert.deepEqual(validateTemplateText(t.body).errors, [], key);
  }
  const l = await lead();
  await book(l, at(30 * HOUR));
  const { body } = await api(`${L}/report?days=7`);
  assert.ok(body.messages.some((m) => m.key === 'call_booked' && m.channel === 'email' && m.sent >= 1));
});
