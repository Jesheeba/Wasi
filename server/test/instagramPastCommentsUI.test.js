// "Send to past comments" UI (build-docs/features/instagram-past-comments.md).
// Real browser against a throwaway embedded Postgres. The past-comments and
// past-runs endpoints are faked in the browser from the doc's API contract.
const PORT = 4021;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const HOUR = 3_600_000;
const AXE = fs.readFileSync(require.resolve('axe-core'), 'utf8');
const SHOTS = process.env.SHOTS_DIR; // set to keep screenshots
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let token; let ruleId; let anyId; let fullId;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts) => (String(url).includes('graph.facebook.com')
    ? { ok: true, status: 200, json: async () => ({ data: [] }) } : realFetch(url, opts));
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const owner = await (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'IG past', email: `igpast-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  token = owner.token;
  const cid = owner.client.id;
  await pool.query("update clients set status = 'active' where id = $1", [cid]);
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784', 'rd_bricks', $2, true)", [cid, encrypt('t')]);
  const rule = async (name, applies, keywords, action) => (await pool.query(
    "insert into ig_rules (client_id, name, applies_to, keywords, action, dm_text) values ($1, $2, $3, $4, $5, 'Rs 38 per brick.') returning id", [cid, name, applies, keywords, action]
  )).rows[0].id;
  ruleId = await rule('Price', 'comment', ['price'], 'private_reply');
  anyId = await rule('Everyone', 'comment', ['*'], 'private_reply');
  await rule('DM price', 'dm', ['price'], 'dm_reply');
  fullId = await rule('Price list', 'comment', ['list'], 'both');
  const file = (await pool.query("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, 'x', 'Price list.pdf', 'application/pdf', 'file', 1200) returning id", [cid])).rows[0].id;
  await pool.query("update ig_rules set reply_text = 'Sent you a DM!', file_id = $2, cards = $3 where id = $1", [fullId, file, JSON.stringify([{ title: 'Free trial', buttons: [] }, { title: 'Talk to us', buttons: [] }])]);
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

const person = (n, hoursOld, over = {}) => ({
  eventId: `00000000-0000-4000-8000-00000000000${n}`, handle: `person${n}`, text: `What is the price? ${n}`,
  at: new Date(Date.now() - hoursOld * HOUR).toISOString(), expiresAt: new Date(Date.now() + (168 - hoursOld) * HOUR).toISOString(), ...over,
});
const list = (over = {}) => ({
  rule: { id: ruleId, name: 'Price', action: 'private_reply', matchesAny: false, version: 'v1' }, blocked: null, imported: 0, importError: null,
  people: [person(1, 2), person(2, 30), person(3, 167.5)],
  skipped: [{ handle: 'old_one', text: 'price please', at: new Date(Date.now() - 100 * HOUR).toISOString(), reason: 'Already answered' }],
  message: { publicReply: null, dm: 'Rs 38 per brick.', flowName: null },
  pace: { perHour: 1, perDay: 100, sendsPerPerson: 1 }, estimate: { hours: 3, willExpire: 0 }, running: null, ...over,
});
const run = (over = {}) => ({
  id: 'run-1', ruleId, status: 'running', reason: null, waiting: null, total: 120, sent: 42, skipped: 6, failed: 0, pending: 72,
  createdAt: new Date().toISOString(), finishedAt: null, ...over,
});

// `fake.list(ruleId)` and `fake.runs` can be changed by a test; calls are recorded.
async function openRules({ width = 1440, theme = 'light', clock = false, ...over } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(10000);
  const fake = { runs: [], runsFail: false, list: () => list(), posts: [], stops: [], lists: 0, runLoads: 0, ...over };
  if (clock) await page.clock.install();
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  const answer = (route, status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  await page.route('**/api/instagram/past-runs**', (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      fake.stops.push(new URL(req.url()).pathname);
      fake.runs = [run({ status: 'stopped', reason: 'Stopped by you' })];
      return answer(route, 200, fake.runs[0]);
    }
    fake.runLoads += 1;
    return fake.runsFail ? answer(route, 500, { error: 'broken' }) : answer(route, 200, { runs: fake.runs });
  });
  await page.route('**/api/instagram/rules/*/past-comments**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      fake.posts.push({ path: new URL(req.url()).pathname, body: req.postDataJSON() });
      if (fake.postError) return answer(route, fake.postStatus || 400, { error: fake.postError });
      fake.runs = [run({ total: fake.posts[0].body.eventIds.length, sent: 0, skipped: 0 })];
      return answer(route, 201, fake.runs[0]);
    }
    fake.lists += 1;
    assert.equal(new URL(req.url()).searchParams.get('refresh'), '1');
    return answer(route, 200, await fake.list(new URL(req.url()).pathname.split('/')[4]));
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate(([t, th]) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); localStorage.setItem('wasi-theme', th); }, [token, theme]);
  await page.goto(`${BASE}/app#instagram`);
  await page.reload();
  await page.waitForSelector('#ig-page-tabs:not([hidden])');
  await page.click('#ig-tab-rules');
  await page.waitForSelector('[data-ig-rule]');
  const row = (id) => page.locator(`[data-ig-rule="${id}"]`);
  const openDrawer = async (id = ruleId) => { await row(id).locator('[data-ig-past-open]').click(); await page.waitForSelector('#modal-ig-past.open'); };
  return { page, fake, row, openDrawer };
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };

