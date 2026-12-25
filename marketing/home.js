// Homepage behaviour (build-docs/features/website-redesign.md). Plain DOM APIs, no
// library. Without html.motion (reduced motion, old browser) the page is already
// in its finished state; the tap-to-try demo and the campaign buttons still work.
(function () {
  window.wasiHome = true;
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const moving = () => root.classList.contains('motion');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.addEventListener) reduced.addEventListener('change', () => { if (reduced.matches) root.classList.remove('motion'); });
  if (!$('open-gl')) return;
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const between = (x, a, b) => clamp((x - a) / (b - a));
  const vh = () => window.innerHeight;

  // ---- 3D messages: opening and ending. Skipped on data saver and very small phones. ----
  const net = navigator.connection || {};
  const phoneSize = window.matchMedia('(max-width: 720px)').matches;
  let first = null; let last = null;
  if (window.wasiBubbles && !net.saveData && !(navigator.deviceMemory < 2)) {
    const size = { count: phoneSize ? 190 : 420, ratio: phoneSize ? 1.5 : 2, still: !moving() };
    first = window.wasiBubbles($('open-gl'), size);
    if (first) {
      root.classList.add('gl');
      if (!moving()) $('motion-btn').hidden = true;
      new IntersectionObserver(([en], watch) => { // the ending is built when it comes near
        if (!en.isIntersecting) return;
        watch.disconnect(); last = window.wasiBubbles($('end-gl'), { ...size, count: phoneSize ? 150 : 360, order: moving() ? 0 : 1, up: phoneSize ? 1.6 : 2.3, size: phoneSize ? 1 : 0.84 });
        if (last) { last.pause($('motion-btn').getAttribute('aria-pressed') === 'true'); onScroll(); }
      }, { rootMargin: '100% 0px' }).observe($('end'));
    }
  }
  $('motion-btn').addEventListener('click', (e) => {
    const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
    e.currentTarget.setAttribute('aria-pressed', String(on));
    [first, last].forEach((x) => x && x.pause(on));
  });

  // ---- Try it: a scripted chat. Nothing leaves the page. ----
  const phone = $('hx-ph-thread');
  const win = $('hx-win-thread');
  const row = $('hx-row');
  const field = $('hx-field');
  const needs = $('hx-needs');
  let timers = [];
  const later = (ms, fn) => timers.push(setTimeout(fn, ms)); // the pauses are part of the story, motion or not
  const el = (cls, text) => { const d = document.createElement('div'); d.className = `${cls} pop`; d.textContent = text; return d; };
  const keep = [phone, win].map((box) => [...box.children]); // the chat so far stays
  const latest = () => [phone, win].forEach((box) => { box.scrollTop = box.scrollHeight; });
  const status = (text) => { $('hx-status').textContent = text; };
  const preview = (text) => { row.querySelector('small').textContent = text; };
  function flag(text, cls) {
    const old = row.querySelector('.flag');
    if (old) old.remove();
    needs.classList.toggle('hot', text === 'Needs a person');
    if (text) { const f = document.createElement('span'); f.className = `flag pop ${cls || ''}`; f.textContent = text; row.appendChild(f); }
  }
  function say(who, text, by) {
    phone.appendChild(el(`msg ${who}`, text));
    const w = el(`msg ${who}`, text);
    if (by) { const s = document.createElement('small'); s.textContent = by; w.prepend(s); }
    win.appendChild(w);
    preview(text); latest();
    return w;
  }
  const note = (text) => { win.appendChild(el('note', text)); latest(); };
  function choices(names, onPick, bubble) {
    const box = el('opts', '');
    const shown = document.createElement('div');
    shown.className = 'opts';
    names.forEach((n) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = n;
      b.addEventListener('click', () => {
        if (b.getAttribute('aria-disabled')) return; // one choice; the button keeps keyboard focus
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-disabled', 'true'));
        onPick(n);
      });
      box.appendChild(b);
      const s = document.createElement('span'); s.textContent = n; shown.appendChild(s);
    });
    phone.appendChild(box);
    if (bubble) bubble.appendChild(shown);
    latest();
  }
  function pickBatch(name) {
    say('c', name);
    later(700, () => {
      say('b', `${name} it is. Classes start at ${name === 'Weekend' ? '10 am' : '5 pm'}.`, 'Bot flow');
      status(`In Wasi: “${name}” is saved on Meera's contact.`);
      field.hidden = false; field.textContent = `Preferred batch: ${name}`;
      field.classList.remove('pop'); void field.offsetWidth; field.classList.add('pop');
    });
  }
  const SCRIPTS = {
    fees() {
      say('c', 'What are the fees?');
      later(700, () => {
        choices(['Weekday', 'Weekend'], pickBatch, say('b', 'Class 10 is ₹1,800 a month. Which batch suits you?', 'Bot flow'));
        status('In Wasi: a flow answered. Now choose a batch on the phone.');
      });
    },
    person() {
      say('c', 'Can I talk to someone?');
      later(700, () => { say('b', 'Sure. A teacher will reply to you here.', 'Bot flow'); flag('Needs a person'); status('In Wasi: Meera\'s chat is marked “Needs a person”.'); });
      later(2600, () => { say('b', 'Hi Meera, Divya here. How can I help?', 'Divya'); flag(''); status('In Wasi: Divya took the chat and replied.'); });
    },
    stop() {
      say('c', 'STOP');
      later(500, () => { flag('Opted out', 'stop'); note('Meera opted out. Her flow has ended, and she gets no more marketing messages.'); preview('STOP'); status('In Wasi: Meera is opted out. No more marketing messages.'); });
    },
  };
  function start(name) {
    timers.forEach(clearTimeout); timers = [];
    phone.replaceChildren(...keep[0]); win.replaceChildren(...keep[1]);
    field.hidden = true; flag(''); status('');
    SCRIPTS[name]();
  }
  const tryBox = $('hx-try');
  tryBox.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-say]');
    if (!chip) return;
    tryBox.querySelectorAll('[data-say]').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
    start(chip.dataset.say);
    // Short screens: bring the buttons to the top so the reply is in view.
    if (phone.getBoundingClientRect().bottom > window.innerHeight) {
      window.scrollTo({ top: window.scrollY + tryBox.getBoundingClientRect().top - 84, behavior: moving() ? 'smooth' : 'instant' });
    }
  });
  // ---- Scroll: one reader for every scene; CSS does the drawing. ----
  const wideEnough = window.matchMedia('(min-width: 1100px) and (min-height: 640px)');
  const pins = [...document.querySelectorAll('[data-pin]')].map((el) => ({
    el, now: 0, steps: Number(el.dataset.pin), parts: [...el.querySelectorAll('[data-at]')], items: [...el.querySelectorAll('[data-step]')],
  }));
  function show(pin, n) {
    if (n === pin.now) return;
    pin.now = n; pin.el.dataset.now = n;
    pin.parts.forEach((p) => {
      const on = Number(p.dataset.at) <= n;
      if (on && p.classList.contains('off') && p.closest('.ph')) p.classList.add('pop');
      p.classList.toggle('off', !on);
      p.classList.toggle('now', Number(p.dataset.at) === n && !p.classList.contains('n5'));
    });
    pin.items.forEach((li) => { const s = Number(li.dataset.step); li.classList.toggle('past', s < n); li.classList.toggle('now', s === n); });
    const chat = pin.el.querySelector('.ph-thread');
    if (chat) { chat.scrollTop = chat.scrollHeight; $('flow-clock').textContent = n < 4 ? '11:40 pm' : '9:05 am'; }
  }
  const opening = $('open'); const copy = $('open-copy'); const second = $('open-second'); const stage = $('hx-stage'); const box3d = $('hx-scene');
  const words = [...document.querySelectorAll('.say span')];
  const nav = document.querySelector('.site-nav'); const nights = [...document.querySelectorAll('.night, .site-footer')];
  function fadeCopy(el, o, y) { el.style.opacity = o; el.style.transform = `translateY(${y}px)`; el.style.visibility = o > 0.01 ? '' : 'hidden'; }
  function onScroll() {
    const line = nav.offsetHeight / 2;
    nav.classList.toggle('over', nights.some((s) => { const r = s.getBoundingClientRect(); return r.top <= line && r.bottom > line; }));
    const live = moving();
    pins.forEach((pin) => {
      const r = pin.el.getBoundingClientRect();
      const p = -r.top / Math.max(1, r.height - vh());
      show(pin, live && wideEnough.matches ? Math.min(pin.steps, Math.max(1, Math.floor(p * pin.steps) + 1)) : pin.steps);
    });
    if (!live) return;
    if (first) {
      const r = opening.getBoundingClientRect();
      if (r.bottom > 0) {
        const p = clamp(-r.top / Math.max(1, r.height - vh()));
        first.set({ order: between(p, 0.08, 0.46), exit: between(p, 0.6, 0.98) });
        const out = between(p, 0.03, 0.17); fadeCopy(copy, 1 - out, -90 * out);
        fadeCopy(second, between(p, 0.36, 0.46) * (1 - between(p, 0.6, 0.68)), 0);
      }
    }
    const lift = between(stage.getBoundingClientRect().top + 130, vh() * 0.12, vh() * 0.95);
    box3d.style.setProperty('--lift', lift.toFixed(3));
    const w = $('say').getBoundingClientRect(); const lit = between(-w.top, -vh() * 0.62, w.height - vh() * 0.72) * words.length;
    words.forEach((s, i) => s.classList.toggle('dim', i >= lit));
    if (last) { const r = $('end').getBoundingClientRect(); last.set({ order: between(vh() - r.top, vh() * 0.25, vh() * 0.95) }); }
  }
  let queued = false;
  const queue = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; onScroll(); }); };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  onScroll();
  // Text can reflow when the web fonts arrive: keep the last message in view.
  if (document.fonts) document.fonts.ready.then(() => { latest(); document.querySelectorAll('.ph-thread').forEach((c) => { c.scrollTop = c.scrollHeight; }); });

  // Desktop pointer: the messages drift aside, and the product window leans.
  if (window.matchMedia('(hover: hover) and (min-width: 1181px)').matches) {
    window.addEventListener('pointermove', (e) => {
      if (!moving()) return;
      const x = e.clientX / window.innerWidth - 0.5; const y = e.clientY / vh() - 0.5;
      [first, last].forEach((g) => g && g.running && g.set({ px: x * 2, py: -y * 2 }));
      box3d.style.setProperty('--px', `${(x * 5).toFixed(2)}deg`); box3d.style.setProperty('--py', `${(y * -3).toFixed(2)}deg`);
    }, { passive: true });
  }

  // ---- Things that appear as they come into view ----
  const seen = new IntersectionObserver((list) => list.forEach((en) => {
    if (!en.isIntersecting) return;
    seen.unobserve(en.target); en.target.classList.add('in');
    if (en.target.id === 'tile-tpl') setTimeout(() => en.target.classList.remove('wrong'), 2600);
  }), { threshold: 0.18 });
  if (moving()) $('tile-tpl').classList.add('wrong');
  document.querySelectorAll('.rv').forEach((el) => seen.observe(el));

  // ---- Campaign: 600 ticks, one per person ----
  const TOTAL = 600; const GROUPS = { seen: 408, got: 156, fail: 36 };
  const canvas = $('camp-ticks'); const g = canvas.getContext('2d'); const keys = $('camp-keys');
  const WHY = {
    seen: 'These people opened the message. Good ones to follow up with.',
    got: 'It is on their phone, but WhatsApp has not told us they opened it. Some people turn that off.',
    fail: 'One reason you will see: this number is not on WhatsApp, or has an outdated app. Wasi lists the reason beside each person.',
  };
  const people = Array.from({ length: TOTAL }, (_, i) => (i < GROUPS.seen ? 'seen' : i < GROUPS.seen + GROUPS.got ? 'got' : 'fail'));
  for (let i = TOTAL - 1, seed = 11; i > 0; i--) { seed = (seed * 16807) % 2147483647; const j = seed % (i + 1); [people[i], people[j]] = [people[j], people[i]]; }
  let pick = ''; let clock = moving() ? 0 : 9;
  function ticks() {
    const W = canvas.clientWidth; const H = canvas.clientHeight; if (!W) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1); canvas.width = W * dpr; canvas.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(root); const ink = (n) => css.getPropertyValue(`--tick-${n}`).trim();
    const colour = { sent: ink('sent'), got: ink('got'), seen: ink('seen'), fail: ink('fail') };
    let cols = 10; while (cols < TOTAL && (W / cols) * 0.8 * Math.ceil(TOTAL / cols) > H) cols++;
    const cw = W / cols; const ch = H / Math.ceil(TOTAL / cols); const u = Math.min(cw / 30, ch / 24);
    g.lineCap = 'round'; g.lineJoin = 'round';
    people.forEach((kind, i) => {
      const c = i % cols; const x = c * cw + cw / 2; const y = Math.floor(i / cols) * ch + ch / 2;
      const t = clock - (c / cols) * 1.5 - ((i * 37) % 50) / 80; if (t < 0) return;
      const arrived = t > 0.5 && kind !== 'fail'; const now = kind === 'fail' ? (t > 0.9 ? 'fail' : 'sent') : t > 1.3 && kind === 'seen' ? 'seen' : arrived ? 'got' : 'sent';
      const k = u * (1 + 0.5 * Math.max(0, 1 - Math.abs(t - 1.35) * 5) * (kind === 'seen' ? 1 : 0)) * (pick === kind ? 1.18 : 1);
      g.globalAlpha = pick && pick !== kind ? 0.13 : 1; g.strokeStyle = colour[now]; g.lineWidth = 2.5 * k; g.beginPath();
      if (now === 'fail') { g.moveTo(x - 5 * k, y - 5 * k); g.lineTo(x + 5 * k, y + 5 * k); g.moveTo(x + 5 * k, y - 5 * k); g.lineTo(x - 5 * k, y + 5 * k); } else {
        g.moveTo(x - 10 * k, y + 0.5 * k); g.lineTo(x - 5 * k, y + 5.5 * k); g.lineTo(x + 5 * k, y - 5.5 * k);
        if (arrived) { g.moveTo(x - 0.5 * k, y + 4.5 * k); g.lineTo(x + 0.5 * k, y + 5.5 * k); g.lineTo(x + 10.5 * k, y - 5.5 * k); }
      }
      g.stroke();
    });
  }
  function count(share) { keys.querySelectorAll('b').forEach((b) => { b.textContent = Math.round(b.dataset.n * share); }); }
  function run(start) {
    clock = (performance.now() - start) / 1000;
    count(clamp((clock - 1) / 2.6)); ticks();
    if (clock < 4.2 && moving()) requestAnimationFrame(() => run(start)); else { clock = 9; count(1); ticks(); }
  }
  ticks();
  if (moving()) { count(0); new IntersectionObserver(([en], watch) => { if (en.isIntersecting) { watch.disconnect(); run(performance.now()); } }, { threshold: 0.35 }).observe(canvas); }
  window.addEventListener('resize', ticks);
  keys.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    pick = pick === b.dataset.key ? '' : b.dataset.key;
    keys.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.key === pick)));
    $('camp-why').textContent = pick ? WHY[pick] : 'Sample campaign. Tap a number to find those people.';
    ticks();
  });
})();
