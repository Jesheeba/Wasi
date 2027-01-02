// Payment failure warning and campaign stop (build-docs/features/
// payment-failure-warning.md, AC1-AC7), on a throwaway database with the real
// signed status webhook. Nothing reaches Meta.
const PORT = 4041;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startHarness } = require('./support/automationHarness');

const AXE = fs.readFileSync(require.resolve('axe-core'), 'utf8');
const SHOTS = process.env.SHOTS_DIR;
const BASE = `http://localhost:${PORT}`;
const PAY = 131042;
const errors = [];
let h, browser, server, chatId, problem, adminToken;

before(async () => {
  h = await startHarness('payfail');
  problem = require('../src/services/paymentProblem');
  server = require('../src/app').createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  chatId = await newChat(h.clientId);
  const { rows: [admin] } = await h.pool.query("insert into admin_users (name, email, password_hash, role) values ('A', 'pay@admin.local', 'x', 'super_admin') returning *");
  adminToken = require('../src/utils/auth').signAdminToken(admin);
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (server) { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
  await h?.stop();
});
beforeEach(async () => {
  await h.pool.query('delete from broadcasts');
  await h.pool.query('delete from messages');
});

const newChat = async (clientId) => (await h.one("insert into chats (client_id, name, phone) values ($1, 'Asha', $2) returning id", [clientId, h.newPhone()])).id;
// One outbound template message, `hoursAgo` old.
async function message({ hoursAgo = 0, status = 'failed', code = status === 'failed' ? PAY : null, body = '[template: fee_reminder]', clientId = h.clientId, chat = chatId } = {}) {
  return h.one(
    `insert into messages (client_id, chat_id, direction, body, status, meta_error_code, sent_at, failed_at, meta_message_id)
     values ($1, $2, 'out', $3, $4, $5, now() - $6 * interval '1 hour', case when $4 = 'failed' then now() - $6 * interval '1 hour' end, $7) returning *`,
    [clientId, chat, body, status, code, hoursAgo, `wamid.${crypto.randomUUID()}`]
  );
}
const many = async (n, opts) => { for (let i = 0; i < n; i += 1) await message(opts); };
const check = () => problem.forClient(h.clientId);

async function statusWebhook(metaId, status = 'failed', code = PAY) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: h.waba, changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: `pn_${h.waba}` },
    statuses: [{ id: metaId, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '919000000000', ...(status === 'failed' ? { errors: [{ code, title: 'Business eligibility payment issue' }] } : {}) }],
  } }] }] });
  const res = await h.realFetch(`${BASE}/webhooks/meta`, { method: 'POST', body, headers: {
    'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex')}`,
  } });
  assert.equal(res.status, 200);
}
// A campaign that is sending: `sent` messages already with Meta, `waiting` people left.
async function campaign(sent, waiting = 2, title = 'Offer') {
  const b = await h.one("insert into broadcasts (client_id, title, template_name, status) values ($1, $2, 'fee_reminder', 'Sending') returning *", [h.clientId, title]);
  const messages = [];
  for (let i = 0; i < sent + waiting; i += 1) {
    const contact = await h.one("insert into contacts (client_id, name, phone) values ($1, 'C', $2) returning id", [h.clientId, h.newPhone()]);
    const m = i < sent ? await message({ status: 'sent' }) : null;
    if (m) messages.push(m);
    await h.pool.query('insert into broadcast_recipients (client_id, broadcast_id, contact_id, status, message_id) values ($1, $2, $3, $4, $5)', [h.clientId, b.id, contact.id, m ? 'sent' : 'pending', m?.id || null]);
  }
  return { b, messages };
}
const campaignRow = (id) => h.one('select status, status_reason from broadcasts where id = $1', [id]);

test('AC1 opens at the third failure in 48 hours, not before', async () => {
  await many(2, { hoursAgo: 5 });
  assert.equal(await check(), null);
  await message({ hoursAgo: 4 });
  const p = await check();
  assert.equal(p.failed, 3);
  assert.ok(p.since < p.lastAt);
});

test('AC1 stays open with 19 templates delivered since, closes at 20; replies do not count', async () => {
  await many(3, { hoursAgo: 5 });
  await many(40, { hoursAgo: 6, status: 'delivered' }); // before the last failure
  await many(25, { hoursAgo: 1, status: 'read', body: 'Thank you' }); // normal replies are free
  await many(19, { hoursAgo: 1, status: 'delivered' });
  assert.ok(await check());
  await message({ hoursAgo: 1, status: 'read' });
  assert.equal(await check(), null);
});

test('AC1 closes after 48 hours without a failure; "since" is the start of this episode', async () => {
  await many(5, { hoursAgo: 49 });
  assert.equal(await check(), null);
  await many(3, { hoursAgo: 300 }); // an older episode
  await many(3, { hoursAgo: 2 });
  const p = await check();
  assert.equal(p.failed, 3);
  const hours = (Date.now() - p.since) / 3600000;
  assert.ok(hours > 48 && hours < 50, `since ${hours} hours ago`);
});

test('AC7 other failure codes change nothing', async () => {
  await many(10, { code: 131049 });
  assert.equal(await check(), null);
  const { b, messages } = await campaign(4);
  for (const m of messages) await statusWebhook(m.meta_message_id, 'failed', 131049);
  assert.equal((await campaignRow(b.id)).status, 'Sending');
});

test('AC2, AC3 the account sees its own problem; another account never does; admin sees and alerts it', async () => {
  await many(4, { hoursAgo: 1 });
  const other = await (await h.realFetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'Other shop', email: `other-${h.stamp}@wasi.local`, password: 'test-suite-password-12345' }) })).json();
  await h.pool.query("insert into wabas (client_id, waba_id, status) values ($1, 'other_waba', 'connected')", [other.client.id]);
  const get = async (url, token) => (await h.realFetch(BASE + url, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal((await get('/api/onboarding/whatsapp/status', h.token)).waba.payment_problem.failed, 4);
  assert.equal((await get('/api/onboarding/whatsapp/status', other.token)).waba.payment_problem, null);

  const otherChat = await newChat(other.client.id);
  await many(3, { clientId: other.client.id, chat: otherChat });
  const { paymentProblems } = await get('/api/admin/overview', adminToken);
  assert.deepEqual(paymentProblems.map((p) => [p.clientId, p.failed]), [[other.client.id, 3], [h.clientId, 4]], 'newest first');
  assert.equal((await h.realFetch(`${BASE}/api/admin/overview`, { headers: { Authorization: `Bearer ${h.token}` } })).status, 403);
  const detail = await get(`/api/admin/clients/${h.clientId}`, adminToken);
  assert.equal(detail.waba.payment_problem.failed, 4);
  assert.equal(detail.waba.access_token_encrypted, undefined);

  const alerts = await require('../src/services/alertRunner').checkPaymentFailures();
  assert.deepEqual(alerts.map((a) => a.dedupKey).sort(), [h.clientId, other.client.id].sort());
});

test('AC4 a campaign stops on its third payment failure, keeps the rest waiting and never completes by itself', async () => {
  const { b, messages } = await campaign(4);
  await statusWebhook(messages[0].meta_message_id);
  await statusWebhook(messages[0].meta_message_id); // Meta repeats itself: still one failure
  await statusWebhook(messages[1].meta_message_id);
  assert.equal((await campaignRow(b.id)).status, 'Sending');
  await statusWebhook(messages[2].meta_message_id);
  const stopped = await campaignRow(b.id);
  assert.equal(stopped.status, 'Paused');
  assert.match(stopped.status_reason, /can't take payment/);
  assert.equal((await h.one("select count(*)::int n from broadcast_recipients where broadcast_id = $1 and status = 'pending'", [b.id])).n, 2);

  // The batch that was running when it stopped finishes with nobody left.
  await h.pool.query("update broadcast_recipients set status = 'sent' where broadcast_id = $1", [b.id]);
  await require('../src/services/broadcastRunner').processBroadcast(b);
  assert.equal((await campaignRow(b.id)).status, 'Paused');
});

test('AC4 a campaign paused by hand or finished is left alone, and so is another campaign', async () => {
  const one = await campaign(3, 1, 'One');
  const two = await campaign(3, 1, 'Two');
  await h.pool.query("update broadcasts set status = 'Completed' where id = $1", [one.b.id]);
  for (const m of one.messages) await statusWebhook(m.meta_message_id);
  assert.deepEqual(await campaignRow(one.b.id), { status: 'Completed', status_reason: null });
  assert.equal((await campaignRow(two.b.id)).status, 'Sending');
});

test('AC5 Resume clears the reason and continues; an old failure repeated by Meta does not stop it, a new one does', async () => {
  const { b, messages } = await campaign(4);
  for (const m of messages.slice(0, 3)) await statusWebhook(m.meta_message_id);
  assert.equal((await h.api(`/api/broadcasts/${b.id}/resume`, { method: 'POST' })).status, 200);
  assert.deepEqual(await campaignRow(b.id), { status: 'Sending', status_reason: null });
  await h.pool.query("update messages set failed_at = now() - interval '5 minutes' where status = 'failed'");
  await statusWebhook(messages[0].meta_message_id);
  assert.equal((await campaignRow(b.id)).status, 'Sending');
  await statusWebhook(messages[3].meta_message_id);
  assert.equal((await campaignRow(b.id)).status, 'Paused');
});

test('AC7 an error in the stop never affects the webhook answer, nor one in the check the status page', async () => {
  const { messages } = await campaign(1);
  const real = [problem.stopCampaignFor, h.pool.query];
  problem.stopCampaignFor = async () => { throw new Error('boom'); };
  try { await statusWebhook(messages[0].meta_message_id); } finally { problem.stopCampaignFor = real[0]; }
  assert.equal((await h.one('select status from messages where id = $1', [messages[0].id])).status, 'failed');
  h.pool.query = async () => { throw new Error('boom'); };
  try { assert.equal(await problem.forClientOrNull(h.clientId), null); } finally { h.pool.query = real[1]; }
});

async function openPage(url, storage, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  await page.addInitScript((s) => Object.entries(s).forEach(([k, v]) => localStorage.setItem(k, v)), storage);
  await page.goto(BASE + url);
  return page;
}
async function axe(page, selector) {
  await page.waitForTimeout(350);
  await page.evaluate(AXE);
  const found = await page.evaluate((s) => window.axe.run(s, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }), selector);
  assert.deepEqual(found.violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.html).join(' | ')}`), []);
}
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);

