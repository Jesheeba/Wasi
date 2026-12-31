// Admin > Billing screens (build-docs/features/admin-billing-ux.md, contract:
// admin-billing-spec.md). The API is answered in the browser with data in the
// contract's shape (helpers/fakeAdminBilling.js), so nothing is sent or changed.
// Uses :4000 like every UI suite; run serially against a LOCAL Postgres.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
process.env.ALLOWED_ORIGINS = 'http://localhost:4000';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { fakeAdminBilling, fixtures, billingId } = require('./helpers/fakeAdminBilling');

const BASE = 'http://localhost:4000';
const AXE = fs.readFileSync(path.join(__dirname, '..', '..', 'node_modules/axe-core/axe.min.js'), 'utf8');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const TABS = { month: '#billing', reminders: '#billing/reminders', followups: '#billing/followups', coupons: '#billing/coupons', subscriptions: '#billing/subscriptions' };
let server, browser;

before(async () => {
  server = createApp().listen(4000);
  await new Promise((r) => server.once('listening', r));
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  await new Promise((r) => server.close(r));
  await pool.end();
});

async function open(hash, { data, role = 'super_admin', width = 1366, height = 900, theme = 'light', fail } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const admin = { id: billingId(999), name: 'Suite Admin', email: 'suite@wasi.local', role };
  await page.addInitScript(([a, t]) => {
    localStorage.setItem('admin_token', 'suite');
    localStorage.setItem('admin_profile', a);
    localStorage.setItem('wasi-theme', t);
  }, [JSON.stringify(admin), theme]);
  const api = await fakeAdminBilling(page, data);
  Object.assign(api.fail, fail);
  await page.route('**/api/admin/auth/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(admin) }));
  await page.goto(`${BASE}/admin/${hash}`);
  await page.waitForSelector('.admin-view.active');
  return { page, api, errors, close: async () => { assert.deepEqual(errors, [], 'no script errors'); await context.close(); } };
}
const text = (page, sel) => page.locator(sel).innerText();
const row = (page, name) => page.locator('#bm-table-body tr', { hasText: name });
const confirmBody = (page) => text(page, '#confirm-modal-body');
const waitConfirm = (page) => page.waitForSelector('#confirm-modal.open');
const waitClosed = (page, id) => page.waitForFunction((i) => !document.getElementById(i).classList.contains('open'), id);
const confirm = (page) => page.click('#confirm-modal-action-btn');
const toast = (page, t) => page.waitForSelector(`.toast:has-text("${t}")`);
const focusIn = (page, sel) => page.waitForFunction((s) => document.activeElement?.closest(s), sel);
async function menu(page, rowLocator, act) {
  await rowLocator.locator('[data-row-menu-trigger]').click();
  await page.click(`.row-actions-popover.open [data-act="${act}"]`);
}
const writes = (api) => api.calls.map((c) => c.call);

/* ---------- Page ---------- */

test('one Billing menu item, five tabs by click, arrow keys and address; old addresses still work', async () => {
  const { page, close } = await open('#payment-reminders');
  await page.waitForSelector('#panel-billing-reminders:not([hidden])');
  assert.equal(await page.locator('.nav-item[data-view="billing"]').count(), 1);
  assert.equal(await page.locator('.nav-item[data-view="payment-reminders"]').count(), 0);
  assert.equal(new URL(page.url()).hash, '#billing/reminders');
  for (const [tab, hash] of Object.entries(TABS)) {
    await page.click(`#tab-billing-${tab}`);
    assert.equal(new URL(page.url()).hash, hash);
    assert.equal(await page.locator('#view-billing [role="tabpanel"]:not([hidden])').getAttribute('data-panel'), tab);
  }
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-billing-month');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#tab-billing-reminders').getAttribute('aria-selected'), 'true');
  await page.reload();
  await page.waitForSelector('#panel-billing-reminders:not([hidden])');
  await close();
});

test('support admins, and any 403, get the note instead of the tabs', async () => {
  const note = 'Billing is for billing and full admins. Ask a Super Admin for access.';
  const support = await open('#billing', { role: 'support' });
  await support.page.waitForSelector('#billing-no-access:not([hidden])');
  assert.equal(await text(support.page, '#billing-no-access'), note);
  assert.equal(await support.page.locator('#billing-tabs').isVisible(), false);
  await support.close();
  const refused = await open('#billing', { fail: { 'GET /month': { status: 403, body: { error: 'Forbidden' } } } });
  await refused.page.waitForSelector('#billing-no-access:not([hidden])');
  await refused.close();
});

test('every tab shows an error with Try again, never empty or default data', async () => {
  const bad = { status: 500, body: { error: 'Database is <b>down</b>' } };
  const fail = Object.fromEntries(['/month', '/schedules', '/settings', '/coupons', '/overview'].map((p) => [`GET ${p}`, bad]));
  const { page, api, close } = await open('#billing', { fail });
  for (const [tab, panel] of [['month', '#bm-table-body'], ['reminders', '#pr-sched-list'], ['followups', '#bs-load-error'], ['coupons', '#coupons-table-body'], ['subscriptions', '#billing-table-body']]) {
    await page.click(`#tab-billing-${tab}`);
    const retry = page.locator(`${panel} button`, { hasText: 'Try again' });
    await retry.waitFor();
    assert.match(await text(page, panel), /Database is <b>down<\/b>/);
    if (tab === 'followups') assert.equal(await page.locator('#billing-settings-form').isVisible(), false, 'never defaults as if they were saved');
    for (const k of Object.keys(fail)) delete api.fail[k];
    await retry.click();
    await retry.waitFor({ state: 'detached' });
    Object.assign(api.fail, fail);
  }
  await close();
});

/* ---------- This month ---------- */

