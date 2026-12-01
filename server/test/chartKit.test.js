// Chart kit (charts.js) + data-honesty rules, build-docs/features/chart-placement.md.
// Test names carry the rule number they enforce. No database: static pages only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let server, base, browser;

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((r) => server.close(r));
});

// A blank page with the real tokens + kit, so each test drives charts directly.
async function kitPage(theme = 'light') {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(`${base}/design/`); // same origin, real CSS + charts.js loaded
  await page.evaluate((t) => {
    document.documentElement.setAttribute('data-theme', t);
    const host = document.createElement('div');
    host.id = 'probe';
    host.style.width = '720px';
    document.body.prepend(host);
  }, theme);
  return page;
}

test('kit is served, shipped in the image, and offers no second axis', async () => {
  assert.equal((await fetch(`${base}/charts.js`)).status, 200);
  assert.match(read('Dockerfile'), /COPY [^\n]*\bcharts\.js\b/);
  assert.match(read('server/src/app.js'), /app\.get\('\/charts\.js'/);
  // No option for a second scale (an svg 'y2' is a line coordinate, not an axis).
  assert.doesNotMatch(read('charts.js'), /data\.(y2|secondary|rightAxis|axes)\b|rightAxis|secondaryAxis|dualAxis/i);
});

test('palette tokens are exactly the validated set (re-run the validator before changing them)', () => {
  const bp = read('breakpoints.css');
  // Wasi colours (owner 2026-12-01: follow Wasi, not WhatsApp); re-validated.
  const light = ['--chart-1: #2E9E3B', '--chart-2: #2F7DDC', '--chart-3: #D9902A', '--chart-4: #C2508A', '--chart-5: #6A4CE2',
    '--chart-ord-1: #74C07F', '--chart-ord-2: #3FA94D', '--chart-ord-3: #2A7F36', '--chart-ord-4: #143518'];
  const dark = ['--chart-1: #3FB04E', '--chart-2: #4C93EC', '--chart-3: #C68A2E', '--chart-4: #D8649E', '--chart-5: #9887EF',
    '--chart-ord-1: #1E5A28', '--chart-ord-2: #2E8A3B', '--chart-ord-3: #4AC959', '--chart-ord-4: #9BE0A4'];
  for (const t of [...light, ...dark]) assert.ok(bp.includes(t), t);
});

test('rule 1 + 3 + 4: line starts at zero, a null is a gap, the partial day is hollow and labelled', async () => {
  const page = await kitPage();
  const out = await page.evaluate(() => {
    const host = document.getElementById('probe');
    WasiCharts.mount(host, 'line', { title: 'T', labels: ['1', '2', '3', '4', '5'], partialLast: true,
      series: [{ name: 'Sent', values: [10, 20, null, 40, 25] }] });
    const ticks = [...host.querySelectorAll('.chart-tick')].map((t) => t.textContent);
    const strokes = [...host.querySelectorAll('svg path')].filter((p) => p.getAttribute('stroke') && p.getAttribute('fill') === 'none');
    const end = host.querySelector('svg circle');
    const card = getComputedStyle(document.documentElement).getPropertyValue('--bg-card').trim();
    const rows = [...host.querySelectorAll('.chart-table tbody tr')].map((r) => r.textContent);
    return { ticks, strokeCount: strokes.length, endFill: end.getAttribute('fill'), card, rows };
  });
  assert.equal(out.ticks[0], '0', 'y axis starts at zero');
  assert.equal(out.strokeCount, 2, 'null splits the line into two runs (a gap, not a zero)');
  assert.equal(out.endFill, out.card, 'incomplete last point is hollow');
  assert.match(out.rows[4], /so far/);
  assert.match(out.rows[2], /-/, 'unknown day reads "-" in the table, not 0');
  await page.close();
});

test('rule 1: a percent line runs 0-100% even when values are high', async () => {
  const page = await kitPage();
  const ticks = await page.evaluate(() => {
    const host = document.getElementById('probe');
    WasiCharts.mount(host, 'line', { labels: ['a', 'b'], format: 'percent', series: [{ name: 'Rate', values: [96, 98] }] });
    return [...host.querySelectorAll('.chart-tick')].map((t) => t.textContent).filter((t) => /%$/.test(t));
  });
  assert.equal(ticks[0], '0%');
  assert.equal(ticks[ticks.length - 1], '100%');
  await page.close();
});

test('rule 8: stacked parts add up to the total shown in the table and tooltip', async () => {
  const page = await kitPage();
  const out = await page.evaluate(() => {
    const host = document.getElementById('probe');
    WasiCharts.mount(host, 'columns', { labels: ['d1', 'd2'], series: [
      { name: 'Failed', values: [2, 1], color: '--chart-fail' }, { name: 'Delivered', values: [30, 20], color: '--chart-ord-2' },
      { name: 'Read', values: [68, 40], color: '--chart-ord-3' }] });
    const first = [...host.querySelectorAll('.chart-table tbody tr')][0].children;
    host.querySelector('.chart-col').dispatchEvent(new Event('focus'));
    return { total: first[first.length - 1].textContent, tip: host.querySelector('.chart-tip').textContent, zero: host.querySelector('.chart-tick').textContent };
  });
  assert.equal(out.total, '100');
  assert.match(out.tip, /100\s*Total/);
  assert.equal(out.zero, '0');
  await page.close();
});

test('keyboard: arrow keys move the line readout; every chart has a table view toggle', async () => {
  const page = await kitPage();
  await page.evaluate(() => WasiCharts.mount(document.getElementById('probe'), 'line', {
    title: 'K', labels: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Sent', values: [1, 2, 3] }, { name: 'Received', values: [3, 2, 1] }] }));
  await page.focus('#probe svg rect[tabindex]');
  await page.keyboard.press('ArrowLeft');
  assert.match(await page.textContent('#probe .chart-tip'), /^Tue/);
  await page.click('#probe .chart-table-toggle');
  assert.equal(await page.isVisible('#probe .chart-table table'), true);
  assert.equal(await page.getAttribute('#probe .chart-table-toggle', 'aria-expanded'), 'true');
  await page.close();
});

test('labels from data are inserted as text, never HTML', async () => {
  const page = await kitPage();
  const fired = await page.evaluate(() => {
    window.__pwn = false;
    const evil = '<img src=x onerror="window.__pwn=true">';
    WasiCharts.mount(document.getElementById('probe'), 'bars', { items: [{ name: evil, value: 5 }] });
    WasiCharts.mount(document.createElement('div'), 'line', { labels: [evil], series: [{ name: evil, values: [1] }, { name: 'b', values: [2] }] });
    return new Promise((r) => setTimeout(() => r(window.__pwn || !!document.querySelector('#probe img')), 300));
  });
  assert.equal(fired, false);
  await page.close();
});

test('ranked bars are sorted high to low; segmented bar names every part with its share; empty is said, not drawn', async () => {
  const page = await kitPage();
  const out = await page.evaluate(() => {
    const host = document.getElementById('probe');
    WasiCharts.mount(host, 'bars', { format: 'percent', items: [{ name: 'b', value: 40 }, { name: 'a', value: 80 }] });
    const order = [...host.querySelectorAll('.chart-bars-name')].map((n) => n.textContent);
    const seg = document.createElement('div'); document.body.appendChild(seg);
    WasiCharts.mount(seg, 'segmented', { title: 'Outcome', parts: [{ name: 'Read', value: 3, color: '--chart-ord-3' }, { name: 'Failed', value: 1, color: '--chart-fail' }] });
    const empty = document.createElement('div'); document.body.appendChild(empty);
    WasiCharts.mount(empty, 'segmented', { parts: [{ name: 'Read', value: 0, color: '--chart-ord-3' }] });
    return { order, label: seg.querySelector('.chart-seg').getAttribute('aria-label'), empty: empty.textContent };
  });
  assert.deepEqual(out.order, ['a', 'b']);
  assert.match(out.label, /Read 3 \(75\.0%\).*Failed 1 \(25\.0%\)/);
  assert.match(out.empty, /Nothing to show yet/);
  await page.close();
});

test('rule 12: every chart on /design/ is badged as sample data; data figures stay in the sans', async () => {
  const page = await browser.newPage();
  await page.goto(`${base}/design/`);
  const out = await page.evaluate(() => ({
    cards: document.querySelectorAll('#charts .chart-card').length,
    badged: document.querySelectorAll('#charts .chart-card .sample-badge').length,
    figureFont: getComputedStyle(document.querySelector('#ds-kpis .stat-tile-value')).fontFamily,
    titleFont: getComputedStyle(document.querySelector('.page-title')).fontFamily,
  }));
  assert.ok(out.cards >= 4);
  assert.equal(out.badged, out.cards);
  assert.doesNotMatch(out.figureFont, /Instrument Serif/, 'numbers are not in the serif');
  assert.match(out.titleFont, /Instrument Serif/, 'Signature titles keep the serif');
  await page.close();
});

test('charts redraw on theme change with the dark palette', async () => {
  const page = await kitPage();
  const colors = await page.evaluate(async () => {
    const host = document.getElementById('probe');
    WasiCharts.mount(host, 'line', { labels: ['a', 'b'], series: [{ name: 'S', values: [1, 2] }] });
    const before = host.querySelector('svg path[stroke]').getAttribute('stroke');
    window.wasiTheme.set('dark');
    await new Promise((r) => setTimeout(r, 100));
    const after = host.querySelector('svg path[stroke]').getAttribute('stroke');
    window.wasiTheme.set('light');
    return { before, after };
  });
  assert.equal(colors.before.toUpperCase(), '#2E9E3B');
  assert.equal(colors.after.toUpperCase(), '#3FB04E');
  await page.close();
});

// ---- plain language (owner, 2026-12-01: "simple for laymen") ----------------------
test('plain shares never round to "all" or "none" when that is not true', async () => {
  const page = await kitPage();
  const out = await page.evaluate(() => {
    const s = WasiCharts.share;
    return [s(12205, 12480), s(8890, 12480), s(275, 12480), s(100, 100), s(0, 10), s(1, 0)];
  });
  assert.deepEqual(out, ['98 in 100', '7 in 10', '2 in 100', '10 in 10', '0 in 10', '-']);
  await page.close();
});

test('journey measures every step against the first and names the problem in words', async () => {
  const page = await kitPage();
  const out = await page.evaluate(() => {
    const host = document.getElementById('probe');
    WasiCharts.mount(host, 'journey', {
      steps: [{ name: 'Sent', value: 200 }, { name: 'Delivered', value: 196 }, { name: 'Seen', value: 100 }],
      problem: { text: 'could not be delivered', value: 4 } });
    return {
      widths: [...host.querySelectorAll('.chart-journey-fill')].map((f) => f.style.width),
      shares: [...host.querySelectorAll('.chart-journey-share')].map((f) => f.textContent),
      problem: host.querySelector('.chart-journey-problem').textContent,
      tableRows: host.querySelectorAll('.chart-table tbody tr').length,
    };
  });
  assert.deepEqual(out.widths, ['100%', '98%', '50%']);
  assert.deepEqual(out.shares, ['98 in 100', '5 in 10']);
  assert.match(out.problem, /4 could not be delivered/);
  assert.equal(out.tableRows, 4, 'table keeps every step and the problem');
  await page.close();
});

test('every chart card on /design/ asks a question and answers it in a sentence', async () => {
  const page = await browser.newPage();
  await page.goto(`${base}/design/`);
  const cards = await page.$$eval('#charts .chart-card', (els) => els.map((c) => ({
    q: (c.querySelector('.chart-card-sub') || {}).textContent || '',
    a: (c.querySelector('.chart-card-answer') || {}).textContent || '' })));
  assert.ok(cards.length >= 4);
  for (const c of cards) {
    assert.match(c.q, /\?$/, `question: ${c.q}`);
    assert.ok(c.a.length > 10, `answer for ${c.q}`);
  }
  await page.close();
});
