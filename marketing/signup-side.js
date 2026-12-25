// The dark side of the signup page follows the form: your shop's name in a
// sample chat, the plan you picked, then what to keep ready. It only reads the
// form; signup.js does the work (build-docs/features/website-redesign.md).
(function () {
  const $ = (id) => document.getElementById(id);
  const title = $('su-title');
  const TITLES = {
    1: ['Your customers', 'are already typing.'],
    2: ['Pick a plan.', 'See the bill.'],
    3: ['Connect through', 'Meta’s own login.'],
    4: ['Welcome', 'to Wasi.'],
  };
  const READY = {
    wa: ['Your Facebook login, with full control of your business on Meta.', 'The phone number your customers write to.', 'About 2 minutes. You log in on Facebook’s own page, so Wasi never sees that password.'],
    ig: ['An Instagram Business or Creator account.', 'A free Meta business portfolio that includes it.', 'You log in on Meta’s own page, so Wasi never sees that password. A Facebook Page is not needed.'],
  };
  const money = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
  const el = (tag, text, cls) => { const x = document.createElement(tag); x.textContent = text; if (cls) x.className = cls; return x; };
  const step = () => Number((document.querySelector('.wizard-step:not([hidden])') || { dataset: { step: 1 } }).dataset.step);
  const plan = () => {
    const on = document.querySelector('.plan-option.selected');
    return on && window.WasiPlans ? WasiPlans.plans.find((p) => p.id === on.dataset.plan) : null; // a partner's own plan is not in the list
  };

  function name() {
    const shop = $('businessName').value.trim();
    $('su-name').textContent = shop || 'Your business';
    $('su-av').textContent = (shop || 'Y')[0].toUpperCase();
    $('su-hello').textContent = shop ? `Hi! Thanks for writing to ${shop}. How can we help?` : 'Hi! Thanks for writing to us. How can we help?';
  }
  function bill(p) {
    $('su-plan').textContent = p.id;
    const rows = p.gst ? [['Plan', money(p.price)], ['GST', money(p.gst)]] : [];
    const coupon = $('coupon-status');
    const box = $('su-sums');
    box.replaceChildren();
    rows.forEach(([a, b]) => { const r = document.createElement('div'); r.append(el('dt', a), el('dd', b)); box.appendChild(r); });
    const sum = el('div', '', 'sum'); sum.append(el('dt', 'Each month'), el('dd', money(WasiPlans.total(p)))); box.appendChild(sum);
    if (coupon.classList.contains('ok')) { const c = document.createElement('div'); c.append(el('dt', 'Coupon'), el('dd', coupon.textContent)); box.appendChild(c); }
    $('su-gets').replaceChildren(...p.features.map((f) => el('li', f)));
    $('su-extra').hidden = p.whatsapp === false;
  }
  let last = '';
  function show() {
    const n = step(); const p = plan();
    document.querySelectorAll('.plan-option').forEach((o) => { o.setAttribute('role', 'radio'); o.tabIndex = 0; const on = String(o.classList.contains('selected')); if (o.getAttribute('aria-checked') !== on) o.setAttribute('aria-checked', on); });
    const view = n === 2 && p ? 'plan' : n === 3 ? 'ready' : 'chat';
    if (p) bill(p);
    const key = `${n}${view}`;
    if (key === last) return;
    last = key;
    const [a, b] = (n === 2 && !p) ? TITLES[1] : TITLES[n] || TITLES[1]; // a partner's own plan has no bill here
    title.firstChild.data = `${a} `; title.querySelector('em').textContent = b;
    if (view === 'ready') $('su-list').replaceChildren(...READY[p && p.whatsapp === false ? 'ig' : 'wa'].map((t) => el('li', t)));
    document.querySelectorAll('.su-view').forEach((v) => { v.hidden = v.dataset.view !== view; });
  }
  // Plans can be picked from the keyboard too.
  const plans = $('plan-options');
  plans.setAttribute('role', 'radiogroup'); plans.setAttribute('aria-label', 'Plan');
  plans.addEventListener('keydown', (e) => {
    const all = [...plans.querySelectorAll('.plan-option')]; const i = all.indexOf(e.target);
    if (i < 0) return;
    const move = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (move) { e.preventDefault(); const next = all[(i + move + all.length) % all.length]; next.focus(); next.click(); }
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.target.click(); }
  });
  $('businessName').addEventListener('input', name);
  const watch = new MutationObserver(show);
  document.querySelectorAll('.wizard-step').forEach((s) => watch.observe(s, { attributes: true, attributeFilter: ['hidden'] }));
  watch.observe(plans, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  watch.observe($('coupon-status'), { childList: true, attributes: true, attributeFilter: ['class'] });
  name(); show();
})();
