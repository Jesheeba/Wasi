// Instagram > Comments (build-docs/features/instagram-comments-workspace.md, acceptance criteria
// 1, 2, 3, 4, 5, 7 and 8 as a person sees them), in a real browser against a throwaway embedded
// Postgres and the real server. Meta and the AI model are faked.
const PORT = 4619;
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
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const AXE = fs.readFileSync(require.resolve('axe-core'), 'utf8');
const SHOTS = process.env.SHOTS_DIR; // set to keep screenshots
const EVIL = '<img src=x onerror="window.pwned=1">"\'&';
const realFetch = global.fetch;
let pgServer; let server; let pool; let browser; let A; let page; let model;
let graph; let meta; let posts; let modelReply;

const art = (bg, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="${bg}"/>${body}</svg>`;
const PICTURES = {
  1: art('#8a4b32', '<path d="M0 30h120M0 60h120M0 90h120M40 0v30M90 0v30M20 30v30M70 30v30M40 60v30M90 60v30M20 90v30M70 90v30" stroke="#d9b9a5" stroke-width="4"/>'),
  2: art('#cfd8d3', '<path d="M0 120 45 60h30l45 60z" fill="#8c9691"/><path d="M0 60h120V40L60 12 0 40z" fill="#b45f3c"/>'),
  3: art('#e9d8b8', '<circle cx="60" cy="60" r="34" fill="#5d7a5a"/><circle cx="60" cy="60" r="16" fill="#c9553d"/>'),
};
const samplePosts = () => [
  { id: '1801', caption: 'New stock is here: red interlock bricks, 60 mm and 80 mm. Delivery all over Chennai in 3 days. Comment PRICE and we send you the list.', media_type: 'IMAGE', media_url: 'https://cdn.test/1.svg', permalink: 'https://www.instagram.com/p/one/', timestamp: new Date(Date.now() - 2 * DAY).toISOString(), comments_count: 18, is_comment_enabled: true },
  { id: '1802', caption: 'A driveway in Tambaram, finished in two days', media_type: 'VIDEO', thumbnail_url: 'https://cdn.test/2.svg', permalink: 'https://www.instagram.com/p/two/', timestamp: new Date(Date.now() - 5 * DAY).toISOString(), comments_count: 1, is_comment_enabled: false },
  { id: '1803', caption: EVIL, media_type: 'IMAGE', media_url: 'https://cdn.test/broken.svg', permalink: 'https://www.instagram.com/p/three/', timestamp: new Date(Date.now() - 40 * DAY).toISOString(), comments_count: 0, is_comment_enabled: true },
];

const uid = () => crypto.randomUUID();
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
// where: 'comment' (on our post), 'inComment' or 'caption' (somebody mentions us).
async function comment(who, text, { ago = HOUR, where = 'comment', post = '1801', own = false, parent = null } = {}) {
  const at = new Date(Date.now() - ago); const provider = `c${uid()}`;
  const mention = where !== 'comment';
  const c = mention ? null : await one('insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at) values ($1, $2, $3, $4, $5) returning id', [A.id, A.accountId, uid(), who, at]);
  return one(`insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, media_id, is_own, parent_id, raw, occurred_at, created_at)
     values ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $11, $12, $12) returning id, provider_id`,
  [A.id, A.accountId, c?.id, mention ? 'mention' : 'comment', provider, who, text, mention ? '9900' : post, own, parent, JSON.stringify(where === 'inComment' ? { comment_id: provider, media_id: '9900' } : {}), at]);
}
const sample = async () => {
  await comment('meena_home', 'What is the price for 500 pieces, with delivery to Velachery?', { ago: 12 * MIN });
  await comment('ravi.builds', 'Do you have grey also?', { ago: 2 * HOUR, post: '1802' });
  await comment('chennai_homes', 'Thanks @rd_bricks for the quick work on our driveway. Looks great after the rain too!', { ago: 5 * HOUR, where: 'caption' });
  await comment('arun_k', 'எனக்கு 80 mm வேண்டும், விலை என்ன?', { ago: DAY });
  await comment('priya.designs', '@rd_bricks do you do this pattern?', { ago: 3 * DAY, where: 'inComment' });
};
const asAi = (on = true) => pool.query('insert into ig_settings (client_id, suggest_replies) values ($1, $2) on conflict (client_id) do update set suggest_replies = $2', [A.id, on]);

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
    ANTHROPIC_API_KEY: '', AI_PLATFORM_KEY_CLIENT_IDS: '',
  });
  const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
  const no = (message, code = 1, more) => reply({ error: { message, code, ...more } }, 400);
  global.fetch = async (url, opts = {}) => {
    const s = String(url);
    if (!s.includes('graph.facebook.com')) return realFetch(url, opts);
    const u = new URL(s); const method = opts.method || 'GET';
    const last = u.pathname.split('/').pop(); const q = u.searchParams;
    if (method !== 'GET') graph.push({ call: `${method} ${last}`, path: u.pathname, body: String(opts.body || ''), q: Object.fromEntries(q) });
    const act = method === 'GET' ? null : /^18/.test(last) ? 'switch' : last;
    if (act && meta.hold) await meta.hold;
    if (act && meta.dead) throw new TypeError('fetch failed');
    if (act && meta.refuse?.[act]) return no(meta.refuse[act]);
    const full = (p) => ({ ...p, owner: { id: '1784' }, username: 'rd_bricks' });
    if (q.get('ids')) return reply(Object.fromEntries(posts.filter((p) => q.get('ids').split(',').includes(p.id)).map((p) => [p.id, full(p)])));
    if (last === 'media') return meta.down ? no('Down', 2) : reply({ data: posts });
    const post = posts.find((p) => p.id === last);
    if (post && method === 'POST') { post.is_comment_enabled = q.get('comment_enabled') === 'true'; return reply({ success: true }); }
    if (post) return reply(meta.silent && q.get('fields') === 'is_comment_enabled' ? { id: post.id } : full(post));
    return reply({ id: uid(), success: true, data: [] });
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  const { signTeamMemberToken } = require('../src/utils/auth');
  model = require('../src/services/aiAgent/model');
  model.callModel = async () => modelReply();
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  server = createApp().listen(PORT, '127.0.0.2');
  await new Promise((r) => server.once('listening', r));
  const owner = await (await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'IG comments', email: `igcomments-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  A = { token: owner.token, id: owner.client.id };
  await pool.query("update clients set status = 'active' where id = $1", [A.id]);
  A.accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784', 'rd_bricks', $2, true) returning id", [A.id, encrypt('t')])).id;
  A.Agent = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Asha', $2, 'Agent', 'active') returning *", [A.id, `igcomments-agent-${STAMP}@wasi.local`]));
  await pool.query(
    `insert into ai_agents (client_id, is_enabled, ai_consent_at, mode, api_key_encrypted, api_key_last4, business_name, knowledge_md, schedule_mode)
     values ($1, false, now(), 'live', $2, 'test', 'RD Bricks', 'Price: Rs 38 per brick.', 'outside_hours')`, [A.id, encrypt('sk-ant-test-key')]);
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
  for (const t of ['ig_suggestions', 'ig_sends', 'ig_events', 'ig_conversations', 'ig_settings']) await pool.query(`delete from ${t} where client_id = $1`, [A.id]);
  await pool.query("update ig_accounts set status = 'active' where client_id = $1", [A.id]);
  await pool.query("update ai_agents set ai_consent_at = now(), knowledge_md = 'Price: Rs 38 per brick.', monthly_cap = 1000, replies_used = 0 where client_id = $1", [A.id]);
  Object.assign(process.env, { AI_IG_LIVE_CLIENTS: A.id, IG_LIKES_CLIENTS: A.id });
  graph = []; meta = {}; posts = samplePosts();
  modelReply = async () => ({ text: 'It is Rs 38 per brick.', tokensIn: 900, tokensOut: 20, costPaise: 9, model: 'claude-haiku-4-5' });
});
afterEach(async () => { await page?.context().close(); page = null; });

