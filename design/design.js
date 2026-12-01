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
    const labels = Array.from({ length: 30 }, (_, i) => new Date(2026, 10, i + 1).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
    const sent = labels.map((_, i) => Math.round(320 + 140 * Math.sin(i / 4) + rnd() * 90 + (i % 7 === 0 ? -120 : 0)));
    sent[6] = 560; // the busiest day, named in the answer above the chart
    sent[29] = Math.round(sent[29] * 0.42); // today, so far
    WasiCharts.mount(document.getElementById('ds-chart-line'), 'line', {
      title: 'Messages sent each day', labels, partialLast: true, area: true, annotateMax: 'Busiest',
      series: [{ name: 'Messages sent', values: sent }],
    });
    WasiCharts.mount(document.getElementById('ds-chart-journey'), 'journey', {
      title: 'What happened to your messages',
      steps: [
        { name: 'Sent', value: 12480 },
        { name: 'Delivered ✓✓', hint: 'Reached the customer’s phone', value: 12205 },
        { name: 'Seen (blue ticks)', hint: 'Some people hide blue ticks, so this can be higher', value: 8890 },
      ],
      problem: { text: 'could not be delivered (number not on WhatsApp, or the customer blocked you)', value: 275 },
    });
    WasiCharts.mount(document.getElementById('ds-chart-bars'), 'bars', {
      title: 'People who saw each message', format: 'in10', valueLabel: 'Saw it',
      items: [
        { name: 'Appointment reminder', value: 82.1 }, { name: 'Order update', value: 78.4 },
        { name: 'Payment reminder', value: 71.2 }, { name: 'Festive offer', value: 64.9 },
        { name: 'Feedback request', value: 41.6 },
      ],
    });
    WasiCharts.mount(document.getElementById('ds-chart-seg'), 'segmented', {
      title: 'Diwali offer: what happened', unit: 'People',
      parts: [
        { name: 'Saw it', value: 2470, color: '--chart-ord-3' },
        { name: 'Delivered, not seen yet', value: 1360, color: '--chart-ord-2' },
        { name: 'Did not reach', value: 220, color: '--chart-fail' },
      ],
    });
    const kpis = [
      ['Messages sent', '12,480', 'up', '12% more than October', sent.slice(-14)],
      ['Delivered ✓✓', '98 in 100', 'flat', 'Same as October', null],
      ['Seen (blue ticks)', '7 in 10', 'down', 'A little lower than October', null],
      ['Replies from customers', '2,104', 'up', '8% more than October', null],
    ];
    const host = document.getElementById('ds-kpis');
    kpis.forEach(([label, value, dir, delta, spark]) => {
      const t = document.createElement('div'); t.className = 'stat-tile';
      const l = document.createElement('div'); l.className = 'stat-tile-label'; l.textContent = label; t.appendChild(l);
      const v = document.createElement('div'); v.className = 'stat-tile-value'; v.textContent = value; t.appendChild(v);
      const d = document.createElement('div'); d.className = 'stat-delta ' + dir; d.textContent = delta; t.appendChild(d);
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
