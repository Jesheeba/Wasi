// The Wasi team is told about every new ticket (build-docs/features/ticket-notifications.md).
// Resend and Meta are faked; throwaway Postgres.
const PORT = 4037;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const realFetch = global.fetch;
const SUPPORT = '00000000-0000-0000-0000-000000000001';
const TEAM = '6ce697ed-ec63-48cf-9618-59f2a38f0593';
let pgServer; let server; let pool; let client; let adminToken; let mailFails;
let sent = { email: [], whatsapp: [] };

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url, JWT_SECRET: 'test-jwt-secret', SERVER_SECRET: 'test-server-secret',
    RESEND_API_KEY: 'test', DEV_CLIENT_ID: SUPPORT, PAYMENT_REMINDER_WABA_ID: '', SUPPORT_TICKET_EMAIL_TO: '', SUPPORT_TICKET_WHATSAPP_TO: '',
  });
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('api.resend.com')) {
      sent.email.push(JSON.parse(opts.body));
      return mailFails ? { ok: false, status: 403, json: async () => ({ message: 'The domain is not verified' }) } : { ok: true, status: 200, json: async () => ({}) };
    }
    if (u.includes('graph.facebook.com')) {
      sent.whatsapp.push({ url: u, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${sent.whatsapp.length}.${Math.random()}` }] }) };
    }
    return realFetch(url, opts);
  };
  ({ pool } = require('../src/db/pool'));
  const { encrypt } = require('../src/utils/encryption');
  const auth = require('../src/utils/auth');
  for (const [id, name, phone] of [[SUPPORT, 'Support', '+91 90000 00001'], [TEAM, 'Team', '+91 90000 00002']]) {
    await pool.query("insert into clients (id, name, email, status, tenant_slug, password_hash) values ($1, $2::text, $2 || '@t.local', 'active', $2, 'x') on conflict (id) do nothing", [id, name]);
    await pool.query("insert into wabas (client_id, waba_id, phone_number_id, display_phone_number, access_token_encrypted, status) values ($1, $2::text, $2 || 'p', $3, $4, 'connected')", [id, name, phone, encrypt('t')]);
  }
  server = require('../src/app').createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  client = await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'Ticket <Shop>', email: 'tickets@wasi.local', password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  await pool.query("update clients set status = 'active' where id = $1", [client.client.id]);
  const { rows: [a] } = await pool.query("insert into admin_users (name, email, password_hash, role) values ('A', 'a@ticket.local', 'x', 'super_admin') returning *");
  adminToken = auth.signAdminToken(a);
});

beforeEach(() => { sent = { email: [], whatsapp: [] }; mailFails = false; });

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
  if (pool) await pool.end();
  if (pgServer) await pgServer.stop();
});

const call = (token, method, url, body) => realFetch(`${BASE}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
async function raise(body) {
  const res = await call(client.token, 'POST', '/api/support-tickets', body);
  assert.equal(res.status, 201);
  const ticket = await res.json();
  for (let i = 0; i < 100; i += 1) {
    const { rows: [t] } = await pool.query('select notifications from support_tickets where id = $1', [ticket.id]);
    if (t.notifications) return { ticket, notifications: t.notifications };
    await new Promise((r) => { setTimeout(r, 50); });
  }
  throw new Error('no notification outcome was stored');
}
const addTemplate = () => pool.query("insert into message_templates (client_id, name, category, language, body, status) values ($1, 'wasi_support_ticket', 'Utility', 'en', 'x', 'approved')", [SUPPORT]);

test('AC4 without the approved template the email still goes, and the reason is stored for admin', async () => {
  const { notifications: n } = await raise({ subject: 'First', message: 'Hello' });
  assert.equal(n.email.sent, true);
  assert.equal(n.whatsapp.sent, false);
  assert.match(n.whatsapp.error, /wasi_support_ticket/);
});

test('AC1 + AC2 a ticket emails support and messages the Sirah Digital number from the support number', async () => {
  await addTemplate();
  const { ticket, notifications } = await raise({ subject: 'Campaign stuck', message: 'Line one\n\nLine\ttwo     <b>x</b>', page: 'Campaigns' });
  assert.deepEqual(notifications, { email: { sent: true }, whatsapp: { sent: true } });
  assert.equal('notifications' in ticket, false, 'clients never see it');
  const [mail] = sent.email;
  assert.equal(mail.to, 'support@sirahdigital.in');
  assert.equal(mail.reply_to, 'tickets@wasi.local');
  assert.match(mail.subject, /Ticket <Shop>: Campaign stuck/);
  assert.match(mail.html, /Ticket &lt;Shop&gt;[\s\S]*from the Campaigns page[\s\S]*&lt;b&gt;x/);
  const [wa] = sent.whatsapp;
  assert.match(wa.url, /\/Supportp\/messages/);
  assert.equal(wa.body.to, '919000000002');
  assert.equal(wa.body.template.name, 'wasi_support_ticket');
  const params = Object.fromEntries(wa.body.template.components[0].parameters.map((p) => [p.parameter_name, p.text]));
  assert.deepEqual(params, { client_name: 'Ticket <Shop>', ticket_subject: 'Campaign stuck', ticket_message: 'Line one Line two <b>x</b>', client_email: 'tickets@wasi.local' });
});

test('AC3 + AC4 the email failing never loses the ticket or the WhatsApp message; a long message is cut', async () => {
  mailFails = true;
  const { notifications: n } = await raise({ subject: 'Long', message: 'a'.repeat(5000) });
  assert.deepEqual(n, { email: { sent: false, error: 'The domain is not verified' }, whatsapp: { sent: true } });
  assert.equal(sent.whatsapp[0].body.template.components[0].parameters.find((p) => p.parameter_name === 'ticket_message').text.length, 400);
  delete process.env.RESEND_API_KEY;
  assert.match((await raise({ subject: 'No key', message: 'x' })).notifications.email.error, /not set up/);
  process.env.RESEND_API_KEY = 'test';
  const list = await (await call(client.token, 'GET', '/api/support-tickets')).json();
  assert.equal(list.length, 4);
  assert.ok(list.every((t) => !('notifications' in t) && t.subject && t.status));
});

test('AC4 admin Tickets shows what was sent and why not', async () => {
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
    await ctx.addInitScript((t) => { localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', JSON.stringify({ name: 'A', role: 'super_admin' })); }, adminToken);
    const page = await ctx.newPage();
    await page.route('http://localhost:4000/**', async (route) => {
      const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
      await route.fulfill({ response });
    });
    await page.goto(`${BASE}/admin/#tickets`);
    const row = (s) => page.locator('#tickets-table-body tr', { hasText: s });
    await row('Campaign stuck').waitFor({ timeout: 60000 });
    assert.match(await row('Campaign stuck').innerText(), /Email sent[\s\S]*WhatsApp sent/);
    assert.match(await row('Long').innerText(), /Email not sent: The domain is not verified/);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/tickets.png` });
  } finally { await browser.close(); }
});

test('AC5 more than 20 tickets in an hour from one account are refused', async () => {
  const codes = [];
  for (let i = 0; i < 20; i += 1) codes.push((await call(client.token, 'POST', '/api/support-tickets', { subject: `s${i}`, message: 'm' })).status);
  assert.equal(codes[0], 201);
  assert.equal(codes.at(-1), 429);
  await new Promise((r) => { setTimeout(r, 1500); });
});