test('This month: rows sorted by next step, badges, plain reasons, client text escaped', async () => {
  const { page, close } = await open('#billing');
  await row(page, 'Kovai Bricks').waitFor();
  assert.deepEqual(await page.locator('#bm-table-body .bill-name').allInnerTexts(),
    ['TNPSC Mentors', 'Leaders Connect', 'Auratel <b>Telecom</b> & Sons', 'Kovai Bricks', 'Know Mind', 'RD Interblocks', 'Zeedra Tenant']);
  const says = async (name, ...parts) => {
    const t = (await row(page, name).innerText()).replace(/\s+/g, ' ');
    for (const p of parts) assert.ok(t.includes(p), `${name}: "${p}" in "${t}"`);
  };
  await says('Kovai Bricks', 'Growth', 'Not checked yet', '1 Jan, read', 'Reminder, 1 Feb');
  await says('Auratel', 'Paid', 'online, until 20 Jan', 'Refunded Rs 500 on 28 Dec', 'None yet');
  await says('TNPSC', 'Unpaid', 'since 1 Jan', '1 Jan, failed: This number is not on WhatsApp', 'Warning, 4 Jan');
  await says('Leaders', 'Extra time', 'until 10 Jan', 'Service off, 12 Jan');
  await says('Know Mind', 'Switched off', 'since 26 Dec 2026', 'Nothing planned');
  await says('Zeedra', 'Trial', 'until 6 Jan');
  await says('RD Interblocks', 'No plan', 'marked 2 Jan', 'reminders are off for this client');
  assert.equal(await page.locator('#bm-table-body b').count(), 0);

  // Paid is hidden when already paid, Unpaid when already unpaid, both on a trial.
  const buttons = async (name) => [await row(page, name).locator('[data-bm-paid]').count(), await row(page, name).locator('[data-bm-unpaid]').count()];
  assert.deepEqual(await buttons('Kovai Bricks'), [1, 1]);
  assert.deepEqual(await buttons('Auratel'), [0, 1]);
  assert.deepEqual(await buttons('TNPSC'), [1, 0]);
  assert.deepEqual(await buttons('Zeedra'), [0, 0]);
  await close();
});

