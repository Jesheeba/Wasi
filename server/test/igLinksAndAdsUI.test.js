// Starts "My link or QR code" and "My Instagram ad" on Instagram > Automations
// (build-docs/features/instagram-links-and-ads.md, criteria 5 and 7), in a real browser against
// a throwaway embedded Postgres. Meta is faked.
const PORT = 4615;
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
    body: JSON.stringify({ businessName: 'IG automations', email: `iglinksui-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  A = { token: owner.token, id: owner.client.id };
  await pool.query("update clients set status = 'active' where id = $1", [A.id]);
  A.accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784', 'rd_bricks', $2, true) returning id", [A.id, encrypt('t')])).id;
  for (const role of ['Agent', 'Manager']) {
    A[role] = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, $2, $3, $2, 'active') returning *", [A.id, role, `iglinksui-${role}-${STAMP}@wasi.local`]));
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
const PDF = { name: 'Prices.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 price list') };

const link = (key) => ({ kind: 'link', mediaId: null, words: [], key, publicReply: { on: false, texts: [] } });
async function cameFromAd(id, title) {
  const c = await one("insert into ig_conversations (client_id, account_id, ig_user_id, handle) values ($1, $2, $3, 'nila') returning id", [A.id, A.accountId, uid()]);
  await pool.query("insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, text, referral) values ($1, $2, $3, 'dm', $4, 'hi', $5)",
    [A.id, A.accountId, c.id, uid(), JSON.stringify({ type: 'ad', key: id, title, photo: 'https://cdn.test/ad.jpg' })]);
}
const setAccount = (starters, fields) => pool.query('update ig_accounts set ice_breakers = $2, webhook_fields = $3 where client_id = $1', [A.id, starters && JSON.stringify(starters), fields]);

test('7. A link for an automation that is live already: 4 clicks, and the comment start stays', async () => {
  await setAccount(['What do you offer?'], 'comments,messaging_referral');
  const v = await live(doc());
  await openTab();
  let clicks = 0;
  const click = async (l) => { clicks += 1; await l.click(); };
  await click(btn('Brick prices'));
  await click(btn('Also start from a link or QR code'));
  assert.equal(await page.locator('.iga-linktext').innerText(), 'https://ig.me/m/rd_bricks?ref=brick-prices');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'copylink');
  await saved();
  await click(btn('Publish changes'));
  await click(btn('Publish changes', dialog()));
  await page.waitForSelector('text=Your changes are live.');
  assert.equal(clicks, 4);
  assert.deepEqual((await get(v.id)).doc.starts.map((s) => [s.kind, s.key, s.words]), [['comment', undefined, ['price']], ['link', 'brick-prices', ['*']]]);
  assert.equal(await page.locator('text=It answers after you go live').count(), 0);
  assert.equal(await page.locator('.iga-note-warn').count(), 0, 'nothing is missing');
  assert.equal(await page.locator('[data-f="words:0"]').inputValue(), 'price');
  assert.ok(await page.locator('text=Also when someone sends the same word as a message').count(), 'the rest of the form is unchanged');
  await axe(); await noSideways('live link');
  await shot('link-live');
  assert.deepEqual(page.errors, []);
});

test('A new automation from a link: suggested name, typing follows, the QR code is a real picture', async () => {
  await setAccount(['Hi'], 'messaging_referral');
  await live(doc({ name: 'Old', starts: [link('my-link')] }));
  await openTab();
  await page.waitForSelector('text=opens your link "my-link"');
  await btn('New automation').click();
  await shot('link-pick');
  await page.click('[data-act="pickother"][data-v="link"]');
  const text_ = page.locator('.iga-linktext');
  assert.match(await text_.innerText(), /ref=my-link-2$/, 'the name of another link is not suggested');
  await page.fill('[data-f="key:0"]', 'Price List 2026 \u0BB5\u0BBF\u0BB2\u0BC8');
  await page.waitForFunction(() => /ref=price-list-2026$/.test(document.querySelector('.iga-linktext').textContent));
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="qr"]')]);
  assert.equal(file.suggestedFilename(), 'instagram-qr-price-list-2026.png');
  const png = fs.readFileSync(await file.path());
  assert.equal(png.toString('latin1', 1, 4), 'PNG');
  assert.ok(png.readUInt32BE(16) >= 800, 'big enough to print');
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'qr.png'), png);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await btn('Copy link').click();
  await page.waitForSelector('text=Link copied');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://ig.me/m/rd_bricks?ref=price-list-2026');
  await page.fill('[data-f="key:0"]', '');
  await page.waitForSelector('text=Your link shows here when it has a name.');
  await saved();
  await btn('Go live').click();
  await page.waitForSelector('text=1 thing to fix before going live');
  await btn('Fix', dialog()).click().catch(() => page.click('[data-act="fix"]'));
  assert.equal(await page.evaluate(() => document.activeElement.dataset.f), 'key:0');
  assert.deepEqual(page.errors, []);
});

test('A renamed live link says that it does not answer yet', async () => {
  await live(doc({ starts: [link('bio')] }));
  await openTab();
  await open('Brick prices');
  const note = page.locator('text=It answers after you go live');
  assert.equal(await note.count(), 0);
  await page.fill('[data-f="key:0"]', 'new-name');
  await note.waitFor();
  await saved();
  assert.equal(await note.count(), 1);
  await btn('Publish changes').click();
  await btn('Publish changes', dialog()).click();
  await page.waitForSelector('text=Your changes are live.');
  assert.equal(await note.count(), 0);
  assert.deepEqual(page.errors, []);
});

test('A second link gets its own name, and the first one can be removed', async () => {
  await openTab();
  await btn('Pick a post').click();
  await page.click('[data-act="pickother"][data-v="link"]');
  await btn('Add another link').click();
  assert.deepEqual((await page.locator('.iga-linktext').allInnerTexts()).map((t) => t.split('ref=')[1]), ['my-link', 'my-link-2']);
  await btn('Remove the link my-link').click();
  assert.match(await page.locator('.iga-linktext').innerText(), /ref=my-link-2$/);
  await saved();
  assert.deepEqual(page.errors, []);
});

test('The Rules tab shows a link start and opens its automation', async () => {
  await live(doc({ starts: [link('bio')] }));
  await openTab();
  await page.click('[data-ig-tab="rules"]');
  const row = page.locator('[data-ig-rule]');
  await row.waitFor();
  assert.equal(await row.locator('[data-ig-rule-toggle], [data-ig-rule-edit], [data-ig-rule-delete]').count(), 0);
  await row.getByRole('button', { name: 'Open automation' }).click();
  await page.waitForSelector('.iga-linktext');
  assert.deepEqual(page.errors, []);
});

test('5. A missing starter question and a missing link setting are said, and one button solves each', async () => {
  await setAccount(null, 'comments,mentions,messages');
  await live(doc({ name: 'Link', starts: [link('bio')] }));
  await openTab();
  await open('Link');
  await page.waitForSelector('text=New people do not get this yet.');
  await axe();
  await shot('link-warnings');
  await btn('Add one').click();
  await page.waitForFunction(() => !document.body.innerText.includes('New people do not get this yet.'));
  assert.deepEqual((await one('select ice_breakers from ig_accounts where client_id = $1', [A.id])).ice_breakers, ['What do you offer?']);
  await btn('Turn it on').click();
  await page.waitForFunction(() => !document.body.innerText.includes('People who already chatted with you do not get this yet.'));
  assert.deepEqual(page.errors, []);
});

test('An ad: "any ad" first, or one that people came from, with its title as plain text', async () => {
  await cameFromAd('555', EVIL);
  await cameFromAd('777', 'Diwali offer');
  await openTab();
  await btn('Pick a post').click();
  await page.click('[data-act="pickother"][data-v="ad"]');
  const ad = (name) => page.locator('.iga-ad', { hasText: name });
  assert.equal(await ad('Any ad').getAttribute('aria-pressed'), 'true');
  await ad('Diwali offer').click();
  assert.equal(await ad('Diwali offer').getAttribute('aria-pressed'), 'true');
  await saved();
  await axe();
  await shot('ad');
  await btn('Go live').click();
  await btn('Go live', dialog()).click();
  await page.waitForSelector('text=It is live.');
  await page.click('[data-act="list"]');
  await page.waitForSelector('text=Someone comes from your ad');
  const { automations } = await api('/automations');
  assert.equal(automations[0].starts[0].key, '777');
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.deepEqual(page.errors, []);
});

test('Test: "They open your link" runs it; the comment start is still there to try', async () => {
  await live(doc({ starts: [start(), link('bio')] }));
  await openTab();
  await open('Brick prices');
  await btn('Test').click();
  await page.click('.iga-chips button:has-text("opens your link")');
  await page.waitForSelector('#iga-dialog :text("They open your link.")');
  await page.waitForSelector('#iga-dialog :text("It is Rs 38.")');
  assert.deepEqual(page.errors, []);
});

test('Remove a link, undo it, and an agent only looks', async () => {
  await live(doc({ starts: [start(), link('bio')] }));
  await openTab();
  await open('Brick prices');
  await btn('Remove the link bio').click();
  assert.equal(await page.locator('.iga-linktext').count(), 0);
  await btn('Undo').click();
  assert.match(await page.locator('.iga-linktext').innerText(), /ref=bio$/);
  await page.context().close();
  await openTab({ role: 'Agent' });
  await open('Brick prices');
  assert.match(await page.locator('.iga-linktext').innerText(), /ref=bio$/);
  for (const name of ['Remove the link bio', 'Also start from an Instagram ad', 'Add one', 'Turn it on']) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name);
  assert.deepEqual(page.errors, []);
});

test('7. On a phone, in the dark theme, and with the keyboard', async () => {
  await cameFromAd('777', 'Diwali offer with a long title that does not fit on one line of a small phone');
  await setAccount(null, null);
  await live(doc({ starts: [start(), link('a-rather-long-name-for-a-link-on-a-small-phone-x'), { ...link(null), kind: 'ad' }] }));
  await openTab({ width: 375, theme: 'dark' });
  await open('Brick prices');
  await page.waitForSelector('text=New people do not get this yet.');
  await noSideways('phone');
  await axe();
  await page.locator('.iga-linkbox').scrollIntoViewIfNeeded();
  await shot('link-phone-dark');
  await page.locator('.iga-ads').scrollIntoViewIfNeeded();
  await shot('ad-phone-dark');
  await page.locator('.iga-ad', { hasText: 'Diwali offer' }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.id), '777', 'the focus stays on the choice');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-pressed')), 'true');
  assert.deepEqual(page.errors, []);
});

test('The inbox says how somebody came', async () => {
  await cameFromAd('777', 'Diwali offer');
  const c = await one('select id from ig_conversations where client_id = $1', [A.id]);
  await pool.query("insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, referral) values ($1, $2, $3, 'link_open', $4, $5)", [A.id, A.accountId, c.id, uid(), JSON.stringify({ type: 'link', key: 'bio' })]);
  await openTab({ tab: false });
  await page.click('.ig-conv');
  await page.waitForSelector('text=Came from your ad "Diwali offer"');
  await page.waitForSelector('text=Opened your link "bio"');
  assert.equal(await page.locator('text=(no text)').count(), 0);
  assert.deepEqual(page.errors, []);
});
