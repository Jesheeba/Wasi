// Long billing stories: the real app and database on one controlled clock
// (fakeClock.js), the real hourly check, WhatsApp and Razorpay stubbed.
// Require this before anything from src/.
const clock = require('./fakeClock');
const crypto = require('crypto');

Object.assign(process.env, { RAZORPAY_KEY_ID: 'rzp_test_key', RAZORPAY_KEY_SECRET: 'rzp-secret', RAZORPAY_WEBHOOK_SECRET: 'rzp-hook', SIRAHOS_SECRET: '' });
const harness = require('./billingHarness');

const HOUR = 60 * 60 * 1000;
const T = (ist) => new Date(`${ist.replace(' ', 'T')}:00+05:30`); // '2027-01-01 10:00', India time
const ist = (t) => new Date(new Date(t).getTime() + 5.5 * HOUR).toISOString().slice(0, 16).replace('T', ' ');
const realFetch = global.fetch;

async function start(suite) {
  const h = await harness.start(suite);
  const { pool } = h;
  const runner = require('../../src/services/paymentReminderRunner');
  const clientNotifier = require('../../src/services/clientNotifier');
  const { signClientToken } = require('../../src/utils/auth');
  const others = (await pool.query('select id, enabled from payment_reminder_schedules')).rows;
  await pool.query('update payment_reminder_schedules set enabled = false');
  await clock.start();

  const log = []; // every WhatsApp attempt: { id, name, at, ok, params }
  clientNotifier.sendTemplateToClient = async (c, { name, bodyParams }) => {
    const ok = !h.failFor.has(c.id);
    log.push({ id: c.id, name: name.replace('wasi_', ''), at: ist(Date.now()), ok, params: bodyParams });
    await new Promise((r) => setImmediate(r));
    if (!ok) throw new Error('This number is not on WhatsApp');
    return `wamid.${crypto.randomUUID()}`;
  };
  let orderNo = 0;
  global.fetch = async (url, opts = {}) => {
    if (String(url).includes('api.razorpay.com')) {
      orderNo += 1;
      return { ok: true, status: 200, json: async () => ({ id: `order_story_${process.pid}_${orderNo}`, amount: JSON.parse(opts.body).amount, currency: 'INR' }) };
    }
    if (/graph\.facebook\.com/.test(String(url))) throw new Error('Meta must not be called');
    return realFetch(url, opts);
  };
  const post = async (path, body, token) => {
    const r = await realFetch(`${h.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  const s = {
    ...h, h, log, runner,
    set: (t) => clock.set(typeof t === 'string' ? T(t) : t),
    // Hourly checks from now until (and including) `until`, on the current minute.
    async run(until, { step = 1, each } = {}) {
      const end = (typeof until === 'string' ? T(until) : until).getTime();
      while (Date.now() + step * HOUR <= end) {
        await clock.set(Date.now() + step * HOUR);
        if (each) await each(() => runner.tick());
        else await runner.tick();
      }
    },
    admin: async (method, path, body, want) => {
      const r = await h.call(method, `/api${path.startsWith('/clients') ? '' : '/admin'}${path}`, body, 'platform_admin');
      if (want !== false && r.status >= 300) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
      return want === false ? r : r.body;
    },
    paid: (id, paid) => s.admin('POST', `/clients/${id}/payment-status`, { paid }),
    hold: (id, until) => s.admin('POST', `/billing/clients/${id}/hold`, { until }),
    month: async (id) => (await s.admin('GET', '/billing/month')).rows.find((r) => r.id === id),
    // What this client got, as 'name @ India time', failed ones marked.
    got: (id) => log.filter((m) => m.id === id).map((m) => `${m.name}${m.ok ? '' : ' FAILED'} @ ${m.at}`),
    token: async (id) => signClientToken((await pool.query('select * from clients where id = $1', [id])).rows[0]),
    checkout: async (id, plan, couponCode) => post('/api/billing/checkout', { plan, ...(couponCode ? { couponCode } : {}) }, await s.token(id)),
    verify: async (id, orderId) => {
      const paymentId = `pay_${orderId}`;
      return post('/api/billing/verify-payment', {
        razorpay_order_id: orderId, razorpay_payment_id: paymentId,
        razorpay_signature: crypto.createHmac('sha256', 'rzp-secret').update(`${orderId}|${paymentId}`).digest('hex'),
      }, await s.token(id));
    },
    // Opens the order, pays it: browser confirmation, then Razorpay's webhook twice.
    async pay(id, plan, couponCode) {
      const c = await s.checkout(id, plan, couponCode);
      if (c.status !== 200) throw new Error(`checkout ${c.status} ${JSON.stringify(c.body)}`);
      const orderId = c.body.razorpayOrderId;
      const v = await s.verify(id, orderId);
      if (v.status !== 200) throw new Error(`verify ${v.status} ${JSON.stringify(v.body)}`);
      for (const event of ['payment.captured', 'order.paid']) await s.hook(event, orderId, c.body.amount);
      return { orderId, rupees: c.body.amount / 100 };
    },
    async hook(event, orderId, amount) {
      const raw = JSON.stringify({ event, payload: { payment: { entity: { id: `pay_${orderId}`, order_id: orderId, amount } } } });
      const r = await realFetch(`${h.base}/webhooks/razorpay`, { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': crypto.createHmac('sha256', 'rzp-hook').update(raw).digest('hex') } });
      if (r.status !== 200) throw new Error(`webhook ${r.status}`);
    },
    coupons: [],
    async coupon(fields) {
      const c = await s.admin('POST', '/billing/coupons', { code: `ST${crypto.randomBytes(4).toString('hex')}`, offer_type: 'fixed_price', offer_value: 1, plans: ['Growth', 'Starter'], ...fields });
      s.coupons.push(c.id);
      return c;
    },
    async stop() {
      await clock.stop();
      global.fetch = realFetch;
      await pool.query('delete from payment_reminder_schedules where not (id = any($1))', [others.map((o) => o.id)]);
      for (const o of others) await pool.query('update payment_reminder_schedules set enabled = $2 where id = $1', [o.id, o.enabled]);
      await pool.query('delete from audit_log where actor_id = any($1::uuid[])', [h.ids]);
      await h.stop.call(h, s.coupons);
    },
  };
  const stopHarness = h.stop;
  h.stop = async (couponIds) => {
    await pool.query('delete from coupons where id = any($1::uuid[])', [couponIds]).catch(() => {});
    await stopHarness();
  };
  return s;
}

module.exports = { start, T, ist, HOUR };
