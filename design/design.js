// /design/ style guide behaviour: brand preview switch, live colour swatches
// with measured contrast, and the demo dialog / drawer / menu. Page-only.
(function () {
  if (window.lucide) window.lucide.createIcons();

  // ---- Brand preview: same key the CRM and admin read (window.wasiTheme).
  const brandGroup = document.getElementById('ds-brand');
  function markBrand() {
    const current = window.wasiTheme ? window.wasiTheme.brand() : 'classic';
    brandGroup.querySelectorAll('[data-brand-option]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.brandOption === current));
    });
  }
  brandGroup.addEventListener('click', (e) => {
    const b = e.target.closest('[data-brand-option]');
    if (!b || !window.wasiTheme) return;
    window.wasiTheme.setBrand(b.dataset.brandOption);
    markBrand();
  });
  markBrand();

  // ---- Swatches: read the live token values, measure contrast. A 4th value
  // is the minimum for that pair: 3 for graphics-only colours, else 4.5 (text).
  const SWATCHES = [
    ['--brand-strong', '--on-brand', 'Primary action'],
    ['--brand', '--bg-card', 'Accent (bars, dots, indicators)', 3],
    ['--brand-soft', '--brand-dark', 'Accent soft'],
    ['--accent-gold-soft', '--accent-gold', 'Highlight'],
    ['--bg-app', '--text', 'Canvas'],
    ['--bg-card', '--text', 'Card'],
    ['--bg-subtle', '--text-muted', 'Subtle'],
    ['--bg-sidebar', '--text-muted', 'Sidebar', 4.5, 'ds-sidebar-probe'],
    ['--inverse-bg', '--inverse-text', 'Inverse'],
    ['--success-bg', '--success', 'Success'],
    ['--warning-bg', '--warning', 'Warning'],
    ['--danger-bg', '--danger', 'Danger'],
    ['--info-bg', '--info', 'Info'],
  ];
  const probe = document.createElement('span');
  document.body.appendChild(probe);
  function rgb(cssColor) {
    probe.style.color = cssColor;
    const m = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
    return { r: m[0], g: m[1], b: m[2], a: m[3] === undefined ? 1 : m[3] };
  }
  function over(fg, bg) { // flatten a translucent colour onto its backdrop
    return { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
  }
  function lum(c) {
    return [c.r, c.g, c.b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  }
  function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function renderSwatches() {
    const rootCss = getComputedStyle(document.documentElement);
    const card = rgb(rootCss.getPropertyValue('--bg-card').trim());
    const host = document.getElementById('ds-swatches');
    host.innerHTML = '';
    for (const [bgVar, fgVar, name, min = 4.5, scopeId] of SWATCHES) {
      const css = scopeId ? getComputedStyle(document.getElementById(scopeId)) : rootCss;
      const bgVal = css.getPropertyValue(bgVar).trim();
      const fgVal = css.getPropertyValue(fgVar).trim();
      const bg = over(rgb(bgVal), card);
      const fg = over(rgb(fgVal), bg);
      const r = ratio(fg, bg);
      const el = document.createElement('div');
      el.className = 'ds-swatch';
      el.innerHTML = `<div class="ds-swatch-chip" style="background:${bgVal};color:${fgVal}">Aa ${r.toFixed(1)}</div>
        <div class="ds-swatch-meta"><strong>${bgVar}</strong>${name}${r < min ? ` - below ${min}` : ''}</div>`;
      host.appendChild(el);
    }
  }
  renderSwatches();
  window.addEventListener('wasi-themechange', () => requestAnimationFrame(renderSwatches));

  // ---- Charts with SAMPLE data (deterministic, so screenshots are stable).
  if (window.WasiCharts) {
    let seed = 7;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const days = (n) => Array.from({ length: n }, (_, i) => {
      const d = new Date(2026, 10, 30 - (n - 1 - i));
      return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    });
    const l30 = days(30);
    const sent = l30.map((_, i) => Math.round(320 + 140 * Math.sin(i / 4) + rnd() * 90 + (i % 7 === 0 ? -120 : 0)));
    const received = sent.map((v) => Math.round(v * (0.34 + rnd() * 0.12)));
    sent[29] = Math.round(sent[29] * 0.42); received[29] = Math.round(received[29] * 0.4); // today, so far
    received[11] = null; // a day the data is unknown: drawn as a gap
    WasiCharts.mount(document.getElementById('ds-chart-line'), 'line', {
      title: 'Messages sent and received per day', labels: l30, partialLast: true,
      series: [{ name: 'Sent', values: sent }, { name: 'Received', values: received }],
    });
    const l14 = days(14);
    const read = [], deliv = [], pend = [], fail = [];
    l14.forEach((_, i) => {
      const total = Math.round(280 + rnd() * 220);
      const f = Math.round(total * (0.01 + rnd() * 0.03));
      const p = Math.round(total * (i === 13 ? 0.2 : 0.01));
      const r = Math.round((total - f - p) * (0.62 + rnd() * 0.12));
      read.push(r); deliv.push(total - f - p - r); pend.push(p); fail.push(f);
    });
    WasiCharts.mount(document.getElementById('ds-chart-cols'), 'columns', {
      title: 'Outcome of sent messages per day', labels: l14, partialLast: true,
      series: [
        { name: 'Failed', values: fail, color: '--chart-fail' },
        { name: 'Sent, not delivered yet', values: pend, color: '--chart-ord-1' },
        { name: 'Delivered', values: deliv, color: '--chart-ord-2' },
        { name: 'Read (at least)', values: read, color: '--chart-ord-3' },
      ],
    });
    WasiCharts.mount(document.getElementById('ds-chart-bars'), 'bars', {
      title: 'Read rate by template', format: 'percent', valueLabel: 'Read rate',
      items: [
        { name: 'order_update', value: 78.4 }, { name: 'payment_reminder', value: 71.2 },
        { name: 'festive_offer_v2', value: 64.9 }, { name: 'appointment_confirm', value: 82.1 },
        { name: 'feedback_request', value: 41.6 },
      ],
    });
    WasiCharts.mount(document.getElementById('ds-chart-seg'), 'segmented', {
      title: 'Diwali offer outcome', unit: 'Recipients',
      parts: [
        { name: 'Read (at least)', value: 2650, color: '--chart-ord-3' },
        { name: 'Delivered', value: 1180, color: '--chart-ord-2' },
        { name: 'Sent, not delivered yet', value: 96, color: '--chart-ord-1', ink: '--text' },
        { name: 'Failed', value: 124, color: '--chart-fail' },
        { name: 'Skipped (opted out)', value: 70, color: '--chart-muted', ink: '--text' },
      ],
    });
    const kpis = [
      ['Messages sent', '12,480', 'up', '12.4%', sent.slice(-14)],
      ['Delivery rate', '97.8%', 'flat', '0.1 pts', null],
      ['Read rate (at least)', '71.2%', 'down', '3.6 pts', null],
      ['Replies', '2,104', 'up', '8.0%', received.slice(-14)],
    ];
    const host = document.getElementById('ds-kpis');
    kpis.forEach(([label, value, dir, delta, spark]) => {
      const t = document.createElement('div'); t.className = 'stat-tile';
      const l = document.createElement('div'); l.className = 'stat-tile-label'; l.textContent = label; t.appendChild(l);
      const v = document.createElement('div'); v.className = 'stat-tile-value'; v.textContent = value; t.appendChild(v);
      const d = document.createElement('div'); d.className = 'stat-delta ' + dir; d.textContent = delta + ' ';
      const note = document.createElement('span'); note.className = 'stat-delta-note'; note.textContent = 'vs previous 30 days'; d.appendChild(note); t.appendChild(d);
      if (spark) { const s = document.createElement('div'); s.className = 'stat-tile-spark'; t.appendChild(s); WasiCharts.sparkline(s, spark); }
      host.appendChild(t);
    });
  }

  // ---- Demo segmented control.
  document.querySelectorAll('.segmented:not(#ds-brand)').forEach((g) => {
    g.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      g.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
  });

  // ---- Demo dialog / drawer: open, close on button or Escape, focus return.
  let opener = null;
  function close(overlay) {
    overlay.classList.remove('open');
    if (opener) opener.focus();
  }
  document.querySelectorAll('[data-open]').forEach((btn) => btn.addEventListener('click', () => {
    const overlay = document.getElementById(btn.dataset.open);
    opener = btn;
    overlay.classList.add('open');
    const first = overlay.querySelector('input, button');
    if (first) first.focus();
  }));
  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    overlay.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(overlay); });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector('.modal-overlay.open');
    if (open) close(open);
    document.getElementById('ds-menu').classList.remove('open');
  });

  // ---- Demo menu.
  const menu = document.getElementById('ds-menu');
  const menuBtn = document.getElementById('ds-menu-btn');
  menuBtn.addEventListener('click', () => {
    const isOpen = menu.classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', String(isOpen));
  });
  document.addEventListener('click', (e) => {
    if (!menu.contains(e.target)) { menu.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false'); }
  });
})();