async function openTab({ width = 1440, theme = 'light', role, tab = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height: width < 700 ? 780 : 900 }, hasTouch: width < 700 });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000); // the page also loads outside fonts and scripts
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  if (!SHOTS) await page.route((u) => u.origin !== BASE, (r) => r.abort()); // no outside fonts or scripts needed
  await page.route('https://cdn.test/**', (r) => { const svg = PICTURES[r.request().url().match(/(\d)\.svg/)?.[1]]; return svg ? r.fulfill({ contentType: 'image/svg+xml', body: svg }) : r.abort(); });
  await page.addInitScript(([t, th, type]) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', type); localStorage.setItem('wasi-theme', th); },
    [role ? A[role] : A.token, theme, role ? 'team_member' : 'owner']);
  await page.goto(`${BASE}/app#instagram`);
  await page.waitForSelector('#ig-page-tabs', { state: 'visible' });
  if (tab) await page.click('#ig-tab-comments');
}
const shot = async (name) => {
  if (!SHOTS) return;
  await page.mouse.move(0, 0);
  await page.waitForTimeout(350); // colours and pictures settle
  await page.screenshot({ path: path.join(SHOTS, `comments-${name}.png`) });
};
async function axe() {
  await page.waitForTimeout(250);
  await page.evaluate(AXE);
  const bad = await page.evaluate(() => window.axe.run('#view-instagram', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
    .then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} ${n.failureSummary}`).join(' | ')}`)));
  assert.deepEqual(bad, []);
}
const noSideways = async (where) => {
  const wide = await page.evaluate(() => [...document.querySelectorAll('html, #view-instagram, .igc-panel, .igc-row, .igc-post, dialog[open]')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => `${el.className || el.tagName} ${el.scrollWidth}>${el.clientWidth}`));
  assert.deepEqual(wide, [], where);
};
const btn = (name, box = page.locator('#ig-comments')) => box.getByRole('button', { name, exact: true }).locator('visible=true').first();
const view = (name) => page.locator('.igc-views').getByRole('tab', { name: new RegExp(`^${name}`) }).click();
const row = (who) => page.locator('.igc-row', { has: page.locator('.igc-who b', { hasText: who }) });
const area = (who) => row(who).locator('textarea');
const names = () => page.locator('.igc-row .igc-who b').allInnerTexts();
const until = (n, sel = '.igc-row[data-id]') => page.waitForFunction(([k, s]) => document.querySelectorAll(s).length === k, [n, sel]);
const heard = (words) => page.waitForFunction((w) => document.querySelector('.igc-live').textContent.includes(w), words);
const focused = () => page.evaluate(() => { const a = document.activeElement; return `${a.closest('[data-id]')?.querySelector('b')?.textContent || ''}|${a.tagName === 'TEXTAREA' ? 'box' : a.dataset.act || a.dataset.view || a.className}`; });
const settled = () => page.waitForTimeout(450); // Send waits this long after a box opens
const held = () => { let go; meta.hold = new Promise((r) => { go = () => { meta.hold = null; r(); }; }); return go; };
const clean = () => { assert.deepEqual(page.errors, []); return page.evaluate(() => window.pwned).then((v) => assert.equal(v, undefined)); };

