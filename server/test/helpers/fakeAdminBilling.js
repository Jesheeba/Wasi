// /api/admin/billing answered in the browser, in the shape of
// build-docs/features/admin-billing-spec.md. "Now" is 2 Jan 2027, 11:00 am India
// time, so every date on the screens is known. Used by adminBillingUI.test.js.
const NOW = '2027-01-02T05:30:00.000Z';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const row = (n, name, state, extra = {}) => ({
  id: id(n), name, status: 'active', plan: 'Growth', payment_status: 'paid', state, cover_ended: false, source: null,
  paid_until: null, unpaid_since: null, hold_until: null, billing_reminders: true, last_message: null,
  next_action: { kind: 'reminder', on: '2027-02-01' }, refund_note: null, paid_confirmed_on: null, trial_ends_at: null, off_since: null, ...extra,
});

function fixtures() {
  return {
    month: {
      sender_ok: true,
      missed: [],
      rows: [
        row(1, 'Kovai Bricks', 'check', { last_message: { kind: 'payment_reminder', status: 'read', at: '2027-01-01T04:30:00Z', error: null } }),
        row(2, 'Auratel <b>Telecom</b> & Sons', 'paid', { plan: 'Growth + Instagram', source: 'online', paid_until: '2027-01-20', refund_note: 'Refunded Rs 500 on 28 Dec' }),
        row(3, 'TNPSC Mentors', 'unpaid', { payment_status: 'unpaid', unpaid_since: '2027-01-01', next_action: { kind: 'warning', on: '2027-01-04' }, last_message: { kind: 'payment_reminder', status: 'failed', at: '2027-01-01T04:30:00Z', error: 'This number is not on WhatsApp' } }),
        row(4, 'Leaders Connect', 'hold', { payment_status: 'unpaid', unpaid_since: '2026-12-28', hold_until: '2027-01-10', next_action: { kind: 'service_off', on: '2027-01-12' } }),
        row(5, 'Know Mind', 'off', { status: 'suspended', payment_status: 'unpaid', unpaid_since: '2026-12-20', off_since: '2026-12-26', next_action: null }),
        row(6, 'Zeedra Tenant', 'trial', { status: 'trial', plan: 'Zeedra', trial_ends_at: '2027-01-06', next_action: null }),
        row(7, 'RD Interblocks', 'paid', { plan: null, paid_confirmed_on: '2027-01-02', billing_reminders: false, next_action: null }),
      ],
    },
    audience: {
      included: [{ id: id(1), name: 'Kovai Bricks', phone: '919000000001' }, { id: id(7), name: 'RD Interblocks', phone: '919000000007' }],
      left_out: [{ id: id(2), name: 'Auratel <b>Telecom</b> & Sons', reason: 'Paid online until 20 Jan' }, { id: id(6), name: 'Zeedra Tenant', reason: 'On trial' }, { id: id(3), name: 'TNPSC Mentors', reason: 'Already reminded today' }],
    },
    schedules: [
      { id: id(101), day_of_month: 1, send_hour: 10, enabled: true, next_run_at: '2027-02-01T04:30:00.000Z', moved_from: null, moved_to: null, missed_on: null, last_run_on: '2027-01-01', last_run_summary: '6 sent, 3 failed' },
      { id: id(102), day_of_month: 15, send_hour: 18, enabled: false, next_run_at: null, moved_from: null, moved_to: null, missed_on: null, last_run_on: null, last_run_summary: null },
    ],
    log: {
      senderConfigured: true,
      summary: { total: 9, delivered_only: 2, read: 3, sent_only: 1, failed: 3, clients_reminded: 6 },
      rows: [
        { id: id(201), client_name: 'Kovai Bricks', recipient_phone: '919000000001', kind: 'payment_reminder', trigger: 'admin_schedule', status: 'read', sent_at: '2027-01-01T04:30:00Z', delivered_at: '2027-01-01T04:30:09Z', read_at: '2027-01-01T06:12:00Z', error_message: null },
        { id: id(202), client_name: 'TNPSC Mentors', recipient_phone: '919000000003', kind: 'payment_reminder', trigger: 'manual_bulk', status: 'failed', sent_at: null, created_at: '2027-01-01T04:30:00Z', delivered_at: null, read_at: null, error_message: 'This number is not on WhatsApp' },
      ],
    },
    settings: {
      joining_day_reminder: true, skip_new_days: 0, skip_paid_ahead: false, steps: [{ days: 3, kind: 'warning' }],
      suspend_enabled: true, suspend_after_days: 5, online_grace_days: 3, online_warning: false,
    },
    changes: [],
    coupons: [
      { id: id(301), code: 'WASIMR10', note: 'For friends', offer_type: 'fixed_price', offer_value: 1, plans: ['Starter', 'Growth', 'Growth + Instagram', 'Instagram', 'Pro', 'Zeedra'], extra_instagram_days: null, starts_on: '2026-10-01', ends_on: null, once_per_client: false, max_uses: null, enabled: true, status: 'live', uses: 4, locked: true, revenue_inr: 4, discount_inr: 12000 },
      { id: id(302), code: 'SIRAH1YEAR', note: null, offer_type: 'fixed_price', offer_value: 1, plans: ['Zeedra'], extra_instagram_days: null, starts_on: '2026-12-21', ends_on: '2026-12-31', once_per_client: true, max_uses: null, enabled: true, status: 'ended', uses: 1, locked: true, revenue_inr: 1, discount_inr: 2499 },
      { id: id(303), code: 'PONGAL27', note: 'New year <i>offer</i>', offer_type: 'percent_off', offer_value: 20, plans: ['Growth'], extra_instagram_days: 30, starts_on: '2027-01-10', ends_on: '2027-01-31', once_per_client: true, max_uses: 50, enabled: true, status: 'scheduled', uses: 0, locked: false, revenue_inr: 0, discount_inr: 0 },
    ],
    uses: [
      { client_id: id(1), client_name: 'Kovai Bricks', plan: 'Growth', paid_inr: 1, paid_at: '2026-12-30T06:00:00Z', extra_ends_at: '2027-01-29', extra_open: true },
      { client_id: id(3), client_name: 'TNPSC Mentors', plan: 'Growth', paid_inr: 1, paid_at: '2026-11-01T06:00:00Z', extra_ends_at: '2026-12-01', extra_open: false },
    ],
    plans: [
      { id: 'Starter', price_inr: 999, gst_inr: 0, whatsapp: true, instagram: false, partner_app_id: null },
      { id: 'Growth', price_inr: 2999, gst_inr: 0, whatsapp: true, instagram: false, partner_app_id: null },
      { id: 'Growth + Instagram', price_inr: 3799, gst_inr: 144, whatsapp: true, instagram: true, partner_app_id: null },
      { id: 'Instagram', price_inr: 800, gst_inr: 144, whatsapp: false, instagram: true, partner_app_id: null },
      { id: 'Zeedra', price_inr: 2500, gst_inr: 0, whatsapp: true, instagram: false, partner_app_id: 'zeedra' },
    ],
    overview: { estimatedMrr: 123456, activeCount: 2, failedOrPendingCount: 1, subscriptions: [{ client_name: 'Kovai Bricks', plan: 'Growth', status: 'active', renews_at: '2027-01-20T00:00:00Z', payment_provider_ref: 'pay_123' }] },
    offline: [
      { id: id(401), client_id: id(1), client_name: 'Kovai Bricks', plan: 'Growth', amount_inr: 2999, gst_inr: 0, paid_on: '2026-12-02', method: 'upi', reference: 'UTR 55 <x>', covers_until: '2027-01-01', note: null, recorded_by: null, voided_at: null, void_reason: null },
      { id: id(402), client_id: id(1), client_name: 'Kovai Bricks', plan: 'Growth', amount_inr: 999, gst_inr: 0, paid_on: '2026-11-02', method: 'cash', reference: null, covers_until: '2026-12-01', note: null, recorded_by: null, voided_at: '2026-11-03T00:00:00Z', void_reason: 'Typed twice' },
    ],
    clients: [1, 3, 7].map((n) => ({ id: id(n), name: `c${n}`, email: `c${n}@example.com`, status: 'active', payment_status: 'paid' })),
  };
}

