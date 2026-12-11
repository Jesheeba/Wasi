// Instagram page UI (build-docs/features/instagram-automation.md, IG1).
// Real browser (Playwright) against a throwaway embedded Postgres; Meta
// faked in this process (graph.facebook.com only).
const PORT = 4020;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const IG = '17841400000000002';
const realFetch = global.fetch;
const graphPosts = [];
let pgServer; let server; let pool; let browser; let tokenOwner; let agentToken; let emptyToken;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, opts);
    graphPosts.push({ path: new URL(u).pathname, search: new URL(u).search, body: opts.body ? JSON.parse(opts.body) : null });
    return { ok: true, status: 200, json: async () => ({ id: `out.${graphPosts.length}` }) };
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  const { signTeamMemberToken } = require('../src/utils/auth');
  pool = require('../src/db/pool').pool;
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const register = async (n) => (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG UI ${n}`, email: `igui-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const owner = await register('owner'); tokenOwner = owner.token;
  const empty = await register('empty'); emptyToken = empty.token;
  const cid = owner.client.id;
  await pool.query("update clients set status = 'active' where id = any($1)", [[cid, empty.client.id]]);
  const agent = (await pool.query("insert into team_members (client_id, name, email, role, status) values ($1, 'Asha', $2, 'Agent', 'active') returning *", [cid, `igui-agent-${STAMP}@wasi.local`])).rows[0];
  agentToken = signTeamMemberToken(agent);
  const acc = (await pool.query(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning *",
    [cid, IG, encrypt('t')]
  )).rows[0];
  const conv = async (user, handle, inbound, handover) => (await pool.query(
    `insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_inbound_at, ai_handover_reason)
     values ($1, $2, $3, $4, $5, $6) returning *`, [cid, acc.id, user, handle, inbound, handover]
  )).rows[0];
  const priya = await conv('U1', 'priya.k', new Date(), null);
  const ravi = await conv('U2', 'ravi_s', null, 'AI could not answer');
  const ev = async (c, kind, pid, text) => (await pool.query(
    `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, text, occurred_at)
     values ($1, $2, $3, $4, $5, $6, $7, now()) returning *`, [cid, acc.id, c.id, kind, pid, c.ig_user_id, text]
  )).rows[0];
  const dmEv = await ev(priya, 'dm', 'mid.1', 'Do you deliver to Chennai?');
  await pool.query(
    "insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, status) values ($1, $2, $3, $4, 'dm', 'Yes! Delivery in 3 days.', 'rule', 'sent')",
    [cid, acc.id, priya.id, dmEv.id]
  );
  await ev(ravi, 'comment', 'c.1', 'What is the price per brick?');
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

async function openIg(token, actor = 'owner') {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate(([t, a]) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', a); }, [token, actor]);
  await page.goto(`${BASE}/app#instagram`);
  await page.reload();
  await page.waitForSelector('#view-instagram.active');
  return page;
}

test('UI: no Soon badge; account shown; conversations listed; Needs a person filter', async () => {
  const page = await openIg(tokenOwner);
  assert.equal(await page.locator('.nav-item[data-view="instagram"] .nav-soon').count(), 0);
  await page.waitForSelector('[data-ig-account]');
  assert.match(await page.locator('#ig-connect').innerText(), /@rd_bricks[\s\S]*Connected/);
  await page.waitForFunction(() => document.querySelectorAll('[data-ig-conv]').length === 2);
  await page.click('#ig-filter-needs');
  await page.waitForFunction(() => document.querySelectorAll('[data-ig-conv]').length === 1);
  assert.match(await page.locator('#ig-list').innerText(), /ravi_s[\s\S]*Needs a person/);
  await page.close();
});

test('UI: a thread shows what the person sent and what Wasi replied; DM reply goes out', async () => {
  const page = await openIg(tokenOwner);
  await page.waitForSelector('[data-ig-conv]');
  await page.click('[data-ig-conv] >> text=priya.k');
  await page.waitForSelector('.ig-timeline .ig-out');
  const text = await page.locator('.ig-timeline').innerText();
  assert.match(text, /DM[\s\S]*Do you deliver to Chennai\?[\s\S]*Rule · DM[\s\S]*Delivery in 3 days/);
  await page.fill('#ig-reply-text', 'Ordering link sent!');
  await page.click('#ig-composer button[type="submit"]');
  await page.waitForFunction(() => /Ordering link sent!/.test(document.querySelector('.ig-timeline')?.innerText || ''));
  assert.deepEqual(graphPosts.pop().body, { recipient: { id: 'U1' }, message: { text: 'Ordering link sent!' } });
  await page.close();
});

test('UI: reply to a comment publicly; closed DM window disables the DM box; Mark done clears Needs a person', async () => {
  const page = await openIg(tokenOwner);
  await page.waitForSelector('[data-ig-conv]');
  await page.click('[data-ig-conv] >> text=ravi_s');
  await page.waitForSelector('[data-ig-reply="public"]');
  assert.equal(await page.isDisabled('#ig-reply-text'), true, 'no DM window: commenter never messaged');
  await page.click('#ig-resolve');
  await page.waitForFunction(() => !document.getElementById('ig-resolve'));
  await page.click('[data-ig-reply="public"]');
  assert.match(await page.locator('#ig-reply-label').innerText(), /Public reply/);
  await page.fill('#ig-reply-text', 'Rs 38 per brick. DM us for bulk.');
  await page.click('#ig-composer button[type="submit"]');
  await page.waitForFunction(() => /Rs 38 per brick/.test(document.querySelector('.ig-timeline')?.innerText || ''));
  assert.match(graphPosts.pop().path, /\/c\.1\/replies$/);
  await page.close();
});

test('UI: an Agent can read and reply but gets no Connect/Disconnect buttons', async () => {
  const page = await openIg(agentToken, 'team_member');
  await page.waitForSelector('[data-ig-account]');
  assert.equal(await page.locator('[data-ig-disconnect]').count(), 0);
  await page.waitForSelector('[data-ig-conv]');
  await page.close();
});

test('UI: a client with no account gets the Connect button, not fake data', async () => {
  const page = await openIg(emptyToken);
  await page.waitForSelector('#ig-connect-btn');
  assert.equal(await page.isVisible('#ig-layout'), false);
  await page.close();
});

test('UI: the Instagram page passes axe (WCAG 2.2 AA), light and dark', async () => {
  const AXE = fs.readFileSync(path.join(__dirname, '..', '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
  const page = await openIg(tokenOwner);
  await page.waitForSelector('[data-ig-conv]');
  await page.click('[data-ig-conv] >> text=priya.k');
  await page.waitForSelector('.ig-timeline .ig-out');
  await page.addScriptTag({ content: AXE });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const violations = await page.evaluate(async () => {
      const r = await window.axe.run(document.getElementById('view-instagram'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
      return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    });
    assert.deepEqual(violations, [], theme);
  }
  const dir = process.env.LEADADS_SHOTS || require('os').tmpdir();
  await page.screenshot({ path: path.join(dir, 'instagram-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(dir, 'instagram-phone.png'), fullPage: true });
  await page.close();
});
