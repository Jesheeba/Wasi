// Homepage scenes (build-docs/features/website-redesign.md). Plain DOM APIs, no
// library. Without html.motion (reduced motion, old browser) the page is already
// in its finished state; only the tap-to-try demo still runs, without animation.
(function () {
  window.wasiHome = true;
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const moving = () => root.classList.contains('motion');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.addEventListener) reduced.addEventListener('change', () => { if (reduced.matches) root.classList.remove('motion'); });

  // ---- Hero: loose messages settle into the inbox (once, about 3 seconds) ----
  const scene = $('hx-scene');
  const fly = $('hx-fly');
  if (!scene || !fly) return;
  const loose = [...fly.children];
  function finish() {
    root.classList.add('hx-done', 'hx-settled');
    fly.hidden = true;
  }
  function settle() {
    if (!moving()) return finish();
    // Measure where everything ends up with the window flat, then let it tilt back.
    const winEl = scene.querySelector('.win');
    winEl.style.transition = 'none'; winEl.style.transform = 'none';
    const origin = fly.getBoundingClientRect();
    const flights = loose.filter((b) => b.offsetWidth).map((b) => {
      const ig = b.dataset.to === 'ig';
      const target = ig ? $('hx-ig') : scene.querySelector(`[data-row="${b.dataset.to}"]`);
      const to = target.getBoundingClientRect();
      // Rows: line up with the left edge, where the name appears. Menu item: its count.
      const x = ig ? to.right - 24 : to.left + 16 + (b.offsetWidth * 0.62) / 2;
      return {
        b, ig, target,
        dx: x - (origin.left + b.offsetLeft + b.offsetWidth / 2),
        dy: to.top + to.height / 2 - (origin.top + b.offsetTop + b.offsetHeight / 2),
      };
    });
    winEl.style.transform = ''; void winEl.offsetWidth; winEl.style.transition = '';
    // Each row, and the Instagram count, waits for its own message.
    const lands = [...scene.querySelectorAll('.land')];
    lands.forEach((l) => { l.style.opacity = 0; });
    root.classList.add('hx-done');
    const count = scene.querySelector('.win-count');
    let arrived = 0;
    const runs = flights.map(({ b, ig, target, dx, dy }, i) => {
      const run = b.animate([
        { transform: getComputedStyle(b).transform === 'none' ? 'translate3d(0, 0, 0)' : `translateZ(${b.style.getPropertyValue('--z')}) rotateY(${b.style.getPropertyValue('--r')})`, opacity: 1 },
        { opacity: 1, offset: 0.82 },
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${ig ? 0.2 : 0.62})`, opacity: 0 },
      ], { duration: 1000, delay: i * 130, easing: 'cubic-bezier(0.5, 0, 0.2, 1)', fill: 'forwards' });
      return run.finished.catch(() => {}).then(() => {
        if (ig) { arrived += 1; count.textContent = arrived; }
        target.querySelectorAll('.land').forEach((l) => { l.style.opacity = ''; });
        if (!ig && moving()) target.animate([{ backgroundColor: getComputedStyle(root).getPropertyValue('--brand-soft') }, {}], { duration: 600 });
      });
    });
    Promise.all(runs).then(() => { count.textContent = 2; lands.forEach((l) => { l.style.opacity = ''; }); finish(); });
  }
  if (moving()) {
    if (window.scrollY > window.innerHeight) finish(); // reloaded further down the page
    else setTimeout(settle, 1100);
  } else finish();

  // Desktop pointer: the window and the phone sit at different depths.
  if (window.matchMedia('(hover: hover) and (min-width: 1181px)').matches) {
    const stage = scene.parentElement;
    let raf = 0; let tx = 0; let ty = 0; let cx = 0; let cy = 0;
    const step = () => {
      cx += (tx - cx) * 0.09; cy += (ty - cy) * 0.09;
      scene.style.transform = `rotateX(${cy.toFixed(3)}deg) rotateY(${cx.toFixed(3)}deg)`;
      raf = Math.abs(tx - cx) + Math.abs(ty - cy) > 0.01 ? requestAnimationFrame(step) : 0;
    };
    const aim = (x, y) => { tx = x; ty = y; if (!raf) raf = requestAnimationFrame(step); };
    stage.addEventListener('pointermove', (e) => {
      if (!moving() || !fly.hidden) return;
      const r = stage.getBoundingClientRect();
      aim(((e.clientX - r.left) / r.width - 0.5) * 5, ((e.clientY - r.top) / r.height - 0.5) * -3);
    });
    stage.addEventListener('pointerleave', () => aim(0, 0));
  }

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
    if (!fly.hidden) { loose.forEach((b) => b.getAnimations().forEach((a) => a.finish())); finish(); }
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
  // ---- Flow story: scroll position picks the step; CSS does the drawing. ----
  const flow = document.querySelector('.flow');
  const pinned = window.matchMedia('(min-width: 1100px) and (min-height: 640px)');
  const parts = [...flow.querySelectorAll('[data-at]')];
  const items = [...flow.querySelectorAll('[data-step]')];
  let current = 0;
  function show(n) {
    if (n === current) return;
    current = n;
    parts.forEach((p) => {
      const on = Number(p.dataset.at) <= n;
      if (on && p.classList.contains('off') && p.closest('.ph')) p.classList.add('pop');
      p.classList.toggle('off', !on);
      p.classList.toggle('now', Number(p.dataset.at) === n && !p.classList.contains('n5'));
    });
    items.forEach((li) => { const s = Number(li.dataset.step); li.classList.toggle('past', s < n); li.classList.toggle('now', s === n); });
    const chat = flow.querySelector('.ph-thread');
    chat.scrollTop = chat.scrollHeight;
    $('flow-clock').textContent = n < 4 ? '11:40 pm' : '9:05 am';
  }
  function onScroll() {
    if (!moving() || !pinned.matches) return show(4);
    const r = flow.getBoundingClientRect();
    const p = -r.top / Math.max(1, r.height - window.innerHeight);
    show(Math.min(4, Math.max(1, Math.floor(p * 4) + 1)));
  }
  let queued = false;
  const queue = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; onScroll(); }); };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  onScroll();
  // Text can reflow when the web fonts arrive: keep the last message in view.
  if (document.fonts) document.fonts.ready.then(() => { latest(); const c = flow.querySelector('.ph-thread'); c.scrollTop = c.scrollHeight; });
})();
