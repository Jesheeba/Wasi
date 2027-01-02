// "What happened" and the results of an automation on Instagram > Automations and in the inbox
// (build-docs/features/instagram-what-happened.md, criterion 6), in a real browser against
// a throwaway embedded Postgres. Meta is faked.
const PORT = 4617;
const BASE = `http://127.0.0.2:${PORT}`;
process.env.ALLOWED_ORIGINS = BASE;
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const DAY = 86400000;
const AXE = fs.readFileSync(require.resolve('axe-core'), 'utf8');
const SHOTS = process.env.SHOTS_DIR; // set to keep screenshots
const EVIL = '<img src=x onerror="window.pwned=1">"\'&';
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let A; let page;
let mediaFails = false; let graph = []; let counted = 5;

const POSTS = [
  { id: '1801', caption: 'New stock: red interlock bricks. Comment PRICE for the list.', media_type: 'IMAGE', media_url: 'https://cdn.test/1.jpg', timestamp: new Date(Date.now() - 2 * DAY).toISOString() },
  { id: '1802', caption: EVIL, media_type: 'VIDEO', thumbnail_url: 'https://cdn.test/2.jpg', timestamp: new Date(Date.now() - 40 * DAY).toISOString() },
  { id: '1803', media_type: 'IMAGE', timestamp: new Date(Date.now() - 5 * DAY).toISOString() },
];
const PHOTO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#8a4b32"/><path d="M0 13h40M0 26h40M13 0v13M27 13v13M13 26v14" stroke="#d9b9a5" stroke-width="2"/></svg>';

const uid = () => crypto.randomUUID();
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
async function api(url, { method = 'GET', body, token = A.token } = {}) {
  const res = await realFetch(`${BASE}/api/instagram${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  const out = await res.json();
  assert.ok(res.status < 300, `${url}: ${res.status} ${JSON.stringify(out)}`);
  return out;
}
const text = (body, more) => ({ id: uid(), type: 'send_text', config: { body, ...more } });
const start = (over = {}) => ({ kind: 'comment', mediaId: '1801', words: ['price'], publicReply: { on: false, texts: [] }, ...over });
const doc = (over = {}) => { const s = text('It is Rs 38.'); return { name: 'Brick prices', starts: [start()], entry: s.id, steps: [s], edges: [], ...over }; };
const create = (d = doc()) => api('/automations', { method: 'POST', body: { doc: d } });
async function live(d) { const v = await create(d); return api(`/automations/${v.id}/publish`, { method: 'POST', body: { version: v.version } }); }
const get = (id) => api(`/automations/${id}`);
const rule = (over = {}) => api('/rules', { method: 'POST', body: { name: 'Old price rule', appliesTo: 'comment', mediaId: '1801', keywords: ['price'], action: 'both', replyText: 'Sent!', dmText: 'It is Rs 38 per brick.', ...over } });
async function comment(who, words = 'price please', age = DAY) {
  const at = new Date(Date.now() - age);
  const c = await one(`insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at) values ($1, $2, $3, $4, $5) returning id`, [A.id, A.accountId, uid(), who, at]);
  return one(`insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, occurred_at, created_at)
     values ($1, $2, $3, 'comment', $4, $4, $5, $6, '1801', $7, $7) returning id`, [A.id, A.accountId, c.id, uid(), who, words, at]);
}
async function until(check, what) {
  for (let i = 0; i < 80; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out: ${what}`);
}

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
    SUPABASE_URL: 'https://storage.test', SUPABASE_SERVICE_ROLE_KEY: 'k',
  });
  const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
  global.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (s.startsWith('https://storage.test')) return reply({ Key: 'x', name: 'wasi-media', signedURL: '/object/sign/x?token=signed' });
    if (!s.includes('graph.facebook.com')) return realFetch(url, opts);
    const { pathname } = new URL(s);
    graph.push(`${opts.method || 'GET'} ${pathname}`);
    if (/\/1784\/media$/.test(pathname)) return mediaFails ? reply({ error: { message: 'Down', code: 2 } }, 500) : reply({ data: POSTS });
    if (/\/1801$/.test(pathname)) return reply({ comments_count: counted });
    return reply({ data: [] });
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  const { signTeamMemberToken } = require('../src/utils/auth');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  server = createApp().listen(PORT, '127.0.0.2');
  await new Promise((r) => server.once('listening', r));
  const owner = await (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'IG automations', email: `igwhatui-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  A = { token: owner.token, id: owner.client.id };
  await pool.query("update clients set status = 'active' where id = $1", [A.id]);
  A.accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784', 'rd_bricks', $2, true) returning id", [A.id, encrypt('t')])).id;
  for (const role of ['Agent', 'Manager']) {
    A[role] = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, $2, $3, $2, 'active') returning *", [A.id, role, `igwhatui-${role}-${STAMP}@wasi.local`]));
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
  for (const t of ['ig_past_run_items', 'ig_past_runs', 'ig_sends', 'contact_flow_state', 'ig_events', 'ig_conversations', 'ig_rules']) await pool.query(`delete from ${t} where ${t === 'ig_past_run_items' ? 'true' : 'client_id = $1'}`, t === 'ig_past_run_items' ? [] : [A.id]);
  await pool.query('delete from automation_flows where client_id = $1', [A.id]);
  await pool.query("update ig_accounts set status = 'active' where client_id = $1", [A.id]);
  mediaFails = false; graph = []; counted = 5;
});
afterEach(async () => { await page?.context().close(); page = null; });

async function openTab({ width = 1440, theme = 'light', role, tab = true, touch = width < 700 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: width < 700 ? 780 : 900 }, hasTouch: touch });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000); // the page also loads outside fonts and scripts
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route('https://cdn.test/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: PHOTO }));
  await page.addInitScript(([t, th, type]) => { if (!localStorage.getItem('client_token')) { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', type); localStorage.setItem('wasi-theme', th); } },
    [role ? A[role] : A.token, theme, role ? 'team_member' : 'owner']);
  await page.goto(`${BASE}/app#instagram`);
  await page.waitForSelector('#app-shell', { state: 'visible' });
  if (tab) await page.click('#ig-tab-automations');
  return page;
}
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `what-${name}.png`) }); };
async function axe() {
  await page.evaluate(AXE);
  const bad = await page.evaluate(() => window.axe.run('#view-instagram', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
    .then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} ${n.failureSummary}`).join(' | ')}`)));
  assert.deepEqual(bad, []);
}
const noSideways = async (where) => {
  const wide = await page.evaluate(() => [...document.querySelectorAll('html, #view-instagram, .iga-page, .iga-quick, .iga-dlg-body, dialog[open]')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => `${el.className || el.tagName} ${el.scrollWidth}>${el.clientWidth}`));
  assert.deepEqual(wide, [], where);
};
const saved = () => page.waitForFunction(() => document.querySelector('.iga-saved')?.textContent === 'Saved');
const open = async (name) => { await page.getByRole('button', { name, exact: true }).click(); await page.waitForSelector('.iga-quick'); };
const btn = (name, box = page) => box.getByRole('button', { name, exact: true }).locator('visible=true').first();
const dialog = () => page.locator('#iga-dialog');

