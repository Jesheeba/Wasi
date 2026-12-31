// Takes the pictures of /guides/instagram (img/guide/*.png) from the real Automations screen,
// with a made-up shop on a throwaway database; Meta is faked, nothing is sent.
// Run in server/ after the screen changes: node --test scripts/guide-shots.js
const PORT = 4391;
const BASE = `http://127.0.0.2:${PORT}`; // same address for page and API, so port 4000 is not needed
process.env.ALLOWED_ORIGINS = BASE;
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('../test/support/embeddedPostgres');

const STAMP = Date.now();
const DAY = 86400000;
const AXE = fs.readFileSync(require.resolve('axe-core'), 'utf8');
const SHOTS = process.env.SHOTS_DIR; // set to keep screenshots
const EVIL = '<img src=x onerror="window.pwned=1">"\'&';
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let A; let page;
let mediaFails = false; let graph = []; let counted = 5;

const POSTS = [
  { id: '1801', caption: 'New cotton sarees are here! Comment PRICE to get the price list.', media_type: 'IMAGE', media_url: 'https://cdn.test/1.jpg', timestamp: new Date(Date.now() - 2 * DAY).toISOString() },
  { id: '1802', caption: 'Silk collection for weddings. Comment SILK to see more.', media_type: 'VIDEO', thumbnail_url: 'https://cdn.test/2.jpg', timestamp: new Date(Date.now() - 5 * DAY).toISOString() },
  { id: '1803', caption: 'Our shop is open on Sunday too', media_type: 'IMAGE', media_url: 'https://cdn.test/3.jpg', timestamp: new Date(Date.now() - 9 * DAY).toISOString() },
];
const ART = { 1: ['#0F5C4A', '#E9C46A'], 2: ['#8E2B4A', '#F2C9A1'], 3: ['#2F4B7C', '#F4E3C1'] };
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
    body: JSON.stringify({ businessName: 'Meena Sarees', email: `igauto-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  A = { token: owner.token, id: owner.client.id };
  await pool.query("update clients set status = 'active' where id = $1", [A.id]);
  A.accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784', 'meena.sarees', $2, true) returning id", [A.id, encrypt('t')])).id;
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
  const context = await browser.newContext({ viewport: { width, height: width < 700 ? 780 : 900 }, hasTouch: touch, deviceScaleFactor: 1.5 });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000); // the page also loads outside fonts and scripts
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route('https://cdn.test/**', (r) => { const [a, b] = ART[r.request().url().match(/(\d)\.jpg/)[1]]; r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${a}"/><path d="M-4 30C10 14 24 40 44 18M-4 36C10 20 24 46 44 24M-4 24C10 8 24 34 44 12" stroke="${b}" stroke-width="2" fill="none"/></svg>` }); });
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


