/* The login page's plants (build-docs/features/calm-theme.md). */
// The meadow sways as if under water: each plant is one bending stem with pairs of the logo's own leaf.
// It stands still for people who ask for less motion, and the pause button stops it for everyone.
(function meadow() {
  const root = document.documentElement;
  const LEAF = 'M3 5c0-2 1.4-3.5 3.5-3.5C14 1.5 19 8 19 15c0 6-3 11-8 11C6 26 3 19 3 5z', NS = 'http://www.w3.org/2000/svg';
  // x, height, lean, leaf pairs, leaf scale, solid (which leaves are filled: crown only, or none)
  const svg = document.getElementById('login-meadow'), btn = document.getElementById('login-motion-btn');
  const add = (cls, d) => { const p = document.createElementNS(NS, 'path'); if (cls) p.setAttribute('class', cls); if (d) p.setAttribute('d', d); svg.append(p); return p; };
  const plants = [
    [92, 128, -22, 2, .8, 0], [186, 250, 40, 3, 1.15, 1], [318, 372, 58, 4, 1.5, 0], [410, 92, 16, 1, .8, 0],
    [612, 30, -10, 1, .55, 0], [812, 40, 12, 1, .65, 1],
    [1034, 168, -26, 2, .95, 1], [1146, 96, 18, 1, .8, 0], [1218, 440, -72, 5, 1.6, 0], [1352, 236, -36, 3, 1.1, 1],
  ].map(([x, h, lean, pairs, s, solid]) => {
    const plant = { x, h, lean, reach: Math.min(40, 5 + h * .12), stem: add(), leaves: [] };
    for (let i = 0; i < pairs; i++) {
      const top = i === pairs - 1, t0 = pairs === 1 ? 1 : .3 + .7 * i / (pairs - 1), size = s * (top ? .86 : 1.15 - .55 * i / pairs);
      for (const side of [-1, 1]) {
        const el = add('l' + (solid && top ? (side < 0 ? ' a' : ' b') : ''), LEAF);
        el.style.setProperty('--s', size.toFixed(2));
        plant.leaves.push({ el, side, top, size, t: top ? 1 : Math.max(.12, t0 - (side < 0 ? .045 : 0)) });
      }
    }
    return plant;
  });
  const n = (v) => v.toFixed(1), STEPS = 9, RIPPLE_SPEED = 190;   // drawing units a second
  const ground = add('ground'); svg.prepend(ground);
  let ripples = [], pointer = null;
  for (const p of plants) Object.assign(p, { push: 0, speed: 0, tip: 0 });
  // The ground line is the water surface. It stays level under the login box, where the stem stands.
  function water(x, time, move) {
    const level = Math.min(1, Math.max(0, (Math.abs(x - 720) - 30) / 150));
    let y = (Math.sin(x / 95 - time * .26) * 2.6 + Math.sin(x / 41 + time * .19) * 1.1) * move;
    for (const w of ripples) {
      const age = time - w.at, d = Math.abs(x - w.x) - age * RIPPLE_SPEED;
      y += Math.exp(-(d * d) / 2600) * Math.cos(d / 24) * 9 * Math.exp(-age * .45) * move;
    }
    return 560 - y * level;
  }
  function respond(dt, time) {
    for (const p of plants) {
      let force = 0;
      if (pointer) {
        const t = (560 - pointer.y) / p.h;                          // how high up the stem it was touched
        if (t > 0 && t < 1.15) {
          const gap = p.x + p.lean * t * t + p.tip * t * t - pointer.x, near = Math.max(0, 1 - Math.abs(gap) / 95);
          force += (gap < 0 ? -1 : 1) * near * near * 700 * Math.min(1, .35 + t);
        }
      }
      for (const w of ripples) {
        const d = Math.abs(p.x - w.x) - (time - w.at) * RIPPLE_SPEED;
        force += (p.x < w.x ? -1 : 1) * Math.exp(-(d * d) / 2600) * 190 * Math.exp(-(time - w.at) * .4);
      }
      p.speed += (force * Math.min(1, p.h / 260 + .25) - p.push * 1.9 - p.speed * 1.7) * dt;   // a slow spring
      p.push += p.speed * dt;
      p.tip += (p.push - p.tip) * Math.min(1, dt * 1.4);            // the top follows late, as it would in water
    }
    ripples = ripples.filter((w) => time - w.at < 9);
  }
  // time in seconds; move 0 = the still drawing, 1 = full movement
  function draw(time, move) {
    let line = '';
    for (let x = -820; x <= 2260; x += 10) line += (line ? 'L' : 'M') + x + ' ' + n(water(x, time, move));
    ground.setAttribute('d', line);
    for (const p of plants) {
      const base = water(p.x, time, move), phase = time * .28 - p.x / 260;
      const X = (t) => p.x - p.lean * .3 * t + p.lean * t * t
        + (Math.sin(phase - t * 2.7) * p.reach * Math.pow(t, 1.25) + Math.sin(phase * .53 - t * 1.4) * p.reach * .45 * t * t) * move
        + (p.push * t + (p.tip - p.push) * t * t) * t * move;
      const Y = (t) => base - p.h * t;
      const slope = (t) => Math.atan2(X(t) - X(t - .04), p.h * .04) * 180 / Math.PI;
      let path = `M${p.x} ${n(base)}`;
      for (let i = 1; i < STEPS; i++) path += `Q${n(X(i / STEPS))} ${n(Y(i / STEPS))} ${n(X((i + .5) / STEPS))} ${n(Y((i + .5) / STEPS))}`;
      p.stem.setAttribute('d', path + `L${n(X(1))} ${n(Y(1))}`);
      for (const l of p.leaves) {
        const drift = Math.sin(phase * 1.3 - l.t * 3.2 + l.side * .5) * (l.top ? 5 : 8) * move;
        const a = slope(l.t) + l.side * ((l.top ? 14 : 52) + drift);
        l.el.setAttribute('transform', `translate(${n(X(l.t))} ${n(Y(l.t))}) rotate(${n(a)}) scale(${(l.side * l.size).toFixed(2)} ${l.size.toFixed(2)}) rotate(19) translate(${l.top ? '-6.5 -24.5' : '-12.5 -26'})`);
      }
    }
  }
  // Touch: moving the mouse or a finger over a plant pushes it aside; a click or tap sends a ripple across the water.
  const at = (e) => { const b = svg.getBoundingClientRect(); return { x: (e.clientX - b.left) * 1440 / b.width, y: (e.clientY - b.top) * 560 / b.height }; };
  addEventListener('pointermove', (e) => { pointer = at(e); }, { passive: true });
  addEventListener('pointerdown', (e) => { if (!frame) return; pointer = at(e); ripples = ripples.slice(-3).concat({ x: pointer.x, at: clock }); }, { passive: true });
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => { if (e.pointerType !== 'mouse') pointer = null; }, { passive: true });
  root.addEventListener('pointerleave', () => { pointer = null; });
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let shown = false, paused = false, frame = 0, clock = 0, last = 0;
  try { paused = localStorage.getItem('wasi-login-motion') === 'off'; } catch (e) {}
  function tick(now) {
    const dt = Math.min(50, now - (last || now)) / 1000; clock += dt; last = now;   // no jump after a hidden tab or a pause
    respond(dt, clock);
    draw(clock, Math.min(1, clock / 5));
    frame = requestAnimationFrame(tick);
  }
  function update() {
    cancelAnimationFrame(frame); frame = 0; last = 0;
    const on = shown && !paused && !calm.matches;
    root.dataset.loginMotion = on ? 'on' : 'off';
    btn.hidden = calm.matches;
    btn.setAttribute('aria-label', paused ? 'Play the moving plants' : 'Pause the moving plants');
    if (on) frame = requestAnimationFrame(tick); else if (!clock) draw(0, 0);
  }
  btn.addEventListener('click', () => {
    paused = !paused;
    try { localStorage.setItem('wasi-login-motion', paused ? 'off' : 'on'); } catch (e) {}
    update();
  });
  calm.addEventListener('change', () => { if (calm.matches) { clock = 0; } update(); });
  draw(0, 0); update();
  // Nothing runs once the login page is gone (signed in, or a stored login resuming).
  new IntersectionObserver((seen) => { shown = seen[seen.length - 1].isIntersecting; update(); }).observe(svg);
})();