// One comment by a new person, and what came of it.
async function happened(who, { note = null, ruleId = null, status = null, reason = null, human = false, words = 'price please' } = {}) {
  const e = await comment(who, words, 3600_000);
  const c = await one('update ig_events set auto_note = $2 where id = $1 returning conversation_id as id', [e.id, note && JSON.stringify(note)]);
  if (status) await pool.query("insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, rule_id, status, reason) values ($1, $2, $3, $4, 'private', $5, $6, $7, $8, $9)", [A.id, A.accountId, c.id, e.id, status === 'sent' ? 'It is Rs 38.' : '', human ? 'human' : 'rule', ruleId, status, reason]);
  return c.id;
}
const lines = () => page.locator('.iga-did').allInnerTexts();
async function shop() {
  const v = await live();
  const { id } = await one('select id from ig_rules where flow_id = $1', [v.id]);
  await happened('nila', { ruleId: id, status: 'sent' });
  await happened('ravi', { ruleId: id, status: 'failed', reason: `${EVIL} said no` });
  await happened('meena', { note: { code: 'no_words' }, words: EVIL });
  return v;
}

test('6. The list says how many were reached; "What happened" says what and why; a row opens the chat', async () => {
  await shop();
  for (const theme of ['light', 'dark']) for (const width of [1440, 375]) {
    await openTab({ theme, width });
    await page.getByText('Reached 1 person in 30 days').waitFor();
    await axe(); await noSideways('list'); await shot(`list-${theme}-${width}`);
    await btn('What happened').focus(); await page.keyboard.press('Enter');
    await page.waitForSelector('.iga-did');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'iga-h');
    const all = (await lines()).sort();
    assert.deepEqual(all, ['Answered by "Brick prices".', 'Not answered: no automation listens for these words.', `Not answered by "Brick prices": ${EVIL} said no.`].sort());
    await axe(); await noSideways('activity'); await shot(`activity-${theme}-${width}`);
    await btn('Not answered').click();
    await page.waitForFunction(() => document.querySelectorAll('.iga-did').length === 2);
    await btn('Answered').click();
    await page.waitForFunction(() => document.querySelectorAll('.iga-did').length === 1);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.v), 'answered', 'the focus stays');
    await btn('@nila').click();
    await page.waitForSelector('#ig-layout .ig-did');
    assert.match(await page.locator('#ig-layout .ig-did').innerText(), /Answered by "Brick prices"\./);
    await axe(); await shot(`inbox-${theme}-${width}`);
    await page.click('#ig-tab-automations');
    await page.waitForSelector('.iga-did'); // still where they were
    await btn('Back to automations').click();
    await page.getByText('Reached 1 person in 30 days').waitFor();
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
});

