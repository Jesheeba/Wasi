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
  // Four sample businesses. Replies are fixed, as in a real flow: it sends what the owner wrote.
  const BIZ = {
    coaching: {
      at: 'brightline.coaching', art: 'Class 10 batches are open', cap: 'Comment FEES and we will DM you.', word: 'Fees?', pub: 'Hi Meera, we sent you the fees in a DM.', dm: 'Hi Meera! Class 10 is ₹1,800 a month. Shall I show you the batches?', yes: 'Yes please', q: 'Which batch suits you?',
      shop: 'Brightline Coaching', name: 'Meera K.', first: 'Meera', av: 'MK', staff: 'Divya',
      past: ['Where is the class held?', 'Lake View Road, opposite the park.'], hello: 'Welcome! Ask about fees, or to talk to someone.',
      ask: 'What are the fees?', answer: 'Class 10 is ₹1,800 a month. Which batch suits you?', picks: ['Weekday', 'Weekend'], field: 'Preferred batch',
      then: (n) => `${n} it is. Classes start at ${n === 'Weekend' ? '10 am' : '5 pm'}.`,
      person: 'Can I talk to someone?', wait: 'Sure. A teacher will reply to you here.', staffSays: 'Hi Meera, Divya here. How can I help?',
      list: ['Weekend batch இருக்கா?', 'Admission open hai kya?', 'Can you send the timetable?', 'Thanks, see you Saturday.', 'Is there a holiday on Friday?', 'Do you have a hostel?', 'Received the notes, thank you.'],
    },
    clinic: {
      at: 'nalam.clinic', art: 'Open on Saturday, 10 to 1', cap: 'Comment TIME and we will DM you.', word: 'Time?', pub: 'Hi Lakshmi, we sent you the timings in a DM.', dm: 'Hi Lakshmi! The doctor is in on Saturday, 10 am to 1 pm. Would you like to come?', yes: 'Yes', q: 'When would you like to come?',
      shop: 'Nalam Clinic', name: 'Lakshmi R.', first: 'Lakshmi', av: 'LR', staff: 'Priya',
      past: ['Is there parking?', 'Yes, behind the building.'], hello: 'Welcome! Ask for timings, or to talk to the front desk.',
      ask: 'Is the doctor in on Saturday?', answer: 'Yes, 10 am to 1 pm on Saturday. When would you like to come?', picks: ['Before 11', 'After 11'], field: 'Visit time',
      then: (n) => `Noted: ${n.toLowerCase()}. The front desk will confirm here.`,
      person: 'I want to change my appointment', wait: 'Sure. The front desk will reply to you here.', staffSays: 'Hi Lakshmi, Priya here. 6:15 pm is free today. Shall I change it?',
      list: ['Doctor எப்ப வருவாங்க?', 'Report kab milegi?', 'What is the consultation fee?', 'We are on the way.', 'Thank you, feeling better.', 'Can I bring my father too?', 'Is Sunday open?'],
    },
    shop: {
      at: 'thari.sarees', cap: 'New cotton sarees. Comment PRICE and we will DM you.', word: 'Price?', pub: 'Hi Kavitha, we sent you the price in a DM.', dm: 'Hi Kavitha! This cotton saree is ₹1,450. Shall I show you the colours?', yes: 'Haan, dikhaiye', q: 'Which one would you like to see?',
      shop: 'Thari Sarees', name: 'Kavitha S.', first: 'Kavitha', av: 'KS', staff: 'Nila',
      past: ['Do you have a shop in Erode?', 'Yes, near the bus stand.'], hello: 'Welcome! Ask for a price, or to talk to the shop.',
      ask: 'Price of the cotton saree?', answer: 'The cotton saree is ₹1,450. Which colour would you like to see?', picks: ['Maroon', 'Bottle green'], field: 'Colour',
      then: (n) => `${n}, noted. The shop will message you here.`,
      person: 'Do you have it in blue?', wait: 'The shop will reply to you here.', staffSays: 'Hi Kavitha, Nila here. Yes, navy and sky blue. We are open till 9 today.',
      list: ['Blouse piece வருமா?', 'Silk mein kuch naya hai?', 'Do you ship to Madurai?', 'Received it, lovely colour!', 'What are your timings?', 'Is this in stock?', 'Can I exchange it?'],
    },
    salon: {
      at: 'farah.salon', art: 'Hair spa, ₹900', cap: 'Comment RATE and we will DM you.', word: 'Rate?', pub: 'Hi Nisha, we sent you the rate in a DM.', dm: 'Hi Nisha! Hair spa is ₹900. Shall I check a day for you?', yes: 'Yes, this week', q: 'Which day suits you?',
      shop: 'Farah Salon', name: 'Nisha P.', first: 'Nisha', av: 'NP', staff: 'Farah',
      past: ['Are you open on Monday?', 'Yes, 10 am to 8 pm.'], hello: 'Welcome! Ask for rates, or to talk to us.',
      ask: 'Hair spa rate?', answer: 'Hair spa is ₹900. Which day suits you?', picks: ['Saturday', 'Sunday'], field: 'Preferred day',
      then: (n) => `${n}, noted. We will check and confirm the time here.`,
      person: 'Can I come at 4 today?', wait: 'Let us check. Someone will reply to you here.', staffSays: 'Hi Nisha, Farah here. 4:30 is free. Shall I keep it for you?',
      list: ['Bridal package இருக்கா?', 'Facial ka rate?', 'Can I bring my daughter too?', 'Loved the haircut!', 'Running 10 minutes late.', 'Do you do home visits?', 'See you on Sunday.'],
    },
  };
  let biz = BIZ.coaching;
  let timers = [];
  const later = (ms, fn) => timers.push(setTimeout(fn, ms)); // the pauses are part of the story, motion or not
  const el = (cls, text) => { const d = document.createElement('div'); d.className = `${cls} pop`; d.textContent = text; return d; };
  const tryBox = $('hx-try');
  const scene = $('hx-scene');
  let insta = false;
  const tag = (name) => name.toLowerCase().replace(/\W+(\w).*/, '_$1'); // Meera K. > meera_k
  const latest = () => [phone, win].forEach((box) => { box.scrollTop = box.querySelector('.ig-who') ? 0 : box.scrollHeight; }); // a post stays at its top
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
  // What the customer can send next sits on the phone, where a real customer would tap.
  const SAY = { fees: () => biz.ask, person: () => biz.person, stop: () => 'STOP', comment: () => biz.word, yes: () => biz.yes, again: () => 'Start again' };
  let used = [];
  function offer(label, names, here = tryBox.contains(document.activeElement)) {
    $('hx-try-label').textContent = label;
    tryBox.querySelectorAll('button').forEach((b) => b.remove());
    names.forEach((n) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.say = n; b.textContent = SAY[n](); b.className = 'pop'; tryBox.appendChild(b); });
    if (here) (scene.querySelector('.ig-pop') || phone.querySelector('.opts button:not([aria-disabled])') || tryBox.querySelector('button')).focus({ preventScroll: true });
    latest();
  }
  const rest = (label) => offer(label || (insta ? '' : 'Tap one and get a reply'), insta ? ['again'] : [...['fees', 'person', 'stop'].filter((n) => !used.includes(n)), 'again']);
  // One thing at a time: nothing else can be sent until the reply is in.
  const lock = () => { $('hx-try-label').textContent = 'Sending…'; scene.querySelectorAll('.ph button').forEach((b) => b.setAttribute('aria-disabled', 'true')); };
  function picked(name) {
    lock(); say('c', name);
    later(700, () => {
      say('b', biz.then(name), 'Bot flow');
      status(insta ? 'In Wasi: the bot flow carried on in the DM.' : `In Wasi: “${name}” is saved on ${biz.first}'s contact.`);
      if (!insta) { field.hidden = false; field.textContent = `${biz.field}: ${name}`; field.classList.remove('pop'); void field.offsetWidth; field.classList.add('pop'); }
      rest();
    });
  }
  // Instagram's own screens: the post, the comments panel, the pop-up, the DM.
  const make = (tag, cls, html) => { const x = document.createElement(tag); x.className = `${cls} pop`; x.innerHTML = html; return x; }; // only the fixed texts above
  const top = (name, small, dm) => { const h = scene.querySelector('.ph-head'); h.children[1].firstChild.data = name; h.querySelector('small').textContent = small; scene.querySelector('.ph').classList.toggle('dm-view', dm); $('hx-type').textContent = dm ? 'Message…' : `Add a comment for ${biz.at}…`; };
  const comment = (who, av, text, cls) => phone.querySelector('.ig-sheet').appendChild(make('div', `ig-row ${cls || ''}`, `<span class="av">${av}</span><p><b>${who}</b> <small>now</small><br>${text}<small>Reply</small></p><svg aria-hidden="true"><use href="#i-heart"/></svg>`));
  const SCRIPTS = {
    fees() {
      say('c', biz.ask);
      later(700, () => { choices(biz.picks, picked, say('b', biz.answer, 'Bot flow')); status('In Wasi: a flow answered, with buttons.'); rest('Tap a button above, or send'); });
    },
    person() {
      say('c', biz.person);
      later(700, () => { say('b', biz.wait, 'Bot flow'); flag('Needs a person'); status(`In Wasi: ${biz.first}'s chat is marked “Needs a person”.`); });
      later(2600, () => { say('b', biz.staffSays, biz.staff); flag(''); status(`In Wasi: ${biz.staff} took the chat and replied.`); rest(); });
    },
    stop() {
      say('c', 'STOP');
      later(500, () => { flag('Opted out', 'stop'); note(`${biz.first} opted out. Her flow has ended, and she gets no more marketing messages.`); preview('STOP'); status(`In Wasi: ${biz.first} is opted out. No more marketing messages.`); offer('', ['again']); });
    },
    comment() {
      phone.appendChild(make('div', 'ig-sheet', '<h3>Comments</h3>')); comment(tag(biz.name), biz.first[0], biz.word); note(`Commented “${biz.word}” on your post`); preview(biz.word);
      later(800, () => { comment(biz.at, biz.shop[0], biz.pub, 're'); note('Comment rule replied under the post'); status('In Wasi: a comment rule replied under the post and sent one DM.'); });
      later(1900, () => { const m = el('msg b', biz.dm); const by = document.createElement('small'); by.textContent = 'Comment rule'; m.prepend(by); win.appendChild(m); preview(biz.dm); 
        const pop = make('button', 'ig-pop', `<span class="av">${biz.shop[0]}</span><span><b>${biz.at}</b> <small>now</small><br>${biz.dm}</span>`);
        pop.type = 'button'; pop.dataset.say = 'open';
        scene.querySelector('.ph-screen').appendChild(pop); offer('Tap the new message at the top', []);
        pop.scrollIntoView({ block: 'nearest', behavior: moving() ? 'smooth' : 'auto' }); // never left behind the site header
      });
    },
    open() { scene.querySelector('.ig-pop').remove(); top(biz.shop, biz.at, true); phone.replaceChildren(el('day', 'You commented on their post'), el('msg b', biz.dm)); offer('Tap Send and get a reply', ['yes'], true); },
    yes() {
      say('c', biz.yes);
      later(700, () => { choices(biz.picks, picked, say('b', biz.q, 'Bot flow')); status('In Wasi: she replied, so a flow sent buttons.'); rest('Tap a button above'); });
    },
    again() { setup(); },
  };
  scene.querySelector('.ph').addEventListener('click', (e) => {
    const b = e.target.closest('[data-say]');
    if (!b || b.getAttribute('aria-disabled')) return;
    used.push(b.dataset.say); lock(); SCRIPTS[b.dataset.say]();
  });
  function post() {
    phone.replaceChildren($('ig-post').content.cloneNode(true));
    const text = { av: biz.shop[0], at: biz.at, cap: biz.cap };
    phone.querySelectorAll('[data-f]').forEach((x) => { x.textContent = text[x.dataset.f]; });
    const art = phone.querySelector('.shot-art');
    if (biz.art) art.textContent = biz.art; else { art.classList.add('silk'); art.innerHTML = '<svg viewBox="0 0 360 290" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><use href="#sarees"/></svg>'; }
  }
  // Another business or channel: same product, its own customer, questions and answers.
  function setup() {
    timers.forEach(clearTimeout); timers = []; used = [];
    field.hidden = true; flag(''); status('');
    const who = insta ? tag(biz.name) : biz.name;
    phone.replaceChildren(); win.replaceChildren();
    if (insta) { post(); note(`Your rule is on: “${biz.word.slice(0, -1)}” in a comment gets a reply and a DM`); }
    else {
      [['Yesterday'], ['c', biz.past[0]], ['b', biz.past[1], biz.staff], ['Today'], ['c', 'Hi, I want to know more'], ['b', biz.hello, 'Bot flow']]
        .forEach(([a, text, by]) => { if (text) say(a, text, by); else { phone.appendChild(el('day', a)); note(a); } });
    }
    const old = scene.querySelector('.ig-pop'); if (old) old.remove();
    scene.querySelector('.ph-head').firstElementChild.textContent = biz.shop[0];
    scene.querySelector('.ph').style.setProperty('--av', `"${biz.shop[0]}"`);
    if (insta) top('Posts', biz.at, false); else top(biz.shop, `${biz.first}'s phone`, false);
    phone.setAttribute('aria-label', `Sample chat on ${biz.first}'s phone`);
    scene.querySelector('.ph').classList.toggle('insta', insta);
    scene.querySelector('.win').setAttribute('aria-label', `The Wasi inbox of ${biz.shop}: ${insta ? 'Instagram' : 'WhatsApp'} conversations, with ${biz.first}'s open.`);
    $('hx-wa').classList.toggle('on', !insta); $('hx-ig').classList.toggle('on', insta);
    $('hx-title').textContent = insta ? 'Instagram' : 'Conversations';
    $('hx-tabs-wa').hidden = insta; $('hx-tabs-ig').hidden = !insta;
    const chat = scene.querySelector('.win-chat-head');
    chat.firstElementChild.textContent = biz.av; chat.children[1].firstChild.data = who; chat.querySelector('small').textContent = insta ? 'Instagram' : 'WhatsApp Business';
    row.firstElementChild.textContent = biz.av; preview(insta ? 'No messages yet' : 'Hi, I want to know more');
    row.parentNode.querySelectorAll('.row').forEach((x, i) => { const b = x.querySelector('b'); b.dataset.name = b.dataset.name || b.textContent; const n = i ? b.dataset.name : biz.name; b.textContent = insta ? tag(n) : n; if (i) x.querySelector('small').textContent = biz.list[i - 1]; });
    scene.classList.remove('swap'); void scene.offsetWidth; scene.classList.add('swap');
    if (insta) offer('Tap Post and get a reply', ['comment']); else offer('Tap one and get a reply', ['fees', 'person', 'stop']);
  }
  new IntersectionObserver(([en]) => { if (en.isIntersecting) tryBox.classList.add('go'); }, { threshold: 1 }).observe(tryBox); // the first send button pulses a few times once it can be seen
  $('hx-biz').addEventListener('change', (e) => { biz = BIZ[e.target.value]; setup(); });
  $('hx-pick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ch]');
    if (!b || insta === (b.dataset.ch === 'ig')) return;
    insta = !insta;
    b.parentNode.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    setup();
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
        first.set({ order: between(p, 0.08, 0.46), exit: between(p, 0.56, 0.9) });
        const out = between(p, 0.03, 0.17); fadeCopy(copy, 1 - out, -90 * out);
        fadeCopy(second, between(p, 0.36, 0.46) * (1 - between(p, 0.6, 0.68)), 0);
      }
    }
    const lift = between(stage.getBoundingClientRect().top - 20, vh() * 0.12, vh() * 0.95);
    box3d.style.setProperty('--lift', lift.toFixed(3));
    if (first) stage.style.setProperty('--in', between(vh() * 0.8 - stage.getBoundingClientRect().top, 0, vh() * 0.25).toFixed(2)); // after the messages have gone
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
  if (moving()) { count(0); new IntersectionObserver(([en], watch) => { if (en.isIntersecting || en.boundingClientRect.bottom < vh()) { watch.disconnect(); run(performance.now()); } }, { threshold: [0, 0.35], rootMargin: '0px 0px -20% 0px' }).observe(canvas); }
  window.addEventListener('resize', ticks);
  keys.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    pick = pick === b.dataset.key ? '' : b.dataset.key;
    keys.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.key === pick)));
    $('camp-why').textContent = pick ? WHY[pick] : 'Sample campaign. Tap a number to find those people.';
    ticks();
  });
})();