test('UI: only comment rules have the button; a failing runs call leaves the rules table working', async () => {
  const { page } = await openRules({ runsFail: true });
  assert.equal(await page.locator('[data-ig-rule]').count(), 4);
  assert.equal(await page.locator('[data-ig-past-open]').count(), 3);
  assert.equal(await page.locator('[data-ig-rule]', { hasText: 'DM price' }).locator('[data-ig-past-open]').count(), 0);
  assert.equal(await page.locator('[data-ig-past-run]:visible').count(), 0);
  await page.locator('[data-ig-rule-edit]').first().click();
  assert.equal(await page.isVisible('#ig-rule-form'), true);
  await page.close();
});

test('UI: list, untick, count and time; nothing is posted before the confirmation; then the ticked ids go', async () => {
  const { page, fake, row, openDrawer } = await openRules();
  await openDrawer();
  await page.waitForSelector('[data-ig-past-id]');
  const text = await page.innerText('#modal-ig-past');
  assert.match(text, /Rule: Price[\s\S]*DM\s+Rs 38 per brick\.[\s\S]*@person1\s+2 hours ago[\s\S]*What is the price\? 1[\s\S]*@person2\s+1 day ago/);
  assert.match(text, /3 of 3 people ticked/);
  assert.match(text, /about 3 hours: at most 1 message an hour and 100 a day/);
  assert.equal(await page.isVisible('.ig-past-left li'), false, 'left-out list starts collapsed');
  await page.click('.ig-past-left summary');
  assert.match(await page.innerText('.ig-past-left'), /Left out \(1\)[\s\S]*@old_one[\s\S]*Already answered/);
  await shot(page, 'list-light');

  await page.uncheck('#ig-past-all');
  assert.equal(await page.isDisabled('#ig-past-send'), true);
  assert.match(await page.innerText('#ig-past-count'), /0 of 3 people/);
  await page.check('#ig-past-all');
  await page.locator('[data-ig-past-id]').nth(0).uncheck();
  assert.equal(await page.evaluate(() => document.getElementById('ig-past-all').indeterminate), true);
  assert.equal(await page.innerText('#ig-past-send'), 'Send to 2 people');
  assert.match(await page.innerText('#ig-past-estimate'), /about 2 hours/);

  await page.click('#ig-past-send');
  await page.waitForSelector('#modal-confirm.open');
  assert.match(await page.innerText('#modal-confirm'), /Send to 2 people\?[\s\S]*Rule "Price" answers 2 people/);
  await page.click('#modal-confirm [data-close-modal], #modal-confirm .btn-secondary');
  assert.equal(fake.posts.length, 0, 'nothing sent before the confirmation');
  await page.waitForFunction(() => !document.getElementById('modal-confirm').classList.contains('open'));
  await page.click('#ig-past-send');
  await page.waitForSelector('#modal-confirm.open');
  await page.locator('#modal-confirm-action-btn').dblclick();
  await page.waitForFunction(() => !document.getElementById('modal-ig-past').classList.contains('open'));
  assert.deepEqual(fake.posts, [{ path: `/api/instagram/rules/${ruleId}/past-comments`, body: { eventIds: [person(2, 0).eventId, person(3, 0).eventId], confirm: true, version: 'v1' } }]);
  await row(ruleId).getByText('Past comments: 0 of 2 sent').waitFor();
  await page.waitForFunction((id) => document.activeElement?.matches(`[data-ig-rule="${id}"] [data-ig-past-open]`), ruleId);
  await page.close();
});

