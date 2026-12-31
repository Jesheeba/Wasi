// The Instagram page around the Comments page (build-docs/features/instagram-comments-workspace.md):
// the tab and its number, the connection card, the "refusing your private messages" warning, the
// suggestions switch and the heart in a conversation. A real browser, a throwaway embedded
// Postgres; Meta is faked. The Comments page itself is tested in its own file.
const PORT = 4620;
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
const AXE = fs.readFileSync(require.resolve('axe-core'), 'utf8');
const SHOTS = process.env.SHOTS_DIR; // set to keep screenshots
const EVIL = '<img src=x onerror="window.pwned=1">';
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let A; let page;
let refuse = null; let graph = [];

const uid = () => crypto.randomUUID();
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
async function comment(who, text) {
  const c = await one('insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_inbound_at, last_activity_at) values ($1, $2, $3, $4, now(), now()) returning id', [A.id, A.accountId, uid(), who]);
  return one(`insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, occurred_at)
     values ($1, $2, $3, 'comment', $4, $5, $5, $6, '1801', now()) returning id`, [A.id, A.accountId, c.id, `c-${uid()}`, who, text]);
}
const block = (on, id = A.accountId) => pool.query('update ig_accounts set dm_blocked_at = case when $2 then now() end where id = $1', [id, on]);

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    if (u.hostname !== 'graph.facebook.com') return realFetch(url, opts);
    const method = opts.method || 'GET';
    if (method !== 'GET') graph.push(`${method} ${u.pathname.split('/').pop()}`);
    if (refuse && method !== 'GET') {
      if (refuse.wait) await refuse.wait;
      return { ok: false, status: 400, json: async () => ({ error: refuse.error }) };
    }
    return { ok: true, status: 200, json: async () => ({ id: uid(), message_id: uid(), success: true, data: [] }) };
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
    body: JSON.stringify({ businessName: 'IG shell', email: `igshell-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  A = { token: owner.token, id: owner.client.id };
  A.newAccount = async (igUserId, username) => (await one('insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, $3, $4, true) returning id', [A.id, igUserId, username, encrypt('t')])).id;
  await pool.query("update clients set status = 'active' where id = $1", [A.id]);
  A.accountId = await A.newAccount('1784', 'rd_bricks');
  A.Agent = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Asha', $2, 'Agent', 'active') returning *", [A.id, `igshell-agent-${STAMP}@wasi.local`]));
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
  for (const t of ['ig_sends', 'ig_events', 'ig_conversations', 'ig_settings', 'ai_agents']) await pool.query(`delete from ${t} where client_id = $1`, [A.id]);
  await pool.query('delete from ig_accounts where client_id = $1 and id <> $2', [A.id, A.accountId]);
  await pool.query("update ig_accounts set status = 'active', webhook_subscribed = true, dm_blocked_at = null where id = $1", [A.accountId]);
  Object.assign(process.env, { AI_IG_LIVE_CLIENTS: A.id, IG_LIKES_CLIENTS: '' });
  refuse = null; graph = [];
});
afterEach(async () => { await page?.context().close(); page = null; });

async function openIg({ width = 1440, theme = 'light', role } = {}) {
  const context = await browser.newContext({ viewport: { width, height: width < 700 ? 780 : 900 }, hasTouch: width < 700 });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000); // the page also loads outside fonts and scripts
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript(([t, th, type]) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', type); localStorage.setItem('wasi-theme', th); },
    [role ? A[role] : A.token, theme, role ? 'team_member' : 'owner']);
  await page.goto(`${BASE}/app#instagram`);
  await page.waitForSelector('#ig-page-tabs', { state: 'visible' });
}
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `shell-${name}.png`) }); };
async function axe() {
  await page.evaluate(AXE);
  const bad = await page.evaluate(() => window.axe.run('#view-instagram', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
    .then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} ${n.failureSummary}`).join(' | ')}`)));
  assert.deepEqual(bad, []);
}
const noSideways = async (where) => {
  const wide = await page.evaluate(() => [...document.querySelectorAll('html, #view-instagram')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => `${el.id || el.tagName} ${el.scrollWidth}>${el.clientWidth}`));
  assert.deepEqual(wide, [], where);
};
const count = (n) => page.waitForFunction((want) => { const el = document.getElementById('ig-comments-count'); return want ? !el.hidden && el.firstElementChild.textContent === want : el.hidden; }, n);
const tabInView = (id) => page.evaluate((i) => {
  const t = document.getElementById(i).getBoundingClientRect(); const s = document.getElementById('ig-page-tabs').getBoundingClientRect();
  return t.left >= s.left - 1 && t.right <= s.right + 1;
}, id);
const openThread = async (id) => { await page.click(`[data-ig-conv="${id}"]`); await page.waitForSelector('#ig-composer'); };
const DM_REFUSED = { error: { code: 200, error_subcode: 2534041, message: 'Access to messages is off' } };

