// Help bot chat in the support panel (build-docs/features/help-bot.md). Test
// names carry the acceptance criterion (AC) or edge case. Uses :4000 like every
// UI suite; run serially, against a LOCAL Postgres.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const authTokensRepo = require('../src/repositories/authTokensRepo');

const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'test-suite-password-12345';
const json = { 'Content-Type': 'application/json' };
const stamp = Date.now();
let server, browser, owner, agent;

async function open({ who = owner, width = 1360, theme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 850 } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.addInitScript((t) => localStorage.setItem('wasi-theme', t), theme);
  await page.goto(`${BASE}/app`);
  if (who.slug) {
    await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'team_member'); }, who.token);
    await page.reload();
  } else {
    await page.fill('#login-email', who.email);
    await page.fill('#login-password', PASSWORD);
    await page.click('#login-form button[type="submit"]');
  }
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForFunction(() => location.hash === '#home');
  if (width < 900) await page.click('.mobile-sidebar-toggle');
  await page.click('#support-panel-btn');
  await page.waitForSelector('#modal-support.open');
  return { ctx, page };
}
async function ask(page, text) {
  await page.fill('#help-bot-input', text);
  await page.press('#help-bot-input', 'Enter');
}
const last = (page) => page.locator('#help-bot-log .help-bot-msg').last();

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-helpbot-${stamp}@wasi.local`;
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: json, body: JSON.stringify({ businessName: '__test_suite__helpbot', email, password: PASSWORD }),
  }).then((r) => r.json());
  owner = { email, token: reg.token, id: reg.client.id };
  const made = await fetch(`${BASE}/api/team-members`, {
    method: 'POST', headers: { ...json, Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ name: '__test_suite__ Agent', email: `test-suite-helpbot-agent-${stamp}@wasi.local`, role: 'Agent' }),
  }).then((r) => r.json());
  const invite = await authTokensRepo.create('team_member', made.id, 'team_invite', 60);
  const accepted = await fetch(`${BASE}/api/auth/team/accept-invite`, { method: 'POST', headers: json, body: JSON.stringify({ token: invite, password: PASSWORD }) }).then((r) => r.json());
  agent = { slug: true, token: accepted.token };
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  if (owner) await pool.query('delete from clients where id = $1', [owner.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('A clear question shows the steps and a button that opens the page; nothing leaves the browser (AC3, AC6)', async () => {
  const { ctx, page } = await open();
  assert.equal(await page.locator('#help-bot-log .help-bot-actions button').count(), 4, 'four common questions to start');
  await page.waitForLoadState('networkidle');
  const sent = [];
  page.on('request', (r) => { if (r.method() !== 'GET' || /campaign/i.test(r.url())) sent.push(r.url()); });
  await ask(page, 'how do i send a campaign');
  assert.match(await last(page).innerText(), /New Campaign/);
  assert.ok(await last(page).locator('li').count() >= 3);
  assert.deepEqual(sent, []);
  await last(page).getByRole('button', { name: 'Open Campaigns' }).click();
  await page.waitForSelector('#view-campaigns', { state: 'visible' });
  assert.equal(await page.$eval('#modal-support', (m) => m.classList.contains('open')), false);
  // The chat is still there, and page-specific greetings do not replace it.
  await page.click('#support-panel-btn');
  assert.equal(await page.locator('#help-bot-log .is-user').count(), 1);
  assert.deepEqual(page.errors, []);
  await ctx.close();
});

test('A settings answer opens the right section', async () => {
  const { ctx, page } = await open();
  await ask(page, 'How do I add a team member?');
  await last(page).getByRole('button', { name: 'Open Team' }).click();
  await page.waitForSelector('#sec-view-team', { state: 'visible' });
  await ctx.close();
});

test('Several matches: "Did you mean", and pressing one answers it', async () => {
  const { ctx, page } = await open();
  await ask(page, 'template');
  const choices = last(page).locator('.help-bot-actions').first().locator('button');
  assert.match(await last(page).innerText(), /Did you mean/);
  const n = await choices.count();
  assert.ok(n >= 2 && n <= 3);
  const title = await choices.first().innerText();
  await choices.first().click();
  assert.equal(await last(page).locator('p').first().innerText(), title);
  await last(page).getByRole('button', { name: 'No' }).click();
  await last(page).getByRole('button', { name: 'Message the Wasi team' }).click();
  assert.equal(await page.inputValue('#new-ticket-message'), 'template', 'the ticket holds their words, not the suggestion');
  await ctx.close();
});

test('AC4: no match, or "No" to "Did this help?", opens the ticket form with the question in it', async () => {
  const { ctx, page } = await open();
  await ask(page, 'who won the cricket match');
  assert.match(await last(page).innerText(), /don.t know that one/);
  await last(page).getByRole('button', { name: 'Message the Wasi team' }).click();
  await page.waitForSelector('#modal-create-ticket.open');
  assert.equal(await page.inputValue('#new-ticket-message'), 'who won the cricket match');
  assert.equal(await page.inputValue('#new-ticket-subject'), 'who won the cricket match');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-create-ticket').classList.contains('open'));
  await ask(page, 'how do i add a contact');
  await last(page).getByRole('button', { name: 'No' }).click();
  await last(page).getByRole('button', { name: 'Message the Wasi team' }).click();
  assert.equal(await page.inputValue('#new-ticket-message'), 'how do i add a contact', 'an untouched earlier question is replaced');
  await page.fill('#new-ticket-message', '');
  await page.fill('#new-ticket-subject', 'My subject');
  await page.evaluate(() => document.getElementById('modal-create-ticket').classList.remove('open'));
  await last(page).getByRole('button', { name: 'Message the Wasi team' }).click();
  assert.equal(await page.inputValue('#new-ticket-subject'), 'My subject', 'a typed subject is never replaced');
  await page.fill('#new-ticket-message', 'My own words');
  await page.evaluate(() => document.getElementById('modal-create-ticket').classList.remove('open'));
  await last(page).getByRole('button', { name: 'Message the Wasi team' }).click();
  assert.equal(await page.inputValue('#new-ticket-message'), 'My own words', 'typed text is never replaced');
  await ctx.close();
});

test('Edge: an empty question does nothing; HTML is shown as text', async () => {
  const { ctx, page } = await open();
  await ask(page, '   ');
  assert.equal(await page.locator('#help-bot-log .is-user').count(), 0);
  await ask(page, '<img src=x onerror="window.hacked=1">');
  assert.equal(await page.locator('#help-bot-log img').count(), 0);
  assert.equal(await page.locator('#help-bot-log .is-user').innerText(), '<img src=x onerror="window.hacked=1">');
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  await ctx.close();
});

test('Edge: an Agent is told who can do it and gets no button to a page that would refuse them', async () => {
  const { ctx, page } = await open({ who: agent });
  await ask(page, 'How do I send a campaign (bulk message)?');
  assert.match(await last(page).innerText(), /Only the owner, an Admin or a Manager/);
  assert.equal(await last(page).getByRole('button', { name: /^Open/ }).count(), 0);
  await ask(page, 'How do I pay or renew my plan?');
  assert.match(await last(page).innerText(), /Only the account owner/);
  await ctx.close();
});

test('Edge: without WhatsApp in the plan, a WhatsApp answer says so and has no button', async () => {
  await pool.query('update clients set whatsapp_enabled = false where id = $1', [owner.id]);
  try {
    const { ctx, page } = await open();
    await ask(page, 'How do I send a campaign (bulk message)?');
    assert.match(await last(page).innerText(), /needs WhatsApp/);
    assert.equal(await last(page).getByRole('button', { name: /^Open/ }).count(), 0);
    await ask(page, 'How do I reply to Instagram DMs?'); // this account has no Instagram either
    assert.match(await last(page).innerText(), /needs Instagram/);
    assert.equal(await last(page).getByRole('button', { name: /^Open/ }).count(), 0);
    await ctx.close();
  } finally {
    await pool.query('update clients set whatsapp_enabled = true where id = $1', [owner.id]);
  }
});

test('AC5: keyboard only, announced to screen readers, and fits a 375 px phone in dark mode', async () => {
  const { ctx, page } = await open({ width: 375, theme: 'dark' });
  assert.equal(await page.getAttribute('#help-bot-log', 'role'), 'log');
  assert.equal(await page.$eval('#help-bot-input', (i) => i.labels[0]?.textContent), 'Your question');
  await page.focus('#help-bot-input');
  await page.keyboard.type('How do I add a contact?');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'help-bot-input', 'ready for the next question');
  await page.waitForTimeout(500); // the drawer has faded in, so contrast is measured on the final colours
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const bad = await page.evaluate(async () => (await window.axe.run('#modal-support', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => `${v.id}: ${v.nodes[0].html}`));
  assert.deepEqual(bad, []);
  await last(page).getByRole('button', { name: 'Yes' }).focus();
  await page.keyboard.press('Enter');
  assert.match(await last(page).innerText(), /Good to hear/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'help-bot-input', 'focus is not lost');
  await page.waitForFunction(() => document.querySelector('#modal-support .modal-box').getBoundingClientRect().right <= innerWidth + 1); // slid in
  const wide = await page.evaluate(() => ['#modal-support .modal-box', '#help-bot-log', '#help-bot-form'].filter((s) => {
    const el = document.querySelector(s); return el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1;
  }));
  assert.deepEqual(wide, []);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-support').classList.contains('open'));
  await ctx.close();
});
