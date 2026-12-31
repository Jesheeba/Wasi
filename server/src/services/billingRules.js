// When a payment message goes out and when service is switched off
// (admin-billing-spec.md). Pure functions only: the runner acts on them and the
// admin screens and the settings check forecast with them, so a screen cannot
// promise something the runner does not do.
// c = a row of clientsRepo.listBilling, s = billingSettings.get().
const { DAY_MS, istDate, istInstant, addDays, shortDay } = require('../utils/istDate');

class BillingInputError extends Error {
  constructor(message, field) { super(message); this.field = field; }
}

const ms = (t) => (t ? new Date(t).getTime() : 0);

// Extra time: the last day is included, so it ends at the next midnight (India).
const holdEnd = (c) => (c.payment_hold_until ? istInstant(addDays(c.payment_hold_until, 1)).getTime() : 0);
const onHold = (c, now) => holdEnd(c) > ms(now);

// ---- After "Unpaid" ----
// A warning only counts when it is newer than the Unpaid press and than extra time that has ended.
function countdown(c, now) {
  const since = ms(c.payment_marked_unpaid_at);
  const anchor = Math.max(since, holdEnd(c) <= ms(now) ? holdEnd(c) : 0);
  const told = ms(c.payment_told_at) >= anchor;
  const warnedAt = ms(c.last_ok_warning_at) >= anchor ? ms(c.last_ok_warning_at) : 0;
  const failed = !told && !warnedAt && c.last_warning_status === 'failed' && ms(c.last_warning_at) >= anchor;
  return { since, told, warnedAt, failed, lastTry: Math.max(ms(c.payment_warning_sent_at), ms(c.last_warning_at)) };
}
const isCounting = (c) => c.status === 'active' && c.payment_status === 'unpaid' && Boolean(c.payment_marked_unpaid_at);
const cannotWarn = (c, now) => isCounting(c) && !onHold(c, now) && countdown(c, now).failed;

// What the runner must do for this client at `now`: null or
// { kind: 'reminder'|'warning'|'service_off', step, daysLeft }.
function decideUnpaid(c, s, now) {
  if (!isCounting(c) || onHold(c, now)) return null;
  const { since, told, warnedAt, failed, lastTry } = countdown(c, now);
  const days = (ms(now) - since) / DAY_MS;
  const reached = s.steps.filter((x) => x.days <= days).at(-1); // several overdue: only the latest
  // Warned by the version before the steps existed, which only had day 3: never warned again for it.
  const done = c.payment_last_step_day || (c.payment_warning_sent_at ? 3 : 0);
  const step = Math.max(done, reached?.days || 0);
  const mayTry = ms(now) - lastTry >= DAY_MS;
  if (s.suspend_enabled && days >= s.suspend_after_days) {
    if (told || (warnedAt && ms(now) - warnedAt >= DAY_MS)) return { kind: 'service_off', step };
    return !warnedAt && mayTry ? { kind: 'warning', step, daysLeft: 1 } : null;
  }
  const daysLeft = Math.max(1, Math.ceil(s.suspend_after_days - days));
  if (reached && reached.days > done) return { kind: reached.kind, step, daysLeft };
  if (s.suspend_enabled && failed && mayTry) return { kind: 'warning', step, daysLeft };
  return null;
}

// ---- Paid online, and the paid month has ended ----
const isOnlineChecked = (c) => Boolean(c.renewal_checked && c.online_until) && ['active', 'payment_confirmed'].includes(c.status);
const onlineOffAt = (c, s) => (isOnlineChecked(c) ? Math.max(ms(c.online_until) + s.online_grace_days * DAY_MS, holdEnd(c)) : null);
// The one warning during the wait, or null. Not to API-only accounts, and not
// next to the Unpaid follow-up, which has its own.
function onlineWarningAt(c, s, now) {
  if (!s.online_warning || !isOnlineChecked(c) || c.api_only || c.payment_status === 'unpaid') return null;
  const ended = ms(c.online_until);
  if (Math.max(ms(c.payment_warning_sent_at), ms(c.last_warning_at)) >= ended) return null;
  const at = Math.max(ended, holdEnd(c), ms(now));
  return at < onlineOffAt(c, s) ? at : null;
}

