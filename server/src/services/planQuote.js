// What a client pays for a plan right now (build-docs/features/fair-plan-changes.md).
// Rule: never pay twice for a channel that is already on, never lose paid days.
// Used by the price shown (GET /api/billing/quotes) and by the checkout itself,
// so the two cannot differ. Privileged pool, scoped by client_id.
const { pool } = require('../db/pool');
const { planTotal } = require('./coupons');
const renewalCheck = require('./renewalCheck');

const DAY = 24 * 60 * 60 * 1000;
const PERIOD_DAYS = 30;
// This close to the end, a plan change is simply the next month.
const CHANGE_DAYS = 3;
const CHANNELS = ['whatsapp', 'instagram'];
const LABEL = { whatsapp: 'WhatsApp', instagram: 'Instagram' };
const COMBINED = 'Growth + Instagram';
const SINGLE = { whatsapp: 'Growth', instagram: 'Instagram' };

const has = (plan) => CHANNELS.filter((c) => plan[c]);
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

// db: a transaction holding the client row (openCheckout), or the pool.
async function loadState(clientId, db = pool) {
  const { rows: [client] } = await db.query(
    'select status, whatsapp_enabled as whatsapp, instagram_enabled as instagram from clients where id = $1', [clientId]);
  const { rows } = await db.query(
    `select s.renews_at, s.renewal_checked, s.addon_channel, to_jsonb(p) as plan
       from subscriptions s join plans p on p.id = s.plan
      where s.client_id = $1 and s.status in ('active', 'cancelled') and s.renews_at is not null
      order by date_trunc('milliseconds', s.renews_at) desc, s.created_at desc`, [clientId]);
  const now = Date.now();
  const main = rows.find((r) => !r.addon_channel);
  return {
    clientId, client, now, db,
    // The plan paid through Wasi. Past its end it still counts, unless an admin
    // moved the account to offline billing (renewal-check.md).
    main: main && (new Date(main.renews_at) > now || main.renewal_checked) ? main : null,
    addons: rows.filter((r) => r.addon_channel),
  };
}

// A full month. start: the end of what is already paid.
async function monthQuote({ clientId, now, db }, plan, kind, message, addonChannel = null) {
  const total = planTotal(plan);
  const start = await renewalCheck.nextPeriodStart(clientId, null, addonChannel, db);
  const until = new Date(start.getTime() + PERIOD_DAYS * DAY);
  const later = start.getTime() - now > 60 * 1000 ? ` Your new month starts when the current one ends (${day(start)}), so no paid days are lost.` : '';
  return { kind, amountInr: total, gstInr: plan.gst_inr || 0, start, until, addonChannel, message: `${message}${later} Paid until ${day(until)}.` };
}
const monthMessage = (plan) => `${plan.id}: ${rupees(planTotal(plan))} for ${PERIOD_DAYS} days.`;

async function quoteFor(state, plan) {
  const { client, main, addons, now } = state;
  const total = planTotal(plan);
  const wants = has(plan);
  const daysLeft = (row) => (new Date(row.renews_at) - now) / DAY;
  const month = (...args) => monthQuote(state, plan, ...args);

  // One channel only, and the other one is already on without being part of a
  // plan paid here (or this one is already paid for separately).
  if (wants.length === 1 && !plan.partner_app_id && client?.status === 'active') {
    const [channel] = wants;
    const other = CHANNELS.find((c) => c !== channel);
    const paidAlone = addons.some((a) => a.addon_channel === channel);
    if (client[other] && !main?.plan[channel] && (paidAlone || (!main && !client[channel]))) {
      return month('add_on', `You pay only for ${LABEL[channel]}: ${rupees(total)} a month${plan.gst_inr ? ', GST included' : ''}. ${LABEL[other]} stays on and is not charged here.`, channel);
    }
  }

  if (main && main.plan.id !== plan.id && !main.plan.partner_app_id && daysLeft(main) > CHANGE_DAYS) {
    const loses = has(main.plan).filter((c) => !plan[c]);
    if (loses.length) {
      const names = loses.map((c) => LABEL[c]).join(' and ');
      return {
        kind: 'blocked', code: 'plan_running', amountInr: null,
        message: `You have paid for ${names} until ${day(main.renews_at)}, and the ${plan.id} plan does not include it. You can change to this plan from ${day(new Date(main.renews_at).getTime() - CHANGE_DAYS * DAY)}.`,
      };
    }
    const alone = addons.find((a) => plan[a.addon_channel] && daysLeft(a) > 0);
    const difference = total - planTotal(main.plan);
    if (!alone && difference > 0) {
      // Only what is new, only for the days left. The end date does not move,
      // and the next month is the full price of the new plan.
      const share = daysLeft(main) / PERIOD_DAYS;
      const days = Math.ceil(daysLeft(main));
      const gst = (plan.gst_inr || 0) > (main.plan.gst_inr || 0) ? ', GST included' : '';
      const adds = wants.filter((c) => !main.plan[c]).map((c) => LABEL[c]).join(' and ') || 'the bigger plan';
      return {
        kind: 'upgrade', amountInr: Math.max(1, Math.round(difference * share)),
        gstInr: Math.max(0, Math.round(((plan.gst_inr || 0) - (main.plan.gst_inr || 0)) * share)),
        until: new Date(main.renews_at), addonChannel: null,
        message: `You have already paid for ${main.plan.id} until ${day(main.renews_at)}, so now you pay only for ${adds}: ${rupees(difference)} a month${gst}, for the ${days} day${days === 1 ? '' : 's'} left. From ${day(main.renews_at)}, ${plan.id} is ${rupees(total)} a month.`,
      };
    }
  }
  return month(main?.plan.id === plan.id ? 'renew' : 'new', monthMessage(plan));
}

const quote = async (clientId, plan, db) => quoteFor(await loadState(clientId, db), plan);

// Partner pay links always sell a full month of the plan (partner-action-links.md).
const fullMonth = (clientId, plan, db = pool) => monthQuote({ clientId, now: Date.now(), db }, plan, 'renew', monthMessage(plan));

// Every plan offered to this client, and which one adds each channel.
async function quotesFor(clientId, plans) {
  const state = await loadState(clientId);
  const quotes = {};
  for (const plan of plans) quotes[plan.id] = await quoteFor(state, plan);
  const add = {};
  for (const channel of CHANNELS) {
    const other = CHANNELS.find((c) => c !== channel);
    add[channel] = state.main?.plan[other] && !state.main.plan.partner_app_id ? COMBINED : SINGLE[channel];
  }
  return { quotes, add };
}

module.exports = { quote, fullMonth, quotesFor };
