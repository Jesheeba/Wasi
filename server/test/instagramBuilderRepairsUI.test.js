// Instagram flow builder, phase 0 (screens): typing in the canvas, the trigger
// box, the add-step menu, the delete warnings and the past-comments note.
// Real browser against a throwaway embedded Postgres; Meta faked. Needs
// flow-editor/dist (npm run build in flow-editor/).
const PORT = 4042;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const AXE = fs.readFileSync(require.resolve('axe-core'), 'utf8');
const SHOTS = process.env.SHOTS_DIR; // set to keep screenshots
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let token; let clientId;

const call = async (url, body, method = 'POST') => {
  const res = await realFetch(`${BASE}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  assert.ok(res.status < 300, `${url}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
};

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
    body: JSON.stringify({ businessName: 'IG repairs', email: `igrep-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  token = owner.token; clientId = owner.client.id;
  await pool.query("update clients set status = 'active' where id = $1", [clientId]);
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784', 'rd_bricks', $2, true)", [clientId, encrypt('t')]);
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

async function newPage({ width = 1500, theme = 'light' } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  page.setDefaultTimeout(10000);
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate(([t, th]) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); localStorage.setItem('wasi-theme', th); }, [token, theme]);
  return page;
}
async function openApp(hash, opts) {
  const page = await newPage(opts);
  await page.goto(`${BASE}/app#${hash}`);
  await page.reload();
  await page.waitForSelector('#app-shell', { state: 'visible' });
  return page;
}
// The canvas on its own page: the same app the CRM shows in its iframe.
async function openCanvas(flow, opts) {
  const page = await newPage(opts);
  await page.goto(`${BASE}/flow-editor/?flow=${flow.id}`);
  await page.locator('.wf-palette-item').first().waitFor();
  return page;
}
const newFlow = (name, channel = 'instagram') => call('/api/automation-flows', { name: `${name} ${STAMP}`, channel });
const addStep = (flow, type, config, position) => call(`/api/automation-flows/${flow.id}/nodes`, { type, config, position });
const stored = async (id) => (await pool.query('select config from flow_nodes where id = $1', [id])).rows[0]?.config;
const addIgRule = async (flow, name, over = {}) => (await pool.query(
  "insert into ig_rules (client_id, name, applies_to, keywords, action, flow_id, enabled) values ($1, $2, $3, $4, 'start_flow', $5, $6) returning id",
  [clientId, name, over.applies || 'comment', over.keywords || ['fees', 'price'], flow.id, over.enabled ?? true]
)).rows[0].id;
async function until(check, what) {
  for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out: ${what}`);
}
const BUTTONS = { body: 'Pick one', buttons: [{ id: 'b1', title: '' }, { id: 'b2', title: '' }] };
const view = (page) => page.locator('.react-flow__viewport').evaluate((el) => el.style.transform);
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
async function axe(page, selector) {
  await page.evaluate(AXE);
  const bad = await page.evaluate((s) => window.axe.run(s, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
    .then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)), selector);
  assert.deepEqual(bad, []);
}

test('Typing: button names keep focus and every letter; the canvas does not reload or move', async () => {
  const flow = await newFlow('Typing');
  const step = await addStep(flow, 'send_interactive_buttons', BUTTONS);
  const page = await openCanvas(flow);
  await page.click('.react-flow__controls-zoomout');
  await page.waitForTimeout(300);
  const before = await view(page);
  await page.evaluate(() => { document.querySelector('.wf-card').dataset.sameCard = 'yes'; });
  await page.getByLabel('Button 1 name').click();
  await page.keyboard.type('Course fees', { delay: 90 }); // longer than one save
  assert.equal(await page.getByLabel('Button 1 name').inputValue(), 'Course fees');
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  await page.getByLabel('Button 2 name').fill('Demo');
  await until(async () => { const c = await stored(step.id); return c.buttons[0].title === 'Course fees' && c.buttons[1].title === 'Demo'; }, 'both names saved');
  await page.getByText('All changes saved').waitFor();
  assert.equal(await view(page), before, 'zoom and position stay');
  assert.equal(await page.locator('.wf-card[data-same-card="yes"]').count(), 1, 'the card was never rebuilt');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Button 2 name');
  await page.close();
});

test('Typing: numbers, shares and text on other steps keep focus too', async () => {
  const flow = await newFlow('Fields');
  const buttons = await addStep(flow, 'send_interactive_buttons', BUTTONS, { x: 0, y: 0 });
  const wait = await addStep(flow, 'delay', { duration_minutes: 5 }, { x: 420, y: 0 });
  const split = await addStep(flow, 'randomizer', { paths: [{ id: 'p1', label: 'A', weight: 50 }, { id: 'p2', label: 'B', weight: 50 }] }, { x: 420, y: 200 });
  const text = await addStep(flow, 'send_text', { body: '' }, { x: 0, y: 420 });
  const page = await openCanvas(flow);
  const type = async (locator, value) => {
    await locator.click(); await page.keyboard.press('Control+A');
    await page.keyboard.type(value, { delay: 60 });
    assert.equal(await locator.inputValue(), value);
  };
  // No pause between fields: each is typed while the one before is being saved.
  await type(page.getByLabel('Message text').nth(1), 'Our fees are Rs 5,000 for the course');
  await type(page.getByLabel('Timeout (minutes)'), '120');
  await type(page.getByLabel('Duration (minutes)'), '45');
  await type(page.getByLabel('Share (%)').first(), '30');
  await type(page.getByLabel('Path name').first(), 'Evening');
  await until(async () => (await stored(buttons.id)).timeout_minutes === 120 && (await stored(wait.id)).duration_minutes === 45
    && (await stored(text.id)).body === 'Our fees are Rs 5,000 for the course'
    && JSON.stringify((await stored(split.id)).paths[0]) === JSON.stringify({ id: 'p1', label: 'Evening', weight: 30 }), 'every field saved');
  assert.deepEqual((await stored(buttons.id)).buttons, BUTTONS.buttons, 'nothing else on the step changed');
  await page.close();
});

test('Typing while a save is on its way is kept, and is saved after it', async () => {
  const flow = await newFlow('Slow');
  const step = await addStep(flow, 'send_interactive_buttons', BUTTONS);
  const page = await openCanvas(flow);
  const sent = []; let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/nodes/*', async (route) => {
    sent.push(route.request().postDataJSON().config);
    if (sent.length === 1) await held;
    await route.continue();
  });
  await page.getByLabel('Button 1 name').click();
  await page.keyboard.type('Fe');
  await until(async () => sent.length === 1, 'first save sent');
  await page.keyboard.type('es', { delay: 50 });
  await page.getByLabel('Message text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' please');
  release();
  await until(async () => { const c = await stored(step.id); return c.buttons[0].title === 'Fees' && c.body === 'Pick one please'; }, 'later text saved');
  await page.getByText('All changes saved').waitFor();
  assert.equal(await page.getByLabel('Button 1 name').inputValue(), 'Fees');
  assert.equal(await page.getByLabel('Message text').inputValue(), 'Pick one please');
  await page.close();
});

test('A failed save is shown, the text stays, and Try again saves it', async () => {
  const flow = await newFlow('Fail');
  const step = await addStep(flow, 'send_text', { body: 'Old' });
  const page = await openCanvas(flow);
  let broken = true;
  await page.route('**/nodes/*', (route) => (broken ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Internal server error"}' }) : route.continue()));
  await page.getByLabel('Message text').fill('New text');
  const alert = page.getByRole('alert').filter({ hasText: 'Not saved' });
  await alert.waitFor();
  assert.equal(await page.getByLabel('Message text').inputValue(), 'New text');
  assert.equal((await stored(step.id)).body, 'Old');
  broken = false;
  await alert.getByRole('button', { name: 'Try again' }).click();
  await until(async () => (await stored(step.id)).body === 'New text', 'saved after Try again');
  await alert.waitFor({ state: 'detached' });
  await page.close();
});

test('Trigger box: an Instagram flow lists its Instagram rules and opens the Rules page; no keyword box', async () => {
  const flow = await newFlow('Trigger');
  await addStep(flow, 'send_text', { body: 'Hi' });
  await addIgRule(flow, 'Fees comments');
  await addIgRule(flow, 'Mentions', { applies: 'story_mention', keywords: ['*'], enabled: false });
  const page = await openApp('automation');
  await page.click('#automation-tab-flows');
  await page.click(`[data-flow-id="${flow.id}"]`);
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  const bar = frame.locator('.wf-trigger-bar');
  await bar.waitFor();
  assert.equal(await frame.locator('#wf-trigger-input').count(), 0);
  const items = await bar.locator('li').allInnerTexts();
  assert.equal(items.length, 2);
  assert.match(items.join('\n'), /Fees comments[\s\S]*On[\s\S]*Comment: fees, price/);
  assert.match(items.join('\n'), /Mentions[\s\S]*Off[\s\S]*Story mention/);
  await shot(page, 'trigger-crm');
  await bar.getByRole('button', { name: 'Open Instagram rules' }).click();
  await page.waitForSelector('#view-instagram.active');
  await page.locator('#ig-rules [data-ig-rule]', { hasText: 'Fees comments' }).waitFor();
  assert.equal(await page.locator('#modal-bot-flow-editor.open').count(), 0);
  await page.close();
});

test('Trigger box: no rule yet says so; phone width, dark and accessibility hold; WhatsApp keeps its keyword box', async () => {
  const flow = await newFlow('Lonely');
  await addStep(flow, 'send_interactive_buttons', BUTTONS);
  let page = await openCanvas(flow, { width: 375, theme: 'dark' });
  assert.match(await page.locator('.wf-trigger-bar').innerText(), /No Instagram rule starts this flow yet/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 375);
  await axe(page, '.wf-trigger-bar');
  await axe(page, '.wf-topbar');
  await shot(page, 'trigger-375-dark');
  await page.close();
  await addIgRule(flow, 'A rule with a very long name that has to wrap on a phone screen somewhere', { keywords: ['one', 'two', 'three', 'four', 'averyveryverylongkeyword'] });
  for (const theme of ['light', 'dark']) {
    page = await openCanvas(flow, { width: 375, theme });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 375);
    await axe(page, '.wf-trigger-bar');
    await shot(page, `trigger-375-${theme}-rule`);
    await page.close();
  }
  const wa = await newFlow('WA', 'whatsapp');
  page = await openCanvas(wa);
  assert.equal(await page.locator('#wf-trigger-input').count(), 1);
  assert.equal(await page.getByText('Open Instagram rules').count(), 0);
  await page.close();
});

test('Add-step menu: dragging a line to empty canvas offers only steps of the flow\'s channel', async () => {
  for (const [channel, gone, there] of [['instagram', ['Send Template', 'Send Form', 'Send List', 'Set Opt-In', 'AI step'], 'Ask for WhatsApp number'], ['whatsapp', ['Ask for WhatsApp number'], 'Send Template']]) {
    const flow = await newFlow(`Menu ${channel}`, channel);
    await addStep(flow, 'send_text', { body: 'Hi' }, { x: 0, y: 0 });
    const page = await openCanvas(flow);
    const from = await page.locator('[data-handleid="always"]').boundingBox();
    const pane = await page.locator('.wf-canvas').boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(pane.x + pane.width - 300, pane.y + 60, { steps: 8 });
    await page.mouse.up();
    const labels = await page.locator('.wf-add-node-menu button').allInnerTexts();
    for (const g of gone) assert.equal(labels.includes(g), false, `${channel}: ${g}`);
    assert.ok(labels.includes(there), labels.join('|'));
    await page.locator('.wf-add-node-menu button', { hasText: /^Delay$/ }).click();
    await until(async () => (await call(`/api/automation-flows/${flow.id}`, undefined, 'GET')).edges.length === 1, 'step and branch added');
    await page.locator('.wf-card-type', { hasText: 'Delay' }).waitFor();
    await page.close();
  }
});

test('Flow list and delete: Instagram rules are shown, and named before the flow is deleted', async () => {
  const flow = await newFlow('Delete me');
  await addIgRule(flow, 'Fees <b>comments</b>');
  const page = await openApp('automation');
  await page.click('#automation-tab-flows');
  const row = page.locator(`[data-flow-id="${flow.id}"]`);
  await row.waitFor();
  assert.match(await row.innerText(), /Comment: fees, price/);
  assert.equal(await row.locator('[title="No rule starts this flow"]').count(), 0);
  // A rule made after this list was loaded must be named as well.
  await addIgRule(flow, 'Late DM rule', { applies: 'dm', keywords: ['*'] });
  await row.locator('[data-delete-flow]').click();
  await page.waitForSelector('#modal-confirm.open');
  const text = await page.locator('#modal-confirm').innerText();
  assert.match(text, /These 2 rules start it and will also be deleted/);
  assert.match(text, /Fees <b>comments<\/b> \(Instagram\)/);
  assert.match(text, /Late DM rule \(Instagram\)/);
  await shot(page, 'delete-confirm');
  await page.close();

  // The canvas has its own delete button.
  await call('/api/automation-rules', { title: 'Keyword rule', trigger: 'hello', flow_id: (await newFlow('WA delete', 'whatsapp')).id });
  const wa = (await call('/api/automation-flows', undefined, 'GET')).find((f) => f.name.startsWith('WA delete'));
  for (const [f, names] of [[flow, ['Fees <b>comments</b>', 'Late DM rule']], [wa, ['Keyword rule']]]) {
    const canvas = await openCanvas(f);
    const asked = new Promise((r) => canvas.once('dialog', async (d) => { const m = d.message(); await d.dismiss(); r(m); }));
    await canvas.getByRole('button', { name: 'Delete Flow' }).click();
    const message = await asked;
    for (const n of names) assert.ok(message.includes(n), message);
    await canvas.close();
  }
  assert.equal((await pool.query('select count(*)::int as n from automation_flows where id = $1', [flow.id])).rows[0].n, 1, 'dismissed: not deleted');
});

test('Past comments: says when Instagram shared fewer comments than it counts', async () => {
  await pool.query("insert into ig_rules (client_id, name, applies_to, keywords, action, dm_text) values ($1, 'Older people', 'comment', '{older}', 'private_reply', 'Rs 38')", [clientId]);
  const page = await openApp('instagram');
  await page.waitForSelector('#ig-page-tabs:not([hidden])');
  await page.click('#ig-tab-rules');
  let onInstagram;
  const note = page.locator('#ig-past-body .alert-info', { hasText: 'Instagram counts' });
  await page.route('**/api/instagram/rules/*/past-comments**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
    body: JSON.stringify({
      rule: { id: 'x', name: 'Older people', action: 'private_reply', matchesAny: false, version: 'v1' }, blocked: null, imported: 0, importError: null, people: [], skipped: [],
      message: { publicReply: null, dm: 'Rs 38', flowName: null }, pace: { perHour: 30, perDay: 200, sendsPerPerson: 1 }, estimate: { hours: 0, willExpire: 0 }, running: null, ...(onInstagram === undefined ? {} : { onInstagram }),
    }),
  }));
  for (const [value, expected] of [
    [{ counted: 7, shared: 4 }, 'Instagram counts 7 comments and replies on this post, but shared only 4 with Wasi. The others may be hidden: open the post in the Instagram app and look under "View hidden comments", then open this list again.'],
    [{ counted: 4, shared: 4 }, null], [{ counted: 3, shared: 4 }, null], [null, null], [undefined, null],
  ]) {
    onInstagram = value;
    await page.locator('[data-ig-rule]', { hasText: 'Older people' }).locator('[data-ig-past-open]').click();
    await page.locator('#ig-past-body').getByText('Nobody to send to').waitFor();
    assert.equal(await note.count(), expected ? 1 : 0, JSON.stringify(value));
    if (expected) { assert.equal((await note.innerText()).trim(), expected); await shot(page, 'past-note'); }
    await page.click('#modal-ig-past .close-modal-btn');
  }
  await page.close();
});

test('Instagram inbox: a person who wrote STOP is marked in the header; others are not', async () => {
  const account = (await pool.query('select id from ig_accounts where client_id = $1', [clientId])).rows[0].id;
  const conv = async (person, optedOut) => (await pool.query(
    'insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at, last_inbound_at, opted_out_at) values ($1, $2, $3, $3, now(), now(), $4) returning id',
    [clientId, account, person, optedOut ? new Date() : null]
  )).rows[0].id;
  const stopped = await conv('stopped_one', true);
  const other = await conv('other_one', false);
  const page = await openApp('instagram');
  const note = page.locator('.ig-thread-head').getByText('Wrote STOP: gets no automatic messages. You can still reply yourself.', { exact: true });
  await page.click(`[data-ig-conv="${stopped}"]`);
  await note.waitFor();
  assert.equal(await page.isEnabled('#ig-reply-text'), true);
  await shot(page, 'stop-note');
  await page.click(`[data-ig-conv="${other}"]`);
  await page.locator('.ig-thread-head', { hasText: '@other_one' }).waitFor();
  assert.equal(await note.count(), 0);
  await page.close();
});