test('6. Results on an automation, and its own people; Back returns to it', async () => {
  await shop();
  for (const [theme, width] of [['light', 1440], ['dark', 375]]) {
    await openTab({ theme, width }); await open('Brick prices');
    const card = page.locator('.iga-results');
    await card.waitFor();
    assert.match(await card.innerText(), /People reached\s+1[\s\S]*Wrote back\s+0[\s\S]*Not reached in 30 days: 1 person/);
    await card.locator('summary').click();
    assert.ok((await card.innerText()).includes(`1 person: ${EVIL} said no`));
    await axe(); await noSideways('results'); await card.scrollIntoViewIfNeeded(); await shot(`results-${theme}-${width}`);
    await btn('See each comment and message').click();
    await page.waitForFunction(() => document.querySelectorAll('.iga-did').length === 2);
    assert.match(await page.locator('.iga-head').innerText(), /People who came to "Brick prices"/);
    await btn('Back to the automation').click();
    await page.waitForSelector('.iga-quick');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'activityof');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
});

test('6. New and draft automations, an agent, a rule', async () => {
  await live(); await create(doc({ name: 'Only a draft' })); await rule();
  await openTab();
  await open('Brick prices');
  await page.getByText('Nobody has started it yet.').waitFor();
  await btn('Back to automations').click();
  await open('Only a draft');
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.iga-results').count(), 0);
  await page.context().close();
  const { id } = await one("select id from ig_rules where name = 'Old price rule'");
  await happened('nila', { ruleId: id, status: 'sent' });
  await openTab({ role: 'Agent' });
  await open('Old price rule');
  await page.getByText('Results, last 30 days').waitFor();
  await btn('See each comment and message').click();
  await page.waitForFunction(() => document.querySelectorAll('.iga-did').length === 1);
  assert.deepEqual(page.errors, []);
});