// Answers every billing call from `data`. `calls` collects the writes, `fail`
// ({ 'POST /coupons': { status, body } }) makes one answer an error.
async function fakeAdminBilling(page, data = fixtures()) {
  const calls = [];
  const fail = {};
  await page.clock.setFixedTime(new Date(NOW));
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const patch = (clientId, fields) => Object.assign(data.month.rows.find((r) => r.id === clientId) || {}, fields);

  await page.route('**/api/admin/billing/**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/admin/billing', '');
    const method = req.method();
    const body = method === 'GET' ? null : req.postDataJSON();
    if (method !== 'GET') calls.push({ call: `${method} ${path}${url.search}`, body });
    const failure = fail[`${method} ${path}`];
    if (failure) return json(route, failure.body, failure.status);

    const client = path.match(/^\/clients\/([^/]+)\/(.+)$/);
    if (client) {
      const [, cid, what] = client;
      if (what === 'hold') patch(cid, body.until ? { state: 'hold', hold_until: body.until } : { state: 'unpaid', hold_until: null });
      if (what === 'reminders') patch(cid, { billing_reminders: body.enabled });
      if (what === 'undo-paid') patch(cid, { state: 'check', paid_confirmed_on: null });
      return json(route, { ok: true });
    }
    if (path === '/coupons/preview') {
      return json(route, body.plans.map((p) => {
        const plan = data.plans.find((x) => x.id === p);
        const full = plan.price_inr + plan.gst_inr;
        const pay = { fixed_price: body.offer_value, amount_off: full - body.offer_value, percent_off: Math.round(full * (1 - body.offer_value / 100)) }[body.offer_type];
        return { plan: p, price_inr: full, you_pay_inr: Math.max(1, pay) };
      }));
    }
    if (path === '/settings') {
      if (method === 'GET') return json(route, data.settings);
      if (url.searchParams.get('check')) return json(route, { changes: data.changes });
      data.settings = body;
      return json(route, body);
    }
    if (method === 'GET') {
      const lists = { '/month': data.month, '/overview': data.overview, '/schedules': data.schedules, '/audience': data.audience, '/coupons': data.coupons, '/plans': data.plans, '/offline-payments': data.offline };
      if (lists[path]) return json(route, lists[path]);
      if (path.endsWith('/uses')) return json(route, data.uses);
    }
    return json(route, { ok: true });
  });
  await page.route('**/api/admin/payment-notifications**', (route) => json(route, data.log));
  await page.route('**/api/admin/payment-notifications/send-reminders', (route) => {
    calls.push({ call: 'send-reminders', body: route.request().postDataJSON() });
    return json(route, { total: 2, sent: 1, failed: 1 });
  });
  await page.route('**/api/clients', (route) => (route.request().method() === 'GET' ? json(route, data.clients) : route.fallback()));
  await page.route('**/api/clients/*/payment-status', (route) => {
    const { paid } = route.request().postDataJSON();
    const cid = route.request().url().split('/').at(-2);
    calls.push({ call: 'payment-status', body: { id: cid, paid } });
    if (fail['payment-status']) return json(route, fail['payment-status'].body, fail['payment-status'].status);
    patch(cid, paid ? { state: 'paid', payment_status: 'paid', paid_confirmed_on: '2027-01-02' } : { state: 'unpaid', payment_status: 'unpaid', unpaid_since: '2027-01-02' });
    return json(route, { ok: true });
  });
  return { data, calls, fail };
}

module.exports = { fakeAdminBilling, fixtures, billingId: id };
