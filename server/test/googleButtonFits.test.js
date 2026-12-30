// The Google button fits small phones on the CRM login and the signup page
// (build-docs/features/google-login.md). Google draws it at the width we ask
// for, so the stand-in below does the same. No database needed.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');

const GSI = `window.google = { accounts: { id: { initialize() {},
  renderButton(el, o) { const b = document.createElement('div'); b.id = 'gsi'; b.style.cssText = 'height:40px;width:' + o.width + 'px'; el.appendChild(b); } } } };`;
let server, base, browser;
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await new Promise((r) => server.close(r)); });

for (const [name, url, full] of [['login', '/app', 300], ['signup', '/marketing/signup.html', 320]]) {
  test(`Google button: the ${name} page is never wider than the phone, and the button keeps its size on a laptop`, async () => {
    for (const width of [320, 360, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      await page.route('**/api/auth/google/config', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { clientId: 'x' } }));
      await page.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'application/javascript', body: GSI }));
      await page.goto(base + url);
      await page.waitForSelector('#gsi');
      const past = await page.evaluate(() => [...document.querySelectorAll('.login-frame, .wizard-panel, #gsi')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > window.innerWidth).map((e) => e.id || e.className));
      assert.deepEqual(past, [], `${width}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width} scrolls sideways`);
      const drawn = await page.$eval('#gsi', (e) => e.offsetWidth);
      assert.ok(drawn >= 200 && drawn <= full, `${drawn}`); // Google's smallest is 200
      if (width === 1280) assert.equal(drawn, full);
      await page.close();
    }
  });
}
