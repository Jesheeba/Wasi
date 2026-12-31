// Who gets the monthly payment reminder, and why someone does not. The only
// place that decides it: admin dates, joining-day reminder, "Send now" and the
// preview all ask here (admin-billing-spec.md).
const clientsRepo = require('../repositories/clientsRepo');
const billingSettings = require('./billingSettings');
const { onHold } = require('./billingRules');
const { istDate, addDays, shortDay } = require('../utils/istDate');

// Finished text for the admin screen, or null when this client gets it at `at`.
function reason(c, s, at) {
  const day = istDate(at);
  if (c.status === 'trial') return 'On trial';
  if (c.status === 'suspended') return 'Switched off';
  if (c.status !== 'active') return 'WhatsApp is not connected yet';
  if (onHold(c, at)) return `Extra time until ${shortDay(c.payment_hold_until)}`;
  if (!c.billing_reminders) return 'Reminders are stopped for this client';
  if (!c.phone) return 'No phone number';
  if (c.last_reminder_sent_on === day) return 'Already reminded today';
  if (s.skip_paid_ahead) {
    if (c.online_until && new Date(c.online_until) > at) return `Paid online until ${shortDay(istDate(c.online_until))}`;
    if (c.offline_until && c.offline_until >= day) return `Paid until ${shortDay(c.offline_until)}`;
  }
  const joined = istDate(c.first_paid_at || c.activated_at || c.created_at);
  if (day < addDays(joined, s.skip_new_days)) return `Joined ${shortDay(joined)}`;
  return null;
}

async function forRun(at = new Date()) {
  const [rows, settings] = await Promise.all([clientsRepo.listBilling(), billingSettings.get()]);
  const included = [];
  const left_out = [];
  for (const c of rows) {
    const why = reason(c, settings, at);
    if (why) left_out.push({ id: c.id, name: c.name, reason: why });
    else included.push(c);
  }
  return { included, left_out };
}

module.exports = { reason, forRun };
