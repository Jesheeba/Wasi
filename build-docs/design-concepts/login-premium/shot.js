// node shot.js <folder> : review screenshots into <folder>/shots
const { chromium } = require('C:/Users/JESHEEBA/Desktop/clone_crm_sirah/node_modules/playwright');
const path = require('path'), fs = require('fs');
(async () => {
  const dir = path.resolve(process.argv[2]), out = path.join(dir, 'shots'); fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch();
  const list = [['1440', 1440, 900, ''], ['1366', 1366, 768, ''], ['1920', 1920, 1080, ''], ['1024', 1024, 768, ''], ['390', 390, 844, ''], ['320', 320, 640, ''],
    ['1440-dark', 1440, 900, 'theme=dark'], ['390-dark', 390, 844, 'theme=dark'], ['1440-team', 1440, 900, 'form=team'], ['1440-error', 1440, 900, 'error=1'], ['390-team', 390, 844, 'form=team']];
  await Promise.all(list.map(async ([n, w, h, q]) => {
    const p = await b.newPage({ viewport: { width: w, height: h } }); p.on('pageerror', e => console.log(n, 'ERROR', e.message));
    await p.goto('file:///' + dir.replace(/\\/g, '/') + '/index.html?still=1&' + q); await p.waitForTimeout(1500);
    const m = await p.evaluate(() => { const d = document.documentElement; return [d.scrollWidth - innerWidth, d.scrollHeight - innerHeight]; });
    console.log(n, 'side-scroll', m[0], 'down-scroll', m[1]); await p.screenshot({ path: path.join(out, n + '.png') });
  })); await b.close();
})();
