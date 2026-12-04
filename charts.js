/* Wasi charts - small SVG chart kit shared by the CRM, admin and /design/.
 * build-docs/features/chart-placement.md (design + the data-honesty rules).
 *
 * Honesty is built in, not optional:
 *  - one y-axis per chart (there is no dual-axis option);
 *  - every count axis starts at zero; rate axes run 0-100%;
 *  - null is a gap (unknown), never drawn as zero;
 *  - straight segments only (no smoothing that invents values);
 *  - `partialLast` marks the current, incomplete period ("so far");
 *  - every chart has a table view and keyboard-reachable values;
 *  - labels are inserted with textContent (they may come from user data).
 * Colours come from CSS tokens (--chart-*), so brand and dark mode apply.
 */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const series = (i) => css(`--chart-${(i % 5) + 1}`);
  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };
  const h = (tag, cls, text, parent) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  };

  // ---- number formatting (Indian grouping, compact on axes) --------------
  const nf = new Intl.NumberFormat('en-IN');
  function fmt(v, format, compact) {
    if (v == null || Number.isNaN(v)) return '-';
    if (format === 'in10') return share(v, 100); // v is a percentage
    if (format === 'percent') return `${(Math.round(v * 10) / 10).toFixed(v % 1 ? 1 : 0)}%`;
    if (format === 'inr') return `₹${nf.format(Math.round(v))}`;
    if (compact && Math.abs(v) >= 1000) {
      const units = [[1e7, 'Cr'], [1e5, 'L'], [1e3, 'K']];
      for (const [d, u] of units) if (Math.abs(v) >= d) return `${(v / d).toFixed(v / d >= 10 ? 0 : 1).replace(/\.0$/, '')}${u}`;
    }
    return nf.format(Math.round(v * 100) / 100);
  }
  // Plain share wording. Tenths for the middle; hundredths near the ends so a
  // share is never rounded to "all" or "none" when it is not (97.8% is
  // "98 in 100", not "10 in 10").
  function share(part, whole) {
    if (!whole) return "-";
    const p = part / whole;
    if (p > 0 && p < 1 && (p >= 0.95 || p <= 0.05)) return `${Math.min(99, Math.max(1, Math.round(p * 100)))} in 100`;
    return `${Math.round(p * 10)} in 10`;
  }
  // Clean ticks from zero: 1/2/2.5/5 x 10^n.
  function ticks(max, count) {
    if (!(max > 0)) return [0, 1];
    const raw = max / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const out = [];
    for (let v = 0; v <= max + step * 0.001; v += step) out.push(Math.round(v * 1e6) / 1e6);
    if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
    return out;
  }

  // ---- shared frame: legend, plot, table view, tooltip -----------------------
  function frame(host, opts, rows, columns) {
    host.innerHTML = '';
    host.classList.add('chart');
    if (opts.loading) host.classList.add('is-refreshing'); else host.classList.remove('is-refreshing');
    const top = h('div', 'chart-top', null, host);
    if (opts.legend && opts.legend.length > 1) {
      const lg = h('ul', 'chart-legend', null, top);
      opts.legend.forEach((item) => {
        const li = h('li', null, null, lg);
        const key = h('span', `chart-key ${item.kind || 'rect'}`, null, li);
        key.style.setProperty('--key', item.color);
        h('span', null, item.name, li);
      });
    }
    const toggle = h('button', 'chart-table-toggle', 'View as table', top);
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    const plot = h('div', 'chart-plot', null, host);
    const table = h('div', 'chart-table', null, host);
    table.hidden = true;
    const t = h('table', 'data-table compact', null, table);
    if (opts.title) h('caption', 'sr-only', opts.title, t);
    const tr = h('tr', null, null, h('thead', null, null, t));
    columns.forEach((c, i) => { const th = h('th', i ? 'num' : null, c, tr); th.scope = 'col'; });
    const tb = h('tbody', null, null, t);
    rows.forEach((r) => {
      const row = h('tr', null, null, tb);
      r.forEach((c, i) => h('td', i ? 'num' : null, c, row));
    });
    toggle.addEventListener('click', () => {
      const show = table.hidden;
      table.hidden = !show; plot.hidden = show;
      toggle.textContent = show ? 'View as chart' : 'View as table';
      toggle.setAttribute('aria-expanded', String(show));
    });
    const tip = h('div', 'chart-tip', null, host);
    tip.hidden = true;
    return { plot, tip };
  }
  function showTip(tip, host, x, y, heading, lines) {
    tip.innerHTML = '';
    h('div', 'chart-tip-head', heading, tip);
    lines.forEach((l) => {
      const row = h('div', 'chart-tip-row', null, tip);
      if (l.color) { const k = h('span', `chart-key ${l.kind || 'line'}`, null, row); k.style.setProperty('--key', l.color); }
      h('span', 'chart-tip-value', l.value, row);
      h('span', 'chart-tip-label', l.label, row);
    });
    tip.hidden = false;
    const w = host.clientWidth;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(x - tw / 2, 0), w - tw)}px`;
    tip.style.top = `${Math.max(y - tip.offsetHeight - 12, 0)}px`;
  }

  // ---- line / area -------------------------------------------------------------
  // data: { labels: [...], series: [{ name, values: [n|null] }], format, partialLast, area }
  function line(host, data) {
    const fmtV = (v) => fmt(v, data.format);
    const legend = data.series.map((s, i) => ({ name: s.name, color: series(i), kind: 'line' }));
    const rows = data.labels.map((lab, i) => [lab + (data.partialLast && i === data.labels.length - 1 ? ' (so far)' : ''), ...data.series.map((s) => fmtV(s.values[i]))]);
    const { plot, tip } = frame(host, { ...data, legend }, rows, ['Date', ...data.series.map((s) => s.name)]);
    const W = Math.max(plot.clientWidth || host.clientWidth || 600, 280);
    const H = data.height || 240;
    const direct = data.series.length > 1 && data.series.length <= 4;
    const pad = { l: 44, r: direct ? 72 : 16, t: 12, b: 28 };
    const all = data.series.flatMap((s) => s.values).filter((v) => v != null);
    const max = data.format === 'percent' ? 100 : Math.max(...all, 0);
    const yt = data.format === 'percent' ? [0, 50, 100] : ticks(max, 3);
    const yMax = yt[yt.length - 1];
    const n = data.labels.length;
    const x = (i) => pad.l + (n === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (n - 1));
    const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / yMax);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'group', 'aria-label': data.title || 'Line chart' }, plot);
    yt.forEach((v) => {
      el('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: v === 0 ? 'chart-axis' : 'chart-grid' }, svg);
      const t = el('text', { x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'chart-tick' }, svg);
      t.textContent = data.format === 'percent' ? `${v}%` : fmt(v, null, true);
    });
    const mid = Math.floor((n - 1) / 2);
    data.labels.forEach((lab, i) => {
      if (i !== 0 && i !== n - 1 && i !== mid) return;
      const t = el('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle', class: 'chart-tick' }, svg);
      t.textContent = lab;
    });
    data.series.forEach((s, si) => {
      const color = series(si);
      // Split into runs at nulls so unknown days are gaps.
      const runs = [];
      let cur = [];
      s.values.forEach((v, i) => { if (v == null) { if (cur.length) runs.push(cur); cur = []; } else cur.push(i); });
      if (cur.length) runs.push(cur);
      runs.forEach((run) => {
        const d = run.map((i, k) => `${k ? 'L' : 'M'}${x(i)},${y(s.values[i])}`).join(' ');
        if (data.area && data.series.length === 1 && run.length > 1) {
          el('path', { d: `${d} L${x(run[run.length - 1])},${y(0)} L${x(run[0])},${y(0)} Z`, fill: color, 'fill-opacity': '0.10', stroke: 'none' }, svg);
        }
        el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
      });
      // End marker (hollow when the last period is incomplete).
      const last = s.values.length - 1;
      if (s.values[last] != null) {
        el('circle', { cx: x(last), cy: y(s.values[last]), r: 4, fill: data.partialLast ? css('--bg-card') : color, stroke: data.partialLast ? color : css('--bg-card'), 'stroke-width': 2 }, svg);
      }
    });
    // One annotation: the busiest point of the first series, said in words.
    if (data.annotateMax) {
      const vals = data.series[0].values;
      let mi = -1;
      vals.forEach((v, i) => { if (v != null && (mi < 0 || v > vals[mi])) mi = i; });
      if (mi >= 0) {
        el('circle', { cx: x(mi), cy: y(vals[mi]), r: 4, fill: series(0), stroke: css('--bg-card'), 'stroke-width': 2 }, svg);
        const t = el('text', { x: x(mi), y: y(vals[mi]) - 10, 'text-anchor': mi < n * 0.15 ? 'start' : mi > n * 0.85 ? 'end' : 'middle', class: 'chart-note' }, svg);
        t.textContent = `${data.annotateMax} ${data.labels[mi]}: ${fmtV(vals[mi])}`;
      }
    }
    // Direct end labels (text tokens, not series colours); skipped if any two
    // would sit within 14px - then the legend and tooltip carry identity.
    if (direct) {
      const ends = data.series.map((s, si) => { const v = s.values[n - 1]; return v == null ? null : { y: y(v), name: s.name, si }; }).filter(Boolean).sort((a, b) => a.y - b.y);
      const clash = ends.some((e2, k) => k && e2.y - ends[k - 1].y < 14);
      if (!clash) ends.forEach((e2) => { const t = el('text', { x: x(n - 1) + 10, y: e2.y + 4, class: 'chart-endlabel' }, svg); t.textContent = e2.name; });
    }
    // Crosshair + one tooltip listing every series; keyboard: focus the plot, arrows move.
    const cross = el('line', { y1: pad.t, y2: H - pad.b, class: 'chart-cross', visibility: 'hidden' }, svg);
    const dots = data.series.map((s, si) => el('circle', { r: 4, fill: series(si), stroke: css('--bg-card'), 'stroke-width': 2, visibility: 'hidden' }, svg));
    const hit = el('rect', { x: pad.l, y: pad.t, width: W - pad.l - pad.r, height: H - pad.t - pad.b, fill: 'transparent', tabindex: 0, role: 'slider', 'aria-valuemin': 0, 'aria-valuemax': n - 1, 'aria-valuenow': n - 1, 'aria-label': `${data.title || 'Chart'}: use left and right arrows to read values` }, svg);
    let idx = n - 1;
    const point = (i) => {
      idx = Math.max(0, Math.min(n - 1, i));
      cross.setAttribute('x1', x(idx)); cross.setAttribute('x2', x(idx)); cross.setAttribute('visibility', 'visible');
      data.series.forEach((s, si) => {
        const v = s.values[idx];
        dots[si].setAttribute('visibility', v == null ? 'hidden' : 'visible');
        if (v != null) { dots[si].setAttribute('cx', x(idx)); dots[si].setAttribute('cy', y(v)); }
      });
      hit.setAttribute('aria-valuenow', idx);
      hit.setAttribute('aria-valuetext', `${data.labels[idx]}: ${data.series.map((s) => `${s.name} ${s.values[idx] == null ? 'no data' : fmtV(s.values[idx])}`).join(', ')}`);
      const scale = svg.getBoundingClientRect().width / W;
      showTip(tip, host, x(idx) * scale, pad.t * scale + 8,
        data.labels[idx] + (data.partialLast && idx === n - 1 ? ' - so far' : ''),
        data.series.map((s, si) => ({ color: series(si), value: s.values[idx] == null ? 'No data' : fmtV(s.values[idx]), label: s.name })));
    };
    const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); };
    hit.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      point(Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (n - 1)));
    });
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('focus', () => point(idx));
    hit.addEventListener('blur', hide);
    hit.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); point(idx - 1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); point(idx + 1); }
    });
    return host;
  }

  // ---- column chart, single or stacked (stacks must be mutually exclusive) ------
  // data: { labels, series: [{ name, values, color? }], format, partialLast, ordinal }
  function columns(host, data) {
    const colorOf = (si) => data.series[si].color ? css(data.series[si].color) : (data.ordinal ? css(`--chart-ord-${si + 1}`) : series(si));
    const legend = data.series.map((s, si) => ({ name: s.name, color: colorOf(si), kind: 'rect' }));
    const total = (i) => data.series.reduce((a, s) => a + (s.values[i] || 0), 0);
    const rows = data.labels.map((lab, i) => [lab + (data.partialLast && i === data.labels.length - 1 ? ' (so far)' : ''), ...data.series.map((s) => fmt(s.values[i], data.format)), ...(data.series.length > 1 ? [fmt(total(i))] : [])]);
    const { plot, tip } = frame(host, { ...data, legend }, rows, ['Date', ...data.series.map((s) => s.name), ...(data.series.length > 1 ? ['Total'] : [])]);
    const W = Math.max(plot.clientWidth || host.clientWidth || 600, 280);
    const H = data.height || 240;
    const pad = { l: 44, r: 12, t: 12, b: 28 };
    const n = data.labels.length;
    const yt = ticks(Math.max(...data.labels.map((_, i) => total(i)), 0), 4);
    const yMax = yt[yt.length - 1];
    const band = (W - pad.l - pad.r) / n;
    const bw = Math.min(24, band * 0.62);
    const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / yMax);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'group', 'aria-label': data.title || 'Column chart' }, plot);
    yt.forEach((v) => {
      el('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: v === 0 ? 'chart-axis' : 'chart-grid' }, svg);
      const t = el('text', { x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'chart-tick' }, svg);
      t.textContent = fmt(v, null, true);
    });
    const mid = Math.floor((n - 1) / 2); // three dates: first, middle, last
    data.labels.forEach((lab, i) => {
      const cx = pad.l + band * (i + 0.5);
      if (i === 0 || i === mid || i === n - 1) {
        const t = el('text', { x: cx, y: H - 8, 'text-anchor': 'middle', class: 'chart-tick' }, svg);
        t.textContent = lab;
      }
      const g = el('g', { class: 'chart-col', tabindex: 0, role: 'button', 'aria-label': `${lab}: ${data.series.map((s) => `${s.name} ${fmt(s.values[i], data.format)}`).join(', ')}` }, svg);
      let base = 0;
      const segs = data.series.map((s, si) => ({ v: s.values[i] || 0, si })).filter((s) => s.v > 0);
      segs.forEach((s, k) => {
        const top = base + s.v;
        const y0 = y(base), y1 = y(top);
        const isTop = k === segs.length - 1;
        // 2px surface gap between stacked segments; 4px rounded data end, square at the baseline.
        const hgt = Math.max(0, y0 - y1 - (k ? 2 : 0));
        const r = isTop ? Math.min(4, hgt / 2, bw / 2) : 0;
        const x0 = cx - bw / 2, yy = y1;
        const d = `M${x0},${yy + hgt} L${x0},${yy + r} Q${x0},${yy} ${x0 + r},${yy} L${x0 + bw - r},${yy} Q${x0 + bw},${yy} ${x0 + bw},${yy + r} L${x0 + bw},${yy + hgt} Z`;
        const p = el('path', { d, fill: colorOf(s.si) }, g);
        if (data.partialLast && i === n - 1) p.setAttribute('fill-opacity', '0.45');
        base = top;
      });
      el('rect', { x: pad.l + band * i, y: pad.t, width: band, height: H - pad.t - pad.b, fill: 'transparent' }, g);
      const show = () => {
        const scale = svg.getBoundingClientRect().width / W;
        showTip(tip, host, cx * scale, y(total(i)) * scale,
          lab + (data.partialLast && i === n - 1 ? ' - so far' : ''),
          [...data.series.map((s, si) => ({ color: colorOf(si), kind: 'rect', value: fmt(s.values[i], data.format), label: s.name })).reverse(),
            ...(data.series.length > 1 ? [{ value: fmt(total(i)), label: 'Total' }] : [])]);
        g.classList.add('is-hover');
      };
      const hide = () => { tip.hidden = true; g.classList.remove('is-hover'); };
      g.addEventListener('pointerenter', show); g.addEventListener('pointerleave', hide);
      g.addEventListener('focus', show); g.addEventListener('blur', hide);
    });
    return host;
  }

  // ---- ranked horizontal bars (compare named items; one hue) -------------------
  // data: { items: [{ name, value, note? }], format, max? }
  function bars(host, data) {
    const items = [...data.items].sort((a, b) => b.value - a.value);
    const exact = data.format === 'in10';
    const rows = items.map((it) => [it.name, fmt(it.value, data.format), ...(exact ? [fmt(it.value, 'percent')] : [])]);
    const { plot } = frame(host, data, rows, ['Item', data.valueLabel || 'Value', ...(exact ? ['Exact'] : [])]);
    const max = data.format === 'percent' || data.format === 'in10' ? 100 : Math.max(...items.map((i) => i.value), 0) || 1;
    const list = h('ol', 'chart-bars', null, plot);
    items.forEach((it) => {
      const li = h('li', null, null, list);
      h('span', 'chart-bars-name', it.name, li);
      const track = h('span', 'chart-bars-track', null, li);
      const fill = h('span', 'chart-bars-fill', null, track);
      fill.style.width = `${Math.max(0, Math.min(100, (it.value / max) * 100))}%`;
      h('span', 'chart-bars-value', fmt(it.value, data.format), li);
      if (it.note) h('span', 'chart-bars-note', it.note, li);
    });
    return host;
  }

  // ---- tall segmented bar (one whole, mutually exclusive parts, <= 6) -----------
  // data: { parts: [{ name, value, color }], unit }
  function segmented(host, data) {
    const total = data.parts.reduce((a, p) => a + p.value, 0);
    const pct = (v) => (total ? (v / total) * 100 : 0);
    const rows = data.parts.map((p) => [p.name, fmt(p.value), `${pct(p.value).toFixed(1)}%`]);
    const legend = data.parts.map((p) => ({ name: p.name, color: css(p.color), kind: 'rect' }));
    const { plot, tip } = frame(host, { ...data, legend: legend.length > 1 ? legend : null }, rows, ['Part', data.unit || 'Count', 'Share']);
    const bar = h('div', 'chart-seg', null, plot);
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `${data.title || 'Breakdown'}: ${data.parts.map((p) => `${p.name} ${fmt(p.value)} (${pct(p.value).toFixed(1)}%)`).join(', ')}`);
    if (!total) { h('div', 'chart-empty', 'Nothing to show yet', plot); return host; }
    data.parts.forEach((p) => {
      if (!p.value) return;
      const part = h('div', 'chart-seg-part', null, bar);
      part.style.flexGrow = String(p.value);
      part.style.background = css(p.color);
      part.style.color = p.ink ? css(p.ink) : '#FFFFFF';
      part.tabIndex = 0;
      const label = `${Math.round(pct(p.value))}%`;
      const span = h('span', null, label, part);
      requestAnimationFrame(() => { if (span.offsetWidth + 16 > part.clientWidth) span.remove(); });
      const show = () => showTip(tip, host, part.offsetLeft + part.offsetWidth / 2, part.offsetTop, p.name, [{ value: `${fmt(p.value)} (${pct(p.value).toFixed(1)}%)`, label: data.unit || '' }]);
      part.addEventListener('pointerenter', show); part.addEventListener('focus', show);
      part.addEventListener('pointerleave', () => { tip.hidden = true; }); part.addEventListener('blur', () => { tip.hidden = true; });
    });
    return host;
  }

  // ---- journey: plain steps of one whole (sent -> delivered -> seen) ---------------
  // data: { steps: [{ name, hint, value }], problem: { text, value }, showShares }
  // showShares: false below a minimum sample - counts only, no "x in 10".
  // Every step is measured against the first, so the shares can't mislead.
  function journey(host, data) {
    const first = data.steps[0] ? data.steps[0].value : 0;
    const inTen = (v) => share(v, first);
    const rows = data.steps.map((st) => [st.name, fmt(st.value), first ? `${((st.value / first) * 100).toFixed(1)}%` : '-']);
    if (data.problem) rows.push([data.problem.text, fmt(data.problem.value), first ? `${((data.problem.value / first) * 100).toFixed(1)}%` : '-']);
    const { plot } = frame(host, data, rows, ['Step', 'Messages', 'Of sent']);
    if (!first) { h('div', 'chart-empty', 'Nothing sent in this period yet', plot); return host; }
    const list = h('ol', 'chart-journey', null, plot);
    data.steps.forEach((st, i) => {
      const li = h('li', null, null, list);
      const head = h('div', 'chart-journey-head', null, li);
      const nameBox = h('div', null, null, head);
      h('div', 'chart-journey-name', st.name, nameBox);
      if (st.hint) h('div', 'chart-journey-hint', st.hint, nameBox);
      const nums = h('div', 'chart-journey-nums', null, head);
      h('div', 'chart-journey-value', fmt(st.value), nums);
      if (i && data.showShares !== false) h('div', 'chart-journey-share', inTen(st.value), nums);
      const track = h('div', 'chart-journey-track', null, li);
      const fill = h('div', 'chart-journey-fill', null, track);
      fill.style.width = `${Math.max(1, Math.min(100, (st.value / first) * 100))}%`;
      fill.style.background = css(`--chart-ord-${Math.min(i + 2, 4)}`);
    });
    if (data.problem && data.problem.value > 0) {
      const p = h('p', 'chart-journey-problem', null, plot);
      h('span', 'chart-journey-problem-icon', '!', p).setAttribute('aria-hidden', 'true');
      h('span', null, `${fmt(data.problem.value)} ${data.problem.text}`, p);
    }
    return host;
  }

  // ---- sparkline (inside a stat tile; no axes, no interaction) -------------------
  function sparkline(host, values, opts = {}) {
    host.innerHTML = '';
    const W = opts.width || 120, H = opts.height || 32;
    const vals = values.filter((v) => v != null);
    const max = Math.max(...vals, 0) || 1;
    const n = values.length;
    const x = (i) => (n === 1 ? W / 2 : (i * (W - 4)) / (n - 1) + 2);
    const y = (v) => H - 3 - (H - 6) * (v / max);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, 'aria-hidden': 'true', class: 'chart-spark' }, host);
    let d = '';
    values.forEach((v, i) => { if (v == null) return; d += `${d && values[i - 1] != null ? 'L' : 'M'}${x(i)},${y(v)} `; });
    el('path', { d, fill: 'none', stroke: css('--chart-muted'), 'stroke-width': 1.5, 'stroke-linejoin': 'round' }, svg);
    const li = n - 1;
    if (values[li] != null) el('circle', { cx: x(li), cy: y(values[li]), r: 3, fill: css('--chart-1') }, svg);
    return host;
  }

  // Redraw every chart on theme / brand change and on resize.
  const registry = new Map();
  function mount(host, kind, data) {
    const fn = { line, columns, bars, segmented, journey }[kind];
    fn(host, data);
    registry.set(host, () => fn(host, data));
    if (window.ResizeObserver && !host._wasiRO) {
      let last = host.clientWidth;
      host._wasiRO = new ResizeObserver(() => { if (Math.abs(host.clientWidth - last) > 4) { last = host.clientWidth; registry.get(host)(); } });
      host._wasiRO.observe(host);
    }
    return host;
  }
  window.addEventListener('wasi-themechange', () => requestAnimationFrame(() => registry.forEach((draw) => draw())));

  window.WasiCharts = { mount, sparkline, fmt, ticks, share };
})();
