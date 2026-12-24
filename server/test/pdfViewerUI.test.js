// The PDF page in a real phone-size browser (instagram-comment-rule-files.md AC10).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');
const { chromium } = require('playwright');

// Smallest valid two-page PDF, each page filled with one colour.
function makePdf() {
  const fill = (c) => `<</Length ${c.length}>>stream\n${c}\nendstream`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]/Contents 5 0 R/Annots[<</Type/Annot/Subtype/Link/Rect[20 200 120 240]/A<</S/URI/URI(https://auratel.in/pricing)>>>>]>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]/Contents 6 0 R>>',
    fill('1 0 0 rg 0 0 200 300 re f'), fill('0 0 1 rg 0 0 200 300 re f')];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 7\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 7/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

test('PDF page: draws every page on a phone; a broken PDF says to use Download', async () => {
  process.env.SERVER_SECRET ||= 'x'; process.env.DATABASE_URL ||= 'postgres://unused';
  const { pool } = require('../src/db/pool');
  const storage = require('../src/utils/objectStorage');
  const { router, publicFileUrl } = require('../src/routes/publicFile');
  let source = '/good.pdf';
  pool.query = async () => ({ rows: [{ file_name: 'Telecaller-Scorecard.pdf', storage_path: 'x', username: 'auratel.official' }] });
  storage.signedUrl = async () => source;
  const app = express();
  app.use('/f', router);
  app.use('/marketing', express.static(path.join(__dirname, '../../marketing')));
  app.use('/img', express.static(path.join(__dirname, '../../img')));
  app.get('/good.pdf', (q, r) => r.type('application/pdf').send(makePdf()));
  app.get('/bad.pdf', (q, r) => r.type('application/pdf').send('nope'));
  const server = app.listen(0);
  const browser = await chromium.launch();
  try {
    const link = `http://127.0.0.1:${server.address().port}${new URL(publicFileUrl('11111111-1111-4111-8111-111111111111'), 'http://x').pathname}`;
    const page = await browser.newPage({ viewport: { width: 375, height: 700 } });
    await page.goto(link);
    await page.waitForFunction(() => document.querySelectorAll('canvas').length === 2, null, { timeout: 20000 });
    assert.equal(await page.innerText('#status'), '2 pages');
    const colours = await page.$$eval('canvas', (cs) => cs.map((c) => [...c.getContext('2d').getImageData(20, 20, 1, 1).data].slice(0, 3)));
    assert.deepEqual(colours, [[255, 0, 0], [0, 0, 255]]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.waitForSelector('.page a[href="https://auratel.in/pricing"]');
    assert.equal(await page.evaluate(() => { const r = document.querySelector('.page a').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).href; }), 'https://auratel.in/pricing');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    source = '/bad.pdf';
    await page.goto(link);
    await page.waitForFunction(() => /Use Download/.test(document.getElementById('status').textContent));
    assert.equal(await page.locator('a.download').isVisible(), true);
  } finally { await browser.close(); server.close(); }
});
