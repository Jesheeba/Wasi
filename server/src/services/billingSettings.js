// The one row of rules for payment follow-ups (admin-billing-spec.md). Read on
// every use, so a change starts with the next hourly check, without a deploy.
const { pool } = require('../db/pool');
const { BillingInputError, followUps } = require('./billingRules');
const { istDate } = require('../utils/istDate');

const FIELDS = ['joining_day_reminder', 'skip_new_days', 'skip_paid_ahead', 'steps', 'suspend_enabled', 'suspend_after_days', 'online_grace_days', 'online_warning'];

async function get(db = pool) {
  const { rows: [row] } = await db.query(`select ${FIELDS.join(', ')} from billing_settings`);
  return row;
}

const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

// The whole object, or a BillingInputError naming the field.
function validate(input) {
  const s = Object.fromEntries(FIELDS.map((f) => [f, input?.[f]]));
  const fail = (message, field) => { throw new BillingInputError(message, field); };
  for (const f of ['joining_day_reminder', 'skip_paid_ahead', 'suspend_enabled', 'online_warning']) {
    if (typeof s[f] !== 'boolean') fail('Choose on or off.', f);
  }
  if (!whole(s.skip_new_days, 0, 60)) fail('Enter a whole number from 0 to 60.', 'skip_new_days');
  if (!whole(s.online_grace_days, 0, 30)) fail('Enter a whole number from 0 to 30.', 'online_grace_days');
  if (!whole(s.suspend_after_days, 2, 90)) fail('Enter a whole number from 2 to 90.', 'suspend_after_days');
  if (!Array.isArray(s.steps) || s.steps.length < 1 || s.steps.length > 4) fail('Use 1 to 4 steps.', 'steps');
  s.steps = s.steps.map((x) => ({ days: x?.days, kind: x?.kind }));
  if (s.steps.some((x) => !whole(x.days, 1, 60))) fail('Enter a whole number from 1 to 60.', 'steps');
  if (s.steps.some((x) => !['reminder', 'warning'].includes(x.kind))) fail('Choose reminder or warning.', 'steps');
  s.steps.sort((a, b) => a.days - b.days);
  if (s.steps.some((x, i) => i && x.days === s.steps[i - 1].days)) fail('Two steps are on the same day.', 'steps');
  const warns = s.steps.some((x) => x.kind === 'warning');
  if (s.suspend_enabled) {
    if (s.steps.at(-1).days >= s.suspend_after_days) fail('Switch-off must come after the last step.', 'suspend_after_days');
    if (!warns) fail('Add a warning before switch-off, so the client is told.', 'steps');
  } else if (warns) {
    fail('A warning says service will be switched off. Turn switch-off on, or change it to a reminder.', 'steps');
  }
  return s;
}

async function save(s) {
  const { rows: [row] } = await pool.query(
    `update billing_settings set ${FIELDS.map((f, i) => `${f} = $${i + 1}`).join(', ')}, updated_at = now() returning ${FIELDS.join(', ')}`,
    FIELDS.map((f) => (f === 'steps' ? JSON.stringify(s.steps) : s[f])));
  return row;
}

// Which clients in a follow-up right now (marked unpaid, or past the end of
// their paid month online) get another date if `next` replaces `current`.
function changes(rows, current, next, now = new Date()) {
  const out = [];
  for (const c of rows) {
    const affected = c.payment_status === 'unpaid' || (c.renewal_checked && new Date(c.online_until) <= now);
    if (!affected) continue;
    const [was, will] = [current, next].map((s) => followUps(c, s, now));
    for (const what of ['warning', 'service_off']) {
      const [a, b] = [was, will].map((list) => list.find((e) => e.kind === what)).map((e) => (e ? istDate(e.at) : null));
      if (a !== b) out.push({ id: c.id, name: c.name, what, was: a, now: b });
    }
  }
  return out;
}

module.exports = { get, validate, save, changes };