test('Link clicks: a tile with "1 of 2", what is not counted, and the line under the message (instagram-link-clicks.md)', async () => {
  await live(doc({ starts: [start({ kind: 'dm', mediaId: null })], ...(() => { const s = text('See https://evokz.in/ or https://wa.me/919800000000'); return { entry: s.id, steps: [s] }; })() }));
  const { id } = await one("select id from ig_rules where client_id = $1", [A.id]);
  for (const [who, opened] of [['asha', true], ['bala', false]]) {
    const c = await one('insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at) values ($1, $2, $3, $4, now()) returning id', [A.id, A.accountId, uid(), who]);
    const l = await one("insert into ig_links (id, client_id, url, first_opened_at) values ($1, $2, 'https://evokz.in/', case when $3 then now() end) returning id", [uid(), A.id, opened]);
    await pool.query("insert into ig_sends (client_id, account_id, conversation_id, channel, body, source, rule_id, status, extra) values ($1, $2, $3, 'dm', 'See https://evokz.in/', 'flow', $4, 'sent', $5)", [A.id, A.accountId, c.id, id, JSON.stringify({ linkButton: true, links: [l.id] })]);
  }
  for (const [width, theme] of [[1440, 'light'], [375, 'dark']]) {
    await openTab({ width, theme });
    await open('Brick prices');
    const tile = page.locator('.iga-tiles > div', { hasText: 'Opened your link' });
    await tile.waitFor();
    assert.equal(await tile.locator('dd').textContent(), '1 of 2');
    await page.getByText('Links to WhatsApp, Instagram and other apps are not counted.').waitFor();
    await noSideways(`${width}`); await axe(); await shot(`clicks-${width}`);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
  await openTab({ tab: false });
  await page.getByText('@asha').first().click();
  await page.getByText(/^Opened the link/).waitFor();
  await page.getByText('@bala').first().click();
  await page.waitForFunction(() => !/Opened the link/.test(document.querySelector('#view-instagram').innerText) && /See https/.test(document.querySelector('#view-instagram').innerText));
  assert.ok(!(await page.locator('#view-instagram').innerText()).includes('/l/'), 'the counted address is never shown');
  assert.deepEqual(page.errors, []);
});

test('6. Older ones, nothing yet, and no connection', async () => {
  await live();
  await openTab();
  await btn('What happened').click();
  await page.getByText('No comments or messages in the last 30 days.').waitFor();
  await btn('Not answered').click();
  await page.getByText('Nothing was left without an answer').waitFor();
  await axe();
  await btn('Back to automations').click();
  for (let i = 0; i < 35; i++) await happened(`p${i}`, { note: { code: 'no_words' } });
  await btn('What happened').click();
  await page.waitForFunction(() => document.querySelectorAll('.iga-did').length === 30);
  await page.route('**/automations/activity**', (r) => r.abort());
  await btn('Show older').click();
  await page.getByText('Could not load more. Try again.').waitFor();
  assert.equal((await lines()).length, 30, 'what was there stays');
  await page.unroute('**/automations/activity**');
  await btn('Show older').click();
  await page.waitForFunction(() => document.querySelectorAll('.iga-did').length === 35);
  assert.equal(await page.getByRole('button', { name: 'Show older' }).count(), 0);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.iga-open')].indexOf(document.activeElement)), 30, 'on the first new one');
  await btn('Back to automations').click();
  await page.route('**/automations/activity**', (r) => r.abort());
  await btn('What happened').click();
  await page.getByText('This could not be loaded').waitFor();
  await axe();
  await page.unroute('**/automations/activity**');
  await btn('Try again').click();
  await page.waitForFunction(() => document.querySelectorAll('.iga-did').length === 30);
  assert.deepEqual(page.errors, []);
});

test('Emails: a tile, the download (not for an Agent), and the address in the inbox (instagram-ask-email.md)', async () => {
  const q = { id: uid(), type: 'ask_whatsapp_number', config: { collect: 'email', body: 'Your email?' } }; const s = text('The guide');
  await live(doc({ starts: [start({ kind: 'dm', mediaId: null })], entry: q.id, steps: [q, s], edges: [{ from: q.id, to: s.id, type: 'always' }] }));
  const { id, flow_id: flow } = await one('select id, flow_id from ig_rules where client_id = $1', [A.id]);
  const c = await one("insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at, email, email_at) values ($1, $2, $3, 'asha', now(), 'asha@example.com', now()) returning id", [A.id, A.accountId, uid()]);
  await pool.query("insert into ig_sends (client_id, account_id, conversation_id, channel, body, source, rule_id, status) values ($1, $2, $3, 'dm', 'Your email?', 'flow', $4, 'sent')", [A.id, A.accountId, c.id, id]);
  await pool.query(`insert into flow_events (client_id, flow_id, ig_conversation_id, event_type, detail) values ($1, $2, $3, 'reply_captured', '{"email":{"address":"asha@example.com"}}')`, [A.id, flow, c.id]);
  await openTab();
  await open('Brick prices');
  const tile = page.locator('.iga-tiles > div', { hasText: 'Gave their email' });
  await tile.waitFor();
  assert.equal(await tile.locator('dd').textContent(), '1');
  assert.equal(await page.getByText('Gave their number').count(), 0);
  const [file] = await Promise.all([page.waitForEvent('download'), btn('Download all emails').click()]);
  assert.equal(file.suggestedFilename(), 'instagram-emails.csv');
  assert.match(fs.readFileSync(await file.path(), 'utf8'), /asha@example\.com,asha,\d{4}-\d\d-\d\d,Brick prices/);
  await noSideways('emails'); await axe(); await shot('emails-1440');
  assert.deepEqual(page.errors, []);
  await page.context().close();
  await openTab({ role: 'Agent' });
  await open('Brick prices');
  await page.getByText('Gave their email').waitFor();
  assert.equal(await page.getByText('Download all emails').count(), 0);
  await page.context().close();
  await openTab({ tab: false });
  await page.getByText('@asha').first().click();
  await page.getByText('asha@example.com').waitFor();
  await shot('emails-inbox');
  assert.deepEqual(page.errors, []);
});