for (const [theme, width] of [['light', 1280], ['dark', 375]]) {
  test(`AC2 the notice says what to do, opens the help answer, and goes away when fixed (${theme}, ${width} px)`, async () => {
    await many(4, { hoursAgo: 1 });
    const page = await openPage('/app#contacts', { client_token: h.token, actor_type: 'owner', 'wasi-theme': theme }, { width, height: 800 });
    const banner = page.locator('#sendability-banner.visible');
    await banner.waitFor({ timeout: 20000 });
    assert.match(await banner.innerText(), /can't take payment[\s\S]*4 failed in the last 48 hours[\s\S]*Normal replies still work/);
    await axe(page, '#sendability-banner');
    await shot(page, `pay-notice-${theme}`);
    await page.evaluate(() => { location.hash = 'template'; });
    assert.ok(await banner.isVisible(), 'on every page');
    await banner.getByRole('button', { name: 'See how' }).click();
    await page.waitForSelector('#modal-support.open');
    const answer = page.locator('.help-bot-msg.is-answer');
    assert.match(await answer.innerText(), /UPI to add money first \(prepaid\)/);
    assert.equal(await answer.getByRole('link', { name: /Billing Hub/ }).getAttribute('href'), 'https://business.facebook.com/billing_hub/accounts/');
    await axe(page, '#modal-support');
    await shot(page, `pay-help-${theme}`);
    await h.pool.query('delete from messages');
    await page.reload();
    await page.waitForFunction(() => !document.documentElement.classList.contains('booting'));
    await page.waitForTimeout(800);
    assert.equal(await page.locator('#sendability-banner.visible').count(), 0);
    await page.context().close();
  });
}

test('AC4, AC6 the list says why a campaign stopped; Review warns and still lets it launch', async () => {
  await many(4, { hoursAgo: 1 });
  await h.pool.query("insert into message_templates (client_id, name, language, category, status, body) values ($1, 'fee_reminder', 'en', 'Utility', 'approved', 'Your fee is due.')", [h.clientId]);
  await campaign(0, 1, 'Stopped one');
  await h.pool.query("update broadcasts set status = 'Paused', status_reason = 'Stopped because of the payment' where title = 'Stopped one'");
  const page = await openPage('/app#campaigns', { client_token: h.token, actor_type: 'owner' });
  assert.match(await page.locator('#broadcasts-table-body tr', { hasText: 'Stopped one' }).innerText(), /Paused[\s\S]*Stopped because of the payment/);
  await page.click('#open-create-broadcast-modal');
  await page.waitForSelector('#modal-create-campaign.open');
  await page.fill('#new-campaign-name', 'Goes anyway');
  await page.evaluate(() => { const el = document.getElementById('new-campaign-template'); el.value = 'fee_reminder'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  for (let i = 0; i < 4; i += 1) await page.click('#campaign-wizard-next');
  assert.match(await page.locator('#campaign-review-warnings').innerText(), /can't take payment[\s\S]*4 failed/);
  await shot(page, 'pay-review');
  await page.click('#campaign-launch-btn');
  for (let i = 0; i < 50 && !(await h.one("select 1 from broadcasts where title = 'Goes anyway'")); i += 1) await page.waitForTimeout(100);
  assert.ok(await h.one("select 1 from broadcasts where title = 'Goes anyway'"));
  await page.context().close();
});

test('UPI step: Settings shows it before connecting and a payment line after', async () => {
  const page = await openPage('/app#settings', { client_token: h.token, actor_type: 'owner' });
  await page.locator('.channel-meta [data-payment-help]').waitFor({ timeout: 20000 });
  await page.click('.channel-meta [data-payment-help]');
  await page.waitForSelector('#modal-support.open .help-bot-msg.is-answer');
  await h.pool.query("update wabas set status = 'pending' where client_id = $1", [h.clientId]);
  try {
    await page.reload();
    const steps = page.locator('#sec-view-whatsapp .connect-steps').first();
    await steps.waitFor({ timeout: 20000 });
    assert.match(await steps.innerText(), /Set up payment at Meta[\s\S]*UPI[\s\S]*prepaid[\s\S]*change this later/);
    await axe(page, '#sec-view-whatsapp');
    await shot(page, 'pay-connect');
  } finally {
    await h.pool.query("update wabas set status = 'connected' where client_id = $1", [h.clientId]);
  }
  await page.context().close();
});

for (const width of [1280, 375]) {
  test(`AC3 admin list with a ready message, hidden when there is no problem (${width} px)`, async () => {
    await many(4, { hoursAgo: 1 });
    const page = await openPage('/admin/#dashboard', { admin_token: adminToken, admin_profile: JSON.stringify({ name: 'A', role: 'super_admin' }) }, { width, height: 900 });
    const card = page.locator('#payment-problems');
    await card.waitFor({ timeout: 20000 });
    await axe(page, '#payment-problems');
    await shot(page, `pay-admin-${width}`);
    await card.getByRole('button', { name: 'Copy message for client' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /^Hello Automation payfail, Meta could not take payment[\s\S]*4 in the last 48 hours[\s\S]*billing_hub/);
    await card.getByRole('button', { name: 'Automation payfail' }).click();
    await page.locator('.sendability-inline', { hasText: "can't take payment" }).waitFor({ state: 'attached' });
    await h.pool.query('delete from messages');
    await page.goto(`${BASE}/admin/#dashboard`);
    await page.reload();
    await page.waitForSelector('[data-kpi-index]');
    assert.equal(await card.isVisible(), false);
    await page.context().close();
  });
}

test('no page errors', () => assert.deepEqual(errors, []));