test('1, 8. The list in every size and theme: words, places, numbers, the post beside it', async () => {
  await sample(); await asAi();
  await comment('late_evil', EVIL, { ago: 6 * DAY, post: '1803' });
  for (const theme of ['light', 'dark']) for (const width of [1440, 375]) {
    const at = `${theme}-${width}`;
    await openTab({ theme, width });
    await until(6);
    assert.deepEqual(await names(), ['meena_home', 'ravi.builds', 'chennai_homes', 'arun_k', 'priya.designs', 'late_evil']);
    assert.deepEqual(await page.locator('.igc-views .tab').allTextContents(), ['To answer 6', 'All', 'Mentions 2', 'Posts']);
    await page.waitForFunction(() => /^New stock/.test(document.querySelector('.igc-row .igc-line').textContent));
    assert.equal(await row('chennai_homes').locator('.igc-line').innerText(), 'Mentioned you in a post');
    assert.equal(await row('priya.designs').locator('.igc-line').innerText(), 'Mentioned you in a comment');
    assert.equal(await row('late_evil').locator('.igc-text').innerText(), EVIL);
    await row('late_evil').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => ![...document.querySelectorAll('.igc-row')].at(-1).querySelector('img'), null); // a broken picture leaves the icon
    assert.equal(await page.isVisible('.igc-side'), width === 1440);
    await page.evaluate(() => { document.querySelector('.view-container').scrollTop = 0; });
    await axe(); await noSideways('list'); await shot(`list-${at}`);
    if (width === 375) {
      const small = await page.evaluate(() => [...document.querySelectorAll('#ig-comments :is(button, a)')].filter((b) => b.offsetHeight && (b.offsetHeight < 43.5 || b.offsetWidth < 43.5)).map((b) => `${b.className} ${b.offsetWidth}x${b.offsetHeight}`));
      assert.deepEqual(small, []);
    }
    await btn('Reply to meena_home').click();
    await axe(); await noSideways('box'); await shot(`box-${at}`);
    await btn('Suggest a reply').click();
    await row('meena_home').getByText('Check it before you send.').waitFor();
    assert.equal(await area('meena_home').inputValue(), 'It is Rs 38 per brick.');
    await axe(); await noSideways('suggested'); await shot(`suggested-${at}`);
    await page.keyboard.press('Escape');
    if (width === 1440) {
      await btn('Reply to chennai_homes').focus();
      await page.waitForFunction(() => /Mentioned you in a post/.test(document.querySelector('.igc-side').textContent));
      await axe(); await shot(`mention-${at}`);
    }
    await btn('More for ravi.builds').click();
    await page.waitForSelector('.igc-menu[open]');
    await axe(); await noSideways('menu'); await shot(`more-${at}`);
    await page.keyboard.press('Escape');
    assert.equal(await focused(), 'ravi.builds|more', 'the focus returns');
    await clean(); await page.context().close();
  }
});

