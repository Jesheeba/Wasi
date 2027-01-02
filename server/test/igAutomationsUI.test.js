// Instagram > Automations: the list, "Which post is it for?", the short form, Test and Go live
// (ig-automations.js), in a real browser against a throwaway embedded Postgres. Meta and the
// file storage are faked. Named after the cases in the plan (IGB-...).
const PORT = 4317;
const BASE = `http://127.0.0.2:${PORT}`; // same address for page and API, so port 4000 is not needed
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
    body: JSON.stringify({ businessName: 'IG automations', email: `igauto-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  A = { token: owner.token, id: owner.client.id };
  await pool.query("update clients set status = 'active' where id = $1", [A.id]);
  A.accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784', 'rd_bricks', $2, true) returning id", [A.id, encrypt('t')])).id;
  for (const role of ['Agent', 'Manager']) {
    A[role] = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, $2, $3, $2, 'active') returning *", [A.id, role, `igauto-${role}-${STAMP}@wasi.local`]));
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
  mediaFails = false; graph = []; counted = 5; process.env.IG_FIRST_BUTTON_CLIENTS = '';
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

test('Comment to PDF: at most 8 clicks from the list to live, and it is what was asked for', async () => {
  await live(doc({ name: 'Another one', starts: [start({ mediaId: null, words: ['hello'] })] }));
  await openTab();
  let clicks = 0;
  const click = async (l) => { clicks += 1; await l.click(); };
  await click(btn('New automation'));
  await click(page.locator('.iga-post', { hasText: 'red interlock bricks' }));
  assert.equal(await page.evaluate(() => document.activeElement.dataset.f), 'words:0', 'ready to type the word');
  await page.keyboard.type('price, rate');
  clicks += 1; // "Choose file"
  await page.setInputFiles('.iga-choose input', PDF);
  await page.getByRole('button', { name: 'Prices.pdf' }).waitFor();
  await saved();
  await click(btn('Go live'));
  await click(btn('Go live', dialog()));
  await page.getByText('It is live.').waitFor();
  await page.getByText('Now comment from another account to try it.').waitFor();
  assert.ok(clicks <= 8, `${clicks} clicks`);
  const row = await one("select r.*, f.status from ig_rules r join automation_flows f on f.id = r.flow_id where r.client_id = $1 and r.media_id = '1801'", [A.id]);
  assert.deepEqual([row.applies_to, row.keywords, row.enabled, row.status], ['comment', ['price', 'rate'], true, 'active']);
  const v = await get(row.flow_id);
  assert.deepEqual(v.doc.steps.map((s) => s.type), ['send_text', 'send_media']);
  assert.equal(v.doc.steps[0].config.body, 'Hi {{customer_name}}! Shall I send the details? Reply YES.');
  assert.equal(v.files[v.doc.steps[1].config.file_id].name, 'Prices.pdf');
  assert.ok(!graph.some((g) => /messages|replies/.test(g) && g.startsWith('POST')), 'nothing was sent');
  assert.deepEqual(page.errors, []);
});

test('List: empty, loading, error with Try again', async () => {
  await openTab();
  await page.getByText('Turn a comment into a conversation').waitFor();
  await btn('Pick a post').click();
  await page.getByText('Which post is it for?').waitFor();
  await btn('Back to automations').click();
  let hold = true; let fail = false;
  await page.route('**/api/instagram/automations', async (r) => { if (hold) await new Promise((x) => { hold = x; }); if (fail) await r.fulfill({ status: 500, json: { error: 'Down' } }); else await r.continue(); });
  await page.reload(); await page.click('#ig-tab-automations');
  await page.locator('.iga-list[aria-busy="true"]').waitFor();
  assert.equal(await page.locator('.iga-list .iga-row').count(), 3);
  assert.equal(await page.getByRole('button', { name: 'New automation' }).count(), 0);
  fail = true; const go = hold; hold = false; go();
  await page.getByText('Your automations could not be loaded').waitFor();
  fail = false;
  await btn('Try again').click();
  await page.getByText('Turn a comment into a conversation').waitFor();
});

test('List: Draft, Live, changes not published, Paused, people inside, filters, a rule beside them', async () => {
  await create(doc({ name: 'A draft' }));
  const v = await live(doc({ name: 'Running' }));
  const w = await live(doc({ name: 'Changed', starts: [start({ words: ['menu'] })] }));
  await api(`/automations/${w.id}`, { method: 'PUT', body: { version: w.version, doc: { ...w.doc, name: 'Changed' } } });
  const p = await live(doc({ name: 'Resting', starts: [start({ words: ['offer'] })] }));
  await api(`/automations/${p.id}/pause`, { method: 'POST', body: {} });
  await rule({ keywords: ['size'] });
  await openTab();
  const row = (name) => page.locator('.iga-row', { has: page.getByRole('button', { name, exact: true }) });
  assert.match(await row('A draft').innerText(), /Draft/);
  assert.match(await row('Running').innerText(), /Live\n[\s\S]*Someone comments "price" on "New stock: red interlock bricks/);
  assert.match(await row('Changed').innerText(), /Live, changes not published/);
  assert.match(await row('Resting').innerText(), /Paused/);
  assert.match(await row('Old price rule').innerText(), /Live/);
  await btn('Paused').click();
  assert.equal(await page.locator('.iga-row').count(), 1);
  await btn('Live').click();
  assert.equal(await page.locator('.iga-row').count(), 3);
  // Pause from the menu; the keyboard comes back to a sensible place.
  await btn('More for Running').click();
  await btn('Pause Nobody new starts', page.locator('#iga-menu')).click();
  await page.getByText('Paused. Nobody new starts.').waitFor();
  assert.equal((await get(v.id)).status, 'paused');
});

test('List: every sentence says what is sent, for automations and for rules', async () => {
  const file = (await one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, $2, 'Price list.pdf', 'application/pdf', 'file', 1000) returning id", [A.id, uid()])).id;
  const f = text('Reply YES.'); const m = { id: uid(), type: 'send_media', config: { file_id: file, caption: '' } };
  await create(doc({ name: 'With a file', entry: f.id, steps: [f, m], edges: [{ from: f.id, to: m.id, type: 'always' }] }));
  await live(doc({ name: 'With a message', starts: [start({ words: ['size'] })] }));
  const buttons = ['Prices', 'Menu', 'Visit'].map((title, i) => ({ id: `b${i}`, title })); const to = buttons.map((b) => text(b.title));
  const pick = { id: uid(), type: 'send_interactive_buttons', config: { body: 'Pick one', buttons } };
  await live(doc({ name: 'With choices', starts: [start({ words: ['menu'] })], entry: pick.id, steps: [pick, ...to], edges: buttons.map((b, i) => ({ from: pick.id, to: to[i].id, type: 'button_id', value: b.id })) }));
  await rule({ name: 'Rule with a file', keywords: ['list'], fileId: file });
  await rule({ name: 'Rule in public', keywords: ['hours'], action: 'public_reply', dmText: null });
  await openTab();
  const says = async (name) => page.locator('.iga-row', { has: page.getByRole('button', { name, exact: true }) }).locator('p').innerText();
  const on = 'on "New stock: red interlock bricks. Comment PRICE for the list"';
  assert.equal(await says('With a file'), `Someone comments "price" ${on}: send Price list.pdf.`);
  assert.equal(await says('With a message'), `Someone comments "size" ${on}: send a message.`);
  assert.equal(await says('With choices'), `Someone comments "menu" ${on}: offer 3 choices.`);
  assert.equal(await says('Rule with a file'), `Someone comments "list" ${on}: send Price list.pdf.`);
  assert.equal(await says('Rule in public'), `Someone comments "hours" ${on}: reply under the comment.`);
});

test('List: a rule with a draft is one row with its real status, found by the filters, and opens the draft', async () => {
  const r = await rule();
  await openTab();
  await open('Old price rule');
  await page.fill('#iga-name', 'My new name'); await saved();
  await btn('Back to automations').click();
  const row = page.locator('.iga-row');
  await row.getByText('Live, changes not published').waitFor();
  assert.equal(await row.count(), 1);
  assert.match(await row.innerText(), /Old price rule/);
  await until(() => page.evaluate((id) => document.activeElement.dataset.id === id, r.id), 'focus on the row it came from');
  await shot('list-rule-with-draft-1440-light');
  for (const f of ['Draft', 'Live']) { await btn(f).click(); assert.equal(await row.count(), 1, f); }
  await btn('Paused').click(); assert.equal(await row.count(), 0);
  await btn('All').click();
  await open('Old price rule');
  assert.equal(await page.inputValue('#iga-name'), 'My new name');
  await btn('Back to automations').click();
  await pool.query('update ig_rules set enabled = false where id = $1', [r.id]);
  await page.reload(); await page.click('#ig-tab-automations');
  await row.getByText('Changes not published', { exact: true }).waitFor();
  assert.match(await row.innerText(), /Paused/);
  await btn('More for Old price rule').click();
  await page.locator('#iga-menu').getByText('Throw away changes').click();
  await page.click('#modal-confirm-action-btn');
  await until(async () => await row.count() === 1 && !/not published/.test(await row.innerText()), 'the draft is gone');
  assert.equal((await api('/automations')).automations.length, 1);
  assert.equal((await one('select action from ig_rules where id = $1', [r.id])).action, 'both');
});

test('IGB-131: sign-in expired: "Not sending", the red bar with Reconnect, Go live refused', async () => {
  await live(doc());
  const d = await create(doc({ name: 'Second', starts: [start({ words: ['menu'] })] }));
  await pool.query("update ig_accounts set status = 'expired' where client_id = $1", [A.id]);
  await openTab();
  await page.getByText('Instagram is no longer connected.').waitFor();
  await btn('Reconnect', page.locator('#ig-automations')).waitFor();
  assert.match(await page.locator('.iga-row', { hasText: 'Brick prices' }).innerText(), /Not sending/);
  await shot('list-not-connected-1440-light');
  await open('Second');
  await btn('Go live').click();
  await dialog().getByText(/to fix before going live/).waitFor();
  await btn('Reconnect', dialog()).waitFor();
  assert.equal((await get(d.id)).status, 'draft');
});

test('IGB-152: a live flow that nothing starts says so', async () => {
  const v = await live(doc());
  await pool.query('update ig_rules set enabled = false where flow_id = $1', [v.id]);
  await openTab();
  await page.getByText('Nothing starts it').waitFor();
});

test('IGB-135: plan without Instagram: the locked page, no automations', async () => {
  await pool.query('update clients set instagram_enabled = false where id = $1', [A.id]);
  try {
    await openTab({ tab: false });
    await page.waitForSelector('#ig-soon', { state: 'visible' });
    assert.equal(await page.isVisible('#ig-page-tabs'), false);
    assert.equal(await page.isVisible('#ig-automations'), false);
  } finally { await pool.query('update clients set instagram_enabled = true where id = $1', [A.id]); }
});

test('IGB-138: a Manager can make one', async () => {
  await openTab({ role: 'Manager' });
  await btn('Pick a post').click();
  await page.locator('.iga-post-any').click();
  await saved();
  assert.equal((await api('/automations')).automations.length, 1);
});

test('IGB-139: an Agent can look and test, but not change anything or open files', async () => {
  const file = (await one("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, $2, 'Prices.pdf', 'application/pdf', 'file', 1000) returning id", [A.id, uid()])).id;
  const f = text('Reply YES.'); const m = { id: uid(), type: 'send_media', config: { file_id: file, caption: '' } };
  await live(doc({ entry: f.id, steps: [f, m], edges: [{ from: f.id, to: m.id, type: 'always' }] }));
  await live(doc({ name: 'Greeting', starts: [start({ words: ['hello'] })] }));
  await openTab({ role: 'Agent' });
  assert.equal(await page.isVisible('#ig-tab-rules'), false);
  assert.equal(await page.isVisible('#ig-tab-settings'), false);
  await page.getByText('You can look, but not change anything. Ask an owner, admin or manager.').waitFor();
  assert.equal(await page.getByRole('button', { name: /New automation|More for/ }).count(), 0);
  await open('Brick prices');
  await page.getByText('View only').waitFor();
  assert.equal(await page.locator('.iga-quick .iga-fields:disabled').count(), 1);
  assert.equal(await page.locator('.iga-filebox', { hasText: 'Prices.pdf' }).count(), 1);
  assert.equal(await page.getByRole('button', { name: /Prices.pdf|Go live|Publish|Pause|Undo|More|Change/ }).count(), 0);
  await btn('Test').click();
  await page.fill('#iga-sim-in', 'hello'); await page.keyboard.press('Enter');
  await dialog().getByText('Another automation answers this one, not this automation.').waitFor();
  await page.fill('#iga-sim-in', 'price'); await page.keyboard.press('Enter');
  await dialog().getByText('Starts', { exact: true }).waitFor();
  assert.deepEqual(page.errors, []);
});

test('Old rule: opens as an automation, is untouched until publishing, then is replaced in one go', async () => {
  const r = await rule();
  await openTab();
  await open('Old price rule');
  await page.getByText('This is one of your rules. It works as before until you change something here and publish it.').waitFor();
  assert.equal(await page.inputValue('[data-f="words:0"]'), 'price');
  assert.equal(await page.isVisible('[data-act="golive"]'), false, 'nothing to publish yet');
  assert.equal((await api('/automations')).automations.length, 1, 'looking makes no copy');
  await page.fill('[data-f="words:0"]', 'price, rate');
  await saved();
  await page.getByText('Your rule keeps answering as before. Going live replaces it with this.').waitFor();
  assert.deepEqual((await one('select action, keywords from ig_rules where id = $1', [r.id])), { action: 'both', keywords: ['price'] });
  await btn('Go live').click();
  await dialog().getByText('This replaces your rule "Old price rule". Each person gets it once a day per post.', { exact: true }).waitFor();
  await btn('Go live', dialog()).click();
  await page.getByText('It is live.').waitFor();
  assert.deepEqual((await one('select action, keywords from ig_rules where id = $1', [r.id])), { action: 'start_flow', keywords: ['price', 'rate'] });
});

test('Old rule changed after its draft was made: Go live says so, before or after the dialog opened', async () => {
  const r = await rule();
  const change = (text_) => pool.query('update ig_rules set dm_text = $2 where id = $1', [r.id, text_]);
  await openTab();
  await open('Old price rule');
  await page.fill('[data-f="words:0"]', 'price, rate'); await saved();
  await btn('Go live').click();
  await dialog().getByText(/This replaces your rule/).waitFor();
  await change('Rs 40 now.');
  await btn('Go live', dialog()).click();
  const said = 'Your rule was changed after you opened it here. Going live replaces it with what you see on this page.';
  await dialog().getByText(said, { exact: true }).waitFor();
  assert.equal((await one('select action from ig_rules where id = $1', [r.id])).action, 'both', 'nothing went live');
  await shot('golive-rule-changed-1440-light');
  // Switched off meanwhile: refused again, with the newer version.
  await pool.query('update ig_rules set enabled = false where id = $1', [r.id]);
  const again = page.waitForResponse('**/publish');
  await btn('Go live anyway', dialog()).click();
  assert.equal((await again).status(), 409);
  await dialog().getByText(said, { exact: true }).waitFor();
  assert.equal((await one('select action from ig_rules where id = $1', [r.id])).action, 'both', 'still nothing');
  await btn('Not yet', dialog()).click();
  await page.fill('[data-f="words:0"]', 'price, rate, cost'); await saved();
  await btn('Go live').click();
  await dialog().locator('.iga-note-warn', { hasText: said }).waitFor();
  await btn('Go live anyway', dialog()).click();
  await page.getByText('It is live.').waitFor();
});

test('IGB-147: a rule the new page cannot show opens in its own form, nothing lost', async () => {
  const r = await rule({ action: 'private_reply', dmVariants: ['One.', 'Two.'] });
  const was = await one('select * from ig_rules where id = $1', [r.id]);
  await openTab();
  await page.getByRole('button', { name: 'Old price rule', exact: true }).click();
  await page.waitForSelector('#ig-rules', { state: 'visible' });
  await page.getByText(/It takes turns with several private messages/).waitFor();
  assert.equal(await page.inputValue('#ig-rule-name'), 'Old price rule');
  assert.deepEqual(await one('select * from ig_rules where id = $1', [r.id]), was);
});

test('Grown past the short form: the card says so and every step stays through an edit', async () => {
  const f = text('Hi!'); const wait = { id: uid(), type: 'delay', config: { duration_minutes: 60 } }; const s2 = text('Later'); const tag = { id: uid(), type: 'action', config: { kind: 'human_handoff' } };
  const v = await live(doc({ entry: f.id, steps: [f, wait, s2, tag], edges: [{ from: f.id, to: wait.id, type: 'always' }, { from: wait.id, to: s2.id, type: 'always' }, { from: s2.id, to: tag.id, type: 'always' }] }));
  await openTab();
  await open('Brick prices');
  await page.getByText('This part has grown past the short form.').waitFor();
  assert.match(await page.locator('.iga-quick').innerText(), /It has 3 more steps/);
  await btn('Open it in the builder').click();
  await page.waitForSelector('#modal-bot-flow-editor.open');
  await page.click('[data-close-modal="modal-bot-flow-editor"]');
  await page.fill(`[data-f="text:${f.id}"]`, 'Hello {name}!');
  await saved();
  const now = await get(v.id);
  assert.equal(now.doc.steps.find((s) => s.id === f.id).config.body, 'Hello {{customer_name}}!');
  assert.deepEqual(now.doc.steps.map((s) => s.id).sort(), [f, wait, s2, tag].map((s) => s.id).sort());
  assert.equal(now.doc.edges.length, 3);
  assert.equal(await page.getByRole('button', { name: 'Open it in the builder' }).count(), 0, 'not beside unpublished changes');
});

test('Short form: choices, their own answers, a file for one of them; Undo; kinds keep what was typed', async () => {
  const v = await create(doc({ name: 'Choices' }));
  await openTab();
  await open('Choices');
  const [cards, note] = await Promise.all([page.locator('.iga-kinds').boundingBox(), page.getByText('Nothing more is sent.').boundingBox()]);
  assert.ok(note.y - cards.y - cards.height >= 10, 'the note does not touch the cards');
  await page.locator('.iga-kinds').scrollIntoViewIfNeeded(); await shot('nothing-more-1440-light');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  await page.locator('#ig-automations').getByLabel('Message', { exact: true }).fill('Rs 38 a piece');
  await page.locator('.iga-kind', { hasText: 'Choices' }).click();
  await page.getByLabel('Choice 1, up to 20 letters').fill('Prices');
  await page.getByLabel('Choice 2, up to 20 letters').fill('Visit us');
  await page.locator('#ig-automations').getByLabel('They get').nth(0).fill('Rs 38'); await page.locator('#ig-automations').getByLabel('They get').nth(1).fill('Main road');
  await btn('Add a choice').click();
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-f').split(':')[0]), 'btn');
  await page.keyboard.type('Catalogue');
  await btn('Send a file instead', page.getByRole('group', { name: 'Choice 3' })).click();
  await page.setInputFiles('.iga-choose input', PDF);
  await page.getByRole('button', { name: 'Prices.pdf' }).waitFor();
  await saved();
  const { doc: d } = await get(v.id);
  const first = d.steps.find((s) => s.id === d.entry);
  assert.equal(first.type, 'send_interactive_buttons');
  assert.deepEqual(first.config.buttons.map((b) => b.title), ['Prices', 'Visit us', 'Catalogue']);
  assert.deepEqual(first.config.buttons.map((b) => d.steps.find((s) => s.id === d.edges.find((e) => e.value === b.id).to).type), ['send_text', 'send_text', 'send_media']);
  assert.match(await page.locator('[data-part="phone"]').innerText(), /Prices \/ Visit us \/ Catalogue/);
  await shot('choices-1440-light');
  await btn('Remove choice 3').click();
  assert.equal(await page.getByRole('group', { name: 'Choice 3' }).count(), 0);
  await btn('Undo').click();
  assert.equal(await page.getByLabel('Choice 3, up to 20 letters').inputValue(), 'Catalogue');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  assert.equal(await page.locator('#ig-automations').getByLabel('Message', { exact: true }).inputValue(), 'Rs 38 a piece');
  await page.getByText('Then ask for their WhatsApp number').click();
  await page.getByText('Then invite them to follow you').click();
  await saved();
  const again = await get(v.id);
  assert.deepEqual(again.doc.steps.map((s) => s.type), ['send_text', 'send_text', 'ask_whatsapp_number', 'send_text']);
  assert.notEqual(again.doc.entry, d.entry, 'another kind of step is another step');
  assert.deepEqual(again.problems, []);
});

test('Only after they follow you: switched on, warned, saved between the first message and the file, tested', async () => {
  await openTab();
  await btn('Pick a post').click();
  await page.locator('.iga-post-any').click();
  await page.locator('[data-f="words:0"]').fill('price');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  await page.locator('#ig-automations').getByLabel('Message', { exact: true }).fill('Rs 38 a piece');
  await page.getByText('Then invite them to follow you').click();
  await page.getByText('Only after they follow you').click();
  assert.equal(await page.getByText('Then invite them to follow you').count(), 0, 'who gets it follows already');
  await page.getByText("This is against Instagram's rules.").waitFor();
  await page.getByLabel('Ask them to follow').fill('Follow us please');
  await page.getByLabel('If they tap it but do not follow').fill('You are not following yet');
  assert.match(await page.locator('.iga-side [data-part="phone"]').innerText(), /Follow us please\s*Open our profile\s*I've followed\s*I've followed\s*Rs 38 a piece/);
  await saved();
  await shot('follow-first-1440-light');
  const id = await page.evaluate(async () => (await (await fetch('/api/instagram/automations', { headers: { Authorization: `Bearer ${localStorage.getItem('client_token')}` } })).json()).automations.find((a) => a.starts.some((s) => s.words.includes('price')) && a.status === 'draft').id);
  const v = await get(id);
  assert.deepEqual(v.doc.steps.map((s) => s.type), ['send_text', 'send_interactive_buttons', 'send_text']);
  assert.equal(v.doc.steps[1].config.must_follow, true);
  assert.deepEqual(v.doc.edges.map((e) => e.type), ['always', 'button_id']);
  assert.deepEqual(v.problems, []);
  assert.ok(v.advice.some((a) => a.code === 'follow_first'));
  await btn('Test').first().click();
  const type = async (t) => { await dialog().locator('#iga-sim-in').fill(t); await page.keyboard.press('Enter'); };
  await type('price'); await type('yes');
  await dialog().getByRole('button', { name: 'Not yet' }).click();
  await dialog().getByRole('button', { name: "I've followed" }).click();
  await dialog().getByRole('button', { name: 'Not yet' }).click();
  await dialog().getByText('You are not following yet').waitFor();
  assert.equal(await dialog().getByText('Rs 38 a piece').count(), 0);
  await dialog().getByRole('button', { name: "I've followed" }).click();
  await dialog().getByRole('button', { name: 'They follow me' }).click();
  await dialog().getByText('Rs 38 a piece').waitFor();
});

test('First button: a new automation has it, saved and tested; off and on again; with "Send nothing more" and choices', async () => {
  process.env.IG_FIRST_BUTTON_CLIENTS = A.id;
  await openTab();
  await btn('Pick a post').click();
  await page.locator('.iga-post-any').click();
  await page.locator('[data-f="words:0"]').fill('price');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  await page.locator('#ig-automations').getByLabel('Message', { exact: true }).fill('Rs 38 a piece');
  const name = page.getByLabel('Button of the first message');
  assert.equal(await name.inputValue(), 'Yes, send it');
  assert.match(await page.locator('.iga-quick [data-f^="text:"]').first().inputValue(), /Shall I send the details\? Tap the button or reply YES\.$/);
  await name.fill('Send me prices');
  assert.equal(await page.locator('.iga-side .iga-b-btn').innerText(), 'Send me prices');
  await saved();
  await axe(); await shot('first-button-1440-light');
  const id = (await api('/automations')).automations[0].id;
  let v = await get(id);
  assert.deepEqual(v.doc.steps.map((s) => s.type), ['send_interactive_buttons', 'send_text']);
  assert.deepEqual([v.doc.edges[0].type, v.doc.edges[0].value], ['button_id', v.doc.steps[0].config.buttons[0].id]);
  assert.deepEqual(v.problems, []);
  assert.equal((await api('/automations')).automations[0].sends.kind, 'message');
  await btn('Test').first().click();
  await dialog().locator('#iga-sim-in').fill('price'); await page.keyboard.press('Enter');
  await dialog().getByRole('button', { name: 'Send me prices' }).click();
  await dialog().getByText('Rs 38 a piece').waitFor();
  await page.keyboard.press('Escape');
  const toggle = page.getByText('Add a button to it');
  await toggle.click(); await saved();
  v = await get(id);
  assert.deepEqual(v.doc.steps.map((s) => s.type), ['send_text', 'send_text']);
  assert.match(v.doc.steps[0].config.body, /Reply YES\.$/);
  await toggle.click();
  assert.equal(await name.inputValue(), 'Send me prices', 'the name is kept');
  await page.getByText('Only after they follow you').click(); await saved();
  v = await get(id);
  assert.deepEqual(v.doc.edges.map((e) => e.type), ['button_id', 'button_id']);
  assert.deepEqual(v.problems, []);
  await btn('Send nothing more').click();
  assert.equal(await name.count(), 0, 'nothing follows, so no button');
  await page.locator('.iga-kind', { hasText: 'Choices' }).click();
  await page.getByLabel('Choice 1, up to 20 letters').waitFor();
  assert.equal(await toggle.count(), 0);
  await page.locator('.iga-kind', { hasText: 'A file' }).click();
  assert.equal(await name.inputValue(), 'Send me prices', 'a kind comes back as it was left');
  assert.deepEqual(page.errors, []);
});
test('First button: opened again it is the same form; 375 px dark; not open for the client: nothing changed', async () => {
  const two = text('It is Rs 38.'); const b = { id: 'yes1', title: 'Yes, send it' };
  const one1 = { id: uid(), type: 'send_interactive_buttons', config: { body: 'Shall I? Reply YES.', buttons: [b] } };
  await create(doc({ name: 'With button', entry: one1.id, steps: [one1, two], edges: [{ from: one1.id, to: two.id, type: 'button_id', value: 'yes1' }] }));
  await create(doc({ name: 'Plain' }));
  process.env.IG_FIRST_BUTTON_CLIENTS = A.id;
  await openTab({ width: 375, theme: 'dark' });
  await open('With button');
  assert.equal(await page.getByLabel('Button of the first message').inputValue(), 'Yes, send it');
  await noSideways('first button'); await axe(); await shot('first-button-375-dark');
  await page.context().close();
  process.env.IG_FIRST_BUTTON_CLIENTS = '';
  await openTab();
  await open('Plain');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  assert.equal(await page.getByText('Add a button to it').count(), 0);
});

test('Checks: Go live lists what is missing, Fix goes to the field, the fault leaves when it is fixed', async () => {
  await openTab();
  await btn('Pick a post').click();
  await page.locator('.iga-post-any').click();
  await saved();
  await btn('Go live').click();
  await dialog().getByText('2 things to fix before going live').waitFor();
  await shot('checks-1440-light');
  await dialog().locator('.iga-issue', { hasText: 'Start' }).getByRole('button').click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.f), 'words:0');
  assert.equal(await page.getAttribute('[data-f="words:0"]', 'aria-invalid'), 'true');
  await page.keyboard.type('price'); await saved();
  assert.equal(await page.getAttribute('[data-f="words:0"]', 'aria-invalid'), null);
  assert.equal(await page.locator('.iga-bad').count(), 1, 'the file is still missing');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  await page.locator('#ig-automations').getByLabel('Message', { exact: true }).fill('அ'.repeat(400)); // 1,200 bytes
  await saved();
  assert.match(await page.locator('.iga-over').innerText(), /1,200 of 1,000/);
  await btn('Go live').click();
  await dialog().getByText('1 thing to fix before going live').waitFor();
});

test('Changed somewhere else: the bar, nothing overwritten, the new version loads', async () => {
  const v = await create(doc());
  await openTab();
  await open('Brick prices');
  await api(`/automations/${v.id}`, { method: 'PUT', body: { version: v.version, doc: { ...v.doc, name: 'Changed by Ravi' } } });
  await page.fill('#iga-name', 'My name');
  await page.getByText('This was changed somewhere else.').waitFor();
  assert.equal(await btn('Go live').isDisabled(), true);
  await page.fill('#iga-name', 'My name again'); await page.waitForTimeout(1000);
  assert.equal((await get(v.id)).name, 'Changed by Ravi');
  await btn('Load the new version').click(); await page.click('#modal-confirm-action-btn');
  await page.waitForFunction(() => document.querySelector('#iga-name')?.value === 'Changed by Ravi');
  await page.fill('#iga-name', 'After loading'); await saved();
  assert.equal((await get(v.id)).name, 'After loading');
});

test('IGB-160: internet lost while editing: said so, Go live off, saved when it is back', async () => {
  const v = await create(doc());
  await openTab();
  await open('Brick prices');
  await page.context().setOffline(true);
  await page.fill('#iga-name', 'Typed offline');
  await page.getByText('Keep this page open.').waitFor();
  assert.equal(await btn('Go live').isDisabled(), true);
  await page.fill('#iga-name', 'Typed offline, twice');
  await shot('offline-1440-light');
  await page.context().setOffline(false);
  await saved();
  assert.equal((await get(v.id)).name, 'Typed offline, twice');
  assert.equal(await btn('Go live').isDisabled(), false);
});

test('Posts could not be loaded: the other choices still work, Try again loads them', async () => {
  mediaFails = true;
  await openTab();
  await btn('Pick a post').click();
  await page.getByText('Your posts could not be loaded.').waitFor();
  mediaFails = false;
  await btn('Try again').click();
  await page.locator('.iga-post', { hasText: 'red interlock' }).waitFor();
  await page.getByRole('button', { name: /A mention in their story/ }).click();
  await saved();
  assert.deepEqual((await api('/automations')).automations[0].starts.map((s) => [s.kind, s.words]), [['story_mention', ['*']]]);
});

test('IGB-161: Test uses the live matching: words, another automation first, blocked words; nothing is sent or saved', async () => {
  await live(doc({ name: 'Menu first', starts: [start({ words: ['menu'] })] }));
  await pool.query("insert into ig_settings (client_id, blocklist) values ($1, '{scam}') on conflict (client_id) do update set blocklist = '{scam}'", [A.id]);
  const f = text('Hi {{customer_name}}! Reply YES.'); const s2 = text('Rs 38 each'); const ask = { id: uid(), type: 'ask_whatsapp_number', config: { body: 'Your number?' } }; const end = { id: uid(), type: 'end', config: {} };
  await create(doc({ name: 'Prices', starts: [start({ words: ['price', 'menu'] })], entry: f.id, steps: [f, s2, ask, end], edges: [[f, s2], [s2, ask], [ask, end]].map(([a, b]) => ({ from: a.id, to: b.id, type: 'always' })) }));
  await openTab();
  await open('Prices');
  const before = graph.length;
  await btn('Test').click();
  const say = async (t) => { await page.fill('#iga-sim-in', t); await page.keyboard.press('Enter'); };
  await say('hello there'); await dialog().getByText('Does not start: none of your words (price, menu).').waitFor();
  await say('MENU'); await dialog().getByText('"Menu first" answers this one, not this automation.').waitFor();
  await say('price scam'); await dialog().getByText(/"scam" is on your list of blocked words/).waitFor();
  await say('Price please');
  await dialog().getByText('Nothing more until they answer').waitFor();
  await dialog().getByText('Hi nila.reads! Reply YES.').waitFor();
  await say('ok'); await dialog().getByText('Rs 38 each').waitFor();
  await say('no idea'); await dialog().getByText('Not clear, so Wasi asks again once.').waitFor();
  await say('98765 43210'); await dialog().getByText('Saved as their WhatsApp number.').waitFor();
  await dialog().getByText('The automation ends here.').waitFor();
  await shot('test-1440-light');
  await btn('Start again', dialog()).click();
  await say('price'); await say('stop');
  await dialog().getByText(/They asked to stop/).waitFor();
  assert.equal(graph.length, before, 'Instagram was not called');
  assert.equal((await one('select count(*)::int as n from ig_events where client_id = $1', [A.id])).n, 0);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'test', 'the keyboard is back on Test');
});

test('Go live with past comments: off by default, single people off, the count Instagram shares, queued with the publish', async () => {
  const ids = [];
  for (const who of ['asha', 'bala', 'chitra']) ids.push((await comment(who)).id);
  await create(doc());
  await openTab();
  await open('Brick prices');
  await btn('Go live').click();
  const tick = dialog().getByRole('checkbox', { name: 'Also send it to 3 people who already commented' });
  await tick.waitFor();
  assert.equal(await tick.isChecked(), false);
  assert.match(await dialog().innerText(), /Instagram counts 5 comments and replies on this post, but shared 3 with Wasi\./, 'the 3 people listed are shared');
  await dialog().getByText('Where are the other 2?').waitFor();
  await btn('Go live', dialog()).waitFor();
  await tick.check();
  await dialog().getByRole('checkbox', { name: 'Send to bala' }).uncheck();
  await shot('golive-1440-light');
  await btn('Go live and send to 2', dialog()).click();
  await page.getByText('Sending to 2 people who already commented: 0 sent').waitFor();
  const { rows } = await pool.query('select i.event_id from ig_past_run_items i join ig_past_runs r on r.id = i.run_id where r.client_id = $1', [A.id]);
  assert.deepEqual(rows.map((r) => r.event_id).sort(), [ids[0], ids[2]].sort());
});

test('Go live with every person taken off again: nothing about past comments is sent along', async () => {
  await comment('asha');
  await create(doc());
  await openTab();
  await open('Brick prices');
  await btn('Go live').click();
  await dialog().getByRole('checkbox', { name: /Also send it to 1 person/ }).check();
  await dialog().getByRole('checkbox', { name: 'Send to asha' }).uncheck();
  const sent = page.waitForRequest('**/publish');
  await btn('Go live', dialog()).click();
  assert.equal('sendToPast' in (await sent).postDataJSON(), false);
  await page.getByText('It is live.').waitFor();
});

test('Rules form: a rule that became an automation meanwhile: the reason is shown and the list is new', async () => {
  const r = await rule();
  await openTab();
  await page.click('#ig-tab-rules');
  await page.click('[data-ig-rule-edit]');
  const { doc: d } = await api(`/automations/rule/${r.id}`);
  const v = await api(`/automations/rule/${r.id}/convert`, { method: 'POST', body: { doc: d } });
  await api(`/automations/${v.id}/publish`, { method: 'POST', body: { version: v.version } });
  await page.click('#ig-rule-form button[type="submit"]');
  await page.locator('#modal-error-dialog.open', { hasText: 'This rule is part of an automation now.' }).waitFor();
  await page.locator('#ig-rules-tbody', { hasText: 'Starts a bot flow' }).waitFor();
  assert.equal(await page.isVisible('#ig-rule-form'), false);
  assert.equal((await one('select action from ig_rules where id = $1', [r.id])).action, 'start_flow');
});

test('Go live while past comments are already being sent: says why, goes live only without them', async () => {
  await comment('asha');
  const v = await create(doc());
  await openTab();
  await open('Brick prices');
  await btn('Go live').click();
  await dialog().getByRole('checkbox', { name: 'Also send it to 1 person who already commented' }).check();
  assert.equal(await dialog().getByText('Go live without them').isVisible(), false, 'only offered when it is needed');
  // Somebody else starts one after this list opened.
  const other = await rule({ keywords: ['else'] });
  await pool.query("insert into ig_past_runs (client_id, rule_id, status) values ($1, $2, 'running')", [A.id, other.id]);
  await btn('Go live and send to 1', dialog()).click();
  await dialog().getByText(/Wasi is already sending to past comments/).waitFor();
  assert.equal((await get(v.id)).status, 'draft', 'nothing went live');
  await btn('Go live without them', dialog()).click();
  await page.getByText('It is live.').waitFor();
  assert.equal((await get(v.id)).status, 'live');
});

test('Go live when the limit got too low for one person: says why, nothing went live, goes live without them', async () => {
  await comment('asha');
  const v = await create(doc({ starts: [start({ publicReply: { on: true, texts: ['Sent!'] } })] })); // two sends a person
  try {
    await openTab();
    await open('Brick prices');
    await btn('Go live').click();
    await dialog().getByRole('checkbox', { name: 'Also send it to 1 person who already commented' }).check();
    await pool.query('insert into ig_settings (client_id, hourly_cap) values ($1, 1) on conflict (client_id) do update set hourly_cap = 1', [A.id]); // changed by somebody meanwhile
    await btn('Go live and send to 1', dialog()).click();
    await dialog().getByText(/your automatic-reply limit is 1\. Raise the limit first\./).waitFor();
    assert.equal((await get(v.id)).status, 'draft', 'nothing went live');
    await btn('Go live without them', dialog()).click();
    await page.getByText('It is live.').waitFor();
    assert.equal((await get(v.id)).status, 'live');
    assert.equal((await one('select count(*)::int as n from ig_past_runs where client_id = $1', [A.id])).n, 0);
  } finally { await pool.query('delete from ig_settings where client_id = $1', [A.id]); }
});

test('Go live: comments with other words are one line; nothing about missing ones when Wasi has them all', async () => {
  counted = 5;
  await comment('asha');
  for (const who of ['bala', 'chitra', 'deepa', 'elan']) await comment(who, 'lovely colour');
  await create(doc());
  await openTab();
  await open('Brick prices');
  await btn('Go live').click();
  await dialog().getByText('4 other comments have none of your words.', { exact: true }).waitFor();
  assert.doesNotMatch(await dialog().innerText(), /Instagram counts|Where are the other/);
  await shot('golive-other-words-1440-light');
  await btn('Not yet', dialog()).click();
  await page.fill('[data-f="words:0"]', 'size'); await saved();
  await btn('Go live').click();
  await dialog().getByText('5 comments have none of your words.', { exact: true }).waitFor();
});

test('Sending to past commenters: progress and Stop on the automation, then the result with who was not reached and why', async () => {
  const v = await live(doc());
  const ids = [];
  for (const who of ['asha', 'bala', 'chitra']) ids.push((await comment(who)).id);
  await openTab();
  await page.clock.install();
  await btn('More for Brick prices').click();
  await page.locator('#iga-menu').getByText('Send to people who already commented').click();
  await btn('Send to 3 people', dialog()).click();
  const note = page.locator('.iga-quick [data-part="run"]');
  await note.getByText('Sending to 3 people who already commented: 0 sent', { exact: true }).waitFor();
  const mark = (id, status, reason = null) => pool.query('update ig_past_run_items set status = $2, reason = $3, claimed_at = now() where event_id = $1', [id, status, reason]);
  await mark(ids[0], 'sent');
  await mark(ids[1], 'skipped', EVIL);
  await btn('Stop', note).focus();
  await page.clock.fastForward(11_000);
  await note.getByText('Sending to 3 people who already commented: 1 sent', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'stoprun', 'the keyboard stays on Stop');
  await note.getByText('1 person not reached').click();
  assert.ok((await note.innerText()).includes(`@bala: ${EVIL}`));
  await shot('past-progress-1440-light');
  await btn('Stop', note).click();
  await page.click('#modal-confirm-action-btn');
  await note.getByText('Sent to 1 of 3 people who already commented.').waitFor();
  assert.match(await note.innerText(), /Stopped by your team\./);
  assert.equal(await note.getByRole('button', { name: 'Stop' }).count(), 0);
  assert.equal((await one('select status from ig_past_runs where client_id = $1', [A.id])).status, 'stopped');
  // Finished by itself, seen when it is opened later.
  await mark(ids[2], 'failed', 'Instagram refused it.');
  await pool.query("update ig_past_runs set status = 'done', reason = null where client_id = $1", [A.id]);
  await page.reload(); await page.click('#ig-tab-automations');
  await open('Brick prices');
  await note.getByText('2 people not reached').click();
  await note.getByText('@chitra: Instagram refused it.').waitFor();
  await shot('past-result-1440-light');
  await axe();
  await pool.query("update ig_past_runs set finished_at = now() - interval '2 days' where client_id = $1", [A.id]);
  await page.reload(); await page.click('#ig-tab-automations');
  const asked = page.waitForResponse('**/past-runs'); await open('Brick prices'); await asked; await page.waitForTimeout(200);
  assert.equal(await note.innerText(), '', 'an old result is not shown for ever');
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal((await get(v.id)).status, 'live');
});

test('An any-post rule that becomes an automation: Go live says what it can no longer do', async () => {
  await rule({ mediaId: null });
  await openTab();
  await open('Old price rule');
  await page.fill('[data-f="words:0"]', 'price, rate'); await saved();
  await btn('Go live').click();
  await dialog().getByText(/It works on any post, so it can no longer be sent to people who already commented\./).waitFor();
});

test('Past comments of one already live, from the menu', async () => {
  await live(doc());
  await comment('asha');
  await openTab();
  await btn('More for Brick prices').click();
  await page.locator('#iga-menu').getByText('Send to people who already commented').click();
  await btn('Send to 1 person', dialog()).click();
  await page.getByText('Sending to 1 person.').waitFor();
  assert.equal((await one('select count(*)::int as n from ig_past_runs where client_id = $1', [A.id])).n, 1);
});

test('Pause and delete say how many people are inside', async () => {
  const f = text('Hi!'); const s2 = text('More');
  const v = await live(doc({ entry: f.id, steps: [f, s2], edges: [{ from: f.id, to: s2.id, type: 'always' }] }));
  await comment('asha');
  const c = await one('select id from ig_conversations where client_id = $1', [A.id]);
  await pool.query("insert into contact_flow_state (client_id, flow_id, current_node_id, status, ig_conversation_id) values ($1, $2, $3, 'active', $4)", [A.id, v.id, f.id, c.id]);
  await openTab();
  await btn('More for Brick prices').click();
  await btn('Pause Nobody new starts', page.locator('#iga-menu')).click();
  await page.getByText('Nobody new starts. 1 person is in it now and can finish.').waitFor();
  await page.getByText('Stop for them too').click();
  await page.click('#modal-confirm-action-btn');
  await until(async () => (await get(v.id)).status === 'paused', 'paused');
  assert.equal((await get(v.id)).peopleInside, 0);
  await btn('More for Brick prices').click();
  await btn('Delete', page.locator('#iga-menu')).click();
  await page.click('#modal-confirm-action-btn');
  await page.getByText('Turn a comment into a conversation').waitFor();
});

test('Hostile text in names, captions, words and comments stays text', async () => {
  const v = await create(doc({ name: EVIL, starts: [start({ mediaId: '1802', words: [EVIL.slice(0, 60)], publicReply: { on: true, texts: [EVIL] } })], ...(() => { const s = text(EVIL); return { entry: s.id, steps: [s] }; })() }));
  await openTab();
  await btn(`More for ${EVIL}`).click(); await page.keyboard.press('Escape');
  await open(EVIL);
  assert.equal(await page.inputValue('#iga-name'), EVIL);
  await btn('Test').click();
  await page.fill('#iga-sim-in', EVIL); await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await api(`/automations/${v.id}`, { method: 'PUT', body: { version: v.version, doc: doc({ name: EVIL }) } });
  await comment(EVIL, `price ${EVIL}`);
  await page.reload(); await page.click('#ig-tab-automations');
  await open(EVIL);
  await btn('Go live').click();
  await dialog().getByText(`price ${EVIL}`).waitFor();
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await page.locator('#view-instagram img[src="x"]').count(), 0);
});

test('IGB-155: the whole journey by keyboard, focus never lost', async () => {
  await openTab();
  const at = () => page.evaluate(() => { const e = document.activeElement; return e === document.body ? 'LOST' : `${e.textContent.trim().slice(0, 40)}|${e.id}|${e.dataset.f || e.dataset.act || ''}`; });
  const tabTo = async (match) => { for (let i = 0; i < 45; i++) { const now = await at(); if (match.test(now)) return; await page.keyboard.press('Tab'); } assert.fail(`not reached: ${match}, at ${await at()}`); };
  await page.getByText('Turn a comment').waitFor();
  await page.focus('#ig-tab-automations');
  await tabTo(/^Pick a post/); await page.keyboard.press('Enter');
  await page.getByText('Which post is it for?').waitFor();
  await tabTo(/^New stock/); await page.keyboard.press('Enter');
  await page.waitForSelector('[data-f="words:0"]');
  assert.match(await at(), /words:0/);
  await page.keyboard.type('price');
  await tabTo(/^A message/); await page.keyboard.press('Space');
  assert.match(await at(), /^A message/, 'the button keeps the focus after the form is drawn again');
  await tabTo(/^\|iga-f-text/); await page.keyboard.type('Rs 38 each');
  await saved();
  await page.focus('#iga-name');
  await tabTo(/^Test/); await page.keyboard.press('Enter');
  await page.waitForSelector('#iga-sim-in'); await page.keyboard.type('price'); await page.keyboard.press('Enter');
  await dialog().getByText('Starts', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.match(await at(), /^Test/);
  await tabTo(/^Go live/); await page.keyboard.press('Enter');
  await dialog().getByText('Ready to go live?').waitFor();
  await tabTo(/^Go live\|/); await page.keyboard.press('Enter');
  await page.getByText('It is live.').waitFor();
  assert.notEqual(await at(), 'LOST');
  await page.focus('[aria-label="Back to automations"]'); await page.keyboard.press('Enter');
  await page.locator('.iga-row').waitFor();
  await until(async () => /open$/.test(await at()), 'focus on the row it came from');
});

test('My next post: picked before publishing, tested, live and waiting; then the page shows the post it got', async () => {
  await openTab({ width: 375, theme: 'dark' });
  await btn('New automation').or(btn('Pick a post')).first().click();
  await page.locator('.iga-post', { hasText: 'red interlock' }).waitFor();
  await shot('next-pick-dark-375'); await axe(); await noSideways('pick');
  await page.getByRole('button', { name: /^My next post/ }).click();
  await page.keyboard.type('price');
  await page.getByText('The first post or reel you publish after Go live. Older posts get no answer.').waitFor();
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  await page.locator('#ig-automations').getByLabel('Message', { exact: true }).fill('It is Rs 38.');
  await saved();
  await btn('Test').click(); await page.fill('#iga-sim-in', 'price'); await page.keyboard.press('Enter');
  await dialog().getByText('Starts', { exact: true }).waitFor();
  await dialog().getByText('Your next post').first().waitFor();
  await page.keyboard.press('Escape');
  await btn('Go live').click();
  await dialog().getByText(/Someone comments "price" on your next post/).waitFor();
  assert.equal(await dialog().getByText(/already commented/).count(), 0, 'nobody can have commented yet');
  await btn('Go live', dialog()).click();
  await page.getByText('It is live.').waitFor();
  await page.getByText('Now publish your post or reel on Instagram.').waitFor();
  await page.getByText('Waiting for your next post. The first post or reel you publish now gets it.').waitFor();
  await shot('next-waiting-dark-375'); await axe(); await noSideways('waiting');
  const id = (await one('select flow_id from ig_rules where client_id = $1', [A.id])).flow_id;
  await btn('Back to automations').click();
  await page.locator('.iga-row', { hasText: 'on your next post' }).waitFor();
  await btn('New automation').click();
  await page.getByRole('button', { name: /^My next post.*Has: My next post/ }).waitFor();
  const fresh = { id: '1899', caption: 'Monsoon sale on bricks', media_type: 'VIDEO', media_product_type: 'REELS', thumbnail_url: 'https://cdn.test/9.jpg', timestamp: new Date().toISOString() };
  POSTS.unshift(fresh);
  try {
    await page.reload(); await page.waitForSelector('#app-shell', { state: 'visible' }); await page.click('#ig-tab-automations');
    await page.locator('.iga-row', { hasText: 'on "Monsoon sale on bricks"' }).waitFor();
    assert.equal((await get(id)).doc.starts[0].mediaId, '1899');
    await page.locator('.iga-row button').first().click();
    await page.locator('.iga-postline', { hasText: 'Monsoon sale on bricks' }).waitFor();
    assert.deepEqual(page.errors, []);
  } finally { POSTS.shift(); }
});

// Every screen in one go, for the layout, contrast and picture checks.
async function tour(width, theme) {
  const f = text('Hi {{customer_name}}! Shall I send the price list? Reply YES.'); const m = text('Rs 38 per brick, delivery included in Coimbatore.');
  const v = await live(doc({ entry: f.id, steps: [f, m], edges: [{ from: f.id, to: m.id, type: 'always' }], starts: [start({ words: ['price', 'rate'], publicReply: { on: true, texts: ['Sent you a message. Please check your inbox.', 'Done! Look in your messages.'] } })] }));
  await live(doc({ name: 'Menu for everyone who asks on any post, also the ones to come later', starts: [start({ mediaId: null, words: ['menu'] })] }));
  const p = await live(doc({ name: 'Diwali offer', starts: [start({ kind: 'dm', mediaId: null, words: ['offer'] })] }));
  await api(`/automations/${p.id}/pause`, { method: 'POST', body: {} });
  await create(doc({ name: 'Story mentions', starts: [start({ kind: 'story_mention', mediaId: null, words: ['*'] })] }));
  await create(doc({ name: 'Sizes', starts: [start({ words: ['size'] })] }));
  for (const who of ['asha.k', 'bala_builds', 'chitra']) await comment(who, 'size please');
  await openTab({ width, theme });
  const check = async (name) => {
    await page.waitForTimeout(250);
    if (['posts', 'setup'].includes(name)) assert.ok(await btn('Back to automations').evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + 4, r.y + 4)); }), 'the app menu button does not cover Back');
    await noSideways(`${name} ${width}`); await axe(); await shot(`${name}-${width}-${theme}`);
  };
  await page.locator('.iga-row').first().waitFor();
  await check('list');
  await btn('More for Brick prices').click(); await check('menu'); await page.keyboard.press('Escape');
  await btn('New automation').click(); await page.locator('.iga-post', { hasText: 'red interlock' }).waitFor(); await check('posts');
  await btn('Back to automations').click();
  await open('Brick prices'); await page.waitForSelector('.iga-limit:not(:empty)'); await check('setup');
  await page.locator('.iga-quick').evaluate((el) => { el.scrollTop = el.scrollHeight; }); await check('setup-end');
  if (width < 1241) { await btn('Preview').click(); await check('preview'); await btn('Close', dialog()).click(); }
  await btn('Test').click(); await page.fill('#iga-sim-in', 'price'); await page.keyboard.press('Enter'); await check('test');
  await btn('Close', dialog()).click();
  await btn('Back to automations').click();
  await open('Sizes'); await btn('Go live').click(); await dialog().locator('.iga-past ul').waitFor();
  await dialog().getByRole('checkbox').first().check(); await check('golive');
  assert.deepEqual(page.errors, []);
  return v;
}
for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [375, 'light'], [375, 'dark']]) {
  test(`IGB-154, IGB-158: every screen at ${width} px, ${theme}: no sideways scroll, axe finds nothing`, () => tour(width, theme));
}
test('IGB-154: 320 px: no sideways scroll, buttons to touch are 40 px or more', async () => {
  await live(doc());
  await openTab({ width: 320 });
  await open('Brick prices');
  await noSideways('setup 320');
  const small = await page.locator('.iga-top button:visible, .iga-bottom button:visible, .iga-quick input.form-input:visible').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 40).map((e) => e.outerHTML.slice(0, 80)));
  assert.deepEqual(small, []);
});
test('IGB-158: the theme switched while an automation is open leaves nothing in the old colours', async () => {
  await live(doc());
  await openTab();
  await open('Brick prices');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.waitForTimeout(300);
  await axe();
});

// --- What independent testing found (round 3) ---

// The server does it, but the browser never hears so. Once per call.
async function loseAnswer(url, method, { arrives = true } = {}) {
  let left = 1;
  await page.route(url, async (r) => {
    if (!left || r.request().method() !== method) return r.fallback();
    left -= 1;
    if (arrives) await r.fetch();
    return r.abort('connectionreset');
  });
}
const conflictBar = () => page.getByText('This was changed somewhere else.').count();
const say = async (t) => { await page.fill('#iga-sim-in', t); await page.keyboard.press('Enter'); };
const sees = (t) => dialog().getByText(t).last().waitFor();
const chain = (...steps) => ({ entry: steps[0].id, steps, edges: steps.slice(1).map((s, i) => ({ from: steps[i].id, to: s.id, type: 'always' })) });
const block = (words) => pool.query('insert into ig_settings (client_id, blocklist, auto_paused) values ($1, $2, false) on conflict (client_id) do update set blocklist = $2, auto_paused = false', [A.id, words]);

test('IGB-160: the answer to a save is lost: no "changed somewhere else", what was typed since is saved too', async () => {
  const v = await create(doc());
  await openTab(); await open('Brick prices');
  await loseAnswer(`**/automations/${v.id}`, 'PUT');
  await page.fill('#iga-name', 'First words');
  await page.getByText('Keep this page open.').waitFor();
  await page.fill('#iga-name', 'First words, and more');
  await saved();
  assert.equal(await conflictBar(), 0);
  assert.equal((await get(v.id)).name, 'First words, and more');
  await page.fill('#iga-name', 'And on'); await saved();
  assert.equal((await get(v.id)).name, 'And on');
});

test('IGB-160: the answer is lost and then somebody else changes it: that is said, and nothing of theirs is overwritten', async () => {
  const v = await create(doc());
  await openTab(); await open('Brick prices');
  await loseAnswer(`**/automations/${v.id}`, 'PUT');
  await page.fill('#iga-name', 'Mine');
  await page.getByText('Keep this page open.').waitFor();
  const now = await get(v.id);
  assert.equal(now.name, 'Mine', 'it had arrived');
  await api(`/automations/${v.id}`, { method: 'PUT', body: { version: now.version, doc: { ...now.doc, name: 'By Ravi' } } });
  await page.getByText('This was changed somewhere else.').waitFor();
  assert.equal((await get(v.id)).name, 'By Ravi');
});

test('IGB-160: the answer to the very first save is lost: one draft, with everything typed', async () => {
  await openTab();
  await btn('Pick a post').click();
  await loseAnswer('**/api/instagram/automations', 'POST');
  await page.locator('.iga-post', { hasText: 'red interlock bricks' }).click();
  await page.keyboard.type('price, rate');
  await saved();
  const { automations } = await api('/automations');
  assert.deepEqual(automations.map((a) => a.starts[0].words), [['price', 'rate']]);
  assert.equal(await conflictBar(), 0);
});

test('IGB-160: the answer to the first change of an old rule is lost: one draft, the typed words stay', async () => {
  const r = await rule();
  await openTab(); await open('Old price rule');
  await loseAnswer(`**/rule/${r.id}/convert`, 'POST');
  await page.fill('[data-f="words:0"]', 'price, cost');
  await page.getByText('Keep this page open.').waitFor();
  await page.fill('[data-f="words:0"]', 'price, cost, rate');
  await saved();
  assert.equal(await conflictBar(), 0);
  const { automations } = await api('/automations');
  const drafts = automations.filter((a) => a.kind === 'automation');
  assert.deepEqual(drafts.map((a) => a.starts[0].words), [['price', 'cost', 'rate']]);
});

test('Go live: the answer is lost: the page shows what is true, with the people already queued', async () => {
  for (const who of ['asha', 'bala']) await comment(who);
  const v = await create(doc());
  await openTab(); await open('Brick prices');
  await btn('Go live').click();
  await dialog().getByText('Also send it to 2 people who already commented').click();
  await loseAnswer('**/publish', 'POST');
  await btn('Go live and send to 2', dialog()).click();
  await page.getByText('It is live.').waitFor();
  await page.getByText(/2 people who already commented/).first().waitFor();
  assert.equal(await dialog().isVisible(), false);
  assert.equal((await get(v.id)).status, 'live');
  assert.equal((await one('select count(*)::int as n from ig_past_runs where client_id = $1', [A.id])).n, 1);
  await page.fill('#iga-name', 'Still editable'); await saved();
  assert.equal(await conflictBar(), 0);
});

test('Go live: it never arrived: says so, and pressing again puts it live once', async () => {
  const v = await create(doc());
  await openTab(); await open('Brick prices');
  await btn('Go live').click();
  await loseAnswer('**/publish', 'POST', { arrives: false });
  await btn('Go live', dialog()).click();
  await dialog().getByText(/No answer came back\./).waitFor();
  assert.equal((await get(v.id)).status, 'draft');
  await btn('Go live', dialog()).click();
  await page.getByText('It is live.').waitFor();
});

test('Go live: no answer and no internet to ask; typing on afterwards is no "changed somewhere else"', async () => {
  const v = await create(doc());
  await openTab(); await open('Brick prices');
  await btn('Go live').click();
  await loseAnswer('**/publish', 'POST');
  let down = true;
  await page.route(`**/automations/${v.id}`, (r) => (down && r.request().method() === 'GET' ? r.abort() : r.fallback()));
  await btn('Go live', dialog()).click();
  await dialog().getByText(/No answer came back\./).waitFor();
  down = false;
  await btn('Not yet', dialog()).click();
  await page.fill('#iga-name', 'Typed after it'); await saved();
  assert.equal(await conflictBar(), 0);
  const now = await get(v.id);
  assert.deepEqual([now.name, now.status, now.hasUnpublishedChanges], ['Typed after it', 'live', true]);
});

test('Send to past comments: the answer is lost: the run is shown, nobody is queued twice', async () => {
  await comment('asha'); await live(doc());
  await openTab(); await open('Brick prices');
  await btn('More').click(); await page.getByRole('button', { name: /^Send to people who already commented/ }).click();
  await loseAnswer('**/past-comments', 'POST');
  await btn('Send to 1 person', dialog()).click();
  await dialog().waitFor({ state: 'hidden' });
  await page.getByText('Sending to 1 person.').waitFor();
  assert.equal((await one('select count(*)::int as n from ig_past_runs where client_id = $1', [A.id])).n, 1);
});

test('Two starts for comments: every control works on its own start, and each public reply is shown', async () => {
  const v = await create(doc({ starts: [start({ publicReply: { on: true, texts: ['Reply one'] } }), start({ mediaId: '1803', words: ['menu'], publicReply: { on: true, texts: ['Reply two'] } })] }));
  await openTab(); await open('Brick prices');
  const start_ = async (i) => (await get(v.id)).doc.starts[i];
  await page.getByRole('button', { name: 'Change the post 2' }).click();
  await page.locator('.iga-post', { hasText: 'Any post' }).click();
  await saved();
  assert.deepEqual([(await start_(0)).mediaId, (await start_(1)).mediaId], ['1801', null]);
  assert.match(await page.evaluate(() => document.activeElement.textContent), /the post 2/);
  await page.getByLabel('Public reply on post 2, version 1').fill('Reply two, better');
  await page.getByRole('button', { name: 'Add another version on post 2' }).click();
  await page.keyboard.type('And a third');
  await saved();
  assert.deepEqual([(await start_(0)).publicReply.texts, (await start_(1)).publicReply.texts], [['Reply one'], ['Reply two, better', 'And a third']]);
  await page.getByRole('button', { name: 'Remove version 1 on post 2' }).click(); await saved();
  assert.deepEqual((await start_(1)).publicReply.texts, ['And a third']);
  await page.getByText('Reply under the comment on post 2').click(); await saved();
  assert.deepEqual([(await start_(0)).publicReply.on, (await start_(1)).publicReply.on], [true, false]);
  await page.getByLabel('Any comment on post 2, whatever they write').check(); await saved();
  assert.deepEqual([(await start_(0)).words, (await start_(1)).words], [['price'], ['*']]);
  await axe(); await shot('two-starts-1440-light');
  await btn('Test').click();
  await dialog().getByRole('button', { name: /comments anything on any post/ }).click();
  await say('hello'); await sees('Starts');
});

test('641 to 900 px: nothing of the app covers "Back to automations"; a real tap works', async () => {
  await live(doc());
  for (const width of [660, 768, 820, 900]) {
    await openTab({ width, touch: true });
    const back = async () => { const b = await btn('Back to automations').boundingBox(); await page.touchscreen.tap(b.x + 3, b.y + b.height / 2); await page.locator('.iga-row').first().waitFor(); };
    await btn('New automation').click(); await page.locator('.iga-post').first().waitFor(); await back();
    await open('Brick prices'); if (width === 768) await shot('setup-768-light'); await noSideways(`setup ${width}`); await back();
    const over = await page.evaluate(() => { const side = document.querySelector('.sidebar').getBoundingClientRect(); return [...document.querySelectorAll('.sidebar button')].filter((b) => b.getClientRects().length && b.getBoundingClientRect().right > side.right).length; });
    assert.equal(over, 0, `${width}: the buttons of the side bar stay in it`);
    await page.context().close(); page = null;
  }
});

test('"Any comment", "Any message", "Any reply" ticked and unticked: the saved words are back', async () => {
  for (const [kind, label] of [['comment', 'Any comment, whatever they write'], ['dm', /^Any message/], ['story', 'Any reply to any story']]) {
    const v = await create(doc({ name: `For ${kind}`, starts: [start({ kind, mediaId: null, words: ['price', 'rate'] })] }));
    await openTab(); await open(`For ${kind}`);
    await page.getByLabel(label).check(); await saved();
    assert.deepEqual((await get(v.id)).doc.starts[0].words, ['*']);
    await page.getByLabel(label).uncheck(); await saved();
    assert.deepEqual((await get(v.id)).doc.starts[0].words, ['price', 'rate'], kind);
    assert.equal(await page.inputValue('[data-f="words:0"]'), 'price, rate');
    await page.context().close(); page = null;
  }
});

test('A comment start and "any message" beside it: typing the comment word leaves the message start alone', async () => {
  const v = await create(doc({ starts: [start(), start({ kind: 'dm', mediaId: null, words: ['*'] })] }));
  await openTab(); await open('Brick prices');
  await page.fill('[data-f="words:0"]', 'cost'); await saved();
  assert.deepEqual((await get(v.id)).doc.starts.map((s) => s.words), [['cost'], ['*']]);
});

test('File still uploading: Back asks; another kind meanwhile keeps the file and Go live works', async () => {
  const f = text('Hi! Reply YES.'); const media = { id: uid(), type: 'send_media', config: { caption: '' } };
  const v = await create(doc(chain(f, media)));
  await openTab(); await open('Brick prices');
  const slow = async () => { let go; const wait = new Promise((r) => { go = r; }); await page.route('**/api/instagram/files', async (r) => { await wait; await r.fallback(); }); return async () => { go(); await page.waitForTimeout(50); await page.unroute('**/api/instagram/files'); }; };
  let release = await slow();
  await page.setInputFiles('.iga-choose input', PDF);
  await page.getByText('Uploading Prices.pdf...').waitFor();
  await btn('Back to automations').click();
  await page.locator('#modal-confirm.open').getByText('Your file is still uploading.').waitFor();
  await page.locator('#modal-confirm').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: /^A message/ }).click();
  await page.locator('[data-f^="text:"]').last().fill('Rs 38'); await saved();
  assert.equal(await btn('Go live').isDisabled(), false, 'the file is not part of it now');
  const done = page.waitForResponse((r) => r.url().endsWith('/files'));
  await release(); await done;
  await page.getByRole('button', { name: /^A file/ }).click();
  await page.getByRole('button', { name: 'Prices.pdf' }).waitFor(); await saved();
  assert.ok((await get(v.id)).doc.steps[1].config.file_id);
  assert.equal(await btn('Go live').isDisabled(), false);
});

test('Test says what the server does: a person, STOP, blocked words and other automations, also in later answers', async () => {
  await live(doc({ name: 'Offers', starts: [start({ kind: 'dm', mediaId: null, words: ['offer'] })] }));
  await block(['scam']);
  const a = text('Red it is'); const b = text('Bye');
  const pick = { id: uid(), type: 'send_interactive_buttons', config: { body: 'Which?', buttons: [{ id: 'r', title: 'Red' }, { id: 's', title: 'Stop' }, { id: 'q', title: 'Quit' }] } };
  const edges = [['r', a], ['s', b], ['q', b]].map(([value, to]) => ({ from: pick.id, to: to.id, type: 'button_id', value }));
  await create(doc({ name: 'Any message', starts: [start({ kind: 'dm', mediaId: null, words: ['*'] })], entry: pick.id, steps: [pick, a, b], edges }));
  await openTab(); await open('Any message');
  const again = () => btn('Start again', dialog()).click();
  const STOPPED = 'You will not get automatic messages any more. Write START to get them again.';
  await btn('Test').click();
  await say('I want to talk to a person'); await sees('Does not start: they asked for a person. Your team is told.');
  await say('stop'); await sees(STOPPED);
  await again(); await say('offer'); await sees('"Offers" answers this one, not this automation.');
  await say('hello'); await sees('Starts');
  await say('what a scam'); await sees('"scam" is on your list of blocked words. Your team is told and Wasi does not answer this.');
  await say('Red'); await sees('Red it is'); // it was still waiting
  await again(); await say('hello'); await dialog().getByRole('button', { name: 'Stop', exact: true }).click(); await sees(STOPPED);
  await again(); await say('hello'); await say('stop'); await sees(STOPPED);
  await again(); await say('hello'); await say('quit'); await sees('Bye');
  await again(); await say('hello'); await say('any offer?'); await sees('"Offers" answers this one, not this automation.');
  await sees('They are in the other automation now. This one ends for them.');
  await again(); await say('hello'); await say('agent'); await sees('They asked for a person. Your team is told and the automation ends.');
  await page.keyboard.press('Escape');
  await btn('Go live').click();
  await dialog().getByText('1 thing to know').click();
  await dialog().getByText(/Whoever chooses "Stop" gets no more automatic messages/).waitFor();
});

test('Test: a word that is exactly "talk to a person", an any-story start, an old question that names the agent, a number', async () => {
  const q = { id: uid(), type: 'capture_reply', config: { body: 'Are you a buyer or an agent?' } };
  await create(doc({ name: 'Story', starts: [start({ kind: 'story', mediaId: null, words: ['*'] })], ...chain(q, text('Thanks, noted')) }));
  await create(doc({ name: 'Person word', starts: [start({ kind: 'dm', mediaId: null, words: ['talk to a person'] })] }));
  const ask = { id: uid(), type: 'ask_whatsapp_number', config: { body: 'Your number?' } };
  await create(doc({ name: 'Number', starts: [start({ kind: 'dm', mediaId: null, words: ['*'] })], ...chain(ask, text('Saved it')) }));
  await live(doc({ name: 'Offers', starts: [start({ kind: 'dm', mediaId: null, words: ['offer'] })] }));
  await openTab();
  const test_ = async (name) => { await open(name); await btn('Test').click(); };
  const out = async () => { await page.keyboard.press('Escape'); await btn('Back to automations').click(); await page.locator('.iga-row').first().waitFor(); };
  await test_('Story'); await say('Can I talk to a person?'); await sees('Does not start: they asked for a person. Your team is told.');
  await say('nice'); await sees('Are you a buyer or an agent?'); await say('Agent'); await sees('Thanks, noted'); await out();
  await test_('Person word'); await say('Talk to a person!'); await sees('Starts'); await out();
  await test_('Number'); await say('hi'); await say('offer'); await sees('"Offers" answers this one, not this automation.');
});

test('Test says when nothing would be sent for real, and what it cannot check', async () => {
  const v = await live(doc());
  await api(`/automations/${v.id}/pause`, { method: 'POST', body: {} });
  await openTab(); await open('Brick prices'); await btn('Test').click();
  await sees(/This automation is paused, so for real it does not start/);
  await page.keyboard.press('Escape');
  await pool.query('insert into ig_settings (client_id, auto_paused) values ($1, true) on conflict (client_id) do update set auto_paused = true', [A.id]);
  await btn('Test').click(); await sees(/All automatic replies are paused/); await page.keyboard.press('Escape');
  await block([]);
  await pool.query("update ig_accounts set status = 'expired' where client_id = $1", [A.id]);
  await btn('Test').click(); await sees(/Instagram is not connected/); await page.keyboard.press('Escape');
  await page.route('**/matching', (r) => r.abort());
  await btn('Test').click(); await sees(/could not be checked just now/);
  await page.context().close();
  await openTab({ role: 'Agent' }); await open('Brick prices'); await btn('Test').click();
  await sees(/Blocked words are not checked here/);
});

const logOut = async () => { await page.click('#user-profile-item'); await page.click('#modal-confirm-action-btn'); };
test('Log out with unsaved text: it is saved first; when that fails, it asks', async () => {
  const v = await create(doc());
  await openTab(); await open('Brick prices');
  await page.fill('#iga-name', 'Typed just before'); await logOut();
  await page.waitForSelector('#login-email', { state: 'visible' });
  assert.equal((await get(v.id)).name, 'Typed just before');
  await page.context().close();
  await openTab(); await open('Typed just before');
  await page.route(`**/automations/${v.id}`, (r) => (r.request().method() === 'PUT' ? r.abort() : r.fallback()));
  await page.fill('#iga-name', 'Never saved'); await logOut();
  await page.locator('#modal-confirm.open').getByText('Log out without saving?').waitFor();
  assert.equal(await page.locator('#iga-name').inputValue(), 'Never saved', 'still there');
  await page.click('#modal-confirm-action-btn');
  await page.waitForSelector('#login-email', { state: 'visible' });
});

test('Signed out while something is unsaved: the page reloads to the login, nothing of the old account stays', async () => {
  const v = await create(doc());
  await openTab(); await open('Brick prices');
  const asked = []; page.on('dialog', (x) => { asked.push(x.type()); x.dismiss(); }); // "Leave site?" answered with Stay
  await page.route(`**/automations/${v.id}`, (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 401, json: { error: 'expired' } }) : r.fallback()));
  await page.locator('#iga-name').click(); await page.keyboard.type(' x');
  await page.waitForSelector('#login-email', { state: 'visible' });
  assert.deepEqual(asked, []);
  assert.equal(await page.getByText('Brick prices').count(), 0);
});

test('The Go live dialog closed: the focus is on Go live again, wide and on a phone', async () => {
  await create(doc());
  for (const width of [1440, 375]) {
    await openTab({ width }); await open('Brick prices');
    for (const how of ['Escape', 'Not yet']) {
      await btn('Go live').click(); await dialog().getByText('Ready to go live?').waitFor();
      if (how === 'Escape') await page.keyboard.press('Escape'); else await btn(how, dialog()).click();
      await page.waitForFunction(() => document.activeElement.dataset.act === 'golive' && document.activeElement.getClientRects().length > 0);
    }
    await page.context().close(); page = null;
  }
});

test('Go live refused after Esc: said on the page', async () => {
  const v = await create(doc());
  await openTab(); await open('Brick prices');
  let go; const wait = new Promise((r) => { go = r; });
  await page.route('**/publish', async (r) => { await wait; await r.fulfill({ status: 409, json: { error: 'You can have up to 100 Instagram rules and starts.', code: 'too_many_rules' } }); });
  await btn('Go live').click(); await btn('Go live', dialog()).click();
  await page.keyboard.press('Escape'); go();
  await page.locator('.iga-quick').getByText('You can have up to 100 Instagram rules and starts.').waitFor();
  await page.getByText('It did not go live.').waitFor();
  assert.equal((await get(v.id)).status, 'draft');
  await page.unroute('**/publish');
  await btn('Go live').click(); await btn('Go live', dialog()).click(); await page.getByText('It is live.').waitFor();
});

test('375 px: a long link in every text of the form: nothing scrolls sideways', async () => {
  const link = `https://shop.example.test/${'a-very-long-address-'.repeat(12)}`;
  const f = { id: uid(), type: 'send_interactive_buttons', config: { body: link, buttons: [{ id: 'a', title: 'Prices' }, { id: 'b', title: 'Order' }] } };
  const a = text(link); const b = text(link);
  const edges = [['a', a], ['b', b]].map(([value, to]) => ({ from: f.id, to: to.id, type: 'button_id', value }));
  await create(doc({ name: 'Choices', starts: [start({ publicReply: { on: true, texts: [link] } })], entry: f.id, steps: [f, a, b], edges }));
  await create(doc({ name: 'Message', ...chain(text(link), text(link)) }));
  await openTab({ width: 375 });
  for (const name of ['Choices', 'Message']) {
    await open(name); await noSideways(name);
    const out = await page.evaluate(() => [...document.querySelectorAll('.iga-quick *')].filter((el) => !el.closest('.sr-only') && el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.outerHTML.slice(0, 80)));
    assert.deepEqual(out, []);
    if (name === 'Choices') await shot('long-link-375-light');
    await btn('Back to automations').click(); await page.locator('.iga-row').first().waitFor();
  }
});