// Every follow-up still to come, in order: [{ kind, at: Date }], assuming
// nobody pays and every message is delivered.
function followUps(c, s, now) {
  const events = [];
  const sim = { ...c };
  let t = ms(now);
  for (let i = 0; i < 12 && isCounting(sim); i += 1) {
    const { since, warnedAt, lastTry } = countdown(sim, t);
    const at = [t, holdEnd(sim), warnedAt + DAY_MS, lastTry + DAY_MS,
      ...[...s.steps.map((x) => x.days), s.suspend_after_days].map((d) => since + d * DAY_MS)]
      .filter((x) => x >= t).sort((a, b) => a - b).find((x) => decideUnpaid(sim, s, x));
    if (at === undefined) break;
    const act = decideUnpaid(sim, s, at);
    events.push({ kind: act.kind, at: new Date(at) });
    if (act.kind === 'service_off') break;
    sim.payment_last_step_day = act.step;
    if (act.kind === 'warning') Object.assign(sim, { last_ok_warning_at: at, last_warning_at: at, last_warning_status: 'sent' });
    t = at;
  }
  const warnAt = onlineWarningAt(c, s, now);
  if (warnAt !== null) events.push({ kind: 'warning', at: new Date(warnAt) });
  const offAt = onlineOffAt(c, s);
  if (offAt !== null) events.push({ kind: 'service_off', at: new Date(Math.max(offAt, ms(now))) });
  // At the same moment the hourly check switches off first.
  events.sort((a, b) => a.at - b.at || (b.kind === 'service_off') - (a.kind === 'service_off'));
  const off = events.findIndex((e) => e.kind === 'service_off');
  return off < 0 ? events : events.slice(0, off + 1);
}

