// Admin > Leads follow-ups, settings and report, and the public demo page, in a
// real browser (build-docs/features/sales-leads.md, steps 3 to 6). Meta and
// Resend are faked. Served on 127.0.0.2, as salesLeadsUI.test.js.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4612;
const base = `http://127.0.0.2:${PORT}`;
const SENDER = '00000000-0000-0000-0000-0000000005a2';
Object.assign(process.env, {
  ALLOWED_ORIGINS: base, DEV_CLIENT_ID: SENDER, PAYMENT_REMINDER_WABA_ID: '', RESEND_API_KEY: 'test', EMAIL_FROM: 'Wasi <t@wasi.local>',
  SUPPORT_TICKET_WHATSAPP_TO: '919000000009', SUPPORT_WHATSAPP_NUMBER: '',
});
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { chromium } = require('playwright');
const AXE = require('fs').readFileSync(require('path').join(__dirname, '../../node_modules/axe-core/axe.min.js'), 'utf8');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');
const { TEMPLATES } = require('../src/services/salesLeadTexts');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const RUN = String(Date.now()).slice(-6);
const SHOTS = process.env.SHOTS_DIR;
const realFetch = global.fetch;
const wa = [];
const mail = [];
let server, browser, session;

global.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes('api.resend.com')) { mail.push(JSON.parse(opts.body)); return { ok: true, status: 200, json: async () => ({}) }; }
  if (u.includes('graph.facebook.com')) { wa.push(JSON.parse(opts.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${crypto.randomUUID()}` }] }) }; }
  return realFetch(url, opts);
};
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
const setTemplates = (status, name = '%') => pool.query('update message_templates set status = $2 where client_id = $1 and name like $3', [SENDER, status, name]);

async function newPage({ width = 1440, theme = 'light', admin = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  await ctx.addInitScript(([t, a, th]) => {
    if (t) { localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', JSON.stringify(a)); }
    localStorage.setItem('wasi-theme', th);
  }, [admin && session.token, session.admin, theme]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  return page;
}
async function leads(opts) {
  const page = await newPage(opts);
  await page.goto(`${base}/admin/#leads`);
  await page.waitForFunction(() => document.getElementById('leads-tile-all').textContent !== '-');
  return page;
}
async function clean(page, include) {
  // The drawer slides in; colours are only final when it has stopped.
  await page.waitForTimeout(400);
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
  const violations = await page.evaluate(async (sel) => (await window.axe.run(document.querySelector(sel), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations
    .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => ({ target: n.target })) })), include);
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target).join(', ')}`), []);
  assert.deepEqual(page.errors, []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'nothing wider than the page');
}

before(async () => {
  await pool.query("insert into clients (id, name, email, status, tenant_slug) values ($1, '__test_suite__sender', $2, 'active', $3)", [SENDER, `test-leads-ui-${RUN}@wasi.local`, `test-leads-ui-${RUN}`]);
  await pool.query("insert into wabas (client_id, waba_id, phone_number_id, display_phone_number, access_token_encrypted, status) values ($1, $2, $3, '+91 90000 00001', $4, 'connected')", [SENDER, `wu${RUN}`, `pu${RUN}`, encrypt('t')]);
  for (const t of TEMPLATES) await pool.query("insert into message_templates (client_id, name, category, language, body, status) values ($1, $2, 'Marketing', 'en', 'x', 'approved')", [SENDER, t.name]);
  await pool.query(`insert into sales_leads (name, phone, email, source, stage, whatsapp_consent_at, paused_at, pause_reason, requested_call_at) values
    ('Test Lead Move', $1, 'test-move@wasi.local', 'phone', 'new', now(), null, null, now() + interval '1 day'),
    ('Test Lead Replied', $2, null, 'demo_form', 'didnt_book', now(), now(), 'reply', null)`, [`9197${RUN}31`, `9197${RUN}32`]);
  server = createApp().listen(PORT, '127.0.0.2');
  await new Promise((r) => { server.once('listening', r); });
  session = await realFetch(`${base}/api/admin/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }) }).then((r) => r.json());
  assert.ok(session.token, 'admin login');
  browser = await chromium.launch();
});
after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  await pool.query("delete from sales_leads where name like 'Test Lead%'");
  await pool.query('delete from sales_lead_codes');
  await pool.query("update sales_settings set sequences = '{}', webinar = '{}', survey = '{}'");
  await pool.query('delete from clients where id = $1', [SENDER]);
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool.end();
});

