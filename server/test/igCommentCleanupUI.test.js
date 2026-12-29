// Instagram comment clean-up in the browser
// (build-docs/features/instagram-comment-clean-up.md, AC1, AC6, AC7, AC9).
// Playwright, throwaway embedded Postgres, graph.facebook.com faked.
const PORT = 4614;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const IG = '17841400000000173';
const SHOTS = process.env.SHOTS_DIR; // set it to keep screenshots
const realFetch = global.fetch;
const graph = [];
let refuse = null;
let pgServer; let server; let pool; let browser; let tokenOwner; let agentToken; let emptyToken; let cid; let acc;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    if (u.hostname !== 'graph.facebook.com') return realFetch(url, opts);
    if ((opts.method || 'GET') !== 'GET') graph.push(`${opts.method} ${u.pathname.split('/').pop()}${u.search}`);
    if (refuse) return { ok: false, status: 400, json: async () => ({ error: { code: 10, message: refuse } }) };
    return { ok: true, status: 200, json: async () => ({ success: true, id: '1', data: [] }) };
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  const { signTeamMemberToken } = require('../src/utils/auth');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const register = async (n) => (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG clean UI ${n}`, email: `igcleanui-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const owner = await register('owner'); tokenOwner = owner.token;
  const empty = await register('empty'); emptyToken = empty.token;
  cid = owner.client.id;
  await pool.query("update clients set status = 'active' where id = any($1)", [[cid, empty.client.id]]);
  const agent = (await pool.query("insert into team_members (client_id, name, email, role, status) values ($1, 'Asha', $2, 'Agent', 'active') returning *", [cid, `igcleanui-agent-${STAMP}@wasi.local`])).rows[0];
  agentToken = signTeamMemberToken(agent);
  acc = (await pool.query(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning *",
    [cid, IG, encrypt('t')]
  )).rows[0];
  await pool.query(`insert into ig_conversations (client_id, account_id, ig_user_id, handle) values ($1, $2, 'U1', 'priya.k')`, [cid, acc.id]);
  const texts = [['priya.k', 'Visit our page www.priyacrafts.in for more'], ['promo_guy', 'Earn money daily bit.ly/easy'], ['meena', 'price?'], ['arun', 'Lovely colour'], ['raj', 'call me 9876543210']];
  for (const [i, [handle, text]] of texts.entries()) {
    await pool.query(
      `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, occurred_at)
       values ($1, $2, (select id from ig_conversations where client_id = $1 and handle = $3), 'comment', $4, $3, $3, $5, now() - $6 * interval '1 minute')`,
      [cid, acc.id, handle, `c${i}`, text, i]);
  }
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

const shot = (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const saved = (page, re = /^Saved/) => page.waitForFunction((r) => new RegExp(r).test(document.getElementById('ig-clean-status').textContent), re.source);
const cleanup = async () => (await pool.query('select cleanup from ig_settings where client_id = $1', [cid])).rows[0]?.cleanup;
async function openClean(token = tokenOwner) {
  const page = await openIg(token);
  await page.click('#ig-tab-cleanup');
  await page.waitForFunction(() => /last \d+ comment|No comments/.test(document.getElementById('ig-clean-try-sum').textContent));
  return page;
}

test('AC9: off at first with a preview; the tab and one switch turn it on, saved by itself', async () => {
  const page = await openClean();
  assert.equal(await page.isChecked('#ig-clean-on'), false);
  assert.equal(await page.isChecked('#ig-clean-links'), true);
  assert.equal(await page.isChecked('#ig-clean-phones'), false);
  assert.match(await page.innerText('#ig-clean-try-sum'), /If you turn this on now, it would have hidden 2 of your last 5 comments/);
  assert.match(await page.innerText('#ig-clean-hidden'), /Nothing is hidden/);
  await shot(page, 'off');
  await page.click('.wasi-toggle:has(#ig-clean-on)');
  await saved(page, /^Saved. New comments/);
  assert.equal((await cleanup()).on, true);
  assert.deepEqual(graph, [], 'nothing old is hidden by turning it on');
  await page.reload();
  await page.click('#ig-tab-cleanup');
  await page.waitForFunction(() => document.getElementById('ig-clean-on').checked);
  await page.close();
});

test('AC6: "This one is fine" never hides that person again; a wrong website is explained and kept to correct', async () => {
  const page = await openClean();
  await page.click('[data-ig-fine="priya.k"]');
  await page.waitForFunction(() => document.querySelectorAll('#ig-clean-try li').length === 1);
  assert.deepEqual((await cleanup()).trusted, ['priya.k']);
  await page.fill('#ig-clean-sites', 'my shop');
  await page.press('#ig-clean-sites', 'Tab');
  await saved(page, /^Not saved: /);
  assert.equal(await page.inputValue('#ig-clean-sites'), 'my shop');
  assert.deepEqual((await cleanup()).sites, []);
  await page.fill('#ig-clean-sites', 'myshop.com');
  await page.press('#ig-clean-sites', 'Tab');
  await saved(page);
  assert.deepEqual((await cleanup()).sites, ['myshop.com']);
  await page.close();
});

test('AC1: hide, show again and delete from the conversation; Delete asks first', async () => {
  const page = await openIg(tokenOwner);
  await page.click('[data-ig-conv]');
  await page.click('[data-ig-comment="hide"]');
  await page.waitForSelector('[data-ig-comment="show"]');
  await shot(page, 'thread');
  assert.equal(graph.at(-1), 'POST c0?hide=true');
  await page.click('#ig-tab-cleanup');
  await page.click('#ig-clean-hidden [data-ig-comment="show"]');
  await page.waitForFunction(() => /Nothing is hidden/.test(document.getElementById('ig-clean-hidden').textContent));
  assert.equal(graph.at(-1), 'POST c0?hide=false');
  await page.click('#ig-tab-inbox');
  await page.click('[data-ig-conv]');
  const n = graph.length;
  await page.click('[data-ig-comment="delete"]');
  await page.waitForSelector('#modal-confirm.open');
  assert.equal(graph.length, n, 'asks before deleting');
  await page.click('#modal-confirm-action-btn');
  await page.waitForSelector('text=Deleted on Instagram');
  assert.equal(graph.at(-1), 'DELETE c0');
  assert.equal(await page.locator('[data-ig-comment]').count(), 0);
  await pool.query("update ig_events set deleted_at = null where provider_id = 'c0' and client_id = $1", [cid]);
  await page.close();
});

test('AC8: a comment Instagram refused to hide says why and has Try again', async () => {
  await pool.query("update ig_events set hidden_reason = 'link', hidden_detail = 'bit.ly', hide_error = 'Instagram refused: no permission' where provider_id = 'c1' and client_id = $1", [cid]);
  const page = await openClean();
  await page.waitForSelector('#ig-clean-hidden .ig-clean-item');
  assert.match(await page.innerText('#ig-clean-hidden'), /Could not hide[\s\S]*no permission[\s\S]*Try again/);
  refuse = 'Still not allowed';
  await page.click('#ig-clean-hidden [data-ig-comment="hide"]');
  await page.waitForSelector('text=Still not allowed');
  refuse = null;
  await page.keyboard.press('Escape');
  await page.click('#ig-clean-hidden [data-ig-comment="hide"]');
  await page.waitForSelector('#ig-clean-hidden [data-ig-comment="show"]');
  await shot(page, 'on-hidden');
  await page.close();
});

test('AC7: an Agent can hide but sees no Delete and no Clean-up tab', async () => {
  const page = await openIg(agentToken, 'team_member');
  await page.click('[data-ig-conv]');
  await page.waitForSelector('[data-ig-comment="hide"]');
  assert.equal(await page.locator('[data-ig-comment="delete"]').count(), 0);
  assert.equal(await page.isVisible('#ig-tab-cleanup'), false);
  await page.close();
});

test('AC9: by keyboard, on a phone without sideways scrolling, and axe clean in light and dark', async () => {
  const page = await openClean();
  await page.focus('#ig-clean-phones');
  await page.keyboard.press('Space');
  await saved(page);
  assert.equal((await cleanup()).phones, true);
  const axeSrc = fs.readFileSync(path.join(__dirname, '../../node_modules/axe-core/axe.min.js'), 'utf8');
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 850 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.waitForTimeout(300);
      await page.addScriptTag({ content: axeSrc });
      const bad = await page.evaluate(async () => (await window.axe.run(document.querySelector('#view-instagram'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(', ')}`));
      assert.deepEqual(bad, [], `${width} ${theme}`);
      await shot(page, `clean-${width}-${theme}`);
    }
    const over = await page.evaluate(() => [...document.querySelectorAll('#ig-cleanup *')].filter((e) => e.offsetParent && e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.id || e.className));
    assert.deepEqual(over, [], `nothing is cut off at ${width}px`);
  }
  await page.close();
});