test('The Comments tab: its place, the number to answer, and the connection card', async () => {
  await comment('meena', 'price?'); await comment('ravi', EVIL);
  for (const theme of ['light', 'dark']) for (const width of [1440, 375]) {
    await openIg({ theme, width });
    await count('2');
    assert.deepEqual(await page.locator('.ig-page-tab').evaluateAll((els) => els.map((e) => e.dataset.igTab)), ['inbox', 'comments', 'automations', 'rules', 'cleanup', 'settings']);
    assert.equal(await page.isVisible('#ig-connect'), true);
    await page.getByRole('tab', { name: 'Comments 2 to answer' }).click();
    await page.waitForSelector('#ig-comments:not([hidden])');
    assert.equal(await page.isVisible('#ig-connect'), false, 'the account is fine: no card here');
    assert.equal(await page.isVisible('#ig-layout'), false);
    await axe(); await noSideways('comments'); await shot(`comments-${theme}-${width}`);
    for (const key of ['automations', 'rules', 'cleanup', 'settings']) {
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.getAttribute(`#ig-tab-${key}`, 'aria-selected'), 'true');
      assert.ok(await tabInView(`ig-tab-${key}`), `${key} is scrolled into view at ${width}`);
      assert.equal(await page.isVisible('#ig-comments'), false);
      assert.equal(await page.isVisible('#ig-connect'), true, `the card shows on ${key}`);
    }
    if (width === 375) assert.ok((await page.locator('#ig-tab-settings').boundingBox()).height >= 44);
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
});

test('Comments shows the card when an account is not receiving; no number when nothing waits', async () => {
  await pool.query('update ig_accounts set webhook_subscribed = false where id = $1', [A.accountId]);
  await openIg();
  await page.click('#ig-tab-comments');
  assert.equal(await page.isVisible('#ig-connect'), true);
  await page.waitForLoadState('networkidle');
  await count('');
  assert.deepEqual(page.errors, []);
});

test('A hundred or more waiting reads 99+', async () => {
  await pool.query(`insert into ig_events (client_id, account_id, kind, provider_id, author_id, author_handle, text, media_id, occurred_at)
    select $1, $2, 'comment', 'many-' || n, 'p' || n, 'p' || n, 'price?', '1801', now() from generate_series(1, 120) n`, [A.id, A.accountId]);
  await openIg();
  await count('99+');
  await page.click('#ig-tab-comments');
  await page.waitForLoadState('networkidle');
  await count('99+');
});

