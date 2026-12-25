// Number quality alerts - build-docs/features/quality-alerts.md. AC numbers
// map to that doc. Meta is faked; nothing is sent.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4187;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const wabasRepo = require('../src/repositories/wabasRepo');
const alertRunner = require('../src/services/alertRunner');
const sendabilityMonitorRunner = require('../src/services/sendabilityMonitorRunner');
const { describeSendability } = require('../src/utils/sendabilityMessages');
const { encrypt } = require('../src/utils/encryption');

const baseUrl = `http://localhost:${PORT}`;
const stamp = Date.now();
const WABA_ID = `test_suite_quality_${stamp}`;
const realFetch = global.fetch;
let server;
let client;
let browser;

function fakeMeta(quality) {
  global.fetch = async (url, opts) => {
    if (!String(url).includes('graph.facebook.com')) return realFetch(url, opts);
    if (String(url).endsWith('/messages')) return Response.json({ error: { code: 132001, message: 'no template' } }, { status: 404 });
    return Response.json({ quality_rating: quality, is_on_biz_app: false, health_status: { entities: [{ entity_type: 'WABA', can_send_message: 'AVAILABLE' }] } });
  };
}
const setQuality = (q) => pool.query('update wabas set quality_rating = $1 where waba_id = $2', [q, WABA_ID]);
const waba = () => wabasRepo.findByWabaId(WABA_ID);

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((resolve) => server.once('listening', resolve));
  client = await realFetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__quality', email: `test-suite-quality-${stamp}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  await wabasRepo.upsertForClient(client.client.id, {
    waba_id: WABA_ID, phone_number_id: `phone_${stamp}`, status: 'connected', access_token_encrypted: encrypt('fake'), quality_rating: 'GREEN',
  });
  browser = await chromium.launch();
});
afterEach(() => { global.fetch = realFetch; });
after(async () => {
  await browser?.close();
  if (client?.client) await pool.query('delete from clients where id = $1', [client.client.id]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('AC1: the regular check stores the current rating, and keeps the old one when Meta leaves it out', async () => {
  fakeMeta('YELLOW');
  await sendabilityMonitorRunner.refreshOne(await waba());
  assert.equal((await waba()).quality_rating, 'YELLOW');
  fakeMeta(undefined);
  await sendabilityMonitorRunner.refreshOne(await waba());
  assert.equal((await waba()).quality_rating, 'YELLOW');
});

test("AC2: Meta's quality webhook reads the rating at once, whatever its payload looks like", async () => {
  await setQuality('GREEN');
  fakeMeta('RED');
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA_ID, changes: [{ field: 'phone_number_quality_update', value: { anything: 1 } }] }] });
  const signature = `sha256=${crypto.createHmac('sha256', process.env.META_APP_SECRET).update(body).digest('hex')}`;
  const res = await realFetch(`${baseUrl}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature }, body });
  assert.equal(res.status, 200);
  for (let i = 0; i < 50 && (await waba()).quality_rating !== 'RED'; i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await waba()).quality_rating, 'RED');
});

test('AC3: wording and order - blocked, low, limited, medium, then the 250 notice; none when high or not rated', () => {
  const blocked = { health_status: { entities: [{ can_send_message: 'BLOCKED', errors: [{ error_code: 141006 }] }] } };
  const limited = { health_status: { entities: [{ can_send_message: 'LIMITED' }] } };
  assert.match(describeSendability({ ...blocked, quality_rating: 'RED' }).headline, /payment method/);
  assert.match(describeSendability({ ...limited, quality_rating: 'RED' }).headline, /quality as low/);
  assert.match(describeSendability({ ...limited, quality_rating: 'YELLOW' }).headline, /currently limited/);
  assert.match(describeSendability({ quality_rating: 'yellow', messaging_tier: 'TIER_250' }).headline, /quality to medium/);
  for (const q of ['GREEN', 'UNKNOWN', null]) assert.equal(describeSendability({ quality_rating: q }), null);
});

test('AC4: the admin alert is for medium and low only, not for a number Meta has not rated', async () => {
  const mine = async () => (await alertRunner.checkQualityRating()).filter((a) => a.details.waba_id === WABA_ID).length;
  for (const [q, n] of [['GREEN', 0], ['UNKNOWN', 0], [null, 0], ['YELLOW', 1], ['RED', 1]]) {
    await setQuality(q);
    assert.equal(await mine(), n, String(q));
  }
});

test('AC5: the client sees the notice on every page, desktop and phone, and can close it', async () => {
  for (const [q, text, viewport] of [['RED', /quality as low/, { width: 1280, height: 800 }], ['YELLOW', /quality to medium/, { width: 375, height: 740 }]]) {
    await setQuality(q);
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(10000);
    await page.route('http://localhost:4000/**', async (route) => {
      const response = await route.fetch({ url: route.request().url().replace('http://localhost:4000', baseUrl) });
      await route.fulfill({ response });
    });
    await page.goto(`${baseUrl}/app`);
    await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, client.token);
    await page.goto(`${baseUrl}/app#contacts`);
    await page.reload();
    const banner = page.locator('#sendability-banner.visible');
    await banner.waitFor();
    assert.match(await banner.innerText(), text);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
    const { bannerBottom, shellTop, height } = await page.evaluate(() => ({
      bannerBottom: Math.round(document.getElementById('sendability-banner').getBoundingClientRect().bottom),
      shellTop: Math.round(parseFloat(getComputedStyle(document.getElementById('app-shell')).paddingTop) + document.getElementById('app-shell').getBoundingClientRect().top),
      height: document.documentElement.scrollHeight - window.innerHeight,
    }));
    assert.equal(shellTop, bannerBottom, 'the page starts right under the notice');
    assert.ok(height <= 0, 'and is not taller than the screen');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/quality-${q}.png` });
    await banner.locator('.sendability-banner-close').click();
    await banner.waitFor({ state: 'hidden' });
    await page.close();
  }
});
