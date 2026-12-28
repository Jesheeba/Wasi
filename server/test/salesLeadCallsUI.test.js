// Admin > Leads: connecting Google, booking and cancelling a demo, and the
// website booking page, in a real browser (build-docs/features/sales-leads.md,
// step 2). Google and Meta are faked. Served on 127.0.0.2, as salesLeadsUI.test.js.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4613;
const base = `http://127.0.0.2:${PORT}`;
const SENDER = '00000000-0000-0000-0000-0000000005a4';
Object.assign(process.env, {
  ALLOWED_ORIGINS: base, DEV_CLIENT_ID: SENDER, PAYMENT_REMINDER_WABA_ID: '', RESEND_API_KEY: '', EMAIL_FROM: '',
  SUPPORT_TICKET_WHATSAPP_TO: '919000000009', SUPPORT_WHATSAPP_NUMBER: '',
  GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'test-client-secret', APP_URL: base,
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
const { fakeWasiGoogle } = require('./helpers/fakeWasiGoogle');

const RUN = String(Date.now()).slice(-6);
const SHOTS = process.env.SHOTS_DIR;
const realFetch = global.fetch;
const g = fakeWasiGoogle();
const wa = [];
let server, browser, session;

global.fetch = async (url, opts) => {
  if (String(url).includes('graph.facebook.com')) { wa.push(JSON.parse(opts.body)); return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${crypto.randomUUID()}` }] }) }; }
  return (await g.fetch(url, opts)) || realFetch(url, opts);
};
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);

async function newPage({ width = 1440, theme = 'light', admin = true } = {}) {
  // Another time zone, so India time is not right by accident.
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'America/New_York' });
  await ctx.addInitScript(([t, a, th]) => {
    if (t) { localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', JSON.stringify(a)); }
    localStorage.setItem('wasi-theme', th);
  }, [admin && session.token, session.admin, theme]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // Google's own page: the person allows it and comes back.
  await page.route('https://accounts.google.com/**', (r) => {
    const u = new URL(r.request().url());
    return r.fulfill({ status: 302, headers: { location: `${u.searchParams.get('redirect_uri')}?${new URLSearchParams(page.denies ? { error: 'access_denied' } : { code: 'c1', state: u.searchParams.get('state') })}` } });
  });
  return page;
}
async function leads(opts) {
  const page = await newPage(opts);
  await page.goto(`${base}/admin/#leads`);
  await page.waitForFunction(() => document.getElementById('leads-tile-all').textContent !== '-');
  return page;
}
async function clean(page, include) {
  await page.waitForTimeout(400);
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
  const violations = await page.evaluate(async (sel) => (await window.axe.run(document.querySelector(sel), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations
    .map((v) => `${v.id}: ${v.nodes.map((x) => x.target).join(', ')}`), include);
  assert.deepEqual(violations, []);
  assert.deepEqual(page.errors, []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'nothing wider than the page');
}
const openCard = async (page, name) => {
  await page.locator('[data-lead-card]', { hasText: name }).locator('[data-lead-open]').click();
  await page.waitForSelector('#lead-drawer.open');
};
const openSettings = async (page) => { await page.click('#leads-settings-btn'); await page.waitForSelector('#lead-settings.open'); };

before(async () => {
  await pool.query("insert into clients (id, name, email, status, tenant_slug) values ($1, '__test_suite__sender', $2, 'active', $3)", [SENDER, `test-callsui-${RUN}@wasi.local`, `test-callsui-${RUN}`]);
  await pool.query("insert into wabas (client_id, waba_id, phone_number_id, display_phone_number, access_token_encrypted, status) values ($1, $2, $3, '+91 90000 00001', $4, 'connected')", [SENDER, `wv${RUN}`, `pv${RUN}`, encrypt('t')]);
  for (const t of TEMPLATES) await pool.query("insert into message_templates (client_id, name, category, language, body, status) values ($1, $2, 'Utility', 'en', 'x', 'approved')", [SENDER, t.name]);
  await pool.query(`insert into sales_leads (name, phone, email, source, stage, whatsapp_consent_at) values
    ('Test Lead Demo', $1, 'test-demo@wasi.local', 'phone', 'new', now()), ('Test Lead Other', $2, null, 'phone', 'new', now())`, [`9196${RUN}31`, `9196${RUN}32`]);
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
  await pool.query('update sales_settings set google_email = null, google_token_encrypted = null, google_broken_at = null');
  await pool.query('delete from clients where id = $1', [SENDER]);
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool.end();
});

test('AC13: Connect Google goes to Google and back; refusing changes nothing; the code leaves the address bar', async () => {
  const page = await leads();
  await openCard(page, 'Test Lead Demo');
  await page.waitForSelector('#lead-call :text("connect Google in Follow-ups and forms")');
  assert.equal(await page.isVisible('#lead-call-btn'), false);
  await page.click('[data-close-lead]');
  await openSettings(page);
  await shot(page, 'google-off');
  await clean(page, '#lead-settings');
  page.denies = true;
  await page.click('[data-lead-google-connect]');
  await page.waitForSelector(':text("Google was not connected.")');
  await page.waitForSelector('#lead-settings.open [data-lead-google-connect]');
  page.denies = false;
  await page.click('[data-lead-google-connect]');
  await page.waitForSelector('#lead-google :text("support@wasi.local")');
  assert.equal(page.url(), `${base}/admin/#leads`);
  assert.equal(await page.isVisible('#lead-settings-email'), false);
  await clean(page, '#lead-settings');
  await shot(page, 'google-on');
  await page.context().close();
});

test('AC5: a demo is booked in India time, shown as today or coming, overlapped only on purpose, and cancelled', async () => {
  const page = await leads();
  await openCard(page, 'Test Lead Demo');
  const soon = new Date(Date.now() + 26 * 3600_000 + 5.5 * 3600_000).toISOString().slice(0, 13); // India clock
  await page.fill('#lead-call-at', `${soon}:00`);
  await page.click('#lead-call-btn');
  await page.waitForSelector('#lead-call a[href^="https://meet.google.com/"]');
  assert.equal([...g.events.values()][0].start.dateTime, new Date(`${soon}:00:00+05:30`).toISOString());
  assert.equal(await page.inputValue('#lead-call-at'), `${soon}:00`);
  assert.equal(await page.textContent('#lead-call-btn'), 'Move the demo');
  await page.waitForSelector('#lead-timeline :text("Demo booked for")');
  await clean(page, '#lead-drawer');
  await page.locator('#lead-stage-slot').scrollIntoViewIfNeeded();
  await shot(page, 'call-booked');
  await page.click('[data-close-lead]');
  assert.match(await page.locator('[data-lead-card]', { hasText: 'Test Lead Demo' }).textContent(), /Demo \w+, \d+/);

  await openCard(page, 'Test Lead Other');
  await page.fill('#lead-call-at', `${soon}:30`);
  await page.click('#lead-call-btn');
  await page.waitForSelector('#confirm-modal.open :text("calendar at that time")');
  await page.click('#confirm-modal-action-btn');
  await page.waitForSelector('#lead-call a[href^="https://meet.google.com/"]');
  await page.click('[data-lead-call-cancel]');
  await page.waitForSelector('#confirm-modal.open :text("tell them yourself")');
  await page.click('#confirm-modal-action-btn');
  await page.waitForFunction(() => document.getElementById('lead-call-btn').textContent === 'Book the demo');
  assert.equal(g.events.size, 1);
  await page.click('[data-close-lead]');

  await pool.query("update sales_leads set call_at = date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' + interval '23 hours 59 minutes' where name = 'Test Lead Demo'");
  await page.click('#leads-refresh-btn');
  await page.waitForFunction(() => document.getElementById('leads-tile-today').textContent === '1');
  await page.click('[data-lead-tile="today"]');
  assert.equal(await page.locator('[data-lead-card]').count(), 1);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('AC4: a visitor books a free time on a phone and gets the link on the page; with none left they can write to us', async () => {
  const page = await newPage({ admin: false, width: 390, theme: 'dark' });
  const fill = async () => {
    await page.goto(`${base}/marketing/book-demo.html`);
    await page.waitForSelector('#bd-form:not([hidden])');
    await page.fill('#bd-name', 'Test Lead Visitor');
    await page.fill('#bd-phone', `98${RUN}57`);
    await page.click('#bd-submit');
    await page.waitForSelector('#bd-code-form:not([hidden])');
    await page.fill('#bd-code', wa.filter((m) => m.template.name === 'wasi_lead_code').at(-1).template.components[0].parameters[0].text);
    await page.click('#bd-code-submit');
  };
  await fill();
  await page.waitForSelector('#bd-time-form:not([hidden])');
  assert.match(await page.textContent('#bd-lede'), /You get the link as soon as you book/);
  await page.selectOption('#bd-time', { index: 2 });
  await page.click('#bd-time-submit');
  await page.waitForSelector('#bd-title:has-text("Your demo is booked")');
  assert.match(await page.getAttribute('#bd-link', 'href'), /^https:\/\/meet\.google\.com\//);
  await shot(page, 'visitor-booked');
  await clean(page, '#main');
  g.busy.push([Date.now(), Date.now() + 20 * 86400_000]);
  await fill();
  await page.waitForSelector('#bd-title:has-text("No free times")');
  assert.match(await page.getAttribute('#bd-link', 'href'), /^https:\/\/wa\.me\/919000000001/);
  g.busy.length = 0;
  await page.context().close();
});

test('AC13: removed access shows a banner and connects again; support admins cannot change the connection', async () => {
  await pool.query('update sales_settings set google_broken_at = now()');
  const page = await leads({ width: 375, theme: 'dark' });
  await page.waitForSelector('#leads-google-banner:not([hidden])');
  await shot(page, 'google-broken');
  await clean(page, '#view-leads');
  await openSettings(page);
  await page.click('[data-lead-google-connect]');
  await page.waitForSelector('#lead-google :text("Connected")');
  assert.equal(await page.isVisible('#leads-google-banner'), false);
  await page.click('[data-lead-google-disconnect]');
  await page.waitForSelector('#confirm-modal.open :text("password resets")');
  await page.click('#confirm-modal-action-btn');
  await page.waitForSelector('#lead-google :text("Connect support@sirahdigital.in once")');
  await page.context().close();

  session.admin = { ...session.admin, role: 'support' };
  const asSupport = await newPage();
  await asSupport.route('**/api/admin/auth/me', async (r) => { const res = await r.fetch(); const j = await res.json(); (j.admin || j).role = 'support'; return r.fulfill({ response: res, json: j }); });
  await asSupport.goto(`${base}/admin/#leads`);
  await openSettings(asSupport);
  assert.equal(await asSupport.locator('[data-lead-google-connect]').count(), 0);
  await asSupport.context().close();
});
