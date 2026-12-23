// Wasi marketing - the ONE place plan names, prices and feature copy live for
// the public site (landing pricing card, and the signup
// wizard's plan picker). Checkout math in signup.js still overrides prices from
// GET /api/billing/plans once the visitor is logged in; this is the static
// copy shown before that call is possible (the endpoint needs client auth).
(function () {
  var CHECK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>';

  // Offered: Growth, and the Instagram plans (build-docs/features/instagram-plans.md).
  // price is before GST; gst is added on top. Starter and Scale still exist
  // server-side for clients already on them, but are not sold any more.
  var PLANS = [
    {
      id: 'Growth', target: 'Everything a growing business needs', price: 2999, featured: true,
      note: '1 WABA number · 3,000 conversations/mo',
      signupDesc: '1 number · 3,000 conversations/mo · campaigns, templates, analytics',
      features: ['1 WhatsApp number', '3,000 conversations / month', 'Shared chat inbox', 'Contacts & CRM', 'Keyword automation', 'Broadcast campaigns', 'Message templates & tags', 'Analytics dashboard'],
    },
    {
      id: 'Instagram', target: 'Answer Instagram comments and DMs automatically', price: 800, gst: 144, whatsapp: false,
      note: 'Instagram only, no WhatsApp',
      signupDesc: 'Instagram comment and DM rules, bot flows, inbox · no WhatsApp',
      features: ['Comments and DMs in one inbox', 'Keyword replies to comments and DMs', 'Story reply and mention rules', 'Bot flows', 'Contacts & tags', 'Team logins'],
    },
    {
      id: 'Growth + Instagram', target: 'WhatsApp and Instagram in one place', price: 3799, gst: 144,
      note: 'Growth, plus Instagram',
      signupDesc: 'Everything in Growth, plus comment and DM automation for Instagram',
      features: ['Everything in Growth', 'Keyword replies to comments and DMs', 'Story reply and mention rules', 'Instagram bot flows'],
    },
  ];

  function fmt(n) { return '₹' + Number(n).toLocaleString('en-IN'); }

  function total(p) { return p.price + (p.gst || 0); }
  function gstLine(p) { return '+ ' + fmt(p.gst) + ' GST (18% of ₹800 for Instagram) = ' + fmt(total(p)) + ' a month'; }

  function renderPricing(grid) {
    if (grid) {
      grid.innerHTML = PLANS.map(function (p) {
        var cta = 'btn-primary';
        return '<div class="price-card' + (p.featured ? ' featured' : '') + '">' +
          '<h3>' + p.id + '</h3>' +
          '<div class="price-target">' + p.target.replace('&', '&amp;') + '</div>' +
          '<div class="price-amount"><span class="amt">' + fmt(p.price) + '</span><span class="per">/ month</span></div>' +
          (p.gst ? '<div class="price-gst">' + gstLine(p) + '</div>' : '') +
          '<div class="price-note">' + p.note + '</div>' +
          '<ul class="price-features">' + p.features.map(function (f) { return '<li>' + CHECK + f.replace('&', '&amp;') + '</li>'; }).join('') + '</ul>' +
          '<a href="/marketing/signup.html?plan=' + encodeURIComponent(p.id) + '" class="btn ' + cta + ' btn-block">' + (p.id === 'Growth' ? 'Start Free Trial' : 'Get started') + '</a>' +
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
        '<div class="plan-option-desc">' + p.signupDesc + (p.gst ? '<br>' + fmt(p.price) + ' ' + '+ ' + fmt(p.gst) + ' GST' : '') + '</div></div></div>' +
        '<div class="plan-option-price">' + fmt(total(p)) + '<small>/mo</small></div></label>';
    }).join('');
  }

  window.WasiPlans = { plans: PLANS, total: total, renderPricing: renderPricing, renderSignupOptions: renderSignupOptions };
})();