test('UI: comments that pass 7 days before their turn are counted; an untick recounts them', async () => {
  const { page, openDrawer } = await openRules({
    list: () => list({ people: [person(1, 2), person(2, 167.5), person(3, 167.6)], estimate: { hours: 2, willExpire: 1 } }),
  });
  await openDrawer();
  await page.waitForSelector('[data-ig-past-id]');
  assert.match(await page.innerText('#ig-past-estimate'), /1 comment will pass 7 days before their turn/);
  await page.locator('[data-ig-past-id]').nth(0).uncheck();
  assert.match(await page.innerText('#ig-past-estimate'), /about an hour[\s\S]*1 comment will pass/);
  await page.locator('[data-ig-past-id]').nth(1).uncheck();
  assert.doesNotMatch(await page.innerText('#ig-past-estimate'), /will pass/);
  await page.close();
});

test('UI: a refused send shows the reason and keeps the drawer and the ticks', async () => {
  const { page, openDrawer } = await openRules({ postError: 'Another rule is already being sent.' });
  await openDrawer();
  await page.locator('[data-ig-past-id]').nth(0).uncheck();
  await page.click('#ig-past-send');
  await page.click('#modal-confirm.open #modal-confirm-action-btn');
  await page.waitForSelector('text=Another rule is already being sent.');
  assert.equal(await page.isVisible('#modal-ig-past.open'), true);
  await page.waitForFunction(() => document.getElementById('ig-past-send').textContent === 'Send to 2 people' && !document.getElementById('ig-past-send').disabled);
  await page.close();
});

test('UI: a rule changed meanwhile (409): the reason shows, the list and the message are loaded again', async () => {
  const { page, fake, openDrawer } = await openRules({ postStatus: 409, postError: 'This rule was changed after you opened the list. Check what goes out, then send again.' });
  await openDrawer();
  await page.waitForSelector('[data-ig-past-id]');
  fake.list = () => list({ rule: { ...list().rule, version: 'v2' }, message: { publicReply: null, dm: 'Rs 40 per brick.', flowName: null }, people: [person(4, 1)] });
  await page.click('#ig-past-send');
  await page.click('#modal-confirm.open #modal-confirm-action-btn');
  await page.getByText('This rule was changed after you opened the list.').first().waitFor();
  await page.waitForFunction(() => /Rs 40 per brick/.test(document.getElementById('ig-past-body').innerText));
  assert.equal(fake.lists, 2);
  await page.evaluate(() => document.getElementById('modal-error-dialog').classList.remove('open'));
  fake.postError = null;
  await page.click('#ig-past-send');
  await page.click('#modal-confirm.open #modal-confirm-action-btn');
  await page.waitForFunction(() => !document.getElementById('modal-ig-past').classList.contains('open'));
  assert.deepEqual(fake.posts.map((p) => p.body.version), ['v1', 'v2']);
  await page.close();
});