test('This month: tiles, search and "how they pay" filter; Show all clears them', async () => {
  const { page, close } = await open('#billing');
  await row(page, 'Kovai Bricks').waitFor();
  assert.equal(await text(page, '#bm-count'), '7 clients');
  await page.click('[data-bm-tile="unpaid"]');
  assert.equal(await page.locator('[data-bm-tile="unpaid"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await text(page, '#bm-count'), '1 client');
  await page.click('[data-bm-tile="all"]');
  await page.selectOption('#bm-paytype', 'online');
  assert.deepEqual(await page.locator('#bm-table-body .bill-name').allInnerTexts(), ['Auratel <b>Telecom</b> & Sons']);
  await page.fill('#bm-search', 'zzz');
  assert.match(await text(page, '#bm-table-body'), /No clients here/);
  await page.click('[data-act="showall"]');
  assert.equal(await text(page, '#bm-count'), '7 clients');
  await close();
});

test('Paid: no question, the row stays in the filtered list with the focus on it', async () => {
  const { page, api, close } = await open('#billing');
  await row(page, 'Kovai Bricks').waitFor();
  await page.click('[data-bm-tile="check"]');
  await row(page, 'Kovai Bricks').locator('[data-bm-paid]').click();
  await toast(page, 'Kovai Bricks marked paid for January.');
  await row(page, 'Kovai Bricks').locator('text=marked 2 Jan').waitFor();
  assert.deepEqual(api.calls.at(-1), { call: 'payment-status', body: { id: billingId(1), paid: true } });
  await focusIn(page, '#bm-table-body tr');
  assert.equal(await page.locator('#confirm-modal.open').count(), 0);
  // Marked by hand, so it can be undone.
  await menu(page, row(page, 'Kovai Bricks'), 'undopaid');
  await toast(page, 'Kovai Bricks is back to Not checked yet.');
  // What the server says about the client now comes first.
  const note = 'This client is unpaid again, counted from 1 Jan.';
  await row(page, 'Kovai Bricks').locator('[data-bm-paid]').click();
  await toast(page, 'Kovai Bricks marked paid for January.');
  await page.route('**/undo-paid', (route) => route.fulfill({ json: { ok: true, restored: true, note } }));
  await menu(page, row(page, 'Kovai Bricks'), 'undopaid');
  await toast(page, note);

  await page.click('[data-bm-tile="off"]');
  await row(page, 'Know Mind').locator('[data-bm-paid]').click();
  await toast(page, 'Know Mind marked paid. Service is back on.');
  await close();
});

test('Paid for a client who pays online asks first', async () => {
  const data = fixtures();
  Object.assign(data.month.rows[1], { state: 'check', cover_ended: true, paid_until: '2026-12-30' });
  const { page, api, close } = await open('#billing', { data });
  assert.match(await row(page, 'Auratel').innerText(), /Due/);
  await row(page, 'Auratel').locator('[data-bm-paid]').click();
  await waitConfirm(page);
  assert.equal(await text(page, '#confirm-modal-title'), 'Mark as paid outside Wasi?');
  assert.match(await confirmBody(page), /pays online\. If you mark it paid here, Wasi stops checking its online payments until it next pays online/);
  assert.deepEqual(api.calls, []);
  await confirm(page);
  await waitClosed(page, 'confirm-modal');
  assert.equal(api.calls.length, 1);
  await close();
});

test('Unpaid always asks, with the real dates of the saved steps; a failure stays in the dialog', async () => {
  const { page, api, close } = await open('#billing');
  await row(page, 'Kovai Bricks').locator('[data-bm-unpaid]').click();
  await waitConfirm(page);
  assert.equal(await text(page, '#confirm-modal-title'), 'Mark Kovai Bricks as unpaid?');
  const body = await confirmBody(page);
  assert.match(body, /5 Jan: WhatsApp warning/);
  assert.match(body, /7 Jan: service is switched off, with a WhatsApp notice/);
  assert.match(body, /Press Paid at any time to stop it\. Nothing is sent right now\./);
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Cancel');
  api.fail['payment-status'] = { status: 500, body: { error: 'Try later' } };
  await confirm(page);
  await page.waitForSelector('#confirm-modal-error:not([hidden])');
  assert.equal(await text(page, '#confirm-modal-action-btn'), 'Mark as unpaid');
  delete api.fail['payment-status'];
  await confirm(page);
  await waitClosed(page, 'confirm-modal');
  await row(page, 'Kovai Bricks').locator('text=since 2 Jan').waitFor();
  await focusIn(page, '#bm-table-body tr');
  await close();

  const data = fixtures();
  Object.assign(data.settings, { suspend_enabled: false, steps: [{ days: 2, kind: 'reminder' }] });
  const second = await open('#billing', { data });
  await row(second.page, 'Kovai Bricks').locator('[data-bm-unpaid]').click();
  await waitConfirm(second.page);
  assert.match(await confirmBody(second.page), /4 Jan: WhatsApp reminder[\s\S]*Service stays on, because automatic switch-off is turned off\./);
  await second.close();
});

test('Give more days: errors, quick choices, Enter saves; change and end it', async () => {
  const { page, api, close } = await open('#billing');
  await row(page, 'Know Mind').waitFor();
  await menu(page, row(page, 'Know Mind'), 'hold');
  await waitConfirm(page);
  await focusIn(page, '#bm-extra-until');
  await confirm(page);
  await page.waitForSelector('#confirm-modal-error:not([hidden])');
  assert.equal(await text(page, '#confirm-modal-error'), 'Pick a date.');
  assert.equal(await page.locator('#bm-extra-until').getAttribute('aria-invalid'), 'true');
  await focusIn(page, '#bm-extra-until');
  for (const [value, error] of [['2027-01-02', 'Pick a date after today.'], ['2027-03-04', 'Pick a date within 60 days.']]) {
    await page.fill('#bm-extra-until', value);
    await page.keyboard.press('Enter');
    await page.waitForFunction((t) => document.getElementById('confirm-modal-error').textContent === t, error);
  }
  await page.click('[data-extra-days="7"]');
  assert.equal(await page.inputValue('#bm-extra-until'), '2027-01-09');
  assert.equal(await text(page, '#bm-extra-off'), 'Service comes back on now. It can go off again from 10 Jan unless you mark it paid.');
  await page.focus('#bm-extra-until');
  await page.keyboard.press('Enter');
  await waitClosed(page, 'confirm-modal');
  assert.deepEqual(api.calls.at(-1), { call: `POST /clients/${billingId(5)}/hold`, body: { until: '2027-01-09' } });
  await row(page, 'Know Mind').locator('text=until 9 Jan').waitFor();

  await menu(page, row(page, 'Leaders Connect'), 'endhold');
  assert.match(await confirmBody(page), /Next step planned so far: Service off, 12 Jan/);
  await confirm(page);
  await waitClosed(page, 'confirm-modal');
  assert.deepEqual(api.calls.at(-1), { call: `POST /clients/${billingId(4)}/hold`, body: { until: null } });
  await close();
});

test('Stop and start reminders, I told them, and the "could not warn" banner', async () => {
  const data = fixtures();
  data.month.rows[2].state = 'cannot_warn';
  const { page, api, close } = await open('#billing', { data });
  await row(page, 'Kovai Bricks').waitFor();
  assert.match(await text(page, '#bm-alert'), /^1 client could not be warned, so its service stays on\./);
  await page.click('#bm-alert button');
  assert.equal(await text(page, '#bm-count'), '1 client');
  await menu(page, row(page, 'TNPSC'), 'told');
  await confirm(page);
  await toast(page, 'Saved. The follow-up for TNPSC Mentors carries on.');
  await page.click('[data-bm-tile="all"]');
  await menu(page, row(page, 'Kovai Bricks'), 'reminders');
  assert.equal(await text(page, '#confirm-modal-title'), 'Stop monthly reminders for Kovai Bricks?');
  await confirm(page);
  await toast(page, 'Reminders stopped for Kovai Bricks.');
  await menu(page, row(page, 'RD Interblocks'), 'reminders');
  await toast(page, 'RD Interblocks gets monthly reminders again.');
  assert.deepEqual(writes(api), [`POST /clients/${billingId(3)}/told`, `POST /clients/${billingId(1)}/reminders`, `POST /clients/${billingId(7)}/reminders`]);
  await close();
});

test('banners: sender not set up wins; a missed run can be sent and is marked done', async () => {
  const data = fixtures();
  data.month.missed = [{ schedule_id: billingId(101), on: '2027-01-01' }];
  data.month.sender_ok = false;
  const first = await open('#billing', { data });
  await first.page.waitForSelector('#bm-alert:not([hidden])');
  assert.match(await text(first.page, '#bm-alert'), /Payment messages cannot be sent right now/);
  await first.page.click('#bm-alert button');
  await first.page.waitForSelector('#panel-billing-reminders:not([hidden])');
  await first.close();

  data.month.sender_ok = true;
  const { page, api, close } = await open('#billing', { data });
  await page.waitForSelector('#bm-alert:not([hidden])');
  assert.match(await text(page, '#bm-alert'), /The reminder for 1 Jan did not go out\./);
  await page.click('#bm-alert button');
  await waitConfirm(page);
  await confirm(page);
  await toast(page, '1 sent, 1 failed.');
  assert.deepEqual(api.calls, [{ call: 'send-reminders', body: { confirm: true, schedule_id: billingId(101) } }]);
  await close();
});

/* ---------- Record payment ---------- */

test('Record payment: plan fills the amount, checks, save; a mistake needs a reason', async () => {
  const { page, api, close } = await open('#billing');
  await row(page, 'Kovai Bricks').waitFor();
  await menu(page, row(page, 'Kovai Bricks'), 'record');
  await page.waitForSelector('#offline-drawer.open');
  await focusIn(page, '#offline-plan');
  assert.equal(await page.inputValue('#offline-amount'), '2999');
  assert.equal(await page.inputValue('#offline-covers'), '2027-02-02');
  await page.selectOption('#offline-plan', 'Growth + Instagram');
  assert.equal(await page.inputValue('#offline-amount'), '3943');
  assert.equal(await page.inputValue('#offline-gst'), '144');

  await page.fill('#offline-amount', '100');
  await page.fill('#offline-covers', '2027-01-01');
  await page.click('#offline-save-btn');
  assert.equal(await text(page, '#offline-gst-error'), 'GST cannot be more than the amount.');
  assert.equal(await text(page, '#offline-covers-error'), 'This must be on or after the day they paid.');
  await focusIn(page, '#offline-gst');
  assert.equal(api.calls.length, 0);

  await page.locator('#offline-earlier li').first().waitFor();
  const earlier = await text(page, '#offline-earlier');
  assert.match(earlier, /Rs 2,999 on 2 Dec 2026, UPI/);
  assert.match(earlier, /reference UTR 55 <x>/);
  assert.match(earlier, /Not counted: Typed twice/);
  await page.click('#offline-earlier [data-act="void"]');
  await waitConfirm(page);
  await confirm(page);
  await page.waitForSelector('#confirm-modal-error:not([hidden])');
  await page.fill('#offline-void-reason', 'Wrong client');
  await confirm(page);
  await waitClosed(page, 'confirm-modal');
  assert.deepEqual(api.calls.at(-1), { call: `POST /offline-payments/${billingId(401)}/void`, body: { reason: 'Wrong client' } });

  await page.fill('#offline-amount', '3943');
  await page.fill('#offline-covers', '2027-02-02');
  await page.selectOption('#offline-method', 'cash');
  await page.click('#offline-save-btn');
  await toast(page, 'Payment saved. Kovai Bricks is marked paid.');
  assert.deepEqual(api.calls.at(-1), {
    call: 'POST /offline-payments',
    body: { client_id: billingId(1), plan: 'Growth + Instagram', amount_inr: 3943, gst_inr: 144, paid_on: '2027-01-02', covers_until: '2027-02-02', method: 'cash', reference: null, note: null },
  });
  await focusIn(page, '#bm-table-body tr');
  await close();
});

/* ---------- Reminders ---------- */

test('Reminders: next one, who gets it, dates, and the message log in plain words', async () => {
  const { page, close } = await open('#billing/reminders');
  await page.locator('#pr-next-text', { hasText: 'will get it' }).waitFor();
  const next = await text(page, '#pr-next-text');
  assert.match(next, /Next reminder: 1 Feb 2027, 10:00 am\s+2 clients will get it\. 3 will not\./);
  assert.match(next, /Each client also gets one on its own joining day\. Change this/);
  const dates = await text(page, '#pr-sched-list');
  assert.match(dates, /1st of every month, 10:00 am\s+Next: 1 Feb 2027\s+Last: 1 Jan, 6 sent, 3 failed/);
  assert.match(dates, /15th of every month, 6:00 pm\s+Off\. Nothing will be sent\./);
  const log = await text(page, '#pr-table-body');
  assert.match(log, /Monthly date/);
  assert.match(log, /Sent by you/);
  assert.match(log, /1 Jan 2027, 10:00 am/);

  await page.click('#pr-preview-btn');
  await page.waitForSelector('#pr-preview-body li');
  const who = await text(page, '#pr-preview-body');
  assert.match(who, /will get it \(2\)/i);
  assert.match(who, /Auratel <b>Telecom<\/b> & Sons\s+Paid online until 20 Jan/);
  await page.keyboard.press('Escape');
  await focusIn(page, '#pr-preview-btn');
  await close();
});

test('Send now: exact names first, one button text while sending, nobody = no button', async () => {
  const data = fixtures();
  const { page, api, close } = await open('#billing/reminders', { data });
  await page.locator('#pr-next-text', { hasText: 'will get it' }).waitFor();
  await page.click('#pr-send-all-btn');
  await waitConfirm(page);
  assert.equal(await text(page, '#confirm-modal-title'), 'Send payment reminder to 2 active clients?');
  assert.deepEqual(await page.locator('.recipient-list li').allInnerTexts(), ['Kovai Bricks\nc1@example.com', 'RD Interblocks\nc7@example.com']);
  assert.match(await confirmBody(page), /1 client was already reminded today and is left out\.\s+3 will not get it\. See why/);
  assert.equal(await text(page, '#confirm-modal-action-btn'), 'Send to 2 clients');
  await page.click('#pr-send-why');
  await page.waitForSelector('#pr-preview-drawer.open');
  await page.keyboard.press('Escape');
  await page.click('#pr-send-all-btn');
  await waitConfirm(page);
  await confirm(page);
  await toast(page, '1 sent, 1 failed.');
  assert.deepEqual(api.calls, [{ call: 'send-reminders', body: { confirm: true } }]);

  data.audience.included = [];
  await page.click('#pr-send-all-btn');
  await waitConfirm(page);
  assert.equal(await text(page, '#confirm-modal-title'), 'Nobody to remind');
  assert.equal(await page.locator('#confirm-modal-action-btn').isVisible(), false);
  await close();
});

test('Monthly dates: move, skip, undo, add, edit, switch and delete', async () => {
  const data = fixtures();
  const { page, api, close } = await open('#billing/reminders', { data });
  const first = page.locator('#pr-sched-list .schedule-row').first();
  await first.locator('[data-act="move"]').click();
  await waitConfirm(page);
  await focusIn(page, '#pr-move-date');
  assert.match(await confirmBody(page), /Only this time\. After that it goes back to the 1st of every month, 10:00 am\./);
  for (const [value, error] of [['', 'Pick a date.'], ['2027-01-02', 'That time has already passed.'], ['2027-03-01', 'Pick a day before the next one, 1 Mar.']]) {
    await page.fill('#pr-move-date', value);
    await confirm(page);
    await page.waitForFunction((t) => document.getElementById('confirm-modal-error').textContent === t, error);
  }
  await page.fill('#pr-move-date', '2027-02-03');
  assert.equal(await text(page, '#pr-move-live'), '3 Feb this time, then 1 Mar.');
  Object.assign(data.schedules[0], { moved_from: '2027-02-01', moved_to: '2027-02-03', next_run_at: '2027-02-03T04:30:00.000Z' });
  await confirm(page);
  await waitClosed(page, 'confirm-modal');
  assert.deepEqual(api.calls.at(-1), { call: `POST /schedules/${billingId(101)}/move`, body: { date: '2027-02-03' } });
  await first.locator('text=(moved from 1 Feb)').waitFor();

  Object.assign(data.schedules[0], { moved_from: null, moved_to: null, next_run_at: '2027-02-01T04:30:00.000Z' });
  await first.locator('[data-act="undo"]').click();
  await toast(page, 'Undone.');
  assert.equal(api.calls.at(-1).call, `DELETE /schedules/${billingId(101)}/move`);
  await first.locator('[data-act="undo"]').waitFor({ state: 'detached' });

  await menu(page, first, 'skip');
  assert.equal(await text(page, '#confirm-modal-title'), 'Skip the reminder on 1 Feb?');
  assert.match(await confirmBody(page), /The next one goes on 1 Mar\./);
  Object.assign(data.schedules[0], { moved_from: '2027-02-01', moved_to: null, next_run_at: '2027-03-01T04:30:00.000Z' });
  await confirm(page);
  await first.locator('text=Skipping 1 Feb. Next: 1 Mar').waitFor();
  assert.deepEqual(api.calls.at(-1).body, { date: null });

  await page.click('#pr-sched-add-btn');
  await focusIn(page, '#pr-sched-day');
  assert.equal(await page.locator('#pr-sched-second').isVisible(), true);
  await page.click('#pr-sched-save-btn');
  assert.equal(await text(page, '#pr-sched-day-error'), 'There is already a reminder on the 1st.');
  await page.selectOption('#pr-sched-day', '31');
  assert.equal(await text(page, '#pr-sched-day-hint'), 'Shorter months use the last day.');
  await page.selectOption('#pr-sched-day', '2');
  assert.equal(await text(page, '#pr-sched-first'), 'First one: 2 Feb.');
  await page.click('#pr-sched-save-btn');
  await waitClosed(page, 'pr-sched-drawer');
  assert.deepEqual(api.calls.at(-1), { call: 'POST /schedules', body: { day_of_month: 2, send_hour: 10 } });
  await focusIn(page, '#pr-sched-add-btn');

  const second = page.locator('#pr-sched-list .schedule-row').nth(1);
  await second.locator('[data-sched-toggle]').click();
  await page.waitForTimeout(100);
  assert.deepEqual(api.calls.at(-1), { call: `PATCH /schedules/${billingId(102)}`, body: { enabled: true } });
  await menu(page, second, 'edit');
  await page.waitForSelector('#pr-sched-drawer.open');
  await page.selectOption('#pr-sched-hour', '9');
  await page.click('#pr-sched-save-btn');
  await waitClosed(page, 'pr-sched-drawer');
  assert.deepEqual(api.calls.at(-1), { call: `PATCH /schedules/${billingId(102)}`, body: { day_of_month: 15, send_hour: 9 } });
  await menu(page, second, 'delete');
  assert.match(await confirmBody(page), /No reminder will go on the 15th any more\./);
  await confirm(page);
  await toast(page, 'Date deleted.');
  await close();
});

test('the 15-second refresh reads only the message log, only while Reminders is open', async () => {
  const { page, close } = await open('#billing');
  await row(page, 'Kovai Bricks').waitFor();
  assert.equal(await page.evaluate(() => billing.logTimer), null);
  await page.click('#tab-billing-reminders');
  assert.notEqual(await page.evaluate(() => billing.logTimer), null);
  await page.locator('#pr-table-body tr').first().waitFor();
  await page.locator('#pr-next-text', { hasText: 'will get it' }).waitFor();
  const asked = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) asked.push(new URL(r.url()).pathname); });
  await page.evaluate(() => loadPaymentReminders({ quiet: true }));
  assert.deepEqual(asked, ['/api/admin/payment-notifications']);
  await page.click('.nav-item[data-view="api-guide"]');
  assert.equal(await page.evaluate(() => billing.logTimer), null);
  await close();
});

