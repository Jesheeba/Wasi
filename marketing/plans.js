// Wasi marketing - the ONE place plan names, prices and feature copy live for
// the public site (landing pricing card, and the signup
// wizard's plan picker). Checkout math in signup.js still overrides prices from
// GET /api/billing/plans once the visitor is logged in; this is the static
// copy shown before that call is possible (the endpoint needs client auth).
(function () {
  var CHECK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>';

  // Only Growth is offered (owner, 2026-12-14). Starter and Scale still exist
  // server-side for clients already on them, but are not sold any more.
  var PLANS = [
    {
      id: 'Growth', target: 'Everything a growing business needs', price: 2999, featured: true,
      note: '1 WABA number · 3,000 conversations/mo',
      signupDesc: '1 number · 3,000 conversations/mo · campaigns, templates, analytics',
      features: ['1 WhatsApp number', '3,000 conversations / month', 'Shared chat inbox', 'Contacts & CRM', 'Keyword automation', 'Broadcast campaigns', 'Message templates & tags', 'Analytics dashboard'],
    },
  ];

  function fmt(n) { return '₹' + Number(n).toLocaleString('en-IN'); }

  function renderPricing(grid) {
    if (grid) {
      grid.innerHTML = PLANS.map(function (p) {
        var cta = 'btn-primary';
        return '<div class="price-card' + (p.featured ? ' featured' : '') + '">' +
          '<h3>' + p.id + '</h3>' +
          '<div class="price-target">' + p.target.replace('&', '&amp;') + '</div>' +
          '<div class="price-amount"><span class="amt">' + fmt(p.price) + '</span><span class="per">/ month</span></div>' +
          '<div class="price-note">' + p.note + '</div>' +
          '<ul class="price-features">' + p.features.map(function (f) { return '<li>' + CHECK + f.replace('&', '&amp;') + '</li>'; }).join('') + '</ul>' +
          '<a href="/marketing/signup.html?plan=' + p.id + '" class="btn ' + cta + ' btn-block">Start Free Trial</a>' +
          '</div>';
      }).join('');
    }
  }

  function renderSignupOptions(container) {
    if (!container) return;
    container.innerHTML = PLANS.map(function (p) {
      return '<label class="plan-option" data-plan="' + p.id + '">' +
        '<div class="plan-option-main"><span class="radio"></span><div>' +
        '<div class="plan-option-name">' + p.id + '</div>' +
        '<div class="plan-option-desc">' + p.signupDesc + '</div></div></div>' +
        '<div class="plan-option-price">' + fmt(p.price) + '<small>/mo</small></div></label>';
    }).join('');
  }

  window.WasiPlans = { plans: PLANS, renderPricing: renderPricing, renderSignupOptions: renderSignupOptions };
})();