test('2, 8. By keyboard through three comments; each goes once and to the right place', async () => {
  const a = await comment('meena', 'price?', { ago: MIN });
  const b = await comment('priya', '@rd_bricks nice', { ago: 2 * MIN, where: 'inComment' });
  const c = await comment('homes', 'thanks @rd_bricks', { ago: 3 * MIN, where: 'caption' });
  await openTab(); await until(3);
  await btn('Reply to meena').focus();
  await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'priya|reply');
  await page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'meena|reply');
  await page.keyboard.press('Enter');
  assert.equal(await focused(), 'meena|box');
  for (const [who, next] of [['meena', 'priya'], ['priya', 'homes'], ['homes', null]]) {
    await page.keyboard.type(`Hi ${who}`); await page.keyboard.press('Enter'); await page.keyboard.type('Bye');
    await settled();
    await page.keyboard.press('Control+Enter'); await page.keyboard.press('Control+Enter');
    await heard(`Sent to ${who}`);
    assert.equal(await focused(), next ? `${next}|box` : '|empty-title', 'the next one is ready');
  }
  assert.equal(await page.locator('.igc .empty-title').innerText(), 'All answered');
  await btn('See all comments').click(); await until(3);
  assert.match(await row('homes').innerText(), /Answered by your team\s+Hi homes\s+Bye/);
  assert.deepEqual(graph.map((g) => g.call), ['POST replies', 'POST mentions', 'POST mentions']);
  const sent = graph.map((g) => JSON.stringify(g));
  assert.ok(sent[0].includes(a.provider_id) && sent[0].includes('Hi meena'));
  assert.ok(sent[1].includes(b.provider_id) && sent[1].includes('9900'));
  assert.ok(sent[2].includes('9900') && !/comment_id/.test(sent[2]) && !sent[2].includes(c.provider_id));
  assert.equal(await page.locator('#ig-comments-count').isVisible(), false);
  await clean();
});

test('2. A refusal brings the row and the text back; what was typed stays when the box closes', async () => {
  await sample();
  for (const [theme, width] of [['light', 1440], ['dark', 1440], ['light', 375], ['dark', 375]]) {
    await pool.query('delete from ig_sends where client_id = $1', [A.id]);
    await pool.query('update ig_events set reply_lock_until = null where client_id = $1', [A.id]);
    meta.refuse = { replies: 'Comments are off for this post' };
    await openTab({ theme, width }); await until(5);
    await btn('Reply to meena_home').click();
    assert.equal(await btn('Send').isDisabled(), true);
    await area('meena_home').fill('It is Rs 38.');
    await page.keyboard.press('Escape');
    assert.equal(await focused(), 'meena_home|reply');
    await btn('Continue reply to meena_home').click();
    assert.equal(await area('meena_home').inputValue(), 'It is Rs 38.');
    await settled(); const go = held();
    await btn('Send').click();
    await until(4, '.igc-row[data-id]');
    assert.equal(await focused(), 'ravi.builds|box');
    go();
    await row('meena_home').getByText(/^Not sent\. Instagram refused: .*Comments are off for this post\. Your text is still here\.$/).waitFor();
    assert.equal(await focused(), 'meena_home|box');
    assert.equal(await area('meena_home').inputValue(), 'It is Rs 38.');
    assert.match(await page.locator('.igc-views').innerText(), /To answer\s*5/);
    await axe(); await noSideways('refused'); await shot(`refused-${theme}-${width}`);
    meta.refuse = null; await settled();
    await btn('Try again').click();
    await heard('Sent to meena_home');
    assert.equal(await row('meena_home').count(), 0);
    await clean(); await page.context().close();
  }
  await openTab(); await until(4);
  await btn('Reply to ravi.builds').click(); await area('ravi.builds').fill('x'.repeat(2201));
  await page.getByText('Too long: 2,201 letters. Instagram allows 2,200.').waitFor();
  assert.equal(await btn('Send').isDisabled(), true);
});

test('2. A refusal does not take the focus from somebody who already writes the next one', async () => {
  await sample(); meta.refuse = { replies: 'No' };
  await openTab(); await until(5);
  await btn('Reply to meena_home').click(); await area('meena_home').fill('one'); await settled();
  const go = held(); await btn('Send').click(); await until(4);
  await page.keyboard.type('two'); go();
  await row('meena_home').getByText(/Not sent/).waitFor();
  assert.equal(await focused(), 'ravi.builds|box');
  assert.equal(await area('ravi.builds').inputValue(), 'two');
  assert.equal(await area('meena_home').inputValue(), 'one');
  await clean();
});

