// "This month" in admin Billing: one row per client with where it stands and
// what happens next (admin-billing-spec.md). Read only.
const { pool } = require('../db/pool');
const clientsRepo = require('../repositories/clientsRepo');
const schedulesRepo = require('../repositories/paymentReminderSchedulesRepo');
const billingSettings = require('./billingSettings');
const reminderAudience = require('./reminderAudience');
const clientNotifier = require('./clientNotifier');
const rules = require('./billingRules');
const { istDate } = require('../utils/istDate');

const STATES = ['check', 'paid', 'unpaid', 'hold', 'off', 'cannot_warn', 'trial'];

// The end of what was paid for, and how. An online period an admin has moved
// to offline billing still counts until its date.
function cover(c) {
  const online = c.online_until ? istDate(c.online_until) : null;
  if (c.offline_until && (!online || c.offline_until > online)) return { source: 'offline', until: c.offline_until };
  return online ? { source: 'online', until: online } : { source: null, until: null };
}

function state(c, now) {
  const today = istDate(now);
  if (c.status === 'suspended') return 'off';
  if (c.status === 'trial') return 'trial';
  if (rules.onHold(c, now)) return 'hold';
  if (c.payment_status === 'unpaid') return rules.cannotWarn(c, now) ? 'cannot_warn' : 'unpaid';
  const covered = (c.online_until && new Date(c.online_until) > now) || (c.offline_until && c.offline_until >= today);
  return covered || c.paid_confirmed_on?.slice(0, 7) === today.slice(0, 7) ? 'paid' : 'check';
}

// The next message or switch-off: the first follow-up, or the first monthly
// reminder this client is not left out of.
function nextAction(c, settings, schedules, now) {
  const dates = schedules.flatMap((s) => rules.scheduleRuns(s, now, 3));
  // As in the runner: an admin date on the joining day takes its place, and a day is tried once.
  const joining = (settings.joining_day_reminder ? rules.joiningRuns(c, now, 3) : []).filter((r) => !dates.some((d) => d.on === r.on));
  const triedOn = c.last_auto_reminder_at && istDate(c.last_auto_reminder_at);
  const reminders = [...dates, ...joining].filter((r) => r.on !== triedOn && !reminderAudience.reason(c, settings, r.at < now ? now : r.at))
    .map((r) => ({ kind: 'reminder', at: r.at, hour: r.hour }));
  const [next] = [...rules.followUps(c, settings, now).slice(0, 1), ...reminders].sort((a, b) => a.at - b.at);
  return next ? { kind: next.kind, on: istDate(next.at), hour: next.hour ?? null } : null;
}

// Since when non-payment has kept an account off, from the audit log.
async function offSince(ids) {
  if (!ids.length) return {};
  const { rows } = await pool.query(
    `select x.id, max(a.created_at) as at from unnest($1::text[]) x(id)
       join audit_log a on a.action in ('auto_suspended_nonpayment', 'renewal_lapsed') and a.target like x.id || ':%'
      group by x.id`, [ids]);
  return Object.fromEntries(rows.map((r) => [r.id, istDate(r.at)]));
}

async function month(now = new Date()) {
  const [clients, settings, schedules, senderOk] = await Promise.all([
    clientsRepo.listBilling(), billingSettings.get(), schedulesRepo.listEnabled(),
    clientNotifier.resolveSenderWaba().then(() => true, () => false),
  ]);
  const off = await offSince(clients.filter((c) => c.status === 'suspended').map((c) => c.id));
  const today = istDate(now);
  const rows = clients.map((c) => {
    const paid = cover(c);
    const at = state(c, now);
    return {
      id: c.id, name: c.name, status: c.status, plan: c.plan, payment_status: c.payment_status, state: at,
      cover_ended: at !== 'trial' && Boolean(paid.until) && paid.until < today,
      source: paid.source, paid_until: paid.until,
      paid_confirmed_on: c.paid_confirmed_on, trial_ends_at: c.trial_ends_at, off_since: off[c.id] || null,
      unpaid_since: c.payment_status === 'unpaid' && c.payment_marked_unpaid_at ? istDate(c.payment_marked_unpaid_at) : null,
      hold_until: rules.onHold(c, now) ? c.payment_hold_until : null,
      billing_reminders: c.billing_reminders,
      last_message: c.last_message,
      next_action: nextAction(c, settings, schedules, now),
      refund_note: c.refund_inr > 0 ? `Rs ${c.refund_inr} of Rs ${c.refund_of_inr} refunded` : null,
    };
  });
  const counts = Object.fromEntries(STATES.map((s) => [s, rows.filter((r) => r.state === s).length]));
  return {
    counts: { all: rows.length, ...counts },
    sender_ok: senderOk,
    missed: schedules.map((s) => ({ schedule_id: s.id, on: rules.missedOn(s, now) })).filter((m) => m.on),
    rows,
  };
}

module.exports = { month };