// ---- Monthly dates ----
// A cycle is one calendar month, as a number. Each cycle runs at most once.
const cycleOf = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
function dayInCycle(day, cycle) {
  const y = Math.floor(cycle / 12);
  const m = cycle % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // day 31 in a short month: its last day
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

// Joining-day reminder: 10:00 India time (so nobody is messaged at midnight),
// from the month after joining.
const JOINING_HOUR = 10;
function joiningRuns(c, now, n = 1) {
  if (!c.activated_at) return [];
  const joined = istDate(c.activated_at);
  const today = istDate(now);
  const out = [];
  for (let cycle = Math.max(cycleOf(today), cycleOf(joined) + 1); out.length < n; cycle += 1) {
    const on = dayInCycle(Number(joined.slice(8, 10)), cycle);
    if (on >= today) out.push({ on, at: istInstant(on, JOINING_HOUR), hour: JOINING_HOUR });
  }
  return out;
}

// Admin dates. sch = a payment_reminder_schedules row, dates as text.
// moved_from: the normal date that is replaced; moved_to: its new date, null = skipped.
// created_at: "in force since", moved forward when the day, time or switch changes.
const runDate = (sch, cycle) => {
  const normal = dayInCycle(sch.day_of_month, cycle);
  return sch.moved_from === normal ? sch.moved_to : normal;
};
function lastCycle(sch) {
  if (!sch.last_run_on) return -1;
  return cycleOf(sch.moved_from && sch.last_run_on === sch.moved_to ? sch.moved_from : sch.last_run_on);
}
// It can be later than today: a month whose move is over does not come back.
// A moved date was chosen after that, so it always counts.
const inForce = (sch, on) => on === sch.moved_to || istInstant(on, sch.send_hour).getTime() >= ms(sch.created_at);

function scheduleRuns(sch, now, n = 1) {
  if (!sch.enabled) return [];
  const today = istDate(now);
  const out = [];
  for (let cycle = Math.max(cycleOf(today) - 1, lastCycle(sch) + 1); out.length < n; cycle += 1) {
    const on = runDate(sch, cycle);
    if (on && on >= today && inForce(sch, on)) out.push({ on, at: istInstant(on, sch.send_hour), hour: sch.send_hour, cycle });
  }
  return out;
}

// Due when the day is here and the hour has passed (>=, so a server that was
// down at that hour still sends later the same day).
function isScheduleDue(sch, now = new Date()) {
  const [next] = scheduleRuns(sch, now);
  return Boolean(next) && next.at <= now;
}

// A day in the last 7 that passed without its run (server down), else null.
function missedOn(sch, now = new Date()) {
  if (!sch.enabled) return null;
  const today = istDate(now);
  for (let cycle = cycleOf(today) + 1; cycle >= cycleOf(today) - 1 && cycle > lastCycle(sch); cycle -= 1) {
    const on = runDate(sch, cycle);
    if (on && on < today && on >= addDays(today, -7) && inForce(sch, on)) return on;
  }
  return sch.missed_move && sch.missed_move < today && sch.missed_move >= addDays(today, -7) ? sch.missed_move : null;
}

const moveIsPending = (sch, now) => Boolean(sch.moved_from) && lastCycle(sch) < cycleOf(sch.moved_from)
  && (sch.moved_to ? sch.moved_to >= istDate(now) : istInstant(sch.moved_from, sch.send_hour) > now);

const later = (a, b) => (ms(a) > ms(b) ? a : b);

// There is room for one move. What must be kept when an old one is replaced:
// which month it ran for, or that its month is over (and was missed).
function retireMove(sch, now) {
  if (!sch.moved_from || moveIsPending(sch, now)) return {};
  if (sch.moved_to && sch.last_run_on === sch.moved_to) return cycleOf(sch.moved_to) === cycleOf(sch.moved_from) ? {} : { last_run_on: sch.moved_from };
  const missed = missedOn(sch, now);
  return {
    created_at: later(later(now, sch.created_at), istInstant(addDays(sch.moved_from, 1), 0)),
    ...(missed ? { missed_move: missed } : {}),
  };
}

// "Send now" made up for `missed` (from missedOn): fields to save.
const planMissedDone = (sch, missed) => (missed === sch.missed_move ? { missed_move: null } : { last_run_on: missed });

// Fields for "Change next date" (date) or "Skip next" (null).
function planMove(sch, date, now = new Date()) {
  if (!sch.enabled) throw new BillingInputError('This date is off. Switch it on first.');
  const pending = moveIsPending(sch, now);
  if (pending && !sch.moved_to) throw new BillingInputError(`The reminder on ${shortDay(sch.moved_from)} is already skipped. Undo that first.`);
  const [next] = scheduleRuns(sch, now);
  if (next.at <= now) throw new BillingInputError('This reminder is going out now, so it cannot be changed.');
  const normal = dayInCycle(sch.day_of_month, next.cycle);
  const following = dayInCycle(sch.day_of_month, next.cycle + 1);
  if (date !== null) {
    if (istInstant(date, sch.send_hour) <= now) throw new BillingInputError('That time has already passed.', 'date');
    if (date >= following) throw new BillingInputError(`Pick a day before the next one, ${shortDay(following)}.`, 'date');
    if (sch.last_run_on && date <= sch.last_run_on) throw new BillingInputError('A reminder already went out that day. Pick a later day.', 'date');
  }
  const moved = date === normal ? { moved_from: null, moved_to: null } : { moved_from: normal, moved_to: date };
  return { ...(pending ? {} : retireMove(sch, now)), ...moved };
}

function planUndoMove(sch, now = new Date()) {
  if (!moveIsPending(sch, now)) throw new BillingInputError('There is no change to undo.');
  if (istInstant(sch.moved_from, sch.send_hour) <= now) {
    throw new BillingInputError(`The normal date, ${shortDay(sch.moved_from)}, has already passed. Pick another date instead.`);
  }
  return { moved_from: null, moved_to: null };
}

// Fields for editing day/time or the switch. A new day or time starts from now:
// it never sends for an hour that has already passed.
function planEdit(sch, { enabled = sch.enabled, day_of_month = sch.day_of_month, send_hour = sch.send_hour }, now = new Date()) {
  const fields = { enabled, day_of_month, send_hour };
  const old = retireMove(sch, now);
  // Same day of the month: a month that is over stays over. Another day is a new date.
  const since = later(old.created_at || now, sch.created_at);
  if (day_of_month !== sch.day_of_month) return { ...fields, ...old, moved_from: null, moved_to: null, created_at: now };
  if (send_hour !== sch.send_hour) return { ...fields, ...old, moved_from: null, moved_to: null, created_at: since };
  if (!enabled || sch.enabled) return fields;
  // Switched on again: a moved date that passed meanwhile is over, not late.
  const passed = sch.moved_to && istInstant(sch.moved_to, send_hour) <= now && lastCycle(sch) < cycleOf(sch.moved_from);
  return passed
    ? { ...fields, moved_from: null, moved_to: null, created_at: later(since, istInstant(addDays(sch.moved_from, 1), 0)) }
    : { ...fields, created_at: since };
}

module.exports = {
  BillingInputError, holdEnd, onHold, countdown, cannotWarn, decideUnpaid, isOnlineChecked, onlineOffAt, onlineWarningAt, followUps,
  joiningRuns, scheduleRuns, isScheduleDue, missedOn, moveIsPending, planMissedDone, planMove, planUndoMove, planEdit,
};