test('2. No answer from Instagram: the text stays, and nobody is pushed to send twice', async () => {
  await sample(); meta.dead = true;
  await openTab(); await until(5);
  await btn('Reply to meena_home').click(); await area('meena_home').fill('It is Rs 38.'); await settled();
  await btn('Send').click();
  await row('meena_home').getByText('Instagram did not answer, so your reply may be out already. Look at the post before you send it again.').waitFor();
  assert.equal(await area('meena_home').inputValue(), 'It is Rs 38.');
  assert.match(await btn('Send again').getAttribute('class'), /btn-secondary/);
  assert.equal(await row('meena_home').locator('.btn-primary').count(), 0);
  await axe(); await shot('unsure-light-1440'); await clean();
});

test('4. Suggestions: a late one never replaces typed words, no answer, and one line per reason', async () => {
  await sample(); await asAi();
  await openTab(); await until(5);
  await btn('Reply to meena_home').click();
  let go; modelReply = () => new Promise((r) => { go = () => r({ text: 'Late words', tokensIn: 1, tokensOut: 1, costPaise: 1, model: 'm' }); });
  await btn('Suggest a reply').click();
  await btn('Writing...').waitFor(); await shot('writing-light-1440');
  await area('meena_home').fill('My own words');
  while (!go) await page.waitForTimeout(20);
  go();
  await page.getByText('Your own words are kept.').waitFor();
  assert.equal(await area('meena_home').inputValue(), 'My own words');
  modelReply = async () => ({ text: 'From Wasi', tokensIn: 1, tokensOut: 1, costPaise: 1, model: 'm' });
  await btn('Suggest a reply').click();
  await btn('Suggest another').waitFor();
  assert.equal(await area('meena_home').inputValue(), 'From Wasi');
  await btn('Put my words back').click();
  assert.equal(await area('meena_home').inputValue(), 'My own words');
  modelReply = async () => ({ text: 'NEEDS_HUMAN', tokensIn: 1, tokensOut: 1, costPaise: 1, model: 'm' });
  await btn('Suggest a reply').click();
  await page.getByText('Wasi does not know this answer. Write it yourself.').waitFor();
  assert.equal(await area('meena_home').inputValue(), 'My own words');
  assert.deepEqual(graph, [], 'nothing was sent');
  await clean(); await page.context().close();

  const line = async (words, role) => {
    await openTab({ role }); await until(5); await btn('Reply to meena_home').click();
    assert.equal((await row('meena_home').locator('.igc-ai').innerText()).replace(/\s+/g, ' ').trim(), words);
    await axe();
  };
  await pool.query('update ai_agents set replies_used = monthly_cap where client_id = $1', [A.id]);
  await line('No suggestions left this month.'); await page.context().close();
  await pool.query("update ai_agents set knowledge_md = '' where client_id = $1", [A.id]);
  await line('Tell Wasi about your business first. Add details'); await page.context().close();
  await pool.query('update ai_agents set ai_consent_at = null where client_id = $1', [A.id]);
  await line('Allow AI once to use suggestions. Open AI settings'); await page.context().close();
  await asAi(false);
  await line('', 'Agent'); await page.context().close();
  await pool.query("update ai_agents set ai_consent_at = now(), replies_used = 0, knowledge_md = 'Price: Rs 38' where client_id = $1", [A.id]);
  await line('Suggestions are off. Turn on'); await shot('suggestions-off-light-1440');
  await btn('Turn on').click(); await btn('Suggest a reply').waitFor();
  assert.equal((await one('select suggest_replies from ig_settings where client_id = $1', [A.id])).suggest_replies, true);
  await page.context().close();
  process.env.AI_IG_LIVE_CLIENTS = '';
  await line('');
});

test('3. Like: at once, back when refused, not shown when not open', async () => {
  await sample(); await openTab(); await until(5);
  const heart = btn('Like the comment of meena_home');
  const pressed = (v) => page.waitForFunction((x) => document.querySelector('.igc-like').getAttribute('aria-pressed') === x, v);
  let go = held(); await heart.click(); await pressed('true');
  await heart.click(); go(); // a second press while it is on the way does nothing
  await page.waitForTimeout(300); await pressed('true');
  assert.deepEqual(graph.map((g) => g.call), ['POST likes']);
  await heart.click(); await pressed('false'); await page.waitForTimeout(300);
  meta.refuse = { likes: 'Not today' }; go = held();
  await heart.click(); await pressed('true'); go(); await pressed('false');
  await page.locator('#toast-container').getByText(/Not today/).waitFor();
  assert.equal(await focused(), 'meena_home|like');
  await clean(); await page.context().close();
  process.env.IG_LIKES_CLIENTS = '';
  await openTab(); await until(5);
  assert.equal(await page.locator('.igc-like').count(), 0);
});

