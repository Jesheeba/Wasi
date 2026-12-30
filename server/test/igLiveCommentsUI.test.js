// "Comments on my live video" on Instagram > Automations
// (build-docs/features/instagram-live-comments.md, criterion 6), in a real browser against
// a throwaway embedded Postgres. Meta is faked.
const PORT = 4616;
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
    body: JSON.stringify({ businessName: 'IG automations', email: `igliveui-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  A = { token: owner.token, id: owner.client.id };
  await pool.query("update clients set status = 'active' where id = $1", [A.id]);
  A.accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784', 'rd_bricks', $2, true) returning id", [A.id, encrypt('t')])).id;
  for (const role of ['Agent', 'Manager']) {
    A[role] = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, $2, $3, $2, 'active') returning *", [A.id, role, `igliveui-${role}-${STAMP}@wasi.local`]));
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
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `iga-${name}.png`) }); };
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

const answer = (event, person, status = 'sent', reason = null, code = null, ruleId = null) => one(`insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, rule_id, status, reason, extra)
  values ($1, $2, $3, $4, 'private', 'x', 'rule', $5, $6, $7, $8) returning id`, [A.id, A.accountId, person, event, ruleId, status, reason, JSON.stringify({ live: 'live9', ...(code && { code }) })]);
async function liveComment(who, { media = 'live9', state = null, minutes = 1 } = {}) {
  const at = new Date(Date.now() - minutes * 60000);
  const c = await one('insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at) values ($1, $2, $3, $4, $5) returning id', [A.id, A.accountId, uid(), who, at]);
  const e = await one(`insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, occurred_at, created_at, auto_state)
     values ($1, $2, $3, 'live_comment', $4, $4, $5, 'price please', $6, $7, $7, $8) returning id`, [A.id, A.accountId, c.id, uid(), who, media, at, state]);
  return [e.id, c.id];
}
const saleDoc = () => doc({ name: 'Live sale', starts: [start({ kind: 'live', mediaId: null })] });

test('6. From nothing to live in at most 6 clicks, with the keyboard, light and dark', async () => {
  for (const theme of ['light', 'dark']) {
    await openTab({ theme });
    let clicks = 0;
    const press = async (locator) => { clicks += 1; await locator.focus(); await page.keyboard.press('Enter'); };
    await press(page.locator('[data-act="new"]').first());
    await page.waitForSelector('.iga-other');
    await press(page.locator('[data-act="pickother"][data-v="live"]'));
    await page.waitForSelector('.iga-quick');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.f), 'words:0', 'ready to type the word');
    await page.keyboard.type('price');
    await saved();
    const all = await page.locator('.iga-quick').innerText();
    assert.match(all, /When someone comments on your live/);
    assert.match(all, /only while you are live/);
    assert.match(all, /Up to 300 people per live/);
    assert.ok(!/Reply under the comment/.test(all), 'no public reply');
    assert.match(await page.locator('.iga-side .iga-screen').innerText(), /Your live video[\s\S]*Price please/);
    await axe(); await noSideways('form'); await shot(`live-form-${theme}`);
    await press(btn('Go live'));
    await page.waitForSelector('dialog[open] footer .btn-primary');
    await axe();
    await press(page.locator('dialog[open] footer .btn-primary'));
    await page.getByText('It answers when you go live on Instagram.').waitFor();
    await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => /automations\/[^/]+\/live$/.test(e.name)));
    assert.ok(clicks <= 6, `${clicks} clicks`);
    const r = await one("select applies_to, keywords, media_id, reply_text from ig_rules where client_id = $1 and enabled", [A.id]);
    assert.deepEqual(r, { applies_to: 'live', keywords: ['price'], media_id: null, reply_text: null });
    assert.deepEqual(page.errors, []);
    await page.context().close();
    await pool.query('delete from ig_rules where client_id = $1', [A.id]); await pool.query('delete from automation_flows where client_id = $1', [A.id]);
  }
});

test('Test plays a live comment, and only this start answers it', async () => {
  await live(doc({ name: 'Posts', starts: [start({ mediaId: null, words: ['*'] })] }));
  await create(saleDoc());
  await openTab(); await open('Live sale');
  await btn('Test').click();
  await dialog().getByLabel('Your comment').fill('hello');
  await btn('Comment', dialog()).click();
  assert.match(await dialog().innerText(), /Does not start: none of your words/);
  await btn('Start again', dialog()).click();
  await dialog().getByLabel('Your comment').fill('price?');
  await btn('Comment', dialog()).click();
  assert.match(await dialog().innerText(), /Starts[\s\S]*It is Rs 38\./);
});

test('Instagram not told yet: "Turn it on" asks it', async () => {
  await pool.query("update ig_accounts set webhook_fields = 'comments' where client_id = $1", [A.id]);
  await create(saleDoc());
  await openTab(); await open('Live sale');
  await page.getByText('Comments on your live do not reach Wasi yet.').waitFor();
  await axe();
  await btn('Turn it on').click();
  await page.getByText('Done. Comments on your live reach Wasi now.').waitFor();
  await page.getByText('Comments on your live do not reach Wasi yet.').waitFor({ state: 'detached' });
  assert.ok(graph.some((g) => /POST .*subscribed_apps/.test(g)));
});

test('During the live the page counts; afterwards it says who was missed and why', async () => {
  const v = await live(saleDoc());
  const r = await one('select id from ig_rules where client_id = $1', [A.id]);
  await openTab({ width: 375 }); await open('Live sale');
  assert.equal(await page.locator('[data-part="live"]').innerText(), '', 'no live yet: nothing is said');
  for (const who of ['a', 'b']) await answer(...await liveComment(who), 'sent', null, null, r.id);
  await liveComment('c', { state: 'new' });
  await page.reload(); await page.click('#ig-tab-automations'); await open('Live sale');
  await page.getByText('Live now: 2 sent, 1 waiting').waitFor();
  await axe(); await noSideways('live now, phone'); await shot('live-now-375');
  await pool.query("delete from ig_events where auto_state = 'new' and client_id = $1", [A.id]);
  await answer(...await liveComment('d'), 'skipped', `${EVIL} ended`, 'live_ended', r.id);
  await pool.query("update ig_events set created_at = now() - interval '2 hours' where client_id = $1", [A.id]);
  await page.reload(); await page.click('#ig-tab-automations'); await open('Live sale');
  await page.getByText('Your last live, 2 hours ago: sent to 2 people').waitFor();
  await page.getByText('1 person not reached').click();
  assert.match(await page.locator('#iga-live-missed').innerText(), /1 person: .* ended/);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  await axe(); await noSideways('after, phone'); await shot('live-after-375');
  assert.deepEqual(page.errors, []);
  assert.ok(v.id);
});

test('Inbox and Rules: "Live comment" with a private reply only; the rule opens as an automation', async () => {
  await live(saleDoc());
  await liveComment('nila');
  await openTab({ tab: false });
  await page.getByText('nila').first().click();
  await btn('Reply in DM').waitFor();
  assert.match(await page.locator('.ig-msg.ig-in').innerText(), /Live comment/i);
  assert.equal(await page.getByRole('button', { name: 'Reply publicly' }).count(), 0);
  assert.equal(await page.locator('.ig-msg button').filter({ hasText: /Hide|Delete/ }).count(), 0);
  await page.click('#ig-tab-rules');
  await page.getByRole('cell', { name: 'Live video', exact: true }).waitFor();
  await btn('Open automation').click();
  await page.getByText('When someone comments on your live').waitFor();
});

test('An agent sees the numbers and changes nothing', async () => {
  await live(saleDoc());
  const r = await one('select id from ig_rules where client_id = $1', [A.id]);
  await answer(...await liveComment('a'), 'sent', null, null, r.id);
  await openTab({ role: 'Agent' }); await open('Live sale');
  await page.getByText('Live now: 1 sent, 0 waiting').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Go live' }).count(), 0);
});