test('UI: a rule with a file shows what everyone gets apart from what only people who answer get, in sending order', async () => {
  const full = { message: { publicReply: 'Sent you a DM!', dm: 'Hi! Tap the button or reply "PDF" to get it.', flowName: null } };
  const { page, openDrawer } = await openRules({ list: () => list(full) });
  // Changed after the table was drawn: the drawer reads the rule again.
  await pool.query('update ig_rules set ask_whatsapp = true, invite_follow = true, reminder_hours = 20 where id = $1', [fullId]);
  await openDrawer(fullId);
  await page.waitForSelector('#ig-past-later-title');
  const order = await page.locator('#ig-past-body .ig-past-out').evaluateAll((els) => els.map((el) => [...el.children].map((c) => c.textContent)));
  assert.deepEqual(order, [
    ['Public reply', 'Sent you a DM!', 'DM', 'Hi! Tap the button or reply "PDF" to get it.'],
    ['WhatsApp number question, if Wasi does not have their number', 'Please send your WhatsApp number to get your file. We may message you there.',
      'File', 'Price list.pdf', '2 cards', 'Free trial\nTalk to us',
      'Invitation to follow you, with your profile link, only to people who don\'t follow you yet', 'Follow us for more like this.',
      'One reminder after 20 hours if they go quiet', 'Did you get a chance to look at it? Reply here if you have any questions.'],
  ]);
  assert.equal(await page.innerText('#ig-past-later-title').then((t) => t.toLowerCase()), 'then, only to people who answer the dm');
  assert.match(await page.innerText('#ig-past-estimate'), /so there is room for new comments\.$/);
  // The form's placeholders are the defaults the server really sends.
  const src = fs.readFileSync(path.join(__dirname, '../src/services/igAutomation.js'), 'utf8');
  for (const i of [1, 7, 9]) assert.ok(src.includes(`'${order[1][i]}'`), order[1][i]);
  await shot(page, 'full-light');
  await page.click('#modal-ig-past .close-modal-btn');
  await openDrawer(); // no file: no second group
  await page.waitForSelector('[data-ig-past-id]');
  assert.equal(await page.locator('#ig-past-later-title').count(), 0);
  await page.close();

  await pool.query("update ig_rules set whatsapp_text = 'Your number?', invite_text = 'Follow!', reminder_text = 'Still there?' where id = $1", [fullId]);
  const phone = await openRules({ width: 375, theme: 'dark', list: () => list(full) });
  await phone.openDrawer(fullId);
  await phone.page.waitForSelector('#ig-past-later-title');
  assert.match(await phone.page.innerText('#ig-past-body'), /Your number\?[\s\S]*Follow![\s\S]*Still there\?/);
  assert.equal(await phone.page.evaluate(() => { const b = document.getElementById('ig-past-body'); return b.scrollWidth <= b.clientWidth; }), true);
  await shot(phone.page, 'full-phone-dark');
  await phone.page.close();
});

test('UI: a flow rule says its next steps go only to people who answer', async () => {
  const { page, openDrawer } = await openRules({ list: () => list({ message: { publicReply: null, dm: null, flowName: 'Fees' } }) });
  await openDrawer();
  await page.waitForSelector("text=The flow's next steps go only to people who answer.");
  assert.match(await page.innerText('.ig-past-out'), /Starts bot flow\s+Fees/);
  await page.close();
});

test('UI: editing a rule that is being sent says changes reach people still waiting', async () => {
  const { page, row } = await openRules({ runs: [run()] });
  const note = page.locator('#ig-rule-run-note');
  await row(ruleId).getByText('42 of 120 sent').waitFor();
  await row(anyId).locator('[data-ig-rule-edit]').click();
  assert.equal(await note.isVisible(), false);
  await row(ruleId).locator('[data-ig-rule-edit]').click();
  assert.equal(await note.innerText(), 'This rule is being sent to past comments. Changes apply to people still waiting.');
  await page.click('#ig-rule-new');
  assert.equal(await note.isVisible(), false);
  await page.close();
});

test('UI: blocked shows only the reason; nobody left shows the empty state', async () => {
  const { page, fake, openDrawer } = await openRules({ list: () => list({ blocked: 'This rule is off. Switch it on first.', people: [], skipped: [] }) });
  await openDrawer();
  await page.waitForSelector('text=This rule is off. Switch it on first.');
  assert.equal(await page.locator('[data-ig-past-id], .ig-past-out, #modal-ig-past .empty-state').count(), 0);
  assert.equal(await page.isDisabled('#ig-past-send'), true);
  await page.click('#modal-ig-past .close-modal-btn');
  fake.list = () => list({ people: [] });
  await openDrawer();
  await page.waitForSelector('text=Nobody to send to');
  assert.equal(await page.isDisabled('#ig-past-send'), true);
  await page.close();
});