/* ---------- Follow-ups ---------- */

test('Follow-ups: steps, live example, checks beside the field, focus on the first wrong one', async () => {
  const { page, api, close } = await open('#billing/followups');
  await page.waitForSelector('#billing-settings-form:not([hidden])');
  assert.equal(await page.isDisabled('#bs-save-btn'), true);
  assert.equal(await text(page, '#bs-example'), 'Marked unpaid on 2 Jan: warning on 5 Jan, service off on 7 Jan.');
  assert.equal(await page.locator('[data-step-remove]').count(), 0, 'the last step cannot be removed');
  for (let i = 0; i < 3; i++) await page.click('#bs-step-add');
  assert.equal(await page.locator('#bs-step-add').isVisible(), false);
  assert.equal(await text(page, '#bs-step-limit'), 'Up to 4 steps');
  await focusIn(page, '#bs-step-3');
  await page.click('[data-step-remove="1"]');
  await focusIn(page, '#bs-step-1');
  await page.fill('#bs-step-1', '3');
  await page.fill('#bs-step-2', '0');
  await page.click('#bs-save-btn');
  assert.equal(await text(page, '#bs-step-1-error'), 'Two steps are on the same day.');
  assert.equal(await text(page, '#bs-step-2-error'), 'Enter a whole number from 1 to 60.');
  await focusIn(page, '#bs-step-1');
  assert.match(await text(page, '#bs-error'), /same day.*whole number/);
  await page.click('#bs-reset-btn');
  assert.equal(await page.locator('[data-step]').count(), 1);
  assert.equal(await page.isDisabled('#bs-save-btn'), true);

  await page.fill('#bs-suspend-days', '3');
  await page.click('#bs-save-btn');
  assert.equal(await text(page, '#bs-suspend-days-error'), 'Switch-off must come after the last step.');
  await page.fill('#bs-suspend-days', '5');
  await page.selectOption('[data-step-kind]', 'reminder');
  await page.click('#bs-save-btn');
  assert.equal(await text(page, '#bs-suspend-days-error'), 'Add a warning before switch-off, so the client is told.');
  await page.selectOption('[data-step-kind]', 'warning');
  await page.click('#bs-suspend-on');
  await page.click('#bs-save-btn');
  assert.match(await text(page, '#bs-step-0-error'), /Turn switch-off on, or change it to a reminder\./);
  assert.deepEqual(api.calls, []);
  await close();
});

