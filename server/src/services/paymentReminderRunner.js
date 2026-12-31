// Hourly billing checks. What is due comes from the pure rules in
// billingRules.js and reminderAudience.js (the admin screens forecast with the
// same functions); this file claims, sends and records.
//
//  1. Monthly reminder on the dates an admin set, and optionally on the day of
//     the month each client joined. Never a consequence of being unpaid.
//  2. After an admin marks a client Unpaid: the steps in billing_settings,
//     then service off - only after a warning that did not fail and is a day
//     old, or "I told them".
//  3. Paid online: optionally one warning when the paid month has ended
//     (renewalCheck.js does the switch-off).
//
// Every message is claimed in the database before it is sent, so two checks
// running at once cannot send it twice. One client's failure never stops the others.
const clientsRepo = require('../repositories/clientsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const paymentNotificationService = require('./paymentNotificationService');
const schedulesRepo = require('../repositories/paymentReminderSchedulesRepo');
const partnerTrial = require('./partnerTrial');
const renewalCheck = require('./renewalCheck');
const featureGrants = require('./featureGrants');
const billingSettings = require('./billingSettings');
const reminderAudience = require('./reminderAudience');
const rules = require('./billingRules');
const { DAY_MS, istDate } = require('../utils/istDate');

const TICK_MS = 60 * 60 * 1000;

const logFailure = (what, c, err) => console.error(`paymentReminderRunner: ${what} failed for ${c.id} (${c.name}):`, err.message || err);
const audit = (action, target) => auditLogRepo.record({ actor_type: 'system', action, target });

const MESSAGES = {
  reminder: { kind: 'payment_reminder', name: 'wasi_payment_reminder' },
  warning: { kind: 'suspension_warning', name: 'wasi_suspension_warning' },
  service_off: { kind: 'service_suspended', name: 'wasi_service_suspended' },
};
const send = (c, message, trigger, { daysLeft, triggeredBy } = {}) => paymentNotificationService.sendAndLog(c, {
  ...MESSAGES[message], trigger, triggeredBy,
  bodyParams: { client_name: c.name, ...(message === 'warning' ? { days_remaining: String(daysLeft) } : {}) },
});

// ---- 1. Monthly reminder ----

// Returns 'sent', 'failed', or null when the client was already reminded (or
// automatically tried) today
// (or changed since the list was made).
async function remindClient(c, { trigger, triggeredBy, now = new Date() }) {
  const day = istDate(now);
  if (!await clientsRepo.claimReminder(c.id, day, { auto: trigger !== 'manual_bulk' })) return null;
  const result = await send(c, 'reminder', trigger, { triggeredBy });
  if (result.ok) return 'sent';
  await clientsRepo.releaseReminder(c.id, day);
  return 'failed';
}

// For a list from reminderAudience: "Send now" and the admin dates.
async function remindAll(clients, options) {
  const count = { sent: 0, failed: 0, skipped: 0 };
  for (const c of clients) {
    try {
      count[await remindClient(c, options) || 'skipped'] += 1;
    } catch (err) {
      count.failed += 1;
      logFailure('reminder', c, err);
    }
  }
  return count;
}

// Returns null if not due / another check has it, else { total, sent, failed, skipped }.
async function runScheduleIfDue(schedule, now = new Date()) {
  if (!rules.isScheduleDue(schedule, now)) return null;
  // Before the claim: if this fails, the next hourly check tries again.
  const { included, left_out: leftOut } = await reminderAudience.forRun(now);
  if (!await schedulesRepo.claimForDate(schedule.id, istDate(now))) return null;

  const { sent, failed, skipped } = await remindAll(included, { trigger: 'admin_schedule', now });
  const result = { total: included.length + leftOut.length, sent, failed, skipped: skipped + leftOut.length };
  const summary = `${sent} sent, ${failed} failed, ${result.skipped} left out`;
  await schedulesRepo.recordSummary(schedule.id, summary);
  await audit('payment_reminder_schedule_ran', `day ${schedule.day_of_month} @ ${schedule.send_hour}:00 - ${summary}`);
  return result;
}

async function runDueSchedules(now = new Date()) {
  for (const schedule of await schedulesRepo.listEnabled()) {
    try {
      await runScheduleIfDue(schedule, now);
    } catch (err) {
      console.error(`paymentReminderRunner: schedule ${schedule.id} failed:`, err.message);
    }
  }
}

function isJoiningDayDue(c, now = new Date()) {
  const [next] = rules.joiningRuns(c, now);
  return Boolean(next) && next.at <= now // tried once a day, also when it failed
    && !(c.last_auto_reminder_at && istDate(c.last_auto_reminder_at) === next.on);
}

// c: a row of clientsRepo.listBilling.
async function sendJoiningDayIfDue(c, settings, now = new Date()) {
  if (!settings.joining_day_reminder || !isJoiningDayDue(c, now) || reminderAudience.reason(c, settings, now)) return null;
  const result = await remindClient(c, { trigger: 'scheduled', now });
  if (result === 'sent') await audit('payment_reminder_sent', `${c.id}: ${c.name}`);
  return result;
}

async function sendJoiningDayReminders(now = new Date()) {
  const settings = await billingSettings.get();
  if (!settings.joining_day_reminder) return;
  // An admin date later today goes first and reaches these clients too: the
  // preview of that run stays true, and nobody gets two.
  if ((await schedulesRepo.listEnabled()).some((s) => rules.scheduleRuns(s, now)[0]?.on === istDate(now))) return;
  for (const c of await clientsRepo.listBilling()) {
    try {
      await sendJoiningDayIfDue(c, settings, now);
    } catch (err) {
      logFailure('joining-day reminder', c, err);
    }
  }
}

// ---- 2 and 3. Follow-ups ----

async function sendWarning(c, daysLeft) {
  const result = await send(c, 'warning', 'nonpayment_timeline', { daysLeft });
  if (!result.ok) logFailure('warning', c, result.error);
  await audit(result.ok ? 'payment_suspension_warning_sent' : 'payment_suspension_warning_failed', `${c.id}: ${c.name}`);
}

// Does what is due for one client now. Returns 'reminder' | 'warning' |
// 'service_off' | null. Reads the client again, so a Paid pressed a moment ago counts.
async function followUpClient(clientId, settings, now = new Date()) {
  const [c] = await clientsRepo.listBilling(clientId);
  if (!c) return null;
  const act = rules.decideUnpaid(c, settings, now);

  if (act?.kind === 'service_off') {
    if (!await clientsRepo.claimSuspension(c)) return null;
    await audit('auto_suspended_nonpayment', `${c.id}: ${c.name}`);
    const result = await send(c, 'service_off', 'nonpayment_timeline');
    if (!result.ok) logFailure('suspension notice', c, result.error);
    return act.kind;
  }
  if (act) {
    if (!await clientsRepo.claimFollowUp(c, { step: act.step, warning: act.kind === 'warning', now })) return null;
    if (act.kind === 'warning') {
      await sendWarning(c, act.daysLeft);
      return act.kind;
    }
    // One reminder a day: if the monthly one went out today, that was this step.
    const day = istDate(now);
    if (!await clientsRepo.claimReminder(c.id, day, { followUp: true, auto: true })) return null;
    if (!(await send(c, 'reminder', 'nonpayment_timeline')).ok) await clientsRepo.releaseReminder(c.id, day);
    return act.kind;
  }

  const onlineAt = rules.onlineWarningAt(c, settings, now);
  if (onlineAt !== null && onlineAt <= now.getTime() && !rules.onHold(c, now)) {
    if (!await clientsRepo.claimFollowUp(c, { step: c.payment_last_step_day, warning: true, now })) return null;
    await sendWarning(c, Math.max(1, Math.ceil((rules.onlineOffAt(c, settings) - now) / DAY_MS)));
    return 'warning';
  }
  return null;
}

async function runFollowUps(now = new Date()) {
  const settings = await billingSettings.get();
  for (const c of await clientsRepo.listBilling()) {
    try {
      if (c.payment_status === 'unpaid' || settings.online_warning) await followUpClient(c.id, settings, now);
    } catch (err) {
      logFailure('follow-up', c, err);
    }
  }
}

async function tick(now = new Date()) {
  const jobs = {
    trials: () => partnerTrial.expireTrials(),
    grants: () => featureGrants.endDue(),
    renewals: () => renewalCheck.suspendLapsed(now),
    'one channel paid on its own': () => renewalCheck.endLapsedAddons(now),
    schedules: () => runDueSchedules(now),
    'joining day': () => sendJoiningDayReminders(now),
    'follow-ups': () => runFollowUps(now),
  };
  for (const [name, job] of Object.entries(jobs)) {
    try {
      await job();
    } catch (err) {
      console.error(`paymentReminderRunner: ${name} failed:`, err.message);
    }
  }
}

let timer = null;
function start() {
  if (timer) return;
  timer = setInterval(() => tick(), TICK_MS);
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = {
  start, stop, tick, remindAll,
  runScheduleIfDue, runDueSchedules,
  isJoiningDayDue, sendJoiningDayIfDue, sendJoiningDayReminders,
  followUpClient, runFollowUps,
};
