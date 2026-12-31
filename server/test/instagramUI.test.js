// Instagram page UI (build-docs/features/instagram-automation.md, IG1-IG3).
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
const senderActions = [];
const linkedPages = []; // what Meta's me/accounts returns (instagram-page-subscribe)
let pgServer; let server; let pool; let browser; let tokenOwner; let agentToken; let emptyToken;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, opts);
    if (new URL(u).pathname.endsWith('/me/accounts')) return { ok: true, status: 200, json: async () => ({ data: linkedPages }) };
    if (/\/media$/.test(new URL(u).pathname)) return { ok: true, status: 200, json: async () => ({ data: [{ id: '1801', caption: 'Red interlock bricks launch', media_type: 'IMAGE', media_url: 'https://cdn.test/1.jpg' }] }) };
    const body = opts.body ? JSON.parse(opts.body) : null;
    // Seen / typing (phase E) are kept apart so the other tests read real sends.
    if (['mark_seen', 'typing_on'].includes(body?.sender_action)) { senderActions.push(body.sender_action); return { ok: true, status: 200, json: async () => ({}) }; }
    graphPosts.push({ path: new URL(u).pathname, search: new URL(u).search, method: opts.method, body });
    return { ok: true, status: 200, json: async () => ({ id: `out.${graphPosts.length}` }) };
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
  // A PDF already sent in Priya's thread (Instagram DM files, phase A).
  const file = (await pool.query(
    "insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, 'ig/x/f.pdf', 'Price list.pdf', 'application/pdf', 'file', 245760) returning id", [cid]
  )).rows[0];
  await pool.query(
    "insert into ig_sends (client_id, account_id, conversation_id, channel, body, source, status, file_id) values ($1, $2, $3, 'dm', '', 'human', 'sent', $4)",
    [cid, acc.id, priya.id, file.id]
  );
  // What Priya attached (phase B): a stored photo and a shared post link.
  await pool.query(
    `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, occurred_at, attachments)
     values ($1, $2, $3, 'dm', 'mid.att', 'U1', now() - interval '1 minute', $4)`,
    [cid, acc.id, priya.id, JSON.stringify([{ type: 'image', url: 'https://cdn.test/x.jpg', fileId: file.id, kind: 'image' }, { type: 'share', url: 'https://www.instagram.com/p/ABC/' }])]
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
  assert.equal(await page.locator('.nav-item[data-view="instagram"] .nav-soon:visible').count(), 0);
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

test('UI: a sent PDF shows in the thread; Attach file picks a file, Remove clears it; file send without storage explains why', async () => {
  const page = await openIg(tokenOwner);
  await page.click('[data-ig-conv] >> text=priya.k');
  await page.waitForSelector('[data-ig-file]');
  assert.match(await page.locator('.ig-out [data-ig-file]').innerText(), /Price list\.pdf\s+240 KB/);
  assert.equal(await page.locator('.ig-in [data-ig-file]').innerText(), 'Photo', 'received photo opens from Wasi');
  assert.equal(await page.locator('.ig-in a.ig-file').getAttribute('href'), 'https://www.instagram.com/p/ABC/');
  assert.equal(await page.locator('.ig-in a.ig-file').getAttribute('rel'), 'noopener noreferrer');
  await page.setInputFiles('#ig-file-input', { name: 'Syllabus.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  assert.match(await page.locator('#ig-file-chosen').innerText(), /Syllabus\.pdf/);
  await page.click('#ig-file-remove');
  assert.equal(await page.locator('#ig-file-chosen').isHidden(), true);
  await page.setInputFiles('#ig-file-input', { name: 'Syllabus.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  const req = page.waitForRequest((r) => r.url().endsWith('/reply') && r.method() === 'POST');
  await page.click('#ig-composer button[type="submit"]');
  assert.match((await req).headers()['content-type'], /^multipart\/form-data/);
  await page.waitForFunction(() => /not set up/.test(document.body.innerText));
  await page.close();
});

test('UI: reply to a comment publicly; a closed DM box offers their comment instead; Mark done clears Needs a person', async () => {
  const page = await openIg(tokenOwner);
  await page.waitForSelector('[data-ig-conv]');
  await page.click('[data-ig-conv] >> text=ravi_s');
  await page.waitForSelector('[data-ig-reply="public"]');
  assert.equal(await page.locator('#ig-composer').count(), 0, 'no DM window: no grey box, no dead Send');
  assert.match(await page.locator('.ig-composer').innerText(), /You can still answer their comment "What is the price per brick\?"\./);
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

// build-docs/features/instagram-dm-from-comment.md
async function lateComment(handle, text) {
  const acc = (await pool.query('select id, client_id from ig_accounts limit 1')).rows[0];
  const c = (await pool.query("insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_inbound_at) values ($1, $2, $3, $3, now() - interval '3 days') returning id", [acc.client_id, acc.id, handle])).rows[0];
  await pool.query("insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, occurred_at) values ($1, $2, $3, 'comment', $4, $5, $5, $6, now())", [acc.client_id, acc.id, c.id, `c.${handle}`, handle, text]);
  return c.id;
}
const dropPerson = async (id) => { for (const t of ['ig_sends', 'ig_events']) await pool.query(`delete from ${t} where conversation_id = $1`, [id]); await pool.query('delete from ig_conversations where id = $1', [id]); };

test('DM from comment AC1+AC2: a closed box opens a DM to their comment; afterwards it says when writing is possible again', async () => {
  const id = await lateComment('late_one', 'Link <b>please</b>');
  const page = await openIg(tokenOwner);
  await page.click('[data-ig-conv] >> text=late_one');
  await page.waitForSelector('.ig-composer');
  assert.match(await page.locator('.ig-composer').innerText(), /You can still answer their comment "Link <b>please<\/b>"/);
  await page.click('.ig-composer [data-ig-reply="private"]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ig-reply-text');
  await page.keyboard.press('Shift+Tab');
  await page.click('#ig-reply-cancel');
  assert.equal(await page.evaluate(() => document.activeElement.innerText), 'Reply in DM', 'Cancel keeps the keyboard in place');
  await page.keyboard.press('Enter');
  await page.fill('#ig-reply-text', 'Here you go');
  await page.click('#ig-composer button[type="submit"]');
  await page.waitForFunction(() => /You can write again when they comment or send you a message\./.test(document.querySelector('.ig-composer')?.innerText || ''));
  assert.deepEqual(graphPosts.at(-1).body, { recipient: { comment_id: 'c.late_one' }, message: { text: 'Here you go' } });
  assert.equal(await page.locator('.ig-composer button').count(), 0);
  await page.close();
  await dropPerson(id);
});

test('DM from comment AC3: "Reply in DM" on the Comments page opens the box for that comment at once', async () => {
  const id = await lateComment('late_two', 'Price?');
  const page = await openIg(tokenOwner);
  await page.click('.ig-page-tab[data-ig-tab="comments"]');
  await page.locator('.igc-row', { hasText: 'late_two' }).locator('[data-act="more"]').click();
  await page.click('.menu-item[data-act="dm"]');
  await page.waitForSelector('#ig-composer');
  assert.equal(await page.locator('#ig-reply-label').innerText(), 'Reply in DM to this comment');
  await page.waitForFunction(() => document.activeElement.id === 'ig-reply-text');
  await page.close();
  await dropPerson(id);
});

test('DM from comment AC4+AC8+AC9: a file with the DM to a comment: hint, size with the added line, sent for that comment, offered then sent', async () => {
  const id = await lateComment('late_three', 'Link');
  const page = await openIg(tokenOwner);
  await page.click('[data-ig-conv] >> text=late_three');
  await page.click('.ig-composer [data-ig-reply="private"]');
  await page.setInputFiles('#ig-file-input', { name: 'List.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  assert.equal(await page.locator('#ig-offer-hint').innerText(), 'They get your message with a button "Send me the PDF". The file goes when they tap it.');
  await page.fill('#ig-reply-text', 'x'.repeat(980));
  assert.match(await page.locator('#ig-reply-bytes').innerText(), /too long/);
  await page.fill('#ig-reply-text', 'Our list');
  for (const [width, theme] of [[1440, 'light'], [375, 'dark']]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.waitForTimeout(300);
    if (process.env.SHOTS_DIR) await page.locator('.ig-composer').screenshot({ path: `${process.env.SHOTS_DIR}/offer-${width}-${theme}.png` });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.addScriptTag({ path: require.resolve('axe-core') });
    const bad = await page.evaluate(async () => (await window.axe.run('.ig-composer', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => v.id));
    assert.deepEqual(bad, [], theme);
  }
  await page.focus('#ig-file-input');
  const request = page.waitForRequest((r) => r.url().endsWith('/reply'));
  await page.click('#ig-composer button[type="submit"]');
  const sent = (await request).postData();
  assert.match(sent, /name="channel"\r\n\r\nprivate/);
  assert.match(sent, /name="eventId"/);
  await page.waitForFunction(() => /not set up/.test(document.body.innerText));
  assert.equal(await page.inputValue('#ig-reply-text'), 'Our list', 'refused: text and file stay');
  assert.match(await page.locator('#ig-file-chosen').innerText(), /List\.pdf/);
  await page.close();

  const acc = (await pool.query('select id, client_id from ig_accounts limit 1')).rows[0];
  const file = (await pool.query('select id from ig_files limit 1')).rows[0].id;
  const row = (channel) => pool.query("insert into ig_sends (client_id, account_id, conversation_id, channel, body, source, status, file_id) values ($1, $2, $3, $4, 'Our list', 'human', 'sent', $5)", [acc.client_id, acc.id, id, channel, file]);
  await row('private');
  const look = async () => { const p = await openIg(tokenOwner); await p.click('[data-ig-conv] >> text=late_three'); await p.waitForSelector('.ig-out'); const t = await p.locator('.ig-timeline').innerText(); await p.close(); return t; };
  assert.match(await look(), /PDF offered\. Goes when they tap the button or reply "PDF"\./);
  await row('dm');
  assert.match(await look(), /PDF sent\./);
  await dropPerson(id);
});

test('UI: an Agent can read and reply but gets no Connect/Disconnect buttons', async () => {
  const page = await openIg(agentToken, 'team_member');
  await page.waitForSelector('[data-ig-account]');
  assert.equal(await page.locator('[data-ig-disconnect]').count(), 0);
  await page.waitForSelector('[data-ig-conv]');
  for (const t of ['rules', 'settings']) assert.equal(await page.isVisible(`#ig-tab-${t}`), false, 'no Rules/Settings tabs for an Agent');
  await page.close();
});

test('UI: a client with no account gets the Connect button, not fake data', async () => {
  const page = await openIg(emptyToken);
  await page.waitForSelector('#ig-connect-btn');
  assert.equal(await page.isVisible('#ig-layout'), false);
  await page.close();
});

test('UI: Rules tab: add a comment rule with a post, see it listed, try a message, edit, switch off, delete', async () => {
  const page = await openIg(tokenOwner);
  await page.waitForSelector('[data-ig-conv]');
  await page.click('#ig-tab-rules');
  await page.waitForSelector('#ig-rules-tbody >> text=No rules yet');
  await page.click('#ig-rule-new');
  await page.selectOption('#ig-rule-applies', 'comment'); // new rules start as DM rules (owner: no comment automation by default)
  await page.waitForSelector('#ig-rule-media option[value="1801"]', { state: 'attached' });
  await page.fill('#ig-rule-name', 'Price');
  await page.selectOption('#ig-rule-media', '1801');
  await page.fill('#ig-rule-keywords', 'price, rate,price');
  await page.fill('#ig-rule-reply', 'Sent you a DM!');
  await page.fill('#ig-rule-dm', 'Rs 38 per brick.');
  await page.click('#ig-rule-form button[type="submit"]');
  await page.waitForSelector('[data-ig-rule]');
  assert.equal(await page.isVisible('#ig-rule-form'), false);
  assert.match(await page.locator('[data-ig-rule]').innerText(), /Price[\s\S]*One post[\s\S]*Comment[\s\S]*price, rate[\s\S]*Public reply \+ DM/);
  const saved = (await pool.query("select * from ig_rules where name = 'Price'")).rows[0];
  assert.deepEqual([saved.media_id, saved.keywords, saved.action, saved.dm_text], ['1801', ['price', 'rate'], 'both', 'Rs 38 per brick.']);
  // A DM rule shows the DM box only (no post, no public reply).
  await page.click('#ig-rule-new');
  await page.selectOption('#ig-rule-applies', 'dm');
  assert.equal(await page.isVisible('#ig-rule-media'), false);
  assert.equal(await page.isVisible('#ig-rule-dm'), false);
  assert.equal(await page.locator('#ig-rule-reply-label').innerText(), 'DM reply');
  await page.click('#ig-rule-cancel');
  await page.fill('#ig-try-text', 'what is the RATE');
  await page.click('#ig-try-form button[type="submit"]');
  await page.waitForFunction(() => /Rule "Price" would answer/.test(document.getElementById('ig-try-result').textContent));
  await page.click('[data-ig-rule-edit]');
  await page.fill('#ig-rule-keywords', 'price, rate, cost');
  await page.click('#ig-rule-form button[type="submit"]');
  await page.waitForFunction(() => /cost/.test(document.getElementById('ig-rules-tbody').innerText));
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/instagram/rules/') && r.request().method() === 'PUT'),
    page.uncheck('[data-ig-rule-toggle]'),
  ]);
  assert.equal((await pool.query("select enabled from ig_rules where name = 'Price'")).rows[0].enabled, false);
  await page.click('[data-ig-rule-delete]');
  await page.click('#modal-confirm-action-btn');
  await page.waitForSelector('#ig-rules-tbody >> text=No rules yet');
  await page.close();
});

test('UI: rule form: new rules start as DM rules with a File field; comment rules explain the button and hide it only for a public reply; upload without storage explains why', async () => {
  const page = await openIg(tokenOwner);
  await page.click('#ig-tab-rules');
  await page.click('#ig-rule-new');
  assert.equal(await page.inputValue('#ig-rule-applies'), 'dm');
  assert.equal(await page.locator('#ig-rule-file-group').isVisible(), true);
  await page.selectOption('#ig-rule-applies', 'comment');
  assert.equal(await page.locator('#ig-rule-file-group').isVisible(), true);
  assert.match(await page.innerText('#ig-rule-file-hint'), /Send me the PDF/);
  await page.selectOption('#ig-rule-action', 'public_reply');
  assert.equal(await page.locator('#ig-rule-file-group').isHidden(), true);
  await page.selectOption('#ig-rule-applies', 'dm');
  await page.setInputFiles('#ig-rule-file-input', { name: 'Syllabus.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  await page.waitForFunction(() => /not set up/.test(document.body.innerText));
  await page.close();
});

test('UI: rule form: number, invitation, reminder and cards show only with a file and save', async () => {
  const client = (await pool.query("select client_id from ig_accounts limit 1")).rows[0].client_id;
  const file = (await pool.query("insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes) values ($1, 'x', 'Guide.pdf', 'application/pdf', 'file', 1200) returning id", [client])).rows[0].id;
  await pool.query("insert into ig_rules (client_id, name, applies_to, keywords, action, dm_text, file_id) values ($1, 'Guide', 'comment', '{guide}', 'private_reply', 'Hi', $2)", [client, file]);
  const edit = async () => {
    const page = await openIg(tokenOwner);
    await page.click('#ig-tab-rules');
    await page.locator('#ig-rules-tbody tr', { hasText: 'Guide.pdf' }).locator('[data-ig-rule-edit]').click();
    return page;
  };
  const page = await edit();
  try {
    for (const id of ['invite', 'remind', 'wa']) assert.equal(await page.isVisible(`#ig-rule-${id}-text`), false);
    await page.check('#ig-rule-invite');
    await page.fill('#ig-rule-invite-text', 'Follow for more');
    await page.check('#ig-rule-remind');
    await page.selectOption('#ig-rule-remind-hours', '3');
    await page.check('#ig-rule-wa');
    await page.click('#ig-rule-card-add');
    await page.fill('#ig-card-title-0', 'What next?');
    await page.fill('#ig-card-btn-0', 'Free trial | https://auratel.in');
    await page.click('#ig-rule-form button[type="submit"]');
    await page.getByText('Asks for WhatsApp number').waitFor();
    await page.getByText('Reminder if quiet').waitFor();
    const row = (await pool.query("select invite_follow, invite_text, reminder_hours, ask_whatsapp, cards from ig_rules where name = 'Guide'")).rows[0];
    assert.deepEqual([row.invite_follow, row.invite_text, row.reminder_hours, row.ask_whatsapp, row.cards[0].title], [true, 'Follow for more', 3, true, 'What next?']);
    await page.locator('#ig-rules-tbody tr', { hasText: 'Guide.pdf' }).locator('[data-ig-rule-edit]').click();
    assert.equal(await page.inputValue('#ig-rule-remind-hours'), '3');
    await page.click('#ig-rule-file-remove');
    assert.equal(await page.isVisible('#ig-rule-wa'), false);
    await page.close();
  } finally { await pool.query("delete from ig_rules where name = 'Guide'"); }
});

test('UI: ready-made flows: Send a PDF fills the rule; Fees enquiry asks for the fees, creates the flow and opens its rule', async () => {
  const page = await openIg(tokenOwner);
  await page.click('#ig-tab-rules');
  await page.click('[data-ig-ready="pdf"]');
  assert.equal(await page.inputValue('#ig-rule-applies'), 'comment');
  assert.equal(await page.inputValue('#ig-rule-keywords'), 'pdf, guide');
  assert.equal(await page.isChecked('#ig-rule-invite'), true);
  await page.click('#ig-rule-cancel');
  await page.click('[data-ig-ready="fees"]');
  await page.locator('#modal-ig-ready.open').waitFor();
  await page.fill('#ig-ready-opt-0', 'Tally');
  await page.click('#ig-ready-save');
  await page.getByText('Write the fees for every course').waitFor();
  await page.fill('#ig-ready-ans-0', 'Rs 8,000');
  await page.click('#ig-ready-save');
  await page.waitForFunction(() => document.getElementById('ig-rule-flow').selectedOptions[0]?.textContent === 'Fees enquiry');
  assert.equal(await page.isVisible('#ig-rule-form'), true);
  assert.equal(await page.inputValue('#ig-rule-do'), 'flow');
  await page.click('#ig-rule-form button[type="submit"]');
  await page.locator('#ig-rules-tbody tr', { hasText: 'Fees enquiry' }).waitFor();
  await pool.query("delete from ig_rules where name = 'Fees enquiry'");
  await page.close();
});

test('UI: rule form: extra replies and DMs save, show in the list, reload in Edit and can be removed', async () => {
  const page = await openIg(tokenOwner);
  await page.click('#ig-tab-rules');
  await page.click('#ig-rule-new');
  await page.selectOption('#ig-rule-applies', 'comment');
  await page.fill('#ig-rule-name', 'Turns');
  await page.fill('#ig-rule-keywords', 'turns');
  await page.fill('#ig-rule-reply', 'One');
  await page.click('[data-ig-add-variant="reply"]');
  await page.fill('#ig-rule-reply-0', 'Two');
  await page.click('[data-ig-add-variant="reply"]');
  await page.fill('#ig-rule-reply-1', 'Three');
  await page.fill('#ig-rule-dm', 'DM one');
  await page.click('[data-ig-add-variant="dm"]');
  await page.fill('#ig-rule-dm-0', 'DM two');
  await page.click('#ig-rule-form button[type="submit"]');
  const row = page.locator('#ig-rules-tbody tr', { hasText: 'Turns' });
  await row.getByText('3 replies take turns').waitFor();
  const saved = () => pool.query("select reply_variants, dm_variants from ig_rules where name = 'Turns'").then((r) => r.rows[0]);
  assert.deepEqual(await saved(), { reply_variants: ['Two', 'Three'], dm_variants: ['DM two'] });
  await row.locator('[data-ig-rule-edit]').click();
  assert.equal(await page.inputValue('#ig-rule-reply-1'), 'Three');
  await page.click('[aria-label="Remove Reply 2"]');
  await page.click('#ig-rule-form button[type="submit"]');
  await row.getByText('2 replies take turns').waitFor();
  assert.deepEqual((await saved()).reply_variants, ['Three']);
  await page.close();
});

// Reported 2026-12-24: attaching a PDF to a comment/DM rule left the app pushed
// off the top with a blank page under it. The hidden file input was laid out
// against the window, so focusing it scrolled the window, which has no scrollbar.
test('UI: attaching a file never scrolls the app off the screen; no page can', async () => {
  const page = await openIg(tokenOwner);
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.click('#ig-tab-rules');
  await page.click('#ig-rule-new');
  const chooser = page.waitForEvent('filechooser');
  await page.click('#ig-rule-file-pick');
  await chooser;
  const shift = () => page.evaluate(() => ({ window: window.scrollY + document.body.scrollTop, shell: document.getElementById('app-shell').getBoundingClientRect().top }));
  await page.focus('#ig-rule-file-input');
  assert.deepEqual(await shift(), { window: 0, shell: 0 });
  const views = await page.evaluate(() => [...document.querySelectorAll('.view-container')].map((v) => v.id));
  const moved = [];
  for (const id of views) {
    moved.push(...await page.evaluate((viewId) => {
      document.querySelectorAll('.view-container').forEach((v) => v.classList.toggle('active', v.id === viewId));
      const bad = [];
      // Every hidden part of the page is opened, so its inputs are checked too.
      const view = document.getElementById(viewId);
      view.querySelectorAll('[hidden]').forEach((el) => { el.hidden = false; });
      view.querySelectorAll('[style*="display: none"], [style*="display:none"]').forEach((el) => { el.style.display = ''; });
      view.querySelectorAll('input, button, select, textarea, a[href]').forEach((el) => {
        el.focus();
        const shell = document.getElementById('app-shell');
        if (window.scrollY || document.body.scrollTop || shell.scrollTop) {
          bad.push(`${viewId}: ${el.id || el.className || el.tagName}`);
          window.scrollTo(0, 0); document.body.scrollTop = 0; shell.scrollTop = 0;
        }
      });
      return bad;
    }, id));
  }
  assert.deepEqual(moved, []);
  await page.close();
});

test('UI: Save waits for the file upload; a file from a cancelled form never lands in the next rule', async () => {
  const page = await openIg(tokenOwner);
  let finish;
  await page.route('**/api/instagram/files', async (route) => {
    await new Promise((r) => { finish = r; });
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'f1', name: 'Fees.pdf', kind: 'file', bytes: 1200 }) });
  });
  const pdf = { name: 'Fees.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') };
  await page.click('#ig-tab-rules');
  await page.click('#ig-rule-new');
  await page.setInputFiles('#ig-rule-file-input', pdf);
  await page.waitForFunction(() => document.getElementById('ig-rule-save').disabled);
  assert.match(await page.innerText('#ig-rule-save'), /Uploading/);
  await page.waitForTimeout(300);
  finish();
  await page.waitForFunction(() => /Fees\.pdf/.test(document.getElementById('ig-rule-file-chosen').innerText));
  assert.equal(await page.isDisabled('#ig-rule-save'), false);
  assert.equal(await page.innerText('#ig-rule-save'), 'Save rule');

  await page.click('#ig-rule-cancel');
  await page.click('#ig-rule-new');
  await page.setInputFiles('#ig-rule-file-input', pdf);
  await page.waitForTimeout(300);
  await page.click('#ig-rule-cancel');
  await page.click('#ig-rule-new');
  assert.equal(await page.isDisabled('#ig-rule-save'), false);
  finish();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#ig-rule-file-chosen').isHidden(), true);
  await page.close();
});

test('UI: Settings tab: limits and blocked words save; AI explains why it is not available', async () => {
  const page = await openIg(tokenOwner);
  await page.waitForSelector('[data-ig-conv]');
  await page.click('#ig-tab-settings');
  await page.waitForFunction(() => document.getElementById('ig-set-hourly').value === '100');
  assert.match(await page.locator('#ig-set-ai-hint').innerText(), /Not available for your account yet/);
  assert.equal(await page.isDisabled('#ig-set-ai'), true);
  await page.fill('#ig-set-hourly', '10');
  await page.fill('#ig-set-daily', '50');
  await page.fill('#ig-set-blocklist', 'scam, fake');
  await page.check('#ig-set-paused');
  await page.click('#ig-settings-form button[type="submit"]');
  await page.waitForSelector('text=Settings saved');
  const row = (await pool.query('select * from ig_settings')).rows[0];
  assert.deepEqual([row.hourly_cap, row.daily_cap, row.blocklist, row.auto_paused], [10, 50, ['scam', 'fake'], true]);
  await pool.query('update ig_settings set auto_paused = false');
  await page.close();
});

test('UI: rich DMs (phase D): heart a message, quote it, quick-reply buttons, heart sticker, share a post, resubscribe', async () => {
  const page = await openIg(tokenOwner);
  await page.waitForSelector('[data-ig-resubscribe]');
  await page.click('[data-ig-resubscribe]');
  await page.waitForSelector('text=button taps and reactions to Wasi');
  assert.match(graphPosts.at(-1).search, /messaging_postbacks/);
  await page.waitForFunction(() => !document.querySelector('[data-ig-resubscribe]'));
  await page.click('[data-ig-conv] >> text=priya.k');
  await page.waitForSelector('[data-ig-react]');
  const msg = page.locator('.ig-in', { hasText: 'Do you deliver to Chennai?' });
  await msg.locator('[data-ig-react]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-ig-react]')].some((b) => b.getAttribute('aria-pressed') === 'true'));
  assert.deepEqual(graphPosts.at(-1).body, { recipient: { id: 'U1' }, sender_action: 'react', payload: { message_id: 'mid.1', reaction: 'love' } });
  await page.locator('.ig-in', { hasText: 'Do you deliver to Chennai?' }).locator('[data-ig-quote]').click();
  await page.waitForSelector('#ig-quote-box');
  assert.match(await page.locator('#ig-quote-box').innerText(), /Quoting: Do you deliver to Chennai\?/);
  await page.fill('#ig-reply-text', 'Yes, all of Chennai.');
  await page.fill('#ig-reply-qr', 'Order now, Price list');
  await page.click('#ig-composer button[type="submit"]');
  await page.waitForFunction(() => /Quoting their message/.test(document.querySelector('.ig-timeline')?.innerText || ''));
  const sent = graphPosts.at(-1).body;
  assert.deepEqual(sent.reply_to, { mid: 'mid.1' });
  assert.deepEqual(sent.message.quick_replies.map((q) => q.title), ['Order now', 'Price list']);
  assert.match(await page.locator('.ig-timeline').innerText(), /Order now[\s\S]*Price list/);
  await page.click('#ig-heart-send');
  await page.waitForFunction(() => /heart sticker/.test(document.querySelector('.ig-timeline')?.innerText || ''));
  assert.deepEqual(graphPosts.at(-1).body.message, { attachment: { type: 'like_heart' } });
  await page.click('#ig-share-toggle');
  await page.waitForSelector('#ig-share-select option[value="1801"]', { state: 'attached' });
  await page.click('#ig-share-send');
  await page.waitForFunction(() => /Shared your post 1801/.test(document.querySelector('.ig-timeline')?.innerText || ''));
  assert.deepEqual(graphPosts.at(-1).body.message, { attachment: { type: 'MEDIA_SHARE', payload: { id: '1801' } } });
  await page.close();
});

test('UI: rule form: quick-reply buttons and a card save; comment rules hide both', async () => {
  const page = await openIg(tokenOwner);
  await page.click('#ig-tab-rules');
  await page.click('#ig-rule-new');
  await page.fill('#ig-rule-name', 'Courses');
  await page.fill('#ig-rule-keywords', 'courses');
  await page.fill('#ig-rule-reply', 'Our courses:');
  await page.fill('#ig-rule-qr', 'Fees, Talk to a person');
  await page.click('#ig-rule-card-add');
  await page.fill('#ig-card-title-0', 'Group 4');
  await page.fill('#ig-card-btn-0', 'Join | https://tnpsc.example/join\nFees');
  await page.selectOption('#ig-rule-applies', 'comment');
  assert.equal(await page.locator('#ig-rule-cards-group').isHidden(), true);
  assert.equal(await page.locator('#ig-rule-qr-group').isHidden(), true);
  await page.selectOption('#ig-rule-applies', 'dm');
  await page.click('#ig-rule-form button[type="submit"]');
  await page.waitForSelector('text=Rule saved');
  const row = (await pool.query("select quick_replies, cards from ig_rules where name = 'Courses'")).rows[0];
  assert.deepEqual(row.quick_replies, ['Fees', 'Talk to a person']);
  assert.deepEqual(row.cards, [{ title: 'Group 4', subtitle: null, imageFileId: null, buttons: [{ label: 'Join', value: 'https://tnpsc.example/join' }, { label: 'Fees', value: 'Fees' }] }]);
  await page.waitForFunction(() => /\+ 2 buttons[\s\S]*\+ 1 card/.test(document.getElementById('ig-rules-tbody').innerText));
  await page.close();
});

test('UI: phase E: opening a DM marks it seen, typing sends typing once; starters and menu save on Instagram', async () => {
  senderActions.length = 0;
  const page = await openIg(tokenOwner);
  await page.click('[data-ig-conv] >> text=priya.k');
  await page.waitForSelector('#ig-reply-text');
  await page.type('#ig-reply-text', 'Hel');
  await page.waitForTimeout(300);
  assert.deepEqual(senderActions, ['mark_seen', 'typing_on'], 'one typing_on for several keystrokes');
  await page.click('#ig-tab-settings');
  await page.waitForFunction(() => document.getElementById('ig-set-hourly').value !== '');
  await page.fill('#ig-ice-0', 'What is the price?');
  await page.fill('#ig-menu', 'Website | https://rd.example\nPrice list');
  await page.click('#ig-profile-form button[type="submit"]');
  await page.waitForSelector('text=Saved on Instagram');
  const post = graphPosts.filter((p) => p.path.endsWith('/messenger_profile')).at(-1);
  assert.deepEqual(post.body.ice_breakers[0].call_to_actions, [{ question: 'What is the price?', payload: 'What is the price?' }]);
  assert.deepEqual(post.body.persistent_menu[0].call_to_actions.map((c) => c.type), ['web_url', 'postback']);
  await page.reload();
  await page.waitForSelector('#view-instagram.active');
  await page.click('#ig-tab-settings');
  await page.waitForFunction(() => document.getElementById('ig-ice-0').value === 'What is the price?');
  assert.equal(await page.inputValue('#ig-menu'), 'Website | https://rd.example\nPrice list');
  await page.close();
});

// Comments and DMs reached Wasi for an account with no linked Facebook Page (2026-12-14), so the
// card no longer warns about the Page; it says whether anything has arrived and what to do if not.
test('UI: account note: nothing received yet advises reconnect, never a Facebook Page warning; passes axe', async () => {
  await pool.query("update ig_accounts set page_check = 'no_page', page_id = null where ig_user_id = $1", [IG]);
  const acc = (await pool.query('select id from ig_accounts where ig_user_id = $1', [IG])).rows[0];
  const theirs = (await pool.query('select id from ig_events where account_id = $1 and not is_own', [acc.id])).rows.map((r) => r.id);
  await pool.query('update ig_events set is_own = true where id = any($1)', [theirs]); // only our own replies so far
  try {
    const page = await openIg(tokenOwner);
    await page.waitForSelector('.ig-account-note');
    const note = await page.locator('.ig-account-note').innerText();
    assert.match(note, /Nothing has reached Wasi from this account yet/);
    assert.match(note, /Disconnect, then connect again/);
    assert.doesNotMatch(await page.locator('#ig-connect').innerText(), /Facebook Page/);
    assert.equal(await page.locator('[data-ig-page-check]').count(), 0);
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '..', '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8') });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      const v = await page.evaluate(async () => (await window.axe.run(document.getElementById('ig-connect'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } })).violations.map((x) => x.id));
      assert.deepEqual(v, [], `axe ${theme}`);
    }
    await page.close();
  } finally {
    await pool.query('update ig_events set is_own = false where id = any($1)', [theirs]);
  }
});