test('Follow-ups: saving asks only when a client is affected now', async () => {
  const data = fixtures();
  const { page, api, close } = await open('#billing/followups', { data });
  await page.waitForSelector('#billing-settings-form:not([hidden])');
  await page.click('#bs-joining');
  await page.click('#bs-save-btn');
  await toast(page, 'Saved.');
  assert.deepEqual(writes(api), ['PUT /settings?check=1', 'PUT /settings']);
  assert.deepEqual(api.calls.at(-1).body, { ...fixtures().settings, joining_day_reminder: false });
  await page.waitForFunction(() => document.getElementById('bs-save-btn').disabled);

  data.changes = [
    { id: billingId(1), name: 'Kovai <b>Bricks</b>', what: 'service_off', was: '2027-01-06', now: '2027-01-04' },
    { id: billingId(2), name: 'Auratel', what: 'warning', was: '2027-01-05', now: '2027-01-02' },
    { id: billingId(3), name: 'TNPSC', what: 'service_off', was: '2027-01-06', now: null },
  ];
  await page.fill('#bs-suspend-days', '4');
  await page.click('#bs-save-btn');
  await waitConfirm(page);
  assert.deepEqual(await page.locator('#confirm-modal-body li').allInnerTexts(),
    ['Kovai <b>Bricks</b>: service off on 4 Jan, was 6 Jan', 'Auratel: warning today, was 5 Jan', 'TNPSC: no service off, was 6 Jan']);
  assert.match(await page.locator('#confirm-modal-action-btn').getAttribute('class'), /btn-danger/);
  await page.click('#confirm-modal .btn-secondary[data-close-confirm]');
  assert.equal(writes(api).filter((c) => c === 'PUT /settings').length, 1, 'Cancel saves nothing');
  await close();
});

test('Follow-ups: leaving with changes asks, for tabs, the menu and browser Back', async () => {
  const { page, close } = await open('#billing');
  await row(page, 'Kovai Bricks').waitFor();
  await page.click('.nav-item[data-view="api-guide"]');
  await page.click('.nav-item[data-view="billing"]');
  await page.click('#tab-billing-followups');
  await page.waitForSelector('#billing-settings-form:not([hidden])');
  await page.fill('#bs-online-days', '9');
  const stay = async () => {
    await waitConfirm(page);
    assert.equal(await text(page, '#confirm-modal-title'), 'Leave without saving?');
    await page.click('#confirm-modal .btn-secondary[data-close-confirm]');
    await waitClosed(page, 'confirm-modal');
    assert.equal(await page.inputValue('#bs-online-days'), '9');
    assert.equal(new URL(page.url()).hash, '#billing/followups');
  };
  await page.click('#tab-billing-coupons');
  await stay();
  await page.click('.nav-item[data-view="clients"]');
  await stay();
  await page.goBack();
  await stay();
  await page.click('#tab-billing-coupons');
  await waitConfirm(page);
  await confirm(page);
  await page.waitForSelector('#panel-billing-coupons:not([hidden])');
  await page.click('#tab-billing-followups');
  await page.waitForSelector('#billing-settings-form:not([hidden])');
  assert.equal(await page.inputValue('#bs-online-days'), '3');
  await close();
});