test('"Load the new version" asks first; Undo and the same kind again keeps its text; one missing comment is "the other one"', async () => {
  counted = 2; await comment('asha');
  const v = await create(doc(chain(text('Hi! Reply YES.'), { id: uid(), type: 'send_media', config: { caption: '' } })));
  await openTab(); await open('Brick prices');
  await page.getByRole('button', { name: /^A message/ }).click();
  await page.locator('[data-f^="text:"]').last().fill('Rs 38 each');
  await btn('Undo').click(); await btn('Undo').click();
  assert.equal(await page.locator('.iga-kind[aria-pressed="true"] b').textContent(), 'A file');
  await page.getByRole('button', { name: /^A message/ }).click();
  assert.equal(await page.locator('[data-f^="text:"]').last().inputValue(), 'Rs 38 each');
  await saved();
  await btn('Go live').click(); await dialog().getByText('Where is the other one?').waitFor(); await page.keyboard.press('Escape');
  const now = await get(v.id);
  await api(`/automations/${v.id}`, { method: 'PUT', body: { version: now.version, doc: { ...now.doc, name: 'By Ravi' } } });
  await page.fill('#iga-name', 'Mine'); await page.getByText('This was changed somewhere else.').waitFor();
  await btn('Load the new version').click();
  await page.locator('#modal-confirm.open').getByText('Load the new version?').waitFor();
  assert.equal(await page.inputValue('#iga-name'), 'Mine');
  await page.click('#modal-confirm-action-btn');
  await page.waitForFunction(() => document.querySelector('#iga-name')?.value === 'By Ravi');
});

