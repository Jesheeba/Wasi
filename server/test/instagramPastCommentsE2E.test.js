// "Send to past comments", end to end (build-docs/features/instagram-past-comments.md):
// the real screen against the real server and a throwaway embedded Postgres.
// Only Meta is faked, by stubbing fetch for graph.facebook.com / graph.instagram.com.
const PORT = 4037;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000170';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SHOTS = process.env.SHOTS_DIR; // set to keep screenshots
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let past; let auto; let token; let cid; let accountId;
const member = {}; // role -> token

// --- Fake Meta: posts with comments, and everything Wasi sends ---
let sent = []; // { path, body }
let media = {}; // post id -> comments as GET /{post}/comments gives them
let metaError = null; // set to make every comments call fail
function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if ((opts.method || 'GET') === 'POST') {
    sent.push({ path: p, body: opts.body ? JSON.parse(opts.body) : null });
    return json(200, { id: `out.${sent.length}`, message_id: `mid.out.${STAMP}.${sent.length}` });
  }
  if (p === `/${IG}/media`) return json(200, { data: Object.entries(media).map(([id, c]) => ({ id, comments_count: c.length, caption: `Post ${id}`, media_type: 'IMAGE' })) });
  const of = p.match(/^\/([^/]+)\/comments$/);
  if (of) return metaError ? json(400, { error: metaError }) : json(200, { data: media[of[1]] || [] });
  if (/^\/U_/.test(p)) return json(200, { id: p.slice(1), username: p.slice(3) });
  return json(404, { error: { message: `unknown ${p}`, code: 100 } });
}
const dms = () => sent.filter((s) => s.path === `/${IG}/messages` && s.body.message);
// [who the message went to, its text]: a private reply names the comment, a DM the person.
const sentTo = () => dms().map((s) => [s.body.recipient.comment_id || s.body.recipient.id, s.body.message.text]);

const metaComment = (id, who, age, text = 'price please', extra = {}) => ({
  id, text, timestamp: new Date(Date.now() - age).toISOString(), from: { id: `U_${who}`, username: who }, username: who, ...extra,
});
const ownReply = (id) => ({ replies: { data: [{ id, text: 'It is Rs 38', timestamp: new Date(Date.now() - HOUR).toISOString(), from: { id: IG, username: 'rd_bricks' } }] } });