/* ---------- Coupons ---------- */

test('Coupons: the list, tiles, switch off, ended coupon, who used it', async () => {
  const { page, api, close } = await open('#billing/coupons');
  const coupon = (code) => page.locator('#coupons-table-body tr', { hasText: code });
  await coupon('WASIMR10').waitFor();
  const flat = async (code) => (await coupon(code).innerText()).replace(/\s+/g, ' ');
  assert.match(await flat('WASIMR10'), /Pay Rs 1 .*No end date 4 Rs 4 Live No limit/);
  assert.match(await flat('SIRAH1YEAR'), /21 Dec 2026 to 31 Dec 2026 1 Rs 1 Ended/);
  assert.match(await flat('PONGAL27'), /New year <i>offer<\/i> 20% off and Instagram for 30 days Growth 10 Jan to 31 Jan 0 of 50 Rs 0 Starts later/);
  await page.click('[data-coupon-tile="ended"]');
  assert.equal(await text(page, '#coupon-count'), '1 coupon');
  await page.click('[data-coupon-tile="all"]');

  await coupon('WASIMR10').locator('[data-coupon-toggle]').click();
  await waitConfirm(page);
  assert.equal(await text(page, '#confirm-modal-title'), 'Switch off WASIMR10?');
  assert.equal(await coupon('WASIMR10').locator('[data-coupon-toggle]').isChecked(), true, 'still on until confirmed');
  await confirm(page);
  await toast(page, 'WASIMR10 is off.');
  assert.deepEqual(api.calls.at(-1), { call: `PATCH /coupons/${billingId(301)}`, body: { enabled: false } });

  // Delete only for a code nobody used.
  await coupon('WASIMR10').locator('[data-row-menu-trigger]').click();
  assert.deepEqual(await page.locator('.row-actions-popover.open button').allInnerTexts(), ['Edit', 'Who used it', 'Copy code']);
  await page.keyboard.press('Escape');
  await menu(page, coupon('PONGAL27'), 'delete');
  assert.match(await confirmBody(page), /It was never used\. This cannot be undone\./);
  await confirm(page);
  await toast(page, 'PONGAL27 deleted.');

  await coupon('WASIMR10').locator('[data-act="uses"]').first().click();
  await page.waitForSelector('#coupon-usage-body [data-act="open"]');
  assert.match((await text(page, '#coupon-usage-body')).replace(/\s+/g, ' '), /Kovai Bricks Growth Rs 1 30 Dec 2026 Instagram until 29 Jan TNPSC Mentors Growth Rs 1 1 Nov 2026 Ended/);
  await close();

  const data = fixtures();
  Object.assign(data.coupons[1], { enabled: false, status: 'off' });
  const ended = await open('#billing/coupons', { data });
  await ended.page.locator('tr:has-text("SIRAH1YEAR") [data-coupon-toggle]').click();
  await toast(ended.page, 'This coupon ended on 31 Dec 2026. Change the end date first.');
  assert.deepEqual(ended.api.calls, []);
  await ended.close();
});

test('New coupon: checks, server prices, no-limit question, server error beside its field', async () => {
  const { page, api, close } = await open('#billing/coupons');
  await page.locator('#coupons-table-body tr').first().waitFor();
  await page.click('#coupon-new-btn');
  await focusIn(page, '#coupon-code');
  await page.click('#coupon-save-btn');
  assert.equal(await text(page, '#coupon-code-error'), 'Enter a code with 3 to 20 letters and numbers.');
  assert.equal(await text(page, '#coupon-value-error'), 'Enter an amount above 0.');
  assert.equal(await text(page, '#coupon-plans-error'), 'Tick at least one plan.');
  await focusIn(page, '#coupon-code');

  await page.fill('#coupon-code', 'wasimr10');
  await page.fill('#coupon-value', '1000');
  await page.click('#coupon-plans-all');
  assert.equal(await page.isChecked('#coupon-plans input[value="Zeedra"]'), false, 'partner plans are left out of Select all');
  await page.waitForSelector('.bill-prices');
  const prices = (await text(page, '#coupon-preview')).replace(/\s+/g, ' ');
  assert.match(prices, /Growth: was Rs 2,999 now Rs 1,999/);
  assert.match(prices, /Growth \+ Instagram: was Rs 3,943 now Rs 2,943 with GST/);
  await page.selectOption('#coupon-extra', 'instagram');
  await page.fill('#coupon-end', '2026-12-01');
  await page.fill('#coupon-max', '0');
  await page.click('#coupon-save-btn');
  assert.equal(await text(page, '#coupon-code-error'), 'WASIMR10 already exists.');
  assert.match(await text(page, '#coupon-extra-days-error'), /already includes Instagram/);
  assert.equal(await text(page, '#coupon-end-error'), 'The last day must be on or after the first day.');
  assert.match(await text(page, '#coupon-max-error'), /above 0/);

  await page.fill('#coupon-code', 'diwali50');
  await page.selectOption('#coupon-extra', '');
  await page.fill('#coupon-end', '');
  await page.fill('#coupon-max', '');
  api.fail['POST /coupons'] = { status: 400, body: { error: 'DIWALI50 already exists.', field: 'code' } };
  await page.click('#coupon-save-btn');
  await waitConfirm(page);
  assert.match(await confirmBody(page), /It has no end date and no limit\./);
  await confirm(page);
  await waitClosed(page, 'confirm-modal');
  await focusIn(page, '#coupon-code');
  assert.equal(await text(page, '#coupon-code-error'), 'DIWALI50 already exists.');
  delete api.fail['POST /coupons'];
  await page.fill('#coupon-max', '50');
  await page.click('#coupon-save-btn');
  await toast(page, 'DIWALI50 created.');
  await waitClosed(page, 'coupon-drawer');
  await focusIn(page, '#coupon-new-btn');
  assert.deepEqual(api.calls.filter((c) => c.call === 'POST /coupons').at(-1).body, {
    code: 'DIWALI50', note: null, offer_type: 'amount_off', offer_value: 1000, plans: ['Starter', 'Growth', 'Growth + Instagram', 'Instagram'],
    extra_instagram_days: null, starts_on: '2027-01-02', ends_on: null, once_per_client: true, max_uses: 50, enabled: true,
  });
  await close();
});

