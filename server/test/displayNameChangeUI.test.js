// Display name change in a real browser (build-docs/features/display-name-change.md).
// Meta faked by stubbing global.fetch in this process (server via createApp).
// Uses :4000 like every UI suite (app.js API_BASE assumes it); run serially.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');

const BASE = `http://localhost:${PORT}`;
const PREFIX = '__test_suite__dnui_';
const EMAIL = `test-suite-dnui-${Date.now()}@wasi.local`;
const PHONE_ID = `${PREFIX}phone_${Date.now()}`;
let server, browser, token, clientId, wabaRowId;
const metaCalls = [];
const meta = { verified_name: 'Sirah Digital', name_status: 'APPROVED', is_on_biz_app: false };
const realFetch = global.fetch;

before(async () => {
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, opts);
    const body = opts.body && typeof opts.body === 'string' ? JSON.parse(opts.body) : null;
    metaCalls.push({ url: u, method: opts.method || 'GET', body });
    let reply = { success: true };
    if (u.includes('fields=verified_name')) reply = { id: PHONE_ID, ...meta };
    else if (body?.new_display_name) { meta.new_display_name = body.new_display_name; meta.new_name_status = 'PENDING_REVIEW'; }
    else if (u.includes('whatsapp_business_profile')) reply = { data: [{ about: 'Hi' }] };
    else if (u.includes('fields=conversational_automation')) reply = { conversational_automation: { prompts: [], commands: [] } };
    else if (u.includes('fields=official_business_account')) reply = { official_business_account: { oba_status: 'NOT_STARTED' } };
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const reg = await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${PREFIX}client`, email: EMAIL, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  token = reg.token;
  clientId = reg.client.id;
  // display_name null: the case that showed the "WhatsApp Business" placeholder.
  wabaRowId = (await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted, display_phone_number, display_name, registration_is_on_biz_app)
     values ($1, $2, $3, 'connected', $4, '+91 73395 00002', null, false) returning id`,
    [clientId, `${PREFIX}waba_${Date.now()}`, PHONE_ID, encrypt('fake-token')]
  )).rows[0].id;
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  await new Promise((r) => server.close(r));
  if (clientId) {
    await pool.query('delete from audit_log where target like $1', [`${clientId}%`]);
    await pool.query('delete from clients where id = $1', [clientId]);
  }
  await pool.end();
});

async function openSettings() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
  await page.goto(`${BASE}/app#settings`);
  await page.reload();
  await page.waitForSelector('#view-settings.active');
  return page;
}

test('AC1 the profile card shows the real name, not the "WhatsApp Business" placeholder', async () => {
  const page = await openSettings();
  await page.waitForFunction(() => document.querySelector('.bp-preview-name')?.textContent === 'Sirah Digital');
  assert.equal((await pool.query('select display_name from wabas where id = $1', [wabaRowId])).rows[0].display_name, 'Sirah Digital');
  await page.close();
});

test('AC2 the owner sends a new name for review after confirming, and sees it pending', async () => {
  const page = await openSettings();
  await page.click('.inner-tab-btn[data-inner-tab="channel-settings"]');
  await page.waitForSelector('#wa-dn-form');
  assert.equal(await page.inputValue('#wa-dn-input'), 'Sirah Digital');
  await page.fill('#wa-dn-input', 'Sirah Digital Labs');
  await page.click('#wa-dn-form button[type="submit"]');
  await page.waitForSelector('#modal-confirm.open');
  assert.equal(metaCalls.filter((c) => c.body?.new_display_name).length, 0, 'nothing sent before confirming');
  await page.click('#modal-confirm-action-btn');
  await page.waitForFunction(() => /Meta is reviewing "Sirah Digital Labs"/.test(document.getElementById('wa-display-name-body').innerText));
  assert.deepEqual(metaCalls.find((c) => c.body?.new_display_name).body, { new_display_name: 'Sirah Digital Labs' });
  await page.close();
});

test('AC6 an approved name waiting to be finished shows the deadline and a Finish button', async () => {
  await pool.query(
    `update wabas set display_name_requested = 'Sirah Digital Labs', display_name_decision = 'APPROVED', display_name_decided_at = now(),
       display_name_error = 'WhatsApp refused to re-register the number: test' where id = $1`,
    [wabaRowId]
  );
  const page = await openSettings();
  await page.click('.inner-tab-btn[data-inner-tab="channel-settings"]');
  await page.waitForSelector('#wa-dn-finish');
  const text = await page.innerText('#wa-display-name-body');
  assert.match(text, /Meta approved "Sirah Digital Labs"/);
  assert.match(text, /Last attempt failed: WhatsApp refused/);
  await page.close();
});