test('1, 7. Done with Undo, hide, delete asks first; an agent cannot delete', async () => {
  await sample(); await openTab(); await until(5);
  const pick = async (who, what) => { await btn(`More for ${who}`).click(); await page.locator('.igc-menu').getByRole('button', { name: what, exact: true }).click(); };
  await btn('More for chennai_homes').click();
  assert.deepEqual(await page.locator('.igc-menu .menu-item').allInnerTexts(), ['Mark as done']);
  await page.keyboard.press('Escape');
  await pick('meena_home', 'Mark as done'); await until(4);
  assert.equal(await focused(), 'ravi.builds|reply', 'the next row has the focus');
  await page.getByText('Marked as done').waitFor(); await shot('undo-light-1440');
  await page.getByRole('button', { name: 'Undo' }).click(); await until(5);
  assert.equal(await focused(), 'meena_home|reply');
  await heard('Put back');
  await pick('ravi.builds', 'Hide'); await until(4);
  await page.getByText('Comment hidden').waitFor();
  await view('All'); await until(5);
  assert.match(await row('ravi.builds').innerText(), /Hidden on Instagram/);
  await pick('ravi.builds', 'Delete');
  await page.locator('#modal-confirm').getByRole('button', { name: 'Delete' }).click();
  await until(4); await heard('Comment deleted');
  assert.equal(await focused(), 'chennai_homes|reply');
  await clean(); await page.context().close();
  await openTab({ role: 'Agent' }); await until(4);
  await btn('More for meena_home').click();
  assert.ok(!(await page.locator('.igc-menu .menu-item').allInnerTexts()).includes('Delete'));
});

test('1. Who answered is shown under each comment', async () => {
  await sample();
  const e = await comment('kavi', 'price', { ago: 3 * MIN });
  await comment('rd_bricks', 'It is Rs 38, message us.', { ago: MIN, own: true, parent: e.provider_id });
  for (const [theme, width] of [['light', 1440], ['dark', 1440], ['light', 375], ['dark', 375]]) {
    await openTab({ theme, width }); await until(5);
    await view('All'); await until(6);
    assert.match(await row('kavi').innerText(), /Answered in the Instagram app\s+It is Rs 38, message us\./);
    await axe(); await noSideways('all'); await shot(`all-${theme}-${width}`);
    if (width === 1440 && theme === 'light') {
      await btn('More for kavi').click(); await page.locator('.igc-menu').getByRole('button', { name: 'Reply again' }).click();
      assert.equal(await focused(), 'kavi|box');
    }
    await clean(); await page.context().close();
  }
});

test('5. Posts: on, off, refused, not told, and only one post', async () => {
  await sample();
  for (const theme of ['light', 'dark']) for (const width of [1440, 375]) {
    posts = samplePosts(); meta = {};
    await openTab({ theme, width }); await until(5);
    await view('Posts'); await until(3, '.igc-post');
    await axe(); await noSideways('posts'); await shot(`posts-${theme}-${width}`);
    const sw = (n) => page.locator('.igc-post').nth(n).getByRole('switch');
    assert.deepEqual([await sw(0).isChecked(), await sw(1).isChecked()], [true, false]);
    assert.equal(await page.locator('.igc-post').nth(2).locator('.igc-cap').innerText(), EVIL);
    const go = held(); await sw(0).click();
    await page.getByText('Saving...').waitFor(); await sw(0).click({ force: true }); go();
    await heard('Comments off'); assert.equal(await sw(0).isChecked(), false);
    assert.equal(posts[0].is_comment_enabled, false);
    meta.refuse = { switch: 'No' }; await sw(1).click();
    await page.getByText('Instagram said no. Comments are still off.').waitFor();
    assert.equal(await sw(1).isChecked(), false);
    meta = { silent: true }; await sw(0).click();
    await page.getByText('Instagram did not tell us if comments are on.').waitFor();
    assert.equal(await page.locator('.igc-post').nth(0).getByRole('switch').count(), 0, 'never a guessed switch');
    await axe(); await noSideways('posts refused'); await shot(`posts-refused-${theme}-${width}`);
    meta = {}; await page.getByRole('button', { name: /^Check again/ }).click();
    await page.waitForFunction(() => document.querySelector('.igc-post [role="switch"]')?.checked);
    await page.getByRole('button', { name: /^2 to answer/ }).click(); await until(2);
    assert.deepEqual(await names(), ['meena_home', 'arun_k']);
    assert.equal(await focused(), '|everything');
    await axe(); await shot(`onlypost-${theme}-${width}`);
    await btn('Only this post. Show all posts').click(); await until(5);
    if (width === 1440) {
      await page.locator('.igc-side').getByRole('switch').click(); await heard('Comments off');
      await btn('Show only this post').click(); await until(2);
    }
    await clean(); await page.context().close();
  }
  await openTab({ role: 'Agent' }); await until(5); await view('Posts'); await until(3, '.igc-post');
  assert.equal(await page.getByRole('switch').count(), 0);
  assert.match(await page.locator('.igc-post').nth(1).innerText(), /Comments off/);
});

