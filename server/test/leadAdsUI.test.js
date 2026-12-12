// lead-ads UI (build-docs/features/lead-ads.md): the Ads page's Lead forms
// tab. Real browser (Playwright) against a throwaway embedded Postgres.
const PORT = 4019;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
let pgServer; let server; let pool; let browser;
let tokenFull; let tokenEmpty;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: 's', APP_URL: 'https://wasi.test',
  });
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const register = async (n) => (await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `Lead UI ${n}`, email: `leadui-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const full = await register('full'); tokenFull = full.token;
  const empty = await register('empty'); tokenEmpty = empty.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[full.client.id, empty.client.id]]);
  await pool.query(
    "insert into meta_lead_pages (client_id, page_id, page_name, access_token_encrypted, subscribed) values ($1, 'PAGEUI', 'RD Interlock Bricks', $2, true)",
    [full.client.id, encrypt('t')]
  );
  // 55 leads: 50 on page one, 5 behind "Load more". Two forms.
  for (let i = 0; i < 55; i += 1) {
    await pool.query(
      `insert into leads (client_id, source, leadgen_id, page_id, form_id, form_name, ad_name, field_data, name, phone, created_at)
       values ($1, $2, $3, 'PAGEUI', $4, $5, 'Winter ad', $6, $7, $8, now() - ($9 || ' minutes')::interval)`,
      [full.client.id, i % 2 ? 'ig_lead_ads' : 'fb_lead_ads', `UI${i}`, i < 50 ? '1001' : '1002', i < 50 ? 'Brick enquiry' : 'Paver enquiry',
        JSON.stringify([{ name: 'full_name', values: [`Lead ${i}`] }, { name: 'budget', values: ['5 lakh'] }]), `Lead ${i}`, `9198000000${String(i).padStart(2, '0')}`, String(i)]
    );
  }
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

async function openAds(token) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  // app.js calls localhost:4000 for its API from any other local port.
  await page.route('http://localhost:4000/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', BASE) });
    await route.fulfill({ response });
  });
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
  await page.goto(`${BASE}/app#ctwa`);
  await page.reload();
  await page.waitForSelector('#view-ctwa.active');
  return page;
}

test('UI: Ads opens on Lead forms; connected Page shown; 50 leads then Load more; answers expand', async () => {
  const page = await openAds(tokenFull);
  assert.equal(await page.locator('.nav-item[data-view="ctwa"] .nav-soon:visible').count(), 0);
  assert.equal(await page.getAttribute('#ads-tab-leads', 'aria-selected'), 'true');
  await page.waitForSelector('.leadads-page');
  assert.match(await page.locator('.leadads-page').innerText(), /RD Interlock Bricks[\s\S]*Receiving leads/);
  await page.waitForFunction(() => document.querySelectorAll('#leadads-tbody tr').length === 50);
  assert.equal(await page.isVisible('#leadads-more'), true);
  await page.click('#leadads-more');
  await page.waitForFunction(() => document.querySelectorAll('#leadads-tbody tr').length === 55);
  assert.equal(await page.isVisible('#leadads-more'), false);
  const first = page.locator('#leadads-tbody tr').first();
  assert.match(await first.innerText(), /Lead 0/);
  await first.locator('details summary').click();
  assert.match(await first.locator('details').innerText(), /budget[\s\S]*5 lakh/i); // CSS capitalises the question
  await page.close();
});

test('UI: the form filter narrows the list', async () => {
  const page = await openAds(tokenFull);
  await page.waitForFunction(() => document.querySelectorAll('#leadads-form option').length === 3);
  await page.selectOption('#leadads-form', '1002'); // Meta form ids are numeric
  await page.waitForFunction(() => document.querySelectorAll('#leadads-tbody tr').length === 5);
  assert.match(await page.locator('#leadads-tbody').innerText(), /Paver enquiry/);
  await page.close();
});

test('UI: a client with no Page gets the Connect button and an empty state, not fake data', async () => {
  const page = await openAds(tokenEmpty);
  await page.waitForSelector('#leadads-connect-btn');
  await page.waitForFunction(() => /No leads yet/.test(document.getElementById('leadads-tbody').innerText));
  assert.equal(await page.isVisible('#leadads-toolbar'), false);
  await page.close();
});

test('UI: the Click-to-WhatsApp tab keeps its Coming soon; arrow keys switch tabs', async () => {
  const page = await openAds(tokenFull);
  await page.focus('#ads-tab-leads');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getAttribute('#ads-tab-ctwa', 'aria-selected'), 'true');
  assert.equal(await page.isVisible('#ads-panel-leads'), false);
  assert.match(await page.locator('#ads-panel-ctwa').innerText(), /coming soon/i);
  await page.close();
});

test('UI: the Lead forms tab passes axe (WCAG 2.2 AA), light and dark', async () => {
  const AXE = fs.readFileSync(path.join(__dirname, '..', '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
  const page = await openAds(tokenFull);
  await page.waitForFunction(() => document.querySelectorAll('#leadads-tbody tr').length === 50);
  await page.addScriptTag({ content: AXE });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const violations = await page.evaluate(async () => {
      const r = await window.axe.run(document.getElementById('view-ctwa'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
      return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    });
    assert.deepEqual(violations, [], theme);
  }
  await page.screenshot({ path: path.join(process.env.LEADADS_SHOTS || require('os').tmpdir(), 'leadads-desktop.png'), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(process.env.LEADADS_SHOTS || require('os').tmpdir(), 'leadads-phone.png'), fullPage: false });
  await page.close();
});