test('UI: any-comment caution, a failed Instagram check and a run already going are all said', async () => {
  const { page, fake, openDrawer } = await openRules({
    list: () => list({ rule: { id: anyId, name: 'Everyone', action: 'private_reply', matchesAny: true }, importError: 'Instagram did not answer.' }),
  });
  await openDrawer(anyId);
  await page.waitForSelector('text=did not ask for a message with a keyword');
  await page.waitForSelector('text=Some older comments may be missing from this list. Instagram did not answer.');
  assert.equal(await page.isDisabled('#ig-past-send'), false, 'both are warnings only');
  await page.click('#modal-ig-past .close-modal-btn');
  assert.equal(await page.isVisible('#modal-confirm.open'), false, 'ticks are not a form to lose');
  fake.list = () => list({ running: run() });
  await openDrawer();
  await page.waitForSelector('text=This rule is already being sent to past comments (42 of 120 sent, 6 skipped)');
  assert.equal(await page.isDisabled('#ig-past-send'), true);
  await page.click('#modal-ig-past .close-modal-btn');
  fake.list = () => list({ running: run({ ruleId: anyId }), waiting: 'Automatic replies are paused.' });
  await openDrawer();
  await page.waitForSelector('text=Another rule, "Everyone", is already being sent to past comments');
  assert.equal(await page.isVisible('text=Automatic replies are paused.'), false, 'one reason is enough');
  assert.equal(await page.isDisabled('#ig-past-send'), true);
  await page.close();
});

test('UI: a run that would wait can still be sent; the time counts what is left of this hour and day, in sends', async () => {
  const { page, openDrawer } = await openRules({
    list: () => list({
      waiting: 'Automatic replies are paused.', people: [1, 2, 3, 4].map((n) => person(n, n)), estimate: { hours: 26, willExpire: 0 },
      pace: { perHour: 4, perDay: 40, sendsPerPerson: 2, leftHour: 2, leftDay: 4 },
    }),
  });
  await openDrawer();
  await page.waitForSelector('text=You can send now, but messages go out later. Automatic replies are paused.');
  await page.waitForSelector('text=Wasi cannot see DMs you typed in the Instagram app. Untick anyone you already answered there.');
  assert.equal(await page.isDisabled('#ig-past-send'), false);
  const note = () => page.innerText('#ig-past-estimate');
  assert.match(await note(), /about 26 hours/);
  const box = (n) => page.locator('[data-ig-past-id]').nth(n);
  await box(0).uncheck();
  assert.match(await note(), /about 25 hours/, 'one now, one next hour, then today is used up');
  await box(1).uncheck();
  assert.match(await note(), /about 2 hours/);
  await box(2).uncheck();
  assert.match(await note(), /about an hour/);
  await page.close();
});

test('UI: progress refreshes in place every 15 s, stops when the tab is left; Stop asks first', async () => {
  const { page, fake, row } = await openRules({ runs: [run({ waiting: 'Waiting for the hourly limit' })], clock: true });
  const box = row(ruleId).locator('[data-ig-past-run]');
  await box.getByText('42 of 120 sent, 6 skipped').waitFor();
  assert.match(await box.innerText(), /Waiting for the hourly limit/);
  assert.equal(await row(anyId).locator('[data-ig-past-run]').isVisible(), false);
  await shot(page, 'rules-progress');
  await row(ruleId).locator('[data-ig-rule-edit]').focus();
  await page.evaluate((id) => { document.querySelector(`[data-ig-rule="${id}"]`).dataset.same = '1'; }, ruleId);
  fake.runs = [run({ sent: 50, failed: 1 })];
  await page.clock.runFor(16_000);
  await box.getByText('50 of 120 sent, 6 skipped, 1 failed').waitFor();
  assert.equal(await row(ruleId).getAttribute('data-same'), '1', 'the row was not rebuilt');
  assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-ig-rule-edit')), true, 'focus kept');

  await page.click('#ig-tab-settings');
  const loads = fake.runLoads;
  await page.clock.runFor(60_000);
  assert.equal(fake.runLoads, loads, 'no polling away from the Rules tab');
  await page.click('#ig-tab-rules');
  await box.locator('[data-ig-past-stop]').click();
  await page.waitForSelector('#modal-confirm.open');
  assert.equal(fake.stops.length, 0);
  await page.click('#modal-confirm-action-btn');
  await box.getByText('Past comments stopped: 42 of 120 sent').waitFor();
  assert.deepEqual(fake.stops, ['/api/instagram/past-runs/run-1/stop']);
  assert.equal(await box.locator('[data-ig-past-stop]').isVisible(), false);
  const after = fake.runLoads;
  await page.clock.runFor(60_000);
  assert.equal(fake.runLoads, after, 'nothing running, no polling');
  await page.close();
});