test('New coupon: Save stays off while the price cannot be worked out; closing with changes asks', async () => {
  const { page, api, close } = await open('#billing/coupons');
  await page.locator('#coupons-table-body tr').first().waitFor();
  await page.click('#coupon-new-btn');
  await page.waitForSelector('#coupon-drawer.open');
  await page.keyboard.press('Escape');
  await waitClosed(page, 'coupon-drawer'); // nothing typed, nothing asked
  await page.click('#coupon-new-btn');
  api.fail['POST /coupons/preview'] = { status: 500, body: { error: 'x' } };
  await page.fill('#coupon-value', '10');
  await page.check('#coupon-plans input[value="Growth"]');
  await page.waitForSelector('#coupon-preview-retry');
  assert.equal(await text(page, '#coupon-preview'), 'Could not work out the price. Try again');
  assert.equal(await page.isDisabled('#coupon-save-btn'), true);
  delete api.fail['POST /coupons/preview'];
  await page.click('#coupon-preview-retry');
  await page.waitForSelector('.bill-prices');
  assert.equal(await page.isDisabled('#coupon-save-btn'), false);
  await page.keyboard.press('Escape');
  await waitConfirm(page);
  await page.click('#confirm-modal .btn-secondary[data-close-confirm]');
  assert.equal(await page.locator('#coupon-drawer.open').count(), 1);
  await page.click('#coupon-drawer .modal-footer [data-close-billing]');
  await waitConfirm(page);
  await confirm(page);
  await waitClosed(page, 'coupon-drawer');
  await focusIn(page, '#coupon-new-btn');
  await close();
});

test('Edit a used coupon: code, offer and plans are fixed; only the rest is sent', async () => {
  const { page, api, close } = await open('#billing/coupons');
  await page.click('tr:has-text("WASIMR10") [data-key="edit"]');
  await page.waitForSelector('#coupon-drawer.open');
  assert.equal(await text(page, '#coupon-locked'), 'Used 4 times, so the code, offer and plans are fixed. Make a new coupon for a different offer.');
  for (const sel of ['#coupon-code', '#coupon-value', '#coupon-extra', '#coupon-plans input >> nth=0']) assert.equal(await page.isDisabled(sel), true, sel);
  await focusIn(page, '#coupon-note');
  await page.fill('#coupon-max', '3');
  await page.click('#coupon-save-btn');
  assert.equal(await text(page, '#coupon-max-error'), 'It was already used 4 times. Enter 4 or more.');
  await page.fill('#coupon-max', '10');
  await page.click('#coupon-save-btn');
  await toast(page, 'WASIMR10 saved.');
  assert.deepEqual(api.calls.filter((c) => c.call.startsWith('PATCH')).at(-1).body,
    { note: 'For friends', starts_on: '2026-10-01', ends_on: null, once_per_client: false, max_uses: 10, enabled: true });
  await close();
});

/* ---------- The same screens on the real API ---------- */

