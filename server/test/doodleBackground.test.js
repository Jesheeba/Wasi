// Doodle background on the login and chat screens (build-docs/features/doodle-background.md).
// Uses :4000 like every UI suite; run serially, against a LOCAL Postgres.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');

const BASE = `http://localhost:${PORT}`;
const EMAIL = `test-suite-doodle-${Date.now()}@wasi.local`;
const PASSWORD = 'test-suite-password-12345';
let server, browser, clientId;

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__doodle', email: EMAIL, password: PASSWORD }),
  }).then((r) => r.json());
  clientId = reg.client.id;
  const { rows: [chat] } = await pool.query("insert into chats (client_id, name, last_message_at) values ($1, 'Doodle chat', now()) returning id", [clientId]);
  for (let i = 0; i < 30; i++) await pool.query("insert into messages (chat_id, client_id, direction, body, status, sent_at) values ($1, $2, $3, $4, 'read', now() - make_interval(mins => $5))", [chat.id, clientId, i % 2 ? 'in' : 'out', `Message ${i}`, 60 - i]);
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from clients where id = $1', [clientId]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

const wall = (page, sel) => page.$eval(sel, (e) => { const s = getComputedStyle(e, '::before'); return { mask: s.maskImage || s.webkitMaskImage, z: s.zIndex, clicks: s.pointerEvents, colour: s.backgroundColor }; });

test('the tile is served, repeats on a square and carries no script or outside link', async () => {
  const r = await fetch(`${BASE}/img/doodle-tile.svg`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /image\/svg\+xml/);
  const svg = await r.text();
  assert.match(svg, /viewBox="0 0 570 570"/);
  assert.doesNotMatch(svg, /<script|<image|href="http/);
});

for (const theme of ['light', 'dark']) {
  test(`login and chat show the doodles behind everything (${theme}); Home and other pages do not`, async () => {
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((t) => localStorage.setItem('wasi-theme', t), theme);
    await page.addInitScript(() => { const o = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { return k === 'webgl2' ? null : o.call(this, k, ...a); }; }); // a device without the 3D scene
    await page.goto(`${BASE}/app`);
    const login = await wall(page, '#auth-view');
    assert.match(login.mask, /doodle-tile\.svg/);
    assert.deepEqual([login.z, login.clicks], ['-1', 'none']);
    await page.fill('#login-email', EMAIL);
    await page.fill('#login-password', PASSWORD);
    await page.click('#login-form button[type="submit"]');
    await page.waitForFunction(() => location.hash === '#home');
    assert.equal((await wall(page, '#view-home')).mask, 'none');
    assert.equal((await wall(page, '#view-contacts')).mask, 'none');
    await page.evaluate(() => { location.hash = 'chat'; });
    assert.match((await wall(page, '#chat-empty-placeholder')).mask, /doodle-tile\.svg/);
    await page.click('#inbox-chat-list .chat-item');
    await page.waitForSelector('#chat-messages-container .msg-bubble');
    const chat = await wall(page, '.chat-conversation');
    assert.match(chat.mask, /doodle-tile\.svg/);
    assert.deepEqual([chat.z, chat.clicks], ['-1', 'none']);
    // The messages scroll over a still wall: it hangs on the parent, and every bubble is solid.
    const box = await page.$eval('#chat-messages-container', (e) => ({ scrolls: e.scrollHeight > e.clientHeight, paper: getComputedStyle(e).backgroundColor }));
    assert.deepEqual(box, { scrolls: true, paper: 'rgba(0, 0, 0, 0)' });
    const seeThrough = await page.$$eval('.msg-bubble, #chat-window-status, .chat-header, .chat-input-bar, .chat-date-separator span', (els) => els.filter((e) => e.checkVisibility() && !/^rgb\(/.test(getComputedStyle(e).backgroundColor)).map((e) => e.id || e.className));
    assert.deepEqual(seeThrough, [], 'the wall never shows through anything with words on it');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/doodle-chat-${theme}.png` });
    assert.deepEqual(errors, []);
    await page.close();
  });
}