test('8. More pages, a slow answer for a view already left, and new comments by themselves', async () => {
  for (let i = 0; i < 35; i++) await comment(`p${i}`, `question ${i}`, { ago: (i + 1) * HOUR });
  await openTab(); await until(30);
  await page.route('**/engage?**before**', (r) => r.abort());
  await btn('Show older').click();
  await page.getByText('Could not load more. Try again.').waitFor();
  await page.unroute('**/engage?**before**');
  await btn('Show older').click(); await until(35);
  assert.equal(await focused(), 'p30|reply');
  let free; const wait = new Promise((r) => { free = r; });
  await page.route('**/engage?show=mentions**', async (r) => { await wait; await r.continue().catch(() => {}); });
  await view('Mentions'); await view('To answer'); await until(30);
  free(); await page.waitForTimeout(400);
  assert.equal((await names()).length, 30);
  const look = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await btn('Reply to p0').click(); await page.keyboard.type('half');
  await comment('newest', 'hello', { ago: 0 });
  await look(); await page.waitForTimeout(400);
  assert.equal((await names())[0], 'p0', 'nothing moves while a box is open');
  await page.keyboard.press('Escape'); await page.evaluate(() => document.activeElement.blur()); await page.mouse.move(0, 0);
  await page.waitForFunction(() => !document.querySelector('.igc-row:hover, .igc-row:focus-within'));
  await look(); await row('newest').waitFor();
  assert.equal((await names())[0], 'newest');
  assert.match(await page.locator('.igc-views').innerText(), /To answer\s*36/);
  await clean();
});

test('1. More than 99 to answer', async () => {
  await Promise.all(Array.from({ length: 101 }, (_, i) => comment(`p${i}`, 'price?', { ago: (i + 1) * MIN })));
  await openTab(); await until(30);
  assert.match(await page.locator('.igc-views').innerText(), /To answer\s*99\+/);
  await btn('More for p0').click(); await page.locator('.igc-menu').getByRole('button', { name: 'Mark as done' }).click();
  await page.getByText('Marked as done').waitFor();
  assert.match(await page.locator('.igc-views').innerText(), /To answer\s*99\+/);
  await clean();
});

test('8. Loading, empty and error', async () => {
  for (const theme of ['light', 'dark']) for (const width of [1440, 375]) {
    await openTab({ theme, width, tab: false });
    let free; const wait = new Promise((r) => { free = r; });
    await page.route('**/api/instagram/engage**', async (r) => { await wait; await r.abort(); });
    await page.click('#ig-tab-comments');
    await page.waitForSelector('.igc-panel [aria-busy]');
    await axe(); await noSideways('loading'); await shot(`loading-${theme}-${width}`);
    free(); await page.getByText('Comments did not load').waitFor();
    await axe(); await shot(`error-${theme}-${width}`);
    await page.unroute('**/api/instagram/engage**');
    await btn('Try again').click(); await page.getByText('All answered').waitFor();
    await axe(); await noSideways('empty'); await shot(`empty-${theme}-${width}`);
    await view('All'); await page.getByText('No comments yet').waitFor();
    await view('Mentions'); await page.getByText('No mentions yet').waitFor();
    posts = []; await view('Posts'); await page.getByText('No posts yet').waitFor();
    meta.down = true; await view('Posts'); await page.getByText('Posts did not load').waitFor(); meta = {};
    await clean(); await page.context().close();
  }
});

