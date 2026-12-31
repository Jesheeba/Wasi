// Campaign scheduling in the real wizard and list
// (build-docs/features/campaign-scheduling.md, AC3-AC5). The browser runs in
// New York time on purpose: every time shown and sent must be India time.
const PORT = 4037;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startHarness } = require('./support/automationHarness');

const AXE = fs.readFileSync(require.resolve('axe-core'), 'utf8');
const SHOTS = process.env.SHOTS_DIR; // set to keep screenshots
const TEMPLATE = 'sched_ui';
const errors = [];
let h, browser, page, server, baseUrl;

const shot = (name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const row = (title) => h.one('select * from broadcasts where title = $1', [title]);
const istDay = (days) => new Date(Date.now() + days * 86400000 + 330 * 60000).toISOString().slice(0, 10);
const setTime = (id, value) => page.fill(`#${id}`, value);
const tr = (title) => page.locator('#broadcasts-table-body tr', { hasText: title });
const confirmYes = async () => { await page.waitForSelector('#modal-confirm.open'); await page.click('#modal-confirm-action-btn'); };
const until = async (fn) => { for (let i = 0; i < 50; i += 1) { if (await fn()) return; await page.waitForTimeout(100); } assert.fail('timed out waiting'); };
async function axe(selector) {
  await page.waitForTimeout(350); // let the open animation finish, or contrast is measured mid-fade
  await page.evaluate(AXE);
  const found = await page.evaluate((s) => window.axe.run(s, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }), selector);
  assert.deepEqual(found.violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.html).join(' | ')}`), []);
}

before(async () => {
  h = await startHarness('campschedui');
  server = require('../src/app').createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://localhost:${PORT}`;
  await h.pool.query("insert into message_templates (client_id, name, language, category, status, body) values ($1, $2, 'en', 'Utility', 'approved', 'Your batch starts Monday.')", [h.clientId, TEMPLATE]);
  for (const name of ['Asha', 'Bala']) await h.pool.query('insert into contacts (client_id, name, phone) values ($1, $2, $3)', [h.clientId, name, h.newPhone()]);
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/New_York' });
  page = await ctx.newPage();
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', baseUrl) });
    await route.fulfill({ response });
  });
  await page.addInitScript((token) => { localStorage.setItem('client_token', token); localStorage.setItem('actor_type', 'owner'); }, h.token);
  await page.goto(`${baseUrl}/app#campaigns`);
  await page.waitForFunction(() => !document.documentElement.classList.contains('booting') && document.getElementById('view-campaigns').offsetParent !== null, null, { timeout: 20000 });
});
after(async () => {
  await browser?.close();
  if (server) { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
  await h?.stop();
});

async function toStep4(title) {
  await page.click('#open-create-broadcast-modal');
  await page.waitForSelector('#modal-create-campaign.open');
  await page.fill('#new-campaign-name', title);
  await page.evaluate((name) => {
    const el = document.getElementById('new-campaign-template');
    el.value = name; el.dispatchEvent(new Event('change', { bubbles: true }));
  }, TEMPLATE);
  for (let i = 0; i < 3; i += 1) await page.click('#campaign-wizard-next');
  await page.waitForSelector('#campaign-when-now', { state: 'visible' });
}
async function launch() {
  await page.click('#campaign-wizard-next');
  await page.waitForFunction(() => /Sending to/.test(document.getElementById('campaign-recipients-summary').textContent));
}

test('AC1: Send now is the default and launches as before', async () => {
  await toStep4('Now one');
  assert.equal(await page.isChecked('#campaign-when-now'), true);
  assert.equal(await page.isVisible('#new-campaign-time'), false);
  await launch();
  assert.equal(await page.textContent('#campaign-launch-btn'), 'Launch Campaign');
  assert.match(await page.textContent('#campaign-review'), /Immediately after launch/);
  await page.click('#campaign-launch-btn');
  await until(() => row('Now one'));
  const b = await row('Now one');
  assert.deepEqual([b.status, b.scheduled_at], ['Sending', null]);
});

test('AC3: the India time chosen is what Review, the list and the detail show, and what is stored', async () => {
  await toStep4('Later one');
  await page.check('#campaign-when-later');
  assert.match(await page.inputValue('#new-campaign-time'), /T10:00$/, 'suggests the next 10 am');
  await setTime('new-campaign-time', '2020-01-01T10:00');
  await page.click('#campaign-wizard-next');
  assert.equal(await page.isVisible('#new-campaign-time'), true, 'a past time stays on this step');
  await setTime('new-campaign-time', `${istDay(3)}T22:15`);
  assert.match(await page.textContent('#new-campaign-time-night'), /between 9 pm and 9 am/);
  await shot('step4');
  await axe('#modal-create-campaign');
  await setTime('new-campaign-time', `${istDay(3)}T11:30`);
  assert.equal(await page.textContent('#new-campaign-time-night'), '');
  await launch();
  assert.match(await page.textContent('#campaign-review'), /11:30 am India time/);
  assert.equal(await page.textContent('#campaign-launch-btn'), 'Schedule campaign');
  await shot('review');
  await page.click('#campaign-launch-btn');
  await until(() => row('Later one'));
  const b = await row('Later one');
  assert.equal(b.status, 'Scheduled');
  assert.equal(b.scheduled_at.toISOString(), new Date(`${istDay(3)}T11:30:00+05:30`).toISOString());
  await tr('Later one').waitFor();
  assert.match(await tr('Later one').textContent(), /11:30 am India time/);
  assert.equal((await tr('Later one').locator('[data-label="Date"]').textContent()).trim(), istDay(3), 'the India day, not a day early');
  await page.waitForTimeout(400);
  await shot('list');
  await tr('Later one').locator('.broadcast-view-btn').click();
  await page.waitForFunction(() => /11:30 am India time/.test(document.getElementById('broadcast-detail-meta').textContent));
  await page.click('[data-close-modal="modal-broadcast-detail"]');
});

test('AC4: Change time shows the saved India time, refuses a bad one in the dialog, and saves', async () => {
  await tr('Later one').locator('.broadcast-time-btn').click();
  await page.waitForSelector('#modal-campaign-time.open');
  assert.equal(await page.inputValue('#campaign-time-input'), `${istDay(3)}T11:30`);
  await setTime('campaign-time-input', '2020-01-01T10:00');
  await page.click('#campaign-time-form button[type="submit"]');
  assert.match(await page.textContent('#campaign-time-error'), /5 minutes/);
  await shot('change-time');
  await axe('#modal-campaign-time');
  await setTime('campaign-time-input', `${istDay(4)}T09:45`);
  await page.click('#campaign-time-form button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('modal-campaign-time').classList.contains('open'));
  assert.equal((await row('Later one')).scheduled_at.toISOString(), new Date(`${istDay(4)}T09:45:00+05:30`).toISOString());
  assert.match(await tr('Later one').textContent(), /9:45 am India time/);
});

test('AC5: Cancel asks first, then the campaign shows Cancelled with no actions but View', async () => {
  await tr('Later one').locator('.broadcast-cancel-btn').click();
  await page.waitForSelector('#modal-confirm.open');
  assert.equal((await row('Later one')).status, 'Scheduled', 'nothing happens before the answer');
  await confirmYes();
  await until(async () => (await row('Later one')).status === 'Cancelled');
  await until(async () => /Cancelled/.test(await tr('Later one').textContent()));
  assert.equal(await tr('Later one').locator('button').count(), 1);
});

test('AC4: Send now starts it; if it already started, the dialog says so and the list catches up', async () => {
  for (const title of ['Go', 'Raced']) {
    await h.api('/api/broadcasts', { method: 'POST', body: JSON.stringify({ title, templateName: TEMPLATE, scheduledAt: new Date(Date.now() + 3600000).toISOString() }) });
  }
  await page.reload();
  await tr('Go').waitFor();
  await tr('Go').locator('.broadcast-send-now-btn').click();
  await confirmYes();
  await until(async () => (await row('Go')).status === 'Sending');
  await h.pool.query("update broadcasts set status = 'Completed' where title = 'Raced'");
  await tr('Raced').locator('.broadcast-send-now-btn').click();
  await confirmYes();
  await page.waitForFunction(() => /already started/.test(document.body.innerText));
  await until(async () => /Completed/.test(await tr('Raced').textContent()));
});

test('Missed shows why; the page passes axe and fits a phone in dark mode', async () => {
  await h.pool.query("update broadcasts set status = 'Missed', status_reason = 'It could not start within 2 hours of its time, so it was not sent. Choose a new time.', scheduled_at = now() - interval '3 hours' where title = 'Raced'");
  await h.api('/api/broadcasts', { method: 'POST', body: JSON.stringify({ title: 'Phone view', templateName: TEMPLATE, scheduledAt: new Date(Date.now() + 86400000).toISOString() }) });
  await page.evaluate(() => localStorage.setItem('wasi-theme', 'dark'));
  await page.reload();
  await tr('Raced').waitFor();
  assert.match(await tr('Raced').textContent(), /within 2 hours/);
  await axe('#view-campaigns');
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(300);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
  await tr('Phone view').scrollIntoViewIfNeeded();
  await shot('phone-dark');
  assert.deepEqual(errors, []);
});
