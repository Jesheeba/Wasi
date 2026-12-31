// Instagram plans in the browser (build-docs/features/instagram-plans.md), AC9-AC10.
// Real browser (Playwright) against a throwaway embedded Postgres.
const PORT = 4031;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.SHOT_DIR; // set to save screenshots for a visual check
const realFetch = global.fetch;
const errors = [];
let pgServer; let server; let pool; let browser; let igOnly; let growth; let fresh; let teamToken;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url, JWT_SECRET: 'test-jwt-secret', SERVER_SECRET: 'test-server-secret',
    SOCIAL_CLIENTS: '', SOCIAL_META_APP_ID: '1', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  ({ pool } = require('../src/db/pool'));
  const { signTeamMemberToken } = require('../src/utils/auth');
  server = require('../src/app').createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const register = async (name, status, plan) => {
    const r = await realFetch(`${BASE}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessName: name, email: `${name.replace(/\W/g, '')}@wasi.local`, password: 'test-suite-password-12345' }),
    }).then((x) => x.json());
    await pool.query('update clients set status = $2 where id = $1', [r.client.id, status]);
    if (plan) await pool.query("insert into subscriptions (client_id, plan, status, renews_at) values ($1, $2, 'active', now() + interval '20 days')", [r.client.id, plan]);
    await pool.query('update clients set instagram_enabled = exists (select 1 from plans where id = $2 and instagram), whatsapp_enabled = not exists (select 1 from plans where id = $2 and not whatsapp) where id = $1', [r.client.id, plan || null]); // what paying does
    return r;
  };
  igOnly = await register('IG Shop', 'active', 'Instagram');
  growth = await register('Growth Shop', 'active', 'Growth');
  fresh = await register('New Shop', 'pending_setup');
  await pool.query("insert into invoices (client_id, plan, amount_inr, gst_inr, status) values ($1, 'Instagram', 944, 144, 'paid')", [igOnly.client.id]);
  const { rows: [member] } = await pool.query("insert into team_members (client_id, name, email, role, status) values ($1, 'Asha', 'asha-igplan@wasi.local', 'Agent', 'active') returning *", [igOnly.client.id]);
  teamToken = signTeamMemberToken(member);
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
  if (pool) await pool.end();
  if (pgServer) await pgServer.stop();
});

async function open(url, { token, info, actor = 'owner', width = 1300 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  if (token) {
    await ctx.addInitScript(([t, i, a]) => {
      localStorage.setItem('client_token', t); localStorage.setItem('actor_type', a);
      if (i) localStorage.setItem('client_info', i);
    }, [token, info ? JSON.stringify(info) : null, actor]);
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  // The app calls localhost:4000 unless it is served from there.
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': '*' } });
  });
  await page.goto(`${BASE}${url}`);
  return page;
}
const app = async (token, actor, hash = '', width) => {
  const page = await open(`/app${hash}`, { token, actor, width });
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForSelector('.view-container.active');
  return page;
};
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) : null);
// The pages that work: WhatsApp pages stay visible but locked (whatsapp-admin-switch.md AC9).
const menu = (page) => page.locator('.nav-item[data-view]:not(.is-locked):visible').evaluateAll((els) => els.map((e) => e.dataset.view));

test('AC9 Instagram only: menu, Home steps, Settings and flows are about Instagram', async () => {
  const page = await app(igOnly.token, 'owner', '#home');
  await page.waitForSelector('#home-setup-list li');
  assert.deepEqual(await menu(page), ['home', 'instagram', 'contacts', 'automation', 'support', 'settings']);
  assert.deepEqual(await page.locator('#home-setup-list .setup-label').evaluateAll((e) => e.map((x) => x.lastChild.textContent)),
    ['Connect your Instagram account', 'Add your first rule', 'Send your first reply', 'Invite your team']);
  assert.equal(await page.locator('#view-home [data-whatsapp-only]:visible').count(), 0);
  assert.doesNotMatch(await page.locator('#view-home').innerText(), /WhatsApp/);
  await shot(page, 'home-ig');
  await page.click('#home-setup-list li.is-next button');
  await page.waitForSelector('#ig-connect-btn', { state: 'visible' });
  await page.click('.nav-item[data-view="automation"]');
  assert.deepEqual(await page.locator('.automation-tab:not(.is-locked):visible').allInnerTexts(), ['Flows']);
  await page.click('#open-create-bot-flow-btn');
  assert.equal(await page.isVisible('#new-bot-flow-channel-group'), false);
  await page.fill('#new-bot-flow-name', 'DM menu');
  await page.click('#create-bot-flow-form button[type="submit"]');
  await page.waitForFunction(() => /DM menu/.test(document.querySelector('#automation-panel-flows').textContent));
  assert.equal((await pool.query("select channel from automation_flows where client_id = $1", [igOnly.client.id])).rows[0].channel, 'instagram');
  await page.context().close();
});

test('AC9 + AC10 Instagram only: Settings and Billing show the plan with GST', async () => {
  const page = await app(igOnly.token, 'owner', '#settings');
  await page.waitForSelector('#sec-view-team', { state: 'visible' });
  assert.deepEqual(await page.locator('.sec-nav-item:not(.is-locked):visible').evaluateAll((e) => e.map((x) => x.dataset.secView)),
    ['team', 'subscription', 'billing', 'tags', 'attributes']);
  await page.click('.sec-nav-item[data-sec-view="subscription"]');
  await page.waitForSelector('.plan-card');
  const cards = await page.locator('.plan-card').allInnerTexts();
  assert.equal(cards.length, 3);
  assert.match(cards.find((c) => /^Instagram/.test(c)), /₹800[\s\S]*₹144 GST[\s\S]*₹944 a month[\s\S]*Current plan/);
  assert.match(cards.find((c) => /Growth \+ Instagram/.test(c)), /₹3,799[\s\S]*₹3,943 a month/);
  await shot(page, 'subscription');
  await page.click('[data-choose-plan="Growth + Instagram"]');
  const option = page.locator('.plan-option.selected');
  assert.match(await option.innerText(), /₹3,943/);
  await shot(page, 'choose-plan');
  await page.click('#modal-choose-plan .modal-footer [data-close-modal]');
  await page.click('.sec-nav-item[data-sec-view="billing"]');
  await page.waitForFunction(() => /includes ₹144 GST/.test(document.getElementById('billing-invoices-body').textContent));
  await page.context().close();
});

test('AC9 a team member of an Instagram-only account sees the same menu', async () => {
  const page = await app(teamToken, 'team_member');
  assert.deepEqual(await menu(page), ['home', 'instagram', 'contacts', 'support', 'settings']);
  await page.context().close();
});

test('AC9 Growth is unchanged, and the Instagram page offers the plans', async () => {
  const page = await app(growth.token, 'owner');
  await page.waitForSelector('#home-setup-list li');
  const items = await menu(page);
  for (const v of ['chat', 'campaigns', 'template', 'analytics', 'instagram']) assert.ok(items.includes(v), v);
  assert.equal(await page.locator('#home-setup-list li').count(), 6);
  await page.click('.nav-item[data-view="instagram"]');
  await page.waitForSelector('#ig-soon', { state: 'visible' });
  await shot(page, 'ig-upsell');
  // instagram-admin-switch AC7: says it is not included, the price (only the new part, fair-plan-changes.md), and how to get it.
  assert.match(await page.locator('#ig-soon').innerText(), /not in your plan[\s\S]*you pay only for Instagram: ₹944 a month, GST included, for the \d+ days left[\s\S]*₹3,943 a month/);
  assert.equal(await page.isVisible('#ig-connect-btn'), false);
  await page.click('#ig-ask-team');
  assert.equal(await page.inputValue('#new-ticket-subject'), 'Switch on Instagram for my account');
  await page.click('#modal-create-ticket [data-close-modal]');
  await page.click('#ig-add-plan');
  await page.waitForSelector('#modal-choose-plan.open');
  assert.match(await page.locator('.plan-option.selected').innerText(), /Growth \+ Instagram[\s\S]*₹3,943/);
  await page.context().close();
});

test('AC8 (switch) a tab left open stops offering Connect once Instagram is switched off, and comes back when on', async () => {
  const set = (v) => pool.query('update clients set instagram_enabled = $2 where id = $1', [growth.client.id, v]);
  await set(true);
  const page = await app(growth.token, 'owner', '#instagram');
  await page.waitForSelector('#ig-connect-btn', { state: 'visible' });
  await set(false);
  await page.click('#ig-connect-btn');
  await page.waitForSelector('#ig-soon', { state: 'visible' });
  assert.equal(await page.isVisible('#ig-connect-btn'), false);
  assert.equal(await page.isVisible('.nav-item[data-view="instagram"] .nav-soon'), true);
  await set(true);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForSelector('#ig-connect-btn', { state: 'visible' });
  assert.equal(await page.isVisible('#ig-soon'), false);
  await set(false);
  await page.context().close();
});

test('AC7 (switch) a paying Instagram client that was switched off is told to contact Wasi, not to buy again; team members cannot buy', async () => {
  await pool.query('update clients set instagram_enabled = false where id = $1', [igOnly.client.id]);
  try {
    const page = await app(igOnly.token, 'owner', '#instagram');
    await page.waitForSelector('#ig-soon', { state: 'visible' });
    assert.match(await page.locator('#ig-soon').innerText(), /switched off for your account[\s\S]*Your plan includes Instagram/);
    assert.equal(await page.isVisible('#ig-add-plan'), false);
    assert.equal(await page.isVisible('#ig-ask-team'), true);
    await page.context().close();
  } finally { await pool.query('update clients set instagram_enabled = true where id = $1', [igOnly.client.id]); }
  const { rows: [m] } = await pool.query("insert into team_members (client_id, name, email, role, status) values ($1, 'Ravi', 'ravi-igplan@wasi.local', 'Manager', 'active') returning *", [growth.client.id]);
  const page = await app(require('../src/utils/auth').signTeamMemberToken(m), 'team_member', '#instagram');
  await page.waitForSelector('#ig-soon', { state: 'visible' });
  assert.match(await page.locator('#ig-soon').innerText(), /Ask the account owner/);
  assert.equal(await page.isVisible('#ig-add-plan'), false);
  await page.context().close();
});

test('AC10 landing page and signup show the three plans; Instagram signup connects Instagram', async () => {
  for (const width of [1300, 375]) {
    const page = await open('/marketing/index.html', { width });
    const cards = await page.locator('#pricing-grid .price-card').allInnerTexts();
    assert.equal(cards.length, 3);
    assert.match(cards[1], /₹800[\s\S]*₹944 a month/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no sideways scroll at ${width}`);
    if (SHOTS) await page.locator('#pricing').screenshot({ path: `${SHOTS}/pricing-${width}.png` });
    await page.context().close();
  }
  let page = await open('/marketing/signup.html?plan=Instagram', { token: fresh.token, info: fresh.client });
  await page.waitForSelector('[data-step="2"]', { state: 'visible' });
  await page.click('.plan-option[data-plan="Instagram"]');
  assert.match(await page.locator('.plan-option.selected').innerText(), /₹800 \+ ₹144 GST[\s\S]*₹944/);
  await shot(page, 'signup-plans');
  await page.context().close();
  // Paid already: resumes on the Instagram connect step.
  page = await open('/marketing/signup.html', { token: igOnly.token, info: igOnly.client });
  await page.waitForSelector('#ig-connect-btn', { state: 'visible' });
  assert.equal(await page.locator('[data-step="3"] h2').innerText(), 'Connect Instagram');
  await page.route('https://www.facebook.com/**', (r) => r.fulfill({ body: 'meta login' }));
  await shot(page, 'signup-connect');
  await Promise.all([page.waitForURL(/facebook\.com\/dialog\/oauth/), page.click('#ig-connect-btn')]);
  await page.context().close();
  assert.deepEqual(errors, []);
});