const OUT = path.join(__dirname, '..', '..', 'img', 'guide');
const cap = async (name, loc) => { await page.mouse.move(2, 2); await page.evaluate(() => document.activeElement?.blur()); await page.waitForTimeout(250); await loc.screenshot({ path: path.join(OUT, `${name}.png`), animations: 'disabled' }); };
const card = (h) => page.locator('.iga-card', { has: page.getByText(h, { exact: true }) }).first();
const first = () => page.locator('.iga-quick [data-f^="text:"]').first();
const side = async (name) => { await saved(); await cap(`sample-${name}`, page.locator('.iga-side .iga-phone')); };
async function fresh(postText) {
  await openTab();
  await btn('New automation').click();
  if (postText) await page.locator('.iga-post', { hasText: postText }).click();
}
test('shots', async () => {
  process.env.IG_FIRST_BUTTON_CLIENTS = A.id;
  await live(doc({ name: 'Silk collection', starts: [start({ mediaId: '1802', words: ['silk'] })] }));
  counted = 0;
  await pool.query("update ig_accounts set webhook_fields = 'comments,mentions,messages,messaging_postbacks,message_reactions,messaging_referral,live_comments'");
  await comment('ravi', 'nice');
  await openTab(); await btn('New automation').waitFor(); await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, 'step-1.png'), clip: { x: 0, y: 0, width: 1440, height: 520 } });
  await btn('New automation').click(); await page.locator('.iga-post', { hasText: 'cotton' }).waitFor(); await page.waitForTimeout(600);
  { const b = await page.locator('#ig-automations').boundingBox(); await page.screenshot({ path: path.join(OUT, 'step-2.png'), clip: { x: b.x, y: b.y, width: b.width, height: await page.getByRole('button', { name: /My Instagram ad/ }).evaluate((e) => e.getBoundingClientRect().bottom) - b.y + 28 } }); }
  await page.locator('.iga-post', { hasText: 'cotton' }).click();
  await page.locator('[data-f="words:0"]').fill('price, rate, cost');
  await cap('step-3', card('When someone comments'));
  const pub = page.locator('[data-f^="pub:0"]');
  if (!(await pub.count())) await page.getByText('Reply under the comment').click();
  if ((await pub.count()) < 2) await page.locator('[data-act="addpub"]').click();
  await pub.nth(0).fill('Sent! Please check your DM.'); await pub.nth(1).fill('Done! Look in your messages.');
  await cap('step-4', page.locator('.iga-card', { has: page.locator('[data-f^="pub:0"]') }));
  await first().fill('Hi {name}! Shall I send the price list? Tap the button or reply YES.');
  await page.locator('.iga-quick input[type="file"]').first().setInputFiles({ ...PDF, name: 'Saree price list.pdf' });
  await page.getByText('Saree price list.pdf').first().waitFor(); await saved();
  await page.locator('#ig-automations').getByLabel('Text with the file (optional)').fill('Here is our price list. Which saree do you like?');
  await cap('step-5', card('Send one private message'));
  await cap('step-6', card('Then send them'));
  await side('1');
  await btn('Test').click();
  await dialog().locator('#iga-sim-in').fill('Price please'); await page.keyboard.press('Enter');
  await dialog().getByRole('button', { name: 'Yes, send it' }).click(); await page.waitForTimeout(900);
  await cap('step-7', dialog());
  await page.keyboard.press('Escape');
  await btn('Go live').click(); await page.waitForTimeout(1200);
  await cap('step-8', dialog());
  await page.context().close();
  // 2: a link
  await fresh('cotton');
  await page.locator('[data-f="words:0"]').fill('demo');
  await first().fill('Hi {name}! Want the demo details? Tap the button or reply YES.');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  await page.locator('#ig-automations').getByLabel('Message', { exact: true }).fill('Join our WhatsApp channel for the demo details: https://whatsapp.com/channel/your-channel');
  await side('2'); await page.context().close();
  // 3: choices
  await fresh('cotton');
  await page.locator('[data-f="words:0"]').fill('info');
  await page.locator('.iga-kind', { hasText: 'Choices' }).click();
  await first().fill('Hi {name}! What would you like to know?');
  const names = page.locator('.iga-choice [data-f^="btn:"]'); const gets = page.locator('.iga-choice [data-f^="text:"]');
  while (await names.count() < 3) await page.locator('[data-act="addchoice"]').click();
  for (const [i, [n, g]] of [['Prices', 'Cotton sarees start at Rs 899. Silk starts at Rs 3,499.'], ['Shop address', '12 Bazaar Street, Chennai. https://maps.google.com'], ['Talk to us', 'Sure! Write your question here. Our team will answer.']].entries()) {
    await names.nth(i).fill(n);
    if (await page.locator('.iga-choice').nth(i).locator('[data-act="swapanswer"]').innerText() === 'Send a message instead') await page.locator('.iga-choice').nth(i).locator('[data-act="swapanswer"]').click();
    await page.locator('.iga-choice').nth(i).locator('[data-f^="text:"]').fill(g);
  }
  await side('3'); await page.context().close();
  // 4: ad with a number
  await fresh();
  await page.getByRole('button', { name: /My Instagram ad/ }).click();
  await first().fill('Hi {name}! Thanks for your interest in our wedding sarees.');
  await page.locator('.iga-kind', { hasText: 'A message' }).click();
  await page.locator('#ig-automations').getByLabel('Message', { exact: true }).fill('See the full collection here: https://example.com/wedding');
  await page.getByText('Then ask for their WhatsApp number').click();
  await page.locator('#ig-automations').getByLabel('Question', { exact: true }).fill('Shall we send new designs on WhatsApp? Please type your number.');
  await side('4'); await page.context().close();
  // 5: story mention
  await fresh();
  await page.getByRole('button', { name: /A mention in their story/ }).click();
  await first().fill('Thank you for sharing us in your story, {name}! It made our day. New sarees come every Friday.');
  await side('5');
});