test('AC3: moving a card shows the message; the button says what happens; an edited email goes as edited', async () => {
  const page = await leads();
  assert.match(await page.textContent('#leads-board'), /Asked for/);
  const card = page.locator('[data-lead-card]', { hasText: 'Test Lead Move' });
  await card.locator('select').selectOption('contacted');
  await page.waitForSelector('#confirm-modal.open');
  await page.waitForTimeout(300);
  assert.equal(await page.textContent('#confirm-modal-action-btn'), 'Move and send');
  assert.match(await page.textContent('.lead-message-text'), /Hi Test Lead Move, thank you/);
  await shot(page, 'move');
  await clean(page, '#confirm-modal');
  await page.uncheck('#lead-send-whatsapp');
  await page.uncheck('#lead-send-email');
  assert.equal(await page.textContent('#confirm-modal-action-btn'), 'Move without sending');
  await page.check('#lead-send-email');
  await page.fill('#lead-send-subject', 'Thursday?');
  await page.click('#confirm-modal-action-btn');
  await page.waitForSelector('[data-lead-drop="contacted"] :text("Test Lead Move")');
  assert.deepEqual([wa.length, mail.length, mail[0].subject], [0, 1, 'Thursday?']);
  await card.locator('[data-lead-open]').click();
  await page.waitForSelector('#lead-timeline :text("Email \\"Thursday?\\": sent")');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('AC8: a reply shows on the card and in "Waiting for you"; follow-ups resume from the card', async () => {
  const page = await leads();
  await page.click('[data-lead-tile="waiting"]');
  await page.locator('[data-lead-card]', { hasText: 'Test Lead Replied' }).locator('[data-lead-open]').click();
  await page.waitForSelector('#lead-follow-ups :text("They replied on WhatsApp")');
  await page.click('[data-lead-pause="false"]');
  await page.waitForSelector('[data-lead-pause="true"]');
  await shot(page, 'drawer-followups');
  await clean(page, '#lead-drawer');
  await page.context().close();
});

test('settings: switches, webinar and survey are saved; mistakes keep what was typed', async () => {
  await setTemplates('pending', 'wasi_lead_a1');
  const page = await leads();
  await page.click('#leads-settings-btn');
  await page.waitForSelector('#lead-settings.open');
  assert.match(await page.textContent('#lead-templates summary'), /13 of 14 approved/);
  await shot(page, 'settings');
  await clean(page, '#lead-settings');
  await page.check('[data-lead-sequence="A"]');
  await page.check('#lead-webinar-open');
  await page.fill('#lead-webinar-title', 'WhatsApp for schools');
  await page.click('#lead-settings-save');
  await page.waitForSelector('#lead-settings-error:has-text("Webinar: enter the title, the date and time")');
  assert.equal(await page.inputValue('#lead-webinar-title'), 'WhatsApp for schools');
  await page.fill('#lead-webinar-when', 'Sat 10 Jan, 11 am');
  await page.fill('#lead-webinar-link', 'https://meet.example/x');
  await page.check('#lead-survey-open');
  await page.fill('#lead-survey-title', 'Your chats');
  await page.fill('#lead-survey-questions', 'How many people answer? | 1 | 2 to 5\n\nWhat is hard?');
  await page.click('#lead-settings-save');
  await page.waitForFunction(() => !document.getElementById('lead-settings').classList.contains('open'));
  await page.click('#leads-settings-btn');
  await page.waitForSelector('#lead-settings.open');
  assert.ok(await page.isChecked('[data-lead-sequence="A"]'));
  assert.equal(await page.inputValue('#lead-survey-questions'), 'How many people answer? | 1 | 2 to 5\nWhat is hard?');
  await page.context().close();
  await setTemplates('approved');
});

test('report opens, changes period and fits a phone in dark mode', async () => {
  for (const [width, theme] of [[1440, 'light'], [375, 'dark']]) {
    const page = await leads({ width, theme });
    await page.click('[data-lead-mode="report"]');
    await page.waitForSelector('#leads-report :text("How far they got")');
    await page.selectOption('#leads-report-days', '7');
    await page.waitForSelector('#leads-report :text("How far they got")');
    assert.equal(await page.isVisible('#leads-search'), false);
    await shot(page, `report-${width}`);
    await clean(page, '#leads-report');
    await page.click('[data-lead-mode="board"]');
    assert.ok(await page.isVisible('#leads-search'));
    await page.context().close();
  }
});

test('AC1, AC4: a visitor proves the number, picks a time and is told the team will confirm', async () => {
  const page = await newPage({ admin: false, width: 390 });
  await page.goto(`${base}/marketing/book-demo.html`);
  await page.waitForSelector('#bd-form:not([hidden])');
  await shot(page, 'demo-form');
  await clean(page, '#main');
  await page.click('#bd-submit');
  await page.waitForSelector('#bd-error.visible:has-text("Enter your name")');
  await page.fill('#bd-name', 'Test Lead Visitor');
  await page.fill('#bd-phone', '12345');
  await page.click('#bd-submit');
  await page.waitForSelector('#bd-error.visible:has-text("mobile number")');
  await page.fill('#bd-phone', `98${RUN}55`);
  await page.check('#bd-consent');
  await page.click('#bd-submit');
  await page.waitForSelector('#bd-code-form:not([hidden])');
  await page.fill('#bd-code', '12');
  await page.click('#bd-code-submit');
  await page.waitForSelector('#bd-error.visible:has-text("6-digit")');
  await page.fill('#bd-code', wa.at(-1).template.components[0].parameters[0].text);
  await page.click('#bd-code-submit');
  await page.waitForSelector('#bd-time-form:not([hidden])');
  await shot(page, 'demo-time');
  await clean(page, '#main');
  await page.selectOption('#bd-time', { index: 2 });
  await page.click('#bd-time-submit');
  await page.waitForSelector('#bd-title:has-text("We have your request")');
  assert.match(await page.textContent('#bd-lede'), /Our team will confirm it/);
  await shot(page, 'demo-done');
  const { rows: [l] } = await pool.query("select stage, whatsapp_consent_at from sales_leads where name = 'Test Lead Visitor'");
  assert.equal(l.stage, 'new');
  assert.ok(l.whatsapp_consent_at);
  await page.context().close();
});

test('webinar and survey pages work; closed ones and a missing code message say so', async () => {
  const page = await newPage({ admin: false, theme: 'dark' });
  await page.goto(`${base}/marketing/book-demo.html?form=webinar`);
  await page.waitForSelector('#bd-title:has-text("WhatsApp for schools")');
  assert.equal(await page.isVisible('#bd-consent'), false);
  await page.fill('#bd-name', 'Test Lead Web');
  await page.fill('#bd-phone', `98${RUN}56`);
  await page.fill('#bd-email', 'test-web@wasi.local');
  await page.click('#bd-submit');
  await page.waitForSelector('#bd-link:not([hidden])');
  assert.equal(await page.getAttribute('#bd-link', 'href'), 'https://meet.example/x');
  await page.goto(`${base}/marketing/book-demo.html?form=survey`);
  await page.selectOption('#bd-q0', '2 to 5');
  await page.fill('#bd-q1', 'Time');
  await clean(page, '#main');
  await page.fill('#bd-name', 'Test Lead Web');
  await page.fill('#bd-phone', `98${RUN}56`);
  await page.fill('#bd-email', 'test-web@wasi.local');
  await page.click('#bd-submit');
  await page.waitForSelector('#bd-title:has-text("Thank you")');
  await pool.query("update sales_settings set webinar = '{}'");
  await page.goto(`${base}/marketing/book-demo.html?form=webinar`);
  await page.waitForSelector('#bd-title:has-text("Registration is closed")');
  await setTemplates('pending', 'wasi_lead_code');
  await page.goto(`${base}/marketing/book-demo.html`);
  await page.waitForSelector('#bd-link:not([hidden])');
  assert.match(await page.getAttribute('#bd-link', 'href'), /^https:\/\/wa\.me\/919000000001\?text=/);
  assert.equal(await page.isVisible('#bd-form'), false);
  await page.context().close();
});