test('real server: coupon, reminder date, follow-ups, unpaid, more days, recorded payment', async () => {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');
  const call = (p, method, body, token) => fetch(`${BASE}${p}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body),
  }).then((r) => r.json());
  const login = await call('/api/admin/auth/login', 'POST', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  const stamp = String(Date.now()).slice(-9);
  const name = `__test_suite__billing ${stamp}`;
  const code = `T${stamp}`;
  const client = await call('/api/clients', 'POST', { name, email: `test-suite-billing-${stamp}@wasi.local` }, login.token);
  await pool.query("update clients set status = 'active', contact_phone = '910000000001', created_at = now() - interval '90 days' where id = $1", [client.id]);
  const saved = await call('/api/admin/billing/settings', 'GET', null, login.token);
  // A day no schedule uses yet.
  const used = (await call('/api/admin/billing/schedules', 'GET', null, login.token)).map((s) => s.day_of_month);
  const day = [20, 21, 22, 23, 24].find((d) => !used.includes(d));
  const dbRow = async () => (await pool.query(`select payment_status, status, payment_hold_until::text, paid_confirmed_on::text from clients where id = $1`, [client.id])).rows[0];
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([t, a]) => { localStorage.setItem('admin_token', t); localStorage.setItem('admin_profile', a); }, [login.token, JSON.stringify(login.admin)]);
  try {
    // Coupon: create, then the server refuses the same code beside its field.
    await page.goto(`${BASE}/admin/#billing/coupons`);
    for (const again of [false, true]) {
      await page.click('#coupon-new-btn');
      await page.waitForSelector('#coupon-drawer.open');
      await page.fill('#coupon-code', code);
      await page.fill('#coupon-value', '500');
      await page.check('#coupon-plans input[value="Growth"]');
      await page.fill('#coupon-max', '5');
      await page.waitForSelector('.bill-prices');
      assert.match((await text(page, '#coupon-preview')).replace(/\s+/g, ' '), /Growth: was Rs 2,999 now Rs 2,499/);
      if (again) await page.evaluate(() => { billing.coupons = []; }); // as if someone else just made it
      await page.click('#coupon-save-btn');
      if (!again) { await toast(page, `${code} created.`); await waitClosed(page, 'coupon-drawer'); }
    }
    await page.waitForFunction((c) => document.getElementById('coupon-code-error').textContent.includes(c), code);
    await page.reload();
    const couponRow = page.locator('#coupons-table-body tr', { hasText: code });
    await couponRow.waitFor();
    assert.match((await couponRow.innerText()).replace(/\s+/g, ' '), /Rs 500 off .*0 of 5 Rs 0 Live/);

    // Reminder date: add, move to the next day, undo, skip.
    await page.click('#tab-billing-reminders');
    await page.click('#pr-sched-add-btn');
    await page.selectOption('#pr-sched-day', String(day));
    await page.click('#pr-sched-save-btn');
    await waitClosed(page, 'pr-sched-drawer');
    const sched = page.locator('#pr-sched-list .schedule-row', { hasText: `${day}` }).filter({ hasText: 'of every month' }).last();
    await sched.locator('[data-act="move"]').click();
    await waitConfirm(page);
    const from = await page.inputValue('#pr-move-date');
    const to = await page.evaluate((d) => addDays(d, 1), from);
    await page.fill('#pr-move-date', to);
    await confirm(page);
    await waitClosed(page, 'confirm-modal');
    await sched.locator('text=/moved from/').waitFor();
    const moved = (await pool.query('select moved_from::text, moved_to::text from payment_reminder_schedules where day_of_month = $1', [day])).rows[0];
    assert.deepEqual(moved, { moved_from: from, moved_to: to });
    await sched.locator('[data-act="undo"]').click();
    await sched.locator('text=/moved from/').waitFor({ state: 'detached' });
    await page.click('#pr-preview-btn');
    await page.waitForSelector('#pr-preview-body li');
    assert.match(await text(page, '#pr-preview-body'), new RegExp(name));
    await page.keyboard.press('Escape');
    await waitClosed(page, 'pr-preview-drawer');

    // Follow-ups: one step more, switch-off a day later.
    await page.click('#tab-billing-followups');
    await page.waitForSelector('#billing-settings-form:not([hidden])');
    const off = String(Number(await page.inputValue('#bs-suspend-days')) + 1);
    await page.fill('#bs-suspend-days', off);
    await page.click('#bs-save-btn');
    await page.waitForFunction(() => document.getElementById('confirm-modal').classList.contains('open') || [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Saved.')));
    if (await page.locator('#confirm-modal.open').count()) await confirm(page);
    await page.waitForFunction(() => document.getElementById('bs-save-btn').disabled && !document.querySelector('#confirm-modal.open'));
    assert.equal(String((await call('/api/admin/billing/settings', 'GET', null, login.token)).suspend_after_days), off);

    // This month: unpaid, more days, then the money arrives.
    await page.click('#tab-billing-month');
    await page.fill('#bm-search', name);
    await row(page, name).locator('[data-bm-unpaid]').click();
    await waitConfirm(page);
    assert.match(await confirmBody(page), /service is switched off, with a WhatsApp notice/);
    await confirm(page);
    await waitClosed(page, 'confirm-modal');
    await row(page, name).locator('text=/Unpaid\\s*since|since/').first().waitFor();
    assert.equal((await dbRow()).payment_status, 'unpaid');
    assert.match(await row(page, name).innerText(), /Warning, /);
    await menu(page, row(page, name), 'hold');
    await page.click('[data-extra-days="7"]');
    const until = await page.inputValue('#bm-extra-until');
    await confirm(page);
    await waitClosed(page, 'confirm-modal');
    await row(page, name).locator('text=Extra time').first().waitFor();
    assert.equal((await dbRow()).payment_hold_until, until);

    await menu(page, row(page, name), 'record');
    await page.waitForSelector('#offline-drawer.open');
    await page.selectOption('#offline-plan', 'Growth');
    await page.selectOption('#offline-method', 'cash');
    await page.click('#offline-save-btn');
    await toast(page, `Payment saved. ${name} is marked paid.`);
    await waitClosed(page, 'offline-drawer');
    await row(page, name).locator('.badge', { hasText: 'Paid' }).waitFor();
    assert.equal((await dbRow()).payment_status, 'paid');

    // The same facts on Client Detail.
    await page.goto(`${BASE}/admin/#client-detail/${client.id}`);
    await page.locator('#client-detail-content [role="tab"]', { hasText: 'Billing' }).click();
    await page.locator('#client-detail-content', { hasText: 'Rs 2,999' }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await call('/api/admin/billing/settings', 'PUT', saved, login.token);
    await pool.query('delete from coupons where code = $1', [code]);
    await pool.query('delete from payment_reminder_schedules where day_of_month = $1', [day]);
    await pool.query('delete from offline_payments where client_id = $1', [client.id]);
    await pool.query('delete from clients where id = $1', [client.id]);
    await pool.query('delete from audit_log where target like $1 or target like $2', [`%${client.id}%`, `%${code}%`]);
  }
});

/* ---------- Subscriptions, phone, accessibility ---------- */

test('Subscriptions keeps its content with the new labels', async () => {
  const { page, close } = await open('#billing/subscriptions');
  await page.locator('#billing-table-body', { hasText: 'pay_123' }).waitFor();
  const stats = await text(page, '#billing-stats');
  assert.match(stats, /Rs 1,23,456\s+Expected each month/);
  assert.match(stats, /Not paid or failed/);
  await close();
});

const DIALOGS = {
  month: [
    async (p) => { await p.click('[data-bm-unpaid] >> nth=0'); await waitConfirm(p); },
    async (p) => { await menu(p, row(p, 'Know Mind'), 'hold'); await waitConfirm(p); },
    async (p) => { await menu(p, row(p, 'Kovai Bricks'), 'record'); await p.waitForSelector('#offline-earlier li'); },
  ],
  reminders: [
    async (p) => { await p.locator('#pr-next-text', { hasText: 'will get it' }).waitFor(); await p.click('#pr-send-all-btn'); await waitConfirm(p); },
    async (p) => { await p.click('#pr-preview-btn'); await p.waitForSelector('#pr-preview-body li'); },
    async (p) => { await p.click('#pr-sched-add-btn'); },
    async (p) => { await p.click('[data-act="move"]'); await waitConfirm(p); },
  ],
  coupons: [
    async (p) => { await p.locator('#coupons-table-body tr').first().waitFor(); await p.click('#coupon-new-btn'); await p.waitForSelector('#coupon-drawer.open'); await p.click('#coupon-save-btn'); },
    async (p) => { await p.click('[data-act="uses"] >> nth=0'); await p.waitForSelector('#coupon-usage-body [data-act="open"]'); },
  ],
};
for (const theme of ['light', 'dark']) {
  test(`axe finds nothing on any tab or dialog, and a 375px phone never scrolls sideways (${theme})`, async () => {
    const { page, close } = await open('#billing', { theme, width: 375, height: 812 });
    const check = async (what) => {
      await page.waitForTimeout(300); // colours and drawers have finished moving
      if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
      const found = await page.evaluate(async (tags) => (await window.axe.run(document, { runOnly: { type: 'tag', values: tags } }))
        .violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`), TAGS);
      assert.deepEqual(found, [], what);
      const wide = await page.evaluate(() => [document.documentElement, document.querySelector('.admin-view.active'), document.querySelector('.modal-overlay.open .drawer-content')]
        .filter((el) => el && el.scrollWidth > el.clientWidth + 1).map((el) => el.className || el.tagName));
      assert.deepEqual(wide, [], `${what}: sideways scroll`);
    };
    for (const tab of Object.keys(TABS)) {
      await page.click(`#tab-billing-${tab}`);
      await page.waitForTimeout(150);
      await check(tab);
      for (const [i, openIt] of (DIALOGS[tab] || []).entries()) {
        await openIt(page);
        await check(`${tab} dialog ${i + 1}`);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.modal-overlay.open'));
      }
    }
    const small = await page.evaluate(() => { document.getElementById('tab-billing-month').click(); return new Promise((r) => setTimeout(() => r(
      [...document.querySelectorAll('#bm-table-body .btn-sm, #bm-table-body [data-row-menu-trigger]')].filter((b) => b.getBoundingClientRect().height < 44).length), 400)); });
    assert.equal(small, 0, 'buttons on the phone cards are at least 44px high');
    await close();
  });
}
