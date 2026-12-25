// Campaign follow-up - build-docs/features/campaign-follow-up.md. AC numbers
// map to that doc. Recipients are put in each state directly; nothing is sent.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4019;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

let server;
const baseUrl = `http://localhost:${PORT}`;
let browser;
let owner;
let other;
let campaignId;
const ids = {};
let seq = 0;

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
async function api(path, { token = owner.token, method = 'GET', body } = {}) {
  const res = await fetch(baseUrl + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function register(name) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `__test_suite__followup_${name}`, email: `test-suite-followup-${name}-${Date.now()}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  return { id: res.client.id, token: res.token };
}

async function recipient(name, { status = 'sent', message, replies = [], contact = {} }) {
  seq += 1;
  const phone = `9196${String(Date.now()).slice(-6)}${String(seq).padStart(2, '0')}`;
  const { id: contactId } = await one(
    'insert into contacts (client_id, name, phone, opt_in_status, whatsapp_blocked_at) values ($1, $2, $3, $4, $5) returning id',
    [owner.id, name, phone, contact.optIn || 'unknown', contact.blocked ? new Date() : null]);
  ids[name] = contactId;
  let messageId = null;
  if (message) {
    const chat = await one('insert into chats (client_id, contact_id, phone, name) values ($1, $2, $3, $4) returning id', [owner.id, contactId, phone, name]);
    const insert = (dir, body, st, offset, replyTo) => one(
      `insert into messages (chat_id, client_id, direction, body, status, sent_at, reply_to_message_id)
       values ($1, $2, $3, $4, $5, now() - interval '2 hours' + $6 * interval '1 minute', $7) returning id`,
      [chat.id, owner.id, dir, body, st, offset, replyTo || null]);
    messageId = (await insert('out', 'Offer', message, 0)).id;
    for (const r of replies) await insert('in', r.body, 'delivered', r.at, r.quote ? messageId : null);
  }
  await pool.query('insert into broadcast_recipients (broadcast_id, client_id, contact_id, status, message_id) values ($1, $2, $3, $4, $5)',
    [campaignId, owner.id, contactId, status, messageId]);
}

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((resolve) => server.once('listening', resolve));
  owner = await register('owner');
  other = await register('other');
  await pool.query(
    `insert into message_templates (client_id, name, category, language, body, status, approved_at, buttons)
     values ($1, 'offer', 'Marketing', 'en', 'Offer', 'approved', now(), $2)`,
    [owner.id, JSON.stringify([{ type: 'QUICK_REPLY', text: 'Interested' }, { type: 'URL', text: 'Open', url: 'https://example.com' }])]);
  campaignId = (await one("insert into broadcasts (client_id, title, template_name, status) values ($1, 'Diwali offer', 'offer', 'Sent') returning id", [owner.id])).id;

  await recipient('read', { message: 'read' });
  await recipient('read-old-reply', { message: 'read', replies: [{ body: 'hi', at: -30 }] });
  await recipient('delivered', { message: 'delivered' });
  await recipient('replied', { message: 'read', replies: [{ body: 'How much?', at: 5 }] });
  await recipient('tapped', { message: 'read', replies: [{ body: 'interested', at: 5, quote: true }] });
  await recipient('typed-label', { message: 'delivered', replies: [{ body: 'Interested', at: 5 }] });
  await recipient('meta-failed', { message: 'failed' });
  await recipient('never-sent', { status: 'failed' });
  await recipient('waiting', { status: 'pending' });
  await recipient('sent-only', { message: 'sent' });
  await recipient('opted-out', { message: 'read', contact: { optIn: 'opted_out' } });
  await recipient('blocked', { message: 'read', contact: { blocked: true } });
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  for (const c of [owner, other]) if (c) await pool.query('delete from clients where id = $1', [c.id]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

const GROUPS = {
  read_no_reply: ['read', 'read-old-reply'],
  not_seen: ['delivered'],
  replied: ['replied', 'tapped', 'typed-label'],
  tapped: ['tapped'],
  failed: ['meta-failed', 'never-sent'],
};

test('AC1: each group counts the right people; opted-out and blocked are in none', async () => {
  const { status, body } = await api(`/api/broadcasts/${campaignId}/follow-up`);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.hasButtons, true);
  assert.deepEqual(body.counts, Object.fromEntries(Object.entries(GROUPS).map(([k, v]) => [k, v.length])));
});

test('AC2: following up makes a contact list of exactly those people and sends nothing', async () => {
  const before = await one('select count(*)::int as n from messages where client_id = $1', [owner.id]);
  for (const [outcome, names] of Object.entries(GROUPS)) {
    const { status, body } = await api(`/api/broadcasts/${campaignId}/follow-up`, { method: 'POST', body: { outcome } });
    assert.equal(status, 201, JSON.stringify(body));
    assert.equal(body.count, names.length);
    assert.match(body.list.name, /^Diwali offer - /);
    const { rows } = await pool.query('select contact_id from contact_list_members where contact_list_id = $1', [body.list.id]);
    assert.deepEqual(rows.map((r) => r.contact_id).sort(), names.map((n) => ids[n]).sort(), outcome);
  }
  assert.deepEqual(await one('select count(*)::int as n from messages where client_id = $1', [owner.id]), before);
});

test('AC3: an empty group, a bad group, another account and an Agent are refused', async () => {
  const empty = (await one("insert into broadcasts (client_id, title, template_name, status) values ($1, 'Empty', 'offer', 'Sent') returning id", [owner.id])).id;
  const lists = async () => (await one('select count(*)::int as n from contact_lists where client_id = $1', [owner.id])).n;
  const n = await lists();
  assert.equal((await api(`/api/broadcasts/${empty}/follow-up`, { method: 'POST', body: { outcome: 'replied' } })).status, 400);
  assert.equal((await api(`/api/broadcasts/${campaignId}/follow-up`, { method: 'POST', body: { outcome: 'x' } })).status, 400);
  assert.equal((await api(`/api/broadcasts/${campaignId}/follow-up`, { token: other.token })).status, 404);
  assert.equal((await api(`/api/broadcasts/${campaignId}/follow-up`, { token: other.token, method: 'POST', body: { outcome: 'replied' } })).status, 404);
  assert.equal(await lists(), n);
  const { requireRole } = require('../src/middleware/requireRole');
  let denied;
  requireRole('Admin', 'Manager')({ actorType: 'team_member', role: 'Agent', actorRole: 'Agent' }, { status(c) { denied = c; return this; }, json() {} }, () => { denied = 'allowed'; });
  assert.equal(denied, 403);
});

async function openCampaign(viewport) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // app.js calls localhost:4000 from any other local port; send those here.
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', baseUrl) });
    await route.fulfill({ response });
  });
  await page.goto(`${baseUrl}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, owner.token);
  await page.goto(`${baseUrl}/app#campaigns`);
  await page.reload();
  await page.locator('tr', { hasText: 'Diwali offer' }).locator('.broadcast-view-btn').first().click();
  await page.waitForSelector('#modal-broadcast-detail.open');
  return page;
}