test('Without ig-comments.js the other tabs still work', async () => {
  const context = await browser.newContext();
  page = await context.newPage();
  await page.route('**/ig-comments.js*', (r) => r.abort());
  await page.addInitScript((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, A.token);
  await page.goto(`${BASE}/app#instagram`);
  await page.click('#ig-tab-comments');
  await page.click('#ig-tab-settings');
  await page.waitForSelector('#ig-settings-form', { state: 'visible' });
});

test('The number follows an answer given in the conversation', async () => {
  await comment('meena', 'price?');
  await openIg();
  await count('1');
  await page.click('[data-ig-conv]');
  await page.click('[data-ig-reply="public"]');
  await page.fill('#ig-reply-text', 'It is Rs 38.');
  await page.click('#ig-composer button[type="submit"]');
  await count('');
});

test('Private messages refused: the warning, its steps, and gone after one goes out', async () => {
  await comment('meena', 'price?');
  const { id } = await one('select id from ig_conversations where client_id = $1', [A.id]);
  await openIg();
  assert.equal(await page.isVisible('#ig-dm-blocked'), false);
  await openThread(id);
  refuse = DM_REFUSED;
  await page.fill('#ig-reply-text', 'Hello');
  await page.click('#ig-composer button[type="submit"]');
  await page.waitForSelector('#ig-dm-blocked', { state: 'visible' });
  await page.context().close();

  for (const theme of ['light', 'dark']) for (const width of [1440, 375]) {
    await openIg({ theme, width });
    const how = page.getByRole('button', { name: 'How to fix' });
    await how.waitFor();
    assert.equal((await page.innerText('#ig-dm-blocked-t')).trim(), 'Instagram is refusing your private messages');
    assert.equal(await how.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.isVisible('#ig-dm-fix'), false);
    await shot(`warning-closed-${theme}-${width}`);
    await how.focus(); await page.keyboard.press('Enter');
    assert.equal(await how.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#ig-dm-fix li').count(), 4);
    for (const key of ['comments', 'automations', 'settings', 'inbox']) {
      await page.click(`#ig-tab-${key}`);
      assert.equal(await page.isVisible('#ig-dm-blocked'), true, `on ${key}`);
    }
    await page.evaluate(() => document.querySelector('.ig-dm-blocked').scrollIntoView({ block: 'center' }));
    await axe(); await noSideways('warning'); await shot(`warning-open-${theme}-${width}`);
    await how.click();
    assert.equal(await page.isVisible('#ig-dm-fix'), false);
    await page.context().close();
  }

  refuse = null;
  await openIg();
  await page.waitForSelector('#ig-dm-blocked', { state: 'visible' });
  await openThread(id);
  await page.fill('#ig-reply-text', 'Hello again');
  await page.click('#ig-composer button[type="submit"]');
  await page.waitForSelector('#ig-dm-blocked', { state: 'hidden' });
  assert.deepEqual(page.errors, []);
});

test('With two accounts the warning names the one', async () => {
  await block(true, await A.newAccount('1785', EVIL));
  await openIg();
  await page.waitForSelector('#ig-dm-blocked', { state: 'visible' });
  assert.equal((await page.innerText('#ig-dm-blocked-t')).trim(), `Instagram is refusing your private messages (@${EVIL})`);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
});

test('Suggest replies: a refusal says why and goes back; on and off are kept; the form below is left alone', async () => {
  await openIg();
  await page.click('#ig-tab-settings');
  const sw = page.getByRole('checkbox', { name: 'Suggest replies to comments' });
  await page.waitForFunction(() => document.getElementById('ig-set-hourly').value);
  assert.equal(await sw.isChecked(), false);
  await page.fill('#ig-set-blocklist', 'typed, not saved');
  await sw.click(); // no agreement to AI yet: 409
  await page.getByText(/need your agreement to AI first/).first().waitFor();
  await page.waitForFunction(() => { const b = document.getElementById('ig-set-suggest'); return !b.disabled && !b.checked; });
  await pool.query("insert into ai_agents (client_id, business_name, fallback_message, handover_message, ai_consent_at) values ($1, 'x', 'x', 'x', now())", [A.id]);
  await page.reload();
  await page.click('#ig-tab-settings');
  await page.waitForFunction(() => document.getElementById('ig-set-hourly').value);
  await page.fill('#ig-set-blocklist', 'typed, not saved');
  await sw.focus(); await page.keyboard.press('Space');
  await page.getByText('Suggestions are on').waitFor();
  assert.equal(await sw.isChecked(), true);
  assert.equal(await page.inputValue('#ig-set-blocklist'), 'typed, not saved');
  assert.deepEqual(await one('select suggest_replies, blocklist from ig_settings where client_id = $1', [A.id]), { suggest_replies: true, blocklist: [] });
  await page.click('#ig-settings-form button[type="submit"]'); // saving the form does not switch it off
  await page.getByText('Settings saved').waitFor();
  assert.equal(await sw.isChecked(), true);
  await sw.click();
  await page.getByText('Suggestions are off').waitFor();
  assert.equal((await one('select suggest_replies from ig_settings where client_id = $1', [A.id])).suggest_replies, false);
  assert.deepEqual(page.errors, []);
});

test('Suggest replies: looks, and not open for the account', async () => {
  for (const theme of ['light', 'dark']) for (const width of [1440, 375]) {
    process.env.AI_IG_LIVE_CLIENTS = theme === 'dark' ? '' : A.id;
    await openIg({ theme, width });
    await page.click('#ig-tab-settings');
    await page.waitForFunction(() => document.getElementById('ig-set-hourly').value);
    assert.equal(await page.isDisabled('#ig-set-suggest'), theme === 'dark');
    assert.equal(await page.getByText('Not open for your account yet. Ask the Wasi team.').isVisible(), theme === 'dark');
    await axe(); await noSideways('settings'); await shot(`settings-${theme}-${width}`);
    await page.context().close();
  }
});

test('The heart: only when likes are open, at once, and back on a refusal', async () => {
  const e = await comment('meena', 'Lovely colour');
  await openIg();
  await page.click('[data-ig-conv]');
  await page.waitForSelector('[data-ig-comment="hide"]');
  assert.equal(await page.locator('[data-ig-like]').count(), 0, 'not open: no heart');
  await page.context().close();

  process.env.IG_LIKES_CLIENTS = A.id;
  const liked = async () => Boolean((await one('select liked_at from ig_events where id = $1', [e.id])).liked_at);
  for (const [theme, width] of [['light', 1440], ['dark', 1440], ['light', 375], ['dark', 375]]) {
    await openIg({ theme, width });
    await page.click('[data-ig-conv]');
    const heart = page.getByRole('button', { name: 'Like this comment' });
    const is = (on) => page.waitForFunction((v) => { const b = document.querySelector('[data-ig-like]'); return b?.getAttribute('aria-pressed') === v && !b.hasAttribute('aria-busy'); }, String(on));
    await is(false);
    await page.fill('#ig-reply-text', 'half typed');
    await heart.click();
    assert.equal(await heart.getAttribute('aria-pressed'), 'true', 'at once');
    await is(true);
    assert.equal(await liked(), true);
    assert.equal(await page.inputValue('#ig-reply-text'), 'half typed');
    await axe(); await noSideways('heart'); await shot(`heart-${theme}-${width}`);
    let go; refuse = { wait: new Promise((r) => { go = r; }), error: { code: 1, message: 'Try later' } };
    await heart.click();
    assert.equal(await heart.getAttribute('aria-pressed'), 'false');
    const n = graph.length;
    await heart.click(); // while busy: nothing
    go();
    await is(true);
    await page.getByText(/Instagram refused: /).first().waitFor();
    assert.ok(graph.length <= n + 1, 'one request');
    assert.equal(await liked(), true);
    refuse = null;
    if (width === 375) assert.ok((await heart.boundingBox()).height >= 44);
    await heart.click(); await is(false);
    assert.equal(await liked(), false);
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
});

test('An agent has Conversations, Comments and Automations, with the number and the warning', async () => {
  await comment('meena', 'price?'); await block(true);
  await openIg({ role: 'Agent', width: 375 });
  await count('1');
  assert.deepEqual(await page.locator('.ig-page-tab:visible').evaluateAll((els) => els.map((e) => e.dataset.igTab)), ['inbox', 'comments', 'automations']);
  await page.click('#ig-tab-comments');
  await page.waitForSelector('#ig-comments:not([hidden])');
  assert.equal(await page.isVisible('#ig-dm-blocked'), true);
  await axe(); await noSideways('agent'); await shot('agent-light-375');
  assert.deepEqual(page.errors, []);
});