test('UI: account note: once a comment or DM has arrived, shows when, with no Page warning even without a Page', async () => {
  const page = await openIg(tokenOwner);
  await page.waitForSelector('.ig-account-note');
  const note = await page.locator('.ig-account-note').innerText();
  assert.match(note, /Last comment or DM received/);
  assert.doesNotMatch(note, /Nothing has reached/);
  assert.doesNotMatch(await page.locator('#ig-connect').innerText(), /Facebook Page/);
  const st = await (await realFetch(`${BASE}/api/instagram/status`, { headers: { Authorization: `Bearer ${tokenOwner}` } })).json();
  assert.ok(st.accounts[0].lastEventAt, 'status reports the last received event');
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
  // Rules (form open) and Settings tabs too.
  await page.click('#ig-tab-rules');
  await page.click('#ig-rule-new');
  await page.waitForSelector('#ig-rule-media option[value="1801"]', { state: 'attached' });
  await page.click('#ig-rule-card-add');
  for (const tab of ['rules', 'settings']) {
    if (tab === 'settings') { await page.click('#ig-tab-settings'); await page.waitForFunction(() => document.getElementById('ig-set-hourly').value !== ''); }
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      const violations = await page.evaluate(async () => {
        const r = await window.axe.run(document.getElementById('view-instagram'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
        return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
      });
      assert.deepEqual(violations, [], `${tab} ${theme}`);
    }
    const dir = process.env.LEADADS_SHOTS || require('os').tmpdir();
    await page.screenshot({ path: path.join(dir, `instagram-${tab}.png`), fullPage: true });
  }
  await page.click('#ig-tab-inbox');
  await page.waitForSelector('[data-ig-conv]');
  const dir = process.env.LEADADS_SHOTS || require('os').tmpdir();
  await page.screenshot({ path: path.join(dir, 'instagram-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(dir, 'instagram-phone.png'), fullPage: true });
  await page.close();
});