test('Ask for their email first: saved between the first message and the file, tested, kept with the follow step; phone in dark', async () => {
  await openTab();
  await btn('Pick a post').click();
  await page.locator('.iga-post-any').click();
  await page.locator('[data-f="words:0"]').fill('guide');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  await page.locator('#ig-automations').getByLabel('Message', { exact: true }).fill('Here is the guide');
  await page.getByText('Ask for their email first').click();
  await page.getByLabel('Ask for the email', { exact: true }).fill('Your email please');
  assert.match(await page.locator('.iga-side [data-part="phone"]').innerText(), /Your email please\s*anu@example\.com\s*Here is the guide/);
  await page.getByText('Only after they follow you').click();
  await page.getByText('Then ask for their WhatsApp number').click();
  await saved();
  const { id } = await one('select id from automation_flows where client_id = $1', [A.id]);
  let v = await get(id);
  assert.deepEqual(v.doc.steps.map((s) => s.config.collect || s.type), ['send_text', 'send_interactive_buttons', 'email', 'send_text', 'ask_whatsapp_number', 'end']);
  assert.deepEqual(v.problems, []);
  await page.getByText('Only after they follow you').click(); await page.getByText('Then ask for their WhatsApp number').click(); await saved();
  v = await get(id);
  assert.deepEqual(v.doc.steps.map((s) => s.config.collect || s.type), ['send_text', 'email', 'send_text']);
  const say = async (t) => { await page.fill('#iga-sim-in', t); await page.keyboard.press('Enter'); };
  const ended = () => dialog().getByText('Here is the guide').waitFor();
  await btn('Test').click();
  await say('guide'); await say('yes'); await say('anu at gmail');
  await dialog().getByText("That doesn't look like an email address.").waitFor();
  await say("it's Anu@Example.com"); await dialog().getByText('Saved as their email.').waitFor(); await ended();
  await btn('Start again', dialog()).click();
  await say('guide'); await say('yes'); await say('skip');
  await dialog().getByText('No email, but they still get the rest.').waitFor(); await ended();
  await page.context().close();
  const name = v.doc.name;
  await openTab({ width: 375, theme: 'dark' });
  await page.getByRole('button', { name, exact: true }).click(); await page.waitForSelector('.iga-quick');
  assert.equal(await page.getByLabel('Ask for the email', { exact: true }).inputValue(), 'Your email please', 'opened again it is the same form');
  await noSideways('email'); await axe(); await shot('email-375-dark');
  assert.deepEqual(page.errors, []);
});