// Found by a tester who used the page as a shop owner.
const look = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('2. Somebody else answered meanwhile: the answer shows, and nothing goes out by itself', async () => {
  await sample(); await openTab(); await until(5);
  await btn('Reply to meena_home').click(); await area('meena_home').fill('Rs 40'); await settled();
  const { id, provider_id: provider } = await one("select id, provider_id from ig_events where author_handle = 'meena_home' and client_id = $1", [A.id]);
  const say = (text) => realFetch(`${BASE}/api/instagram/engage/${id}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${A.token}` }, body: JSON.stringify({ text, answered: false }) });
  assert.equal((await say('Rs 38')).status, 200);
  await pool.query('update ig_events set reply_lock_until = null where id = $1', [id]);
  await btn('Send').click();
  await row('meena_home').getByText('Not sent. This comment already has an answer. Your text is still here.').waitFor();
  assert.match(await row('meena_home').innerText(), /Answered by your team\s+Rs 38/);
  assert.equal(await area('meena_home').inputValue(), 'Rs 40');
  assert.match(await page.locator('.igc-views').innerText(), /To answer\s*4/);
  assert.equal(graph.length, 1); assert.ok(provider);
  await axe(); await shot('answered-light-1440'); await settled();
  await btn('Send anyway').click(); await heard('Sent to meena_home');
  assert.equal(graph.length, 2);
  await until(4); await clean();
});

test('1, 8. On a phone new comments are offered after a tap in the list', async () => {
  await sample(); await openTab({ width: 375 }); await until(5);
  await btn('Reply to ravi.builds').tap(); await btn('Cancel').tap();
  await comment('newest', 'hello', { ago: 0 }); await look();
  await btn('1 new').waitFor(); await axe(); await noSideways('new'); await shot('new-light-375');
  await btn('1 new').tap(); await until(6);
  assert.equal((await names())[0], 'newest'); assert.equal(await focused(), 'newest|reply');
  assert.equal(await page.locator('.igc-new button').count(), 0);
  await clean();
});

test('1. Undo works from another view; a refused hide goes back to its row', async () => {
  await sample(); await openTab(); await until(5);
  const pick = async (who, what) => { await btn(`More for ${who}`).click(); await page.locator('.igc-menu').getByRole('button', { name: what, exact: true }).click(); };
  await pick('meena_home', 'Mark as done'); await page.getByText('Marked as done').waitFor();
  await view('Posts'); await until(3, '.igc-post');
  await page.getByRole('button', { name: 'Undo' }).click(); await heard('Put back');
  assert.equal((await one("select done_at from ig_events where author_handle = 'meena_home' and client_id = $1", [A.id])).done_at, null);
  await view('To answer'); await until(5);
  meta.dead = true; await pick('ravi.builds', 'Hide');
  await page.locator('#toast-container').getByText('Instagram did not answer. Look at the post before you try again.').waitFor();
  assert.equal(await focused(), 'ravi.builds|reply');
  await clean();
});

test('8. After "did not load" the list comes back by itself', async () => {
  await sample(); await openTab({ tab: false });
  await page.route('**/api/instagram/engage**', (r) => r.abort());
  await page.click('#ig-tab-comments'); await page.getByText('Comments did not load').waitFor();
  await page.unroute('**/api/instagram/engage**');
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); await until(5);
  await clean();
});

test('7, 8. Big letters, a long comment, a narrow phone; the keyboard keeps its place while a suggestion is written', async () => {
  await sample(); await asAi(); await comment('long', `${'very long words '.repeat(130)}END`, { ago: MIN });
  await openTab({ width: 320 }); await until(6);
  const tall = () => row('long').evaluate((el) => el.offsetHeight);
  assert.ok(await tall() < 330, `${await tall()} px`);
  await btn('Show all of the comment of long').click(); assert.ok(await tall() > 900);
  await btn('Reply to meena_home').click(); await noSideways('narrow'); await shot('narrow-light-320');
  const top = await row('meena_home').evaluate((el) => new Promise((r) => { setTimeout(() => r(el.getBoundingClientRect().top), 600); }));
  assert.ok(top >= 60, `the comment is under the menu button: ${top}`);
  let go; modelReply = () => new Promise((r) => { go = () => r({ text: 'Rs 38', tokensIn: 1, tokensOut: 1, costPaise: 1, model: 'm' }); });
  await btn('Suggest a reply').focus(); await page.keyboard.press('Enter');
  assert.equal(await focused(), 'meena_home|suggest');
  while (!go) await page.waitForTimeout(20);
  go(); await btn('Suggest another').waitFor(); assert.equal(await focused(), 'meena_home|box');
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await page.addStyleTag({ content: '.igc-views .tab { font-size: 28px !important; }' });
  const over = await page.evaluate(() => { const t = [...document.querySelectorAll('.igc-views .tab')].map((e) => e.getBoundingClientRect()); return t.some((r, i) => i && r.left < t[i - 1].right - 1); });
  assert.equal(over, false, 'the views stand beside each other');
  await clean();
});
