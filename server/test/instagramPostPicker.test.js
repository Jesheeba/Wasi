// Instagram post picker (build-docs/features/instagram-post-picker.md): every
// post and reel is loaded by following Instagram's paging, and the pickers can
// be searched by caption. Throwaway embedded Postgres; Meta faked in this
// process (graph.facebook.com only).
const PORT = 4021;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const IG = '17841400000000009';
const realFetch = global.fetch;
// 150 reels over two pages, the second smaller than the limit, like Instagram.
const POSTS = Array.from({ length: 150 }, (_, i) => ({
  id: String(9000 + i), caption: i === 140 ? 'Group 4 old syllabus reel' : `Daily current affairs ${i}`,
  media_type: 'VIDEO', thumbnail_url: 'https://cdn.test/t.jpg', permalink: `https://www.instagram.com/reel/R${i}/`, timestamp: '2026-01-05T10:00:00+0000',
}));
let mediaCalls = [];
let pgServer; let server; let pool; let browser; let token; let emptyToken;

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
    if (u.pathname.endsWith(`/${IG}/media`)) {
      mediaCalls.push(u);
      const json = u.searchParams.get('after') === 'P2'
        ? { data: POSTS.slice(97) }
        : { data: POSTS.slice(0, 97), paging: { cursors: { after: 'P2' }, next: `https://graph.facebook.com/v27.0/${IG}/media?limit=100&after=P2&access_token=${u.searchParams.get('access_token')}` } };
      return { ok: true, status: 200, json: async () => json };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const register = async (n) => (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG Picker ${n}`, email: `igpick-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const owner = await register('owner'); token = owner.token;
  const empty = await register('empty'); emptyToken = empty.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[owner.client.id, empty.client.id]]);
  await pool.query(
    "insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'tnpsc_test', $3, true)",
    [owner.client.id, IG, encrypt('tok')]
  );
  browser = await chromium.launch();
});

after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

const getMedia = async (t) => realFetch(`${BASE}/api/instagram/media`, { headers: { Authorization: `Bearer ${t}` } });

test('API: follows Instagram paging and returns every post (150 over two pages), newest first', async () => {
  mediaCalls = [];
  const res = await getMedia(token);
  assert.equal(res.status, 200);
  const { media } = await res.json();
  assert.equal(media.length, 150);
  assert.deepEqual([media[0].id, media[149].id], ['9000', '9149']);
  assert.equal(mediaCalls.length, 2);
  assert.equal(mediaCalls[1].searchParams.get('after'), 'P2');
  assert.equal(mediaCalls[0].pathname.startsWith('/v27.0/'), true);
});

test('API: no connected account = empty list, no Instagram call', async () => {
  mediaCalls = [];
  const res = await getMedia(emptyToken);
  assert.deepEqual(await res.json(), { media: [] });
  assert.equal(mediaCalls.length, 0);
});

test('UI: rule post picker lists every reel and searching by caption finds an old one', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  await page.route('http://localhost:4000/**', async (route) => {
    await route.fulfill({ response: await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) }) });
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
  await page.goto(`${BASE}/app#instagram`);
  await page.reload();
  await page.waitForSelector('#view-instagram.active');
  await page.click('#ig-tab-rules');
  await page.click('#ig-rule-new');
  await page.selectOption('#ig-rule-applies', 'comment');
  await page.waitForSelector('#ig-rule-media option[value="9149"]', { state: 'attached' });
  assert.equal(await page.locator('#ig-rule-media option').count(), 151); // "Any post" + 150
  assert.equal(await page.getAttribute('#ig-rule-media-search', 'placeholder'), 'Search 150 posts by caption');
  await page.fill('#ig-rule-media-search', 'group 4');
  assert.deepEqual(await page.locator('#ig-rule-media option').allInnerTexts(), ['Any post', 'Reel · 5 Jan 2026 · Group 4 old syllabus reel']);
  assert.equal(await page.inputValue('#ig-rule-media'), '9140');
  await page.fill('#ig-rule-media-search', '');
  assert.equal(await page.locator('#ig-rule-media option').count(), 151);
  assert.equal(await page.inputValue('#ig-rule-media'), '9140'); // clearing the search keeps the choice
  await page.close();
});