test('UI: a late answer for a closed drawer or another rule is ignored', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { page, openDrawer } = await openRules({
    list: async (id) => {
      if (id === ruleId) { await gate; return list(); }
      return list({ people: [person(9, 1, { handle: 'second_rule' })] });
    },
  });
  await openDrawer();
  await page.waitForSelector('text=Checking Instagram for comments');
  assert.equal(await page.isDisabled('#ig-past-send'), true);
  await shot(page, 'loading');
  await page.click('#modal-ig-past .close-modal-btn');
  await openDrawer(anyId);
  await page.waitForSelector('text=@second_rule');
  release();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('[data-ig-past-id]').count(), 1);
  assert.equal(await page.innerText('#ig-past-rule'), 'Rule: Everyone');
  assert.equal(await page.innerText('#ig-past-send'), 'Send to 1 person');
  await page.close();
});

test('UI: a failed load can be tried again', async () => {
  const { page, fake, openDrawer } = await openRules();
  await page.route('**/past-comments**', (route) => route.fulfill({ status: 500, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":"Something broke"}' }), { times: 1 });
  await openDrawer();
  await page.waitForSelector('text=Could not load the comments: Something broke');
  assert.equal(fake.lists, 0);
  await page.click('#ig-past-retry');
  await page.waitForSelector('[data-ig-past-id]');
  await page.close();
});

test('UI: HTML in comments, handles, replies and reasons is shown as text', async () => {
  const evil = '<img src=x onerror="window.pwned=1">';
  const { page, openDrawer } = await openRules({
    list: () => list({
      people: [person(1, 1, { handle: evil, text: evil })], importError: evil, message: { publicReply: evil, dm: evil, flowName: evil },
      skipped: [{ handle: evil, text: evil, at: new Date().toISOString(), reason: evil }],
    }),
  });
  await openDrawer();
  await page.waitForSelector('[data-ig-past-id]');
  await page.click('.ig-past-left summary');
  await page.click('#ig-past-send');
  await page.waitForSelector('#modal-confirm.open');
  assert.equal(await page.locator('#modal-ig-past img, #modal-confirm img').count(), 0);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.match(await page.innerText('.ig-past-people'), /<img src=x/);
  await page.close();
});

for (const [name, width, theme] of [['phone light', 375, 'light'], ['phone dark', 375, 'dark'], ['desktop dark', 1440, 'dark']]) {
  test(`UI: the drawer fits and passes axe (${name})`, async () => {
    const long = 'x'.repeat(200);
    const { page, openDrawer } = await openRules({
      width, theme, runs: [run()],
      list: () => list({
        rule: { matchesAny: true }, importError: 'Instagram did not answer.', estimate: { hours: 60, willExpire: 2 },
        people: [person(1, 2, { text: long }), person(2, 30), person(3, 100)], message: { publicReply: 'Sent you a DM!', dm: long, flowName: null },
      }),
    });
    await page.waitForSelector('[data-ig-past-run]:visible');
    await shot(page, `rules-${name.replace(' ', '-')}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await openDrawer();
    await page.waitForSelector('[data-ig-past-id]');
    await page.click('.ig-past-left summary');
    await shot(page, `drawer-${name.replace(' ', '-')}`);
    const wide = await page.evaluate(() => [...document.querySelectorAll('#modal-ig-past .modal-box, #modal-ig-past .modal-box *')]
      .filter((el) => el.checkVisibility() && (el.getBoundingClientRect().right > innerWidth + 1 || (el.id === 'ig-past-body' && el.scrollWidth > el.clientWidth)))
      .map((el) => el.id || el.className || el.tagName));
    assert.deepEqual(wide, []);
    const small = await page.evaluate(() => [...document.querySelectorAll('#modal-ig-past button, #modal-ig-past label, #modal-ig-past summary')]
      .filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 24).map((el) => el.outerHTML.slice(0, 80)));
    assert.deepEqual(small, []);
    await page.addScriptTag({ content: AXE });
    const bad = await page.evaluate(async () => (await window.axe.run(document.getElementById('modal-ig-past'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`));
    assert.deepEqual(bad, []);
    await page.close();
  });
}
