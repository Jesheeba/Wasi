// Demo, webinar and survey forms (build-docs/features/sales-leads.md).
// ?form=webinar and ?form=survey show the other two; a closed form says so.
(() => {
  const API = (['localhost', '127.0.0.1'].includes(location.hostname) && location.port !== '4000') ? 'http://localhost:4000/api/book-demo' : '/api/book-demo';
  const wanted = new URLSearchParams(location.search).get('form');
  const kind = ['webinar', 'survey'].includes(wanted) ? wanted : 'demo';
  const el = (id) => document.getElementById(`bd-${id}`);
  const forms = ['form', 'code-form', 'time-form'];
  let token = null;
  let survey = [];
  let whatsapp = null;

  function show(which, title, lede) {
    forms.forEach((f) => { el(f).hidden = f !== which; });
    error(null);
    if (title) el('title').textContent = title;
    if (lede !== undefined) el('lede').textContent = lede;
  }
  function error(text) {
    el('error').textContent = text || '';
    el('error').classList.toggle('visible', Boolean(text));
  }
  function link(text, href) {
    el('link').textContent = text;
    el('link').href = href;
    el('link').hidden = false;
  }
  async function call(path, body) {
    let res;
    try {
      res = await fetch(API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    } catch {
      throw new Error('We could not reach Wasi. Check your internet connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    // The server's reasons come as "field: reason".
    const reasons = Array.isArray(data.details) ? data.details.map((d) => `${d.replace(/^[\w.]+: /, '').replace(/\.$/, '')}.`).join(' ') : '';
    throw Object.assign(new Error(reasons || data.error || 'Something went wrong. Please try again.'), { data });
  }
  // One submit at a time; what was typed always stays.
  function onSubmit(form, button, fn) {
    el(form).addEventListener('submit', async (e) => {
      e.preventDefault();
      error(null);
      el(button).disabled = true;
      try { await fn(); } catch (err) { error(err.message); } finally { el(button).disabled = false; }
    });
  }
  const value = (id) => el(id).value.trim();
  const person = () => ({ name: value('name'), business_name: value('business'), phone: value('phone'), email: value('email'), website: value('website') });

  const day = (at) => new Date(at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' });
  const hour = (at) => new Date(at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
  function fillTimes(times) {
    el('time').replaceChildren();
    const groups = new Map();
    times.forEach((at) => {
      if (!groups.has(day(at))) {
        const g = document.createElement('optgroup');
        g.label = day(at);
        groups.set(day(at), g);
        el('time').append(g);
      }
      groups.get(day(at)).append(new Option(`${day(at)}, ${hour(at)}`, at));
    });
  }

  function writeToUs() {
    if (whatsapp) link('Write to us on WhatsApp', `https://wa.me/${whatsapp}?text=${encodeURIComponent('Hi, I would like a demo of Wasi.')}`);
    else link('Email us', 'mailto:support@sirahdigital.in?subject=Wasi%20demo');
  }
  function noTimes() {
    show(null, 'No free times in the next two weeks', 'We have your details. Write to us and we will find a time for you.');
    writeToUs();
  }

  function askQuestions(questions) {
    questions.forEach((q, i) => {
      const group = document.createElement('div');
      group.className = 'form-group';
      const label = document.createElement('label');
      label.className = 'form-label';
      label.htmlFor = `bd-q${i}`;
      label.textContent = q.text;
      const field = document.createElement(q.options.length ? 'select' : 'input');
      field.id = `bd-q${i}`;
      field.className = 'form-input';
      if (q.options.length) field.append(new Option('Choose', ''), ...q.options.map((o) => new Option(o, o)));
      else field.maxLength = 500;
      group.append(label, field);
      el('questions').append(group);
    });
  }

  onSubmit('form', 'submit', async () => {
    const who = person();
    if (!who.name) throw new Error('Enter your name.');
    if (kind === 'demo') {
      await call('/code', { phone: who.phone, website: who.website });
      show('code-form', 'Check your WhatsApp', `We sent a code to ${who.phone}. It works for 10 minutes.`);
      el('code').value = '';
      el('code').focus();
    } else if (kind === 'webinar') {
      const w = await call('/webinar', who);
      show(null, 'You are registered', `${w.title}, ${w.when}. Save this link: you need it to join.`);
      link('Open the joining link', w.link);
    } else {
      await call('/survey', { ...who, answers: survey.map((_, i) => value(`q${i}`)) });
      show(null, 'Thank you', 'We have your answers.');
    }
  });
  onSubmit('code-form', 'code-submit', async () => {
    const r = await call('/verify', { ...person(), business_type: value('type'), team_size: value('team'), whatsapp_consent: el('consent').checked, code: value('code') });
    token = r.token;
    fillTimes(r.times);
    if (!r.times.length) { noTimes(); return; }
    show('time-form', 'Pick a time', r.books ? 'The demo takes 45 minutes, on Google Meet. You get the link as soon as you book.' : 'The demo takes 45 minutes. Our team writes to you to confirm it.');
    el('time').focus();
  });
  onSubmit('time-form', 'time-submit', async () => {
    try {
      const r = await call('/time', { token, at: el('time').value });
      if (r.booked) {
        show(null, 'Your demo is booked', `${r.when}, India time. It takes 45 minutes on Google Meet. Save this link: you need it to join. To change the time, reply to our message.`);
        link('Open the Google Meet link', r.link);
        return;
      }
      show(null, 'We have your request', `You asked for ${r.when}, India time. Our team will confirm it with you before then.`);
    } catch (err) {
      if (err.data?.times && !err.data.times.length) { noTimes(); return; }
      if (err.data?.times) fillTimes(err.data.times);
      throw err;
    }
  });
  el('back').addEventListener('click', () => { show('form', 'See Wasi with your own business', 'Check your number, then get a new code.'); el('phone').focus(); });

  async function start() {
    document.querySelectorAll('[data-only="demo"]').forEach((d) => { d.hidden = kind !== 'demo'; });
    if (kind === 'demo') {
      const s = await call('');
      whatsapp = s.whatsapp;
      if (s.ready) { show('form'); return; }
      if (whatsapp) {
        show(null, undefined, 'A 45-minute demo, built around how your business answers customers today. Write to our team on WhatsApp and we will find a time.');
      } else {
        show(null, undefined, 'Write to our team and we will find a time.');
      }
      writeToUs();
      return;
    }
    el('email-label').textContent = 'Email';
    const f = await call(`/${kind}`);
    if (!f.open) { show(null, kind === 'webinar' ? 'Registration is closed' : 'This survey is closed', 'There is nothing to fill in right now.'); return; }
    el('submit').textContent = kind === 'webinar' ? 'Register' : 'Send my answers';
    survey = f.questions || [];
    askQuestions(survey);
    show('form', f.title, kind === 'webinar' ? f.when : 'A few short questions.');
  }
  start().catch((err) => { show(null); error(err.message); link('Email us', 'mailto:support@sirahdigital.in?subject=Wasi%20demo'); });
})();