async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  const res = await realFetch(`${BASE}/webhooks/meta-social`, {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}` },
  });
  assert.equal(res.status, 200);
  await auto.settle();
}
const liveComment = (id, who, text = 'price please', post = '901') => webhook({
  changes: [{ field: 'comments', value: { id, text, from: { id: `U_${who}`, username: who }, media: { id: post } } }],
});
const liveDm = (id, who, text) => webhook({
  messaging: [{ sender: { id: `U_${who}` }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: id, text } }],
});

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
async function rule(over = {}) {
  const res = await realFetch(`${BASE}/api/instagram/rules`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: 'Price', appliesTo: 'comment', keywords: ['price'], action: 'private_reply', dmText: 'Rs 38 per brick.', ...over }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  return body.id;
}
async function flow(name, steps, status = 'active') { // steps in a row
  const f = await one("insert into automation_flows (client_id, name, channel, status) values ($1, $2, 'instagram', $3) returning id", [cid, name, status]);
  const ids = [];
  for (const [type, config] of steps) ids.push((await one('insert into flow_nodes (client_id, flow_id, type, config) values ($1, $2, $3, $4) returning id', [cid, f.id, type, JSON.stringify(config)])).id);
  for (let i = 1; i < ids.length; i += 1) await pool.query("insert into flow_edges (client_id, flow_id, from_node_id, to_node_id, condition_type) values ($1, $2, $3, $4, 'always')", [cid, f.id, ids[i - 1], ids[i]]);
  await pool.query('update automation_flows set entry_node_id = $2 where id = $1', [f.id, ids[0]]);
  return f.id;
}
const settings = (over = {}) => pool.query(
  `insert into ig_settings (client_id, hourly_cap, daily_cap, auto_paused) values ($1, $2, $3, $4)
   on conflict (client_id) do update set hourly_cap = $2, daily_cap = $3, auto_paused = $4`,
  [cid, over.hourly ?? 30, over.daily ?? 200, over.paused ?? false]);

// --- The browser ---
async function openInstagram({ as = 'owner', width = 1440, theme = 'light' } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(15000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // The app calls localhost:4000 when run locally: passed on to this file's own server, never answered here.
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate(([t, actor, th]) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', actor); localStorage.setItem('wasi-theme', th); },
    [as === 'owner' ? token : member[as], as === 'owner' ? 'owner' : 'team_member', theme]);
  await page.goto(`${BASE}/app#instagram`);
  await page.reload();
  await page.waitForSelector('#view-instagram.active [data-ig-account]');
  return page;
}
const toRules = async (page) => { await page.click('#ig-tab-rules'); await page.waitForSelector('[data-ig-rule]'); };
async function openRules(opts) { const page = await openInstagram(opts); await toRules(page); return page; }
const row = (page, id) => page.locator(`[data-ig-rule="${id}"]`);
async function openDrawer(page, id) {
  await row(page, id).locator('[data-ig-past-open]').click();
  await page.waitForSelector('#modal-ig-past.open');
  await page.waitForFunction(() => !document.querySelector('#ig-past-body .skeleton'));
}
const closeDrawer = (page) => page.click('#modal-ig-past .close-modal-btn');
const listed = async (page) => (await page.locator('.ig-past-people .ig-past-row strong').allInnerTexts()).sort();
const box = (page, handle) => page.locator('.ig-past-row', { hasText: `@${handle}` }).locator('input');
async function pressSend(page) {
  await page.click('#ig-past-send');
  await page.click('#modal-confirm.open #modal-confirm-action-btn');
  await page.waitForFunction(() => !document.getElementById('modal-ig-past').classList.contains('open'));
}
const progress = (page, id, text) => row(page, id).locator('[data-ig-past-text]').getByText(text, { exact: true }).waitFor({ timeout: 25000 });
async function thread(page, handle) {
  await page.click('#ig-tab-inbox');
  await page.locator('[data-ig-conv]', { hasText: handle }).click();
  await page.waitForSelector(`#ig-thread h2:has-text("@${handle}")`);
  return page.innerText('.ig-timeline');
}
async function done(page) { assert.deepEqual(page.errors, [], 'no script errors'); await page.close(); }
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test', AI_IG_LIVE_CLIENTS: '',
    SUPABASE_URL: 'https://storage.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  });
  global.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (/^https:\/\/graph\.(facebook|instagram)\.com\//.test(s)) return fakeGraph(s, opts);
    if (s.startsWith('https://storage.test/storage/v1/object/sign/')) return { ok: true, status: 200, json: async () => ({ signedURL: '/object/sign/f?token=signed' }) };
    if (s.startsWith(BASE)) return realFetch(url, opts);
    return { ok: false, status: 404, json: async () => ({}) }; // nothing else leaves this machine
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  const { signTeamMemberToken } = require('../src/utils/auth');
  pool = require('../src/db/pool').pool;
  past = require('../src/services/igPastComments');
  auto = require('../src/services/igAutomation');
  await pool.query('alter table clients alter column instagram_enabled set default true');
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const owner = await (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'IG past E2E', email: `igpaste2e-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  token = owner.token;
  cid = owner.client.id;
  await pool.query("update clients set status = 'active' where id = $1", [cid]);
  accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning id", [cid, IG, encrypt('t')])).id;
  for (const role of ['Agent', 'Manager']) {
    member[role] = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, $2, $3, $2, 'active') returning *", [cid, role, `${role}-${STAMP}@wasi.local`]));
  }
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

beforeEach(async () => {
  sent = []; media = {}; metaError = null;
  for (const t of ['ig_past_runs', 'ig_rules', 'automation_flows', 'ig_sends', 'ig_events', 'ig_conversations']) await pool.query(`delete from ${t}`);
  await pool.query("update ig_accounts set status = 'active' where id = $1", [accountId]);
  await settings();
});

test('A: a reply rule goes to exactly the ticked people, from webhooks and from Instagram, once', async () => {
  // Before the rule: two comments came by webhook, the older ones only exist on Instagram.
  await liveComment('c.asha', 'asha');
  await liveComment('c.nice', 'nila', 'nice photo');
  media = {
    901: [metaComment('c.asha', 'asha', 60_000), metaComment('c.bala', 'bala', 2 * DAY), metaComment('c.chitra', 'chitra', 3 * DAY, 'what is the PRICE?'),
      metaComment('c.answered', 'devi', 2 * DAY, 'price?', ownReply('r.devi'))],
    902: [metaComment('c.elan', 'elan', 5 * DAY), metaComment('c.other', 'farid', DAY, 'lovely'), metaComment('c.old', 'gopi', 8 * DAY)],
  };
  assert.equal(sent.length, 0);
  const id = await rule();
  const page = await openRules();
  assert.equal(await row(page, id).locator('[data-ig-past-run]').isVisible(), false);
  await openDrawer(page, id);
  assert.deepEqual(await listed(page), ['@asha', '@bala', '@chitra', '@elan']);
  assert.match(await page.innerText('.ig-past-people'), /@asha\s+less than an hour ago[\s\S]*@bala\s+2 days ago[\s\S]*@chitra\s+3 days ago[\s\S]*what is the PRICE\?[\s\S]*@elan\s+5 days ago/);
  assert.match(await page.innerText('.ig-past-out'), /DM\s+Rs 38 per brick\./);
  await page.click('.ig-past-left summary');
  assert.match(await page.innerText('.ig-past-left'), /Left out \(1\)\s*@devi[\s\S]*This comment was already answered\./);
  assert.equal(await page.locator('#ig-past-body .alert').count(), 0, 'no warnings');
  await box(page, 'chitra').uncheck();
  assert.equal(await page.innerText('#ig-past-send'), 'Send to 3 people');
  assert.match(await page.innerText('#ig-past-estimate'), /about an hour: at most 15 messages an hour and 100 a day/);
  await shot(page, 'A-drawer');
  await page.click('#ig-past-send');
  await page.waitForSelector('#modal-confirm.open');
  await past.tick();
  assert.equal(sent.length, 0, 'nothing goes before the confirmation');
  await shot(page, 'A-confirm');
  await page.click('#modal-confirm-action-btn');
  await progress(page, id, 'Past comments: 0 of 3 sent');
  assert.equal(sent.length, 0, 'the runner sends, not the button');
  assert.equal(await row(page, id).locator('[data-ig-past-stop]').isVisible(), true);

  await past.tick();
  await progress(page, id, 'Past comments: 3 of 3 sent'); // by the page's own refresh
  assert.equal(await row(page, id).locator('[data-ig-past-stop]').isVisible(), false);
  assert.deepEqual(sentTo(), ['c.elan', 'c.bala', 'c.asha'].map((c) => [c, 'Rs 38 per brick.']), 'the ticked people, oldest comment first');
  await shot(page, 'A-progress');
  await past.tick();
  assert.equal(sent.length, 3);

  await openDrawer(page, id);
  assert.deepEqual(await listed(page), ['@chitra'], 'only the person who was not ticked');
  await page.click('.ig-past-left summary');
  assert.match(await page.innerText('.ig-past-left'), /Left out \(4\)/);
  await closeDrawer(page);
  const text = await thread(page, 'bala');
  assert.match(text, /price please[\s\S]*Rs 38 per brick\./);
  await shot(page, 'A-thread');
  await done(page);
});

test('B: a start-flow rule sends the first text as private reply and goes on when the person answers', async () => {
  media = { 901: [metaComment('c.asha', 'asha', 2 * DAY), metaComment('c.bala', 'bala', 3 * DAY)] };
  const flowId = await flow('Brick order', [['send_text', { body: 'Which city are you in?' }], ['send_text', { body: 'Thank you, our team will call.' }]]);
  const id = await rule({ action: 'start_flow', dmText: null, flowId });
  const page = await openRules();
  await openDrawer(page, id);
  assert.match(await page.innerText('.ig-past-out'), /Starts bot flow\s+Brick order/);
  await page.click('#ig-past-send');
  assert.match(await page.innerText('#modal-confirm'), /Rule "Price" starts the bot flow "Brick order" with 2 people/);
  await page.click('#modal-confirm-action-btn');
  await progress(page, id, 'Past comments: 0 of 2 sent');
  await past.tick();
  assert.deepEqual(sentTo(), [['c.bala', 'Which city are you in?'], ['c.asha', 'Which city are you in?']]);
  await openDrawer(page, id);
  assert.deepEqual(await listed(page), []);
  await page.waitForSelector('text=Nobody to send to');
  await closeDrawer(page);
  await liveDm('m.asha.1', 'asha', 'Madurai');
  assert.deepEqual(sentTo().slice(2), [['U_asha', 'Thank you, our team will call.']], 'only the person who answered');
  assert.match(await thread(page, 'asha'), /price please[\s\S]*Which city are you in\?[\s\S]*Madurai[\s\S]*Thank you, our team will call\./);
  await shot(page, 'B-thread');
  await done(page);
});

test('B: a flow question asked of a past comment keeps the answer', async () => {
  media = { 901: [metaComment('c.asha', 'asha', 2 * DAY)] };
  const attr = await one("insert into contact_attributes (client_id, name, type) values ($1, 'City', 'text') returning id", [cid]);
  const flowId = await flow('Ask city', [['capture_reply', { body: 'Which city?', attribute_id: attr.id }], ['send_text', { body: 'Noted.' }]]);
  const id = await rule({ action: 'start_flow', dmText: null, flowId });
  const page = await openRules();
  await openDrawer(page, id);
  await pressSend(page);
  await past.tick();
  await liveDm('m.asha.2', 'asha', 'Madurai');
  assert.deepEqual(sentTo(), [['c.asha', 'Which city?'], ['U_asha', 'Noted.']]);
  await done(page);
});

test('C: Stop halfway leaves the rest unsent, also after a reload, and they can be sent later', async () => {
  media = { 901: ['p1', 'p2', 'p3', 'p4', 'p5'].map((who, i) => metaComment(`c.${who}`, who, (6 - i) * DAY - HOUR)) };
  const id = await rule();
  let page = await openRules();
  await openDrawer(page, id);
  await pressSend(page);
  await past.tick(); // three per tick
  assert.deepEqual(sentTo().map(([c]) => c), ['c.p1', 'c.p2', 'c.p3']);
  await page.reload();
  await page.waitForSelector('#view-instagram.active [data-ig-account]');
  await toRules(page);
  await progress(page, id, 'Past comments: 3 of 5 sent');
  await row(page, id).locator('[data-ig-past-stop]').click();
  await page.waitForSelector('#modal-confirm.open');
  assert.match(await page.innerText('#modal-confirm'), /People still waiting will get nothing/);
  await page.click('#modal-confirm-action-btn');
  await progress(page, id, 'Past comments stopped: 3 of 5 sent');
  await past.tick();
  assert.equal(sent.length, 3, 'nothing after Stop');
  await page.close();

  page = await openRules();
  await progress(page, id, 'Past comments stopped: 3 of 5 sent');
  assert.equal(await row(page, id).locator('[data-ig-past-stop]').isVisible(), false);
  await shot(page, 'C-stopped');
  await openDrawer(page, id);
  assert.deepEqual(await listed(page), ['@p4', '@p5']);
  await pressSend(page);
  await past.tick();
  await page.reload();
  await page.waitForSelector('#view-instagram.active [data-ig-account]');
  await toRules(page);
  await progress(page, id, 'Past comments: 2 of 2 sent');
  assert.deepEqual(sentTo().map(([c]) => c), ['c.p1', 'c.p2', 'c.p3', 'c.p4', 'c.p5'], 'everybody once');
  await done(page);
});

test('D: a rule that is off, or whose flow is not active, says why; switching it off ends its run', async () => {
  media = { 901: ['p1', 'p2', 'p3', 'p4'].map((who, i) => metaComment(`c.${who}`, who, (5 - i) * DAY)) };
  const id = await rule();
  const flowId = await flow('Draft flow', [['send_text', { body: 'Hi' }]], 'draft');
  const flowRule = await rule({ name: 'Flow rule', keywords: ['order'], action: 'start_flow', dmText: null, flowId });
  const page = await openRules();
  await openDrawer(page, flowRule);
  assert.match(await page.innerText('#ig-past-body'), /The flow "Draft flow" is not active\./);
  assert.equal(await page.isDisabled('#ig-past-send'), true);
  await closeDrawer(page);

  await openDrawer(page, id);
  await pressSend(page);
  await past.tick();
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT');
  await row(page, id).locator('[data-ig-rule-toggle]').uncheck();
  assert.equal((await saved).status(), 200);
  await past.tick();
  assert.equal(sent.length, 3, 'the fourth person gets nothing');
  await progress(page, id, 'Past comments stopped: 3 of 4 sent');
  assert.match(await row(page, id).innerText(), /This rule is off\. Turn it on first\./);
  await openDrawer(page, id);
  assert.equal((await page.innerText('#ig-past-body')).trim(), 'This rule is off. Turn it on first.');
  assert.equal(await page.isDisabled('#ig-past-send'), true);
  await shot(page, 'D-off');
  await done(page);
});

test('D: with automatic replies paused the list says it waits; the run waits, then goes', async () => {
  media = { 901: [metaComment('c.asha', 'asha', 2 * DAY)] };
  await settings({ paused: true });
  const id = await rule();
  const page = await openRules();
  await openDrawer(page, id);
  assert.match(await page.innerText('#ig-past-body'), /You can send now, but messages go out later\. Automatic replies are paused\./);
  await shot(page, 'D-paused');
  await pressSend(page);
  await past.tick();
  assert.equal(sent.length, 0);
  await progress(page, id, 'Past comments: 0 of 1 sent');
  assert.match(await row(page, id).innerText(), /Automatic replies are paused\./);
  await settings();
  await past.tick();
  assert.deepEqual(sentTo(), [['c.asha', 'Rs 38 per brick.']]);
  await progress(page, id, 'Past comments: 1 of 1 sent');
  await done(page);
});

test('D: an any-comment rule shows the caution; a Meta error still lists what Wasi has', async () => {
  await liveComment('c.asha', 'asha', 'hello');
  media = { 901: [metaComment('c.bala', 'bala', DAY)] };
  metaError = { message: 'Please try again later', code: 2 };
  const id = await rule({ keywords: ['*'] });
  const page = await openRules();
  await openDrawer(page, id);
  const text = await page.innerText('#ig-past-body');
  assert.match(text, /This rule answers any comment, so these people did not ask/);
  assert.match(text, /Some older comments may be missing from this list\. Could not load all older comments from Instagram: .*Please try again later/);
  assert.deepEqual(await listed(page), ['@asha']);
  assert.equal(await page.isDisabled('#ig-past-send'), false);
  await shot(page, 'D-any-and-error');
  await closeDrawer(page);
  metaError = null;
  await openDrawer(page, id);
  assert.deepEqual(await listed(page), ['@asha', '@bala'], 'opening again tries again');
  assert.doesNotMatch(await page.innerText('#ig-past-body'), /may be missing/);
  await done(page);
});

test('D: an Agent has no Rules tab and the server refuses them; a Manager can send', async () => {
  media = { 901: [metaComment('c.asha', 'asha', 2 * DAY)] };
  const id = await rule();
  const agent = await openInstagram({ as: 'Agent' });
  assert.equal(await agent.locator('#ig-tab-rules:visible, [data-ig-past-open], [data-ig-past-run]').count(), 0);
  const res = await realFetch(`${BASE}/api/instagram/rules/${id}/past-comments`, { headers: { Authorization: `Bearer ${member.Agent}` } });
  assert.equal(res.status, 403);
  await done(agent);
  const page = await openRules({ as: 'Manager' });
  await openDrawer(page, id);
  await pressSend(page);
  await past.tick();
  assert.equal(sent.length, 1);
  await done(page);
});

test('E: comments that arrive during a run are answered at once; the same person is not answered twice', async () => {
  await settings({ hourly: 6 }); // a run may use 3 of them
  media = { 901: ['p1', 'p2', 'p3', 'p4', 'p5'].map((who, i) => metaComment(`c.${who}`, who, (6 - i) * DAY - HOUR)) };
  const id = await rule();
  const page = await openRules();
  await openDrawer(page, id);
  assert.match(await page.innerText('#ig-past-estimate'), /about 2 hours: at most 3 messages an hour/);
  await pressSend(page);
  await past.tick();
  await past.tick();
  assert.equal(sent.length, 3, 'its half of the limit');
  await liveComment('live.new', 'newperson');
  await liveComment('live.p5', 'p5', 'price? anyone?');
  assert.deepEqual(sentTo().slice(3).map(([c]) => c), ['live.new', 'live.p5']);
  await progress(page, id, 'Past comments: 3 of 5 sent');
  assert.match(await row(page, id).innerText(), /share of the hourly limit \(3 of 6\)/);
  await shot(page, 'E-waiting');
  await pool.query("update ig_sends set created_at = created_at - interval '61 minutes'");
  await past.tick();
  await progress(page, id, 'Past comments: 4 of 5 sent, 1 skipped');
  assert.deepEqual(sentTo().slice(5).map(([c]) => c), ['c.p4'], 'p5 was already answered under the newer comment');
  await done(page);
});

test('G: a file rule says what comes only after an answer, and sends it only to who answers', async () => {
  media = { 901: [metaComment('c.asha', 'asha', 2 * DAY), metaComment('c.bala', 'bala', 3 * DAY)] };
  const file = await one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, 'ig/x/f.pdf', 'Price list.pdf', 'application/pdf', 'file', 1000) returning id", [cid]);
  const id = await rule({ dmText: 'Our price list is ready.', fileId: file.id, inviteFollow: true, reminderHours: 3 });
  const page = await openRules();
  await openDrawer(page, id);
  const text = await page.innerText('#ig-past-body');
  assert.match(text, /What goes out\s+DM\s+Our price list is ready\.[\s\S]*reply "PDF" to get it\.[\s\S]*Then, only to people who answer the DM\s+File\s+Price list\.pdf\s+Invitation to follow you[\s\S]*One reminder after 3 hours/i);
  await shot(page, 'G-file-rule');
  await pressSend(page);
  await past.tick();
  assert.deepEqual(sentTo().map(([c]) => c), ['c.bala', 'c.asha']);
  assert.doesNotMatch(JSON.stringify(sent), /Price list\.pdf|token=signed|instagram\.com\/rd_bricks/, 'no file yet');
  await liveDm('m.asha.3', 'asha', 'PDF');
  const later = dms().slice(2);
  assert.ok(later.length >= 2 && later.every((s) => s.body.recipient.id === 'U_asha'), JSON.stringify(later));
  assert.match(JSON.stringify(later), /https:\/\/wasi\.test\/[\s\S]*instagram\.com\/rd_bricks/, 'the file, then the invitation');
  await done(page);
});

test('H: a rule changed by someone else after the list opened is not sent unseen', async () => {
  media = { 901: [metaComment('c.asha', 'asha', 2 * DAY)] };
  const id = await rule();
  const page = await openRules();
  await openDrawer(page, id);
  await pool.query("update ig_rules set dm_text = 'Rs 45 per brick.' where id = $1", [id]);
  await page.click('#ig-past-send');
  await page.click('#modal-confirm.open #modal-confirm-action-btn');
  await page.waitForFunction(() => /Rs 45 per brick/.test(document.getElementById('ig-past-body').innerText));
  await page.waitForSelector('text=This rule was changed after you opened the list.');
  await shot(page, 'H-rule-changed');
  await past.tick();
  assert.equal(sent.length, 0);
  await page.waitForFunction(() => !document.getElementById('modal-confirm').classList.contains('open'));
  if (await page.locator('#modal-error-dialog.open').count()) await page.locator('#modal-error-dialog [data-close-modal]').first().click();
  await pressSend(page);
  await past.tick();
  assert.deepEqual(sentTo(), [['c.asha', 'Rs 45 per brick.']]);
  await done(page);
});

test('H: two people with the list open: the second sees that sending is already going on', async () => {
  media = { 901: ['p1', 'p2', 'p3', 'p4'].map((w) => metaComment(`c.${w}`, w, 2 * DAY)) };
  const id = await rule();
  const page = await openRules();
  const second = await openRules({ as: 'Manager' });
  await openDrawer(page, id);
  await openDrawer(second, id);
  await pressSend(page);
  await second.click('#ig-past-send');
  await second.click('#modal-confirm.open #modal-confirm-action-btn');
  await second.waitForSelector('text=This rule is already being sent to past comments (0 of 4 sent)');
  assert.equal(await second.isDisabled('#ig-past-send'), true);
  await shot(second, 'H-second-manager');
  await past.tick();
  await past.tick();
  assert.equal(sent.length, 4, 'one run');
  await done(second);
  await done(page);
});

test('H: after the list reloads itself because the rule changed, unticked people stay unticked', async () => {
  media = { 901: [metaComment('c.asha', 'asha', 2 * DAY), metaComment('c.bala', 'bala', 3 * DAY)] };
  const id = await rule();
  const page = await openRules();
  await openDrawer(page, id);
  await box(page, 'bala').uncheck();
  await pool.query("update ig_rules set dm_text = 'Rs 45 per brick.' where id = $1", [id]);
  await page.click('#ig-past-send');
  await page.click('#modal-confirm.open #modal-confirm-action-btn');
  await page.waitForFunction(() => /Rs 45 per brick/.test(document.getElementById('ig-past-body').innerText));
  assert.deepEqual([await box(page, 'asha').isChecked(), await box(page, 'bala').isChecked()], [true, false]);
  await done(page);
});

test('H: told to press Stop in the rules list, the second person finds it there', async () => {
  media = { 901: [metaComment('c.asha', 'asha', 2 * DAY)] };
  const id = await rule();
  const page = await openRules();
  const second = await openRules({ as: 'Manager' });
  await openDrawer(page, id);
  await pressSend(page);
  await openDrawer(second, id);
  await second.waitForSelector('text=or press Stop in the rules list');
  await closeDrawer(second);
  await second.waitForTimeout(1000);
  await shot(second, 'H-second-no-stop');
  assert.equal(await row(second, id).locator('[data-ig-past-stop]').isVisible(), true);
  await done(second);
  await done(page);
});

test('F: on a phone the progress and Stop are in view after Send', async () => {
  media = { 901: ['p1', 'p2', 'p3', 'p4'].map((w) => metaComment(`c.${w}`, w, 2 * DAY)) };
  const id = await rule();
  const page = await openRules({ width: 375 });
  await openDrawer(page, id);
  await pressSend(page);
  await progress(page, id, 'Past comments: 0 of 4 sent');
  await shot(page, 'F-phone-after-send');
  const at = await page.evaluate((r) => { const b = document.querySelector(`[data-ig-rule="${r}"] [data-ig-past-run]`).getBoundingClientRect(); return [b.left, b.right]; }, id);
  assert.ok(at[0] >= 0 && at[1] <= 375, `progress spans ${at} on a 375 px screen`);
  await done(page);
});

for (const [name, width, theme] of [['phone-light', 375, 'light'], ['phone-dark', 375, 'dark'], ['desktop-dark', 1440, 'dark']]) {
  test(`F: the whole journey works and fits (${name})`, async () => {
    media = { 901: [metaComment('c.asha', 'a.very.long.instagram_handle99', 2 * DAY, `price ${'please '.repeat(30)}`), metaComment('c.bala', 'bala', 3 * DAY),
      ...['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((w) => metaComment(`c.${w}`, w, 4 * DAY)), metaComment('c.devi', 'devi', 2 * DAY, 'price?', ownReply('r.devi'))] };
    const id = await rule();
    const page = await openRules({ width, theme });
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await openDrawer(page, id);
    await shot(page, `F-${name}-drawer`);
    // Measure once the drawer has finished sliding in.
    await page.evaluate(() => Promise.all(document.querySelector('#modal-ig-past').getAnimations({ subtree: true }).filter((a) => a.effect.getTiming().iterations !== Infinity).map((a) => a.finished)));
    const wide = await page.evaluate(() => [...document.querySelectorAll('#modal-ig-past .modal-box *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > window.innerWidth + 1).length);
    assert.equal(wide, 0);
    await page.click('.ig-past-left summary');
    await page.locator('.ig-past-left li').scrollIntoViewIfNeeded();
    await shot(page, `F-${name}-left-out`);
    await page.click('#ig-past-send');
    await page.waitForSelector('#modal-confirm.open');
    await shot(page, `F-${name}-confirm`);
    await page.click('#modal-confirm-action-btn');
    await page.waitForFunction(() => !document.getElementById('modal-ig-past').classList.contains('open'));
    await past.tick();
    await progress(page, id, 'Past comments: 3 of 8 sent');
    await row(page, id).scrollIntoViewIfNeeded();
    await shot(page, `F-${name}-progress`);
    assert.equal(await fits(), true);
    await row(page, id).locator('[data-ig-past-stop]').click();
    await page.click('#modal-confirm.open #modal-confirm-action-btn');
    await progress(page, id, 'Past comments stopped: 3 of 8 sent');
    await done(page);
  });
}