test('AC4: the campaign page offers the groups and opens New Campaign with the list chosen', async () => {
  const page = await openCampaign({ width: 1280, height: 850 });
  const select = page.locator('#broadcast-follow-up-group');
  await select.locator('option[value="read_no_reply"]').waitFor({ state: 'attached' });
  assert.deepEqual(await select.locator('option').allInnerTexts(),
    ['Read it, no reply (2)', 'Delivered, not seen (1)', 'Replied (3)', 'Tapped a button (1)', 'Not reached (2)']);
  // The outcome bar adds up to the 12 people: 6 read, 2 delivered only, 2 on the way, 2 failed.
  assert.deepEqual((await page.locator('#broadcast-detail-outcome').innerText()).match(/\d+%/g), ['50%', '17%', '17%', '17%']);
  await select.selectOption('replied');
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/follow-up.png` });
  await page.click('#broadcast-follow-up-btn');
  await page.waitForSelector('#modal-create-campaign.open');
  assert.equal(await page.locator('#modal-broadcast-detail.open').count(), 0);
  assert.equal(await page.inputValue('#new-campaign-name'), 'Follow-up: Diwali offer');
  assert.equal(await page.isChecked('#campaign-audience-mode-list'), true);
  assert.match(await page.locator('#new-campaign-contact-list option:checked').innerText(), /^Diwali offer - replied .*3/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('AC5: on a phone the follow-up row fits, and a plain New Campaign is not left on the list', async () => {
  const page = await openCampaign({ width: 375, height: 740 });
  await page.locator('#broadcast-follow-up-group option').first().waitFor({ state: 'attached' });
  const box = await page.locator('#broadcast-follow-up-btn').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 375, JSON.stringify(box));
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/follow-up-phone.png` });
  await page.locator('#modal-broadcast-detail [data-close-modal]').click();
  await page.evaluate(() => document.getElementById('open-create-broadcast-modal').click());
  await page.waitForSelector('#modal-create-campaign.open');
  assert.equal(await page.isChecked('#campaign-audience-mode-tag'), true);
  assert.equal(await page.inputValue('#new-campaign-name'), '');
  await page.close();
});
