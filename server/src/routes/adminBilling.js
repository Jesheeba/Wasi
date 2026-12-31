// Admin Billing (build-docs/features/admin-billing-spec.md). Mounted at
// /api/admin/billing by routes/admin.js, which checks the login and allows
// billing and full admins only. Every write goes to audit_log.
const { Router } = require('express');
const { z, ZodError } = require('zod');
const { pool } = require('../db/pool');
const clientsRepo = require('../repositories/clientsRepo');
const schedulesRepo = require('../repositories/paymentReminderSchedulesRepo');
const offlinePaymentsRepo = require('../repositories/offlinePaymentsRepo');
const plansRepo = require('../repositories/plansRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const billingOverview = require('../services/billingOverview');
const billingSettings = require('../services/billingSettings');
const reminderAudience = require('../services/reminderAudience');
const renewalCheck = require('../services/renewalCheck');
const rules = require('../services/billingRules');
const { asyncHandler } = require('../utils/asyncHandler');
const { inTransaction } = require('../utils/transaction');
const { istDate, istInstant, addDays, shortDay, isDate } = require('../utils/istDate');

const { BillingInputError } = rules;
const router = Router();
const MAX_HOLD_DAYS = 60;

const audit = (req, action, target) => auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action, target });
const notFound = (res, what) => res.status(404).json({ error: `${what} not found` });
const uuid = z.string().uuid();
const date = (message) => z.string({ message }).refine(isDate, message);

router.use(require('./adminCoupons'));

// ---- This month ----
router.get('/month', asyncHandler(async (req, res) => {
  res.json(await billingOverview.month());
}));

// change(db, client, req) checks and writes under the client's row lock, so a
// payment or the hourly check at the same moment is either seen or waits. It
// returns { action, target?, body } for the audit log and the answer.
const changeClient = (change) => asyncHandler(async (req, res) => {
  const done = uuid.safeParse(req.params.id).success && await inTransaction(async (db) => {
    const client = await clientsRepo.lockById(db, req.params.id);
    return client && { client, ...await change(db, client, req) };
  });
  if (!done) return notFound(res, 'Client');
  await audit(req, done.action, `${done.client.id}: ${done.target || done.client.name}`);
  return res.json({ ok: true, ...done.body });
});

// What an undone Paid means for this client now, for the admin to read, or null.
async function undoNote(client, result, newer) {
  if (result === 'gone') return newer;
  if (result === 'later') return 'A payment marked after this one still counts, so this client stays paid.';
  const now = new Date();
  const [[c], settings] = await Promise.all([clientsRepo.listBilling(client.id), billingSettings.get()]);
  if (!c) return null;
  const off = rules.followUps(c, settings, now).find((e) => e.kind === 'service_off');
  const unpaid = c.payment_status === 'unpaid' && c.payment_marked_unpaid_at;
  return [
    unpaid && `This client is unpaid again, counted from ${shortDay(istDate(c.payment_marked_unpaid_at))}.`,
    off && (off.at <= now ? 'Service is switched off at the next hourly check.' : `Service is switched off on ${shortDay(istDate(off.at))} if nobody pays.`),
  ].filter(Boolean).join(' ') || null;
}

// Extra time until a day (included), or null to end it now. The Unpaid
// countdown is kept; an account that non-payment switched off comes back on.
router.post('/clients/:id/hold', changeClient(async (db, client, req) => {
  const today = istDate();
  const { until } = z.object({ until: date('Pick a date.').nullable() }).parse(req.body);
  const active = client.payment_hold_until && client.payment_hold_until >= today;
  if (until === null) {
    if (!active) throw new BillingInputError('This client has no extra time to end.');
    // Kept as "ended yesterday" for an unpaid client: a warning from before the
    // extra time does not count, so the client is warned again before switch-off.
    await clientsRepo.update(db, client.id, { payment_hold_until: client.payment_status === 'unpaid' ? addDays(today, -1) : null });
    return { action: 'payment_hold_ended', body: { hold_until: null } };
  }
  if (until <= today) throw new BillingInputError('Pick a date after today.', 'until');
  if (until > addDays(today, MAX_HOLD_DAYS)) throw new BillingInputError(`Pick a date within ${MAX_HOLD_DAYS} days.`, 'until');
  const backOn = client.status === 'suspended' && client.auto_suspended_for_nonpayment;
  await clientsRepo.update(db, client.id, {
    payment_hold_until: until, paid_undo: null, ...(backOn ? { status: 'active', auto_suspended_for_nonpayment: false } : {}),
  });
  return { action: 'payment_hold_given', target: `until ${until}${backOn ? ', service back on' : ''}`, body: { hold_until: until, service_back_on: backOn } };
}));

// Monthly and joining-day reminders only; the Unpaid follow-up is not affected.
router.post('/clients/:id/reminders', changeClient(async (db, client, req) => {
  const { enabled } = z.object({ enabled: z.boolean({ message: 'Choose on or off.' }) }).parse(req.body);
  await clientsRepo.update(db, client.id, { billing_reminders: enabled });
  return { action: enabled ? 'billing_reminders_started' : 'billing_reminders_stopped', body: { billing_reminders: enabled } };
}));

// "I told them": stands in for a warning message that could not be sent.
router.post('/clients/:id/told', changeClient(async (db, client) => {
  if (client.payment_status !== 'unpaid') throw new BillingInputError('This client is not marked unpaid.');
  if (rules.onHold(client, new Date())) throw new BillingInputError(`This client has extra time until ${shortDay(client.payment_hold_until)}. Tell them after that.`);
  await clientsRepo.update(db, client.id, { payment_told_at: new Date() });
  return { action: 'payment_client_told' };
}));

// Back to before Paid was pressed: the Unpaid countdown and the online renewal
// check it had stopped, else "Not checked yet". note: what that means, or null.
router.post('/clients/:id/undo-paid', asyncHandler(async (req, res) => {
  const done = uuid.safeParse(req.params.id).success && await inTransaction(async (db) => {
    const client = await clientsRepo.lockById(db, req.params.id);
    if (!client || !client.paid_confirmed_on) return client && { client };
    const result = await renewalCheck.undoPaid(db, client);
    if (result !== 'later') await clientsRepo.update(db, client.id, { paid_confirmed_on: null });
    return { client, result };
  });
  if (!done) return notFound(res, 'Client');
  const { client, result } = done;
  if (!result) return res.json({ ok: true, restored: false, note: 'This client is not marked paid.' });
  await audit(req, 'client_paid_undone', `${client.id}: ${client.name}`);
  return res.json({
    ok: true, restored: result === 'restored',
    note: await undoNote(client, result, 'Only the paid mark was removed. The rest did not come from the Paid button, or something newer was saved, so it was left as it is.'),
  });
}));

// ---- Payments made outside Wasi ----
const rupees = (min, message) => z.number({ message }).int(message).min(min, message).max(10_000_000, message);
const text = (max) => z.string().trim().max(max, `Keep this under ${max} letters.`).nullish().transform((v) => v || null);
const offlineSchema = z.object({
  client_id: z.string({ message: 'Choose a client.' }).uuid('Choose a client.'),
  plan: text(100),
  amount_inr: rupees(1, 'Enter an amount above 0, in whole rupees.'),
  gst_inr: rupees(0, 'Enter the GST in whole rupees, or 0.').default(0),
  paid_on: date('Pick the day it was paid.'),
  method: z.enum(['upi', 'bank', 'cash', 'card', 'other'], { message: 'Choose how it was paid.' }),
  reference: text(100),
  covers_until: date('Pick the last day this pays for.'),
  note: text(500),
});

router.get('/offline-payments', asyncHandler(async (req, res) => {
  res.json(await offlinePaymentsRepo.list(uuid.optional().parse(req.query.clientId) || null));
}));

router.post('/offline-payments', asyncHandler(async (req, res) => {
  const p = offlineSchema.parse(req.body);
  const today = istDate();
  if (p.gst_inr > p.amount_inr) throw new BillingInputError('GST cannot be more than the amount.', 'gst_inr');
  if (p.paid_on > today) throw new BillingInputError('The payment day cannot be after today.', 'paid_on');
  if (p.covers_until < p.paid_on) throw new BillingInputError('This must be on or after the day it was paid.', 'covers_until');
  if (p.covers_until > addDays(today, 3 * 366)) throw new BillingInputError('Pick a date within 3 years.', 'covers_until');
  if (p.plan && !await plansRepo.findById(p.plan)) throw new BillingInputError('Choose a plan from the list.', 'plan');
  const payment = await inTransaction(async (db) => {
    const client = await clientsRepo.lockById(db, p.client_id);
    if (!client) throw new BillingInputError('Choose a client.', 'client_id');
    const row = await offlinePaymentsRepo.create(db, { ...p, client_name: client.name, recorded_by: req.adminId });
    // Writing down an old payment that has already run out changes nothing today.
    if (p.covers_until >= today) await renewalCheck.markPaidOffline(db, client, row.id);
    return row;
  });
  await audit(req, 'offline_payment_recorded', `${p.client_id}: Rs ${p.amount_inr}, ${p.method}, covers until ${p.covers_until}`);
  res.status(201).json(payment);
}));

router.post('/offline-payments/:id/void', asyncHandler(async (req, res) => {
  if (!uuid.safeParse(req.params.id).success) return notFound(res, 'Payment');
  const why = 'Say why this payment is cancelled.';
  const { reason } = z.object({ reason: z.string({ message: why }).trim().min(1, why).max(500, 'Keep this under 500 letters.') }).parse(req.body);
  const { payment, client, result } = await inTransaction(async (db) => {
    // The client is locked before the payment, like everywhere else.
    const { rows: [found] } = await db.query('select client_id from offline_payments where id = $1', [req.params.id]);
    const locked = found?.client_id && await clientsRepo.lockById(db, found.client_id);
    const row = await offlinePaymentsRepo.voidPayment(db, req.params.id, reason);
    if (!row || !locked) return { payment: row };
    const savedOn = istDate(row.created_at);
    if (row.covers_until < savedOn) return { payment: row }; // it never marked the client paid
    // If saving it was what marked the client Paid, that goes too.
    const undone = await renewalCheck.undoPaid(db, locked, row.id);
    if (undone === 'gone' && locked.paid_confirmed_on === savedOn) await clientsRepo.update(db, locked.id, { paid_confirmed_on: null });
    return { payment: row, client: locked, result: undone };
  });
  if (!payment) return res.status(404).json({ error: 'Payment not found, or already cancelled' });
  await audit(req, 'offline_payment_voided', `${payment.client_id || payment.client_name}: Rs ${payment.amount_inr}, ${reason}`);
  return res.json({
    ...payment, restored: result === 'restored',
    note: client ? await undoNote(client, result, 'The payment is cancelled. Something newer was saved for this client, so nothing else was put back.') : null,
  });
}));

// ---- Monthly dates ----
function scheduleWire({ missed_move: missedMove, ...s }, now = new Date()) {
  const pending = rules.moveIsPending(s, now);
  return {
    ...s,
    next_run_at: rules.scheduleRuns(s, now)[0]?.at || null,
    moved_from: pending ? s.moved_from : null, // a finished move is history
    moved_to: pending ? s.moved_to : null,
    missed_on: rules.missedOn({ ...s, missed_move: missedMove }, now),
  };
}
const WHOLE_DAY = 'Enter a day from 1 to 31.';
const WHOLE_HOUR = 'Choose an hour.';
const day = z.number({ message: WHOLE_DAY }).int(WHOLE_DAY).min(1, WHOLE_DAY).max(31, WHOLE_DAY);
const hour = z.number({ message: WHOLE_HOUR }).int(WHOLE_HOUR).min(0, WHOLE_HOUR).max(23, WHOLE_HOUR);
const label = (s) => `day ${s.day_of_month} @ ${s.send_hour}:00 IST`;

async function refuseSameDay(dayOfMonth, exceptId) {
  if ((await schedulesRepo.list()).some((s) => s.day_of_month === dayOfMonth && s.id !== exceptId)) {
    throw new BillingInputError(`There is already a reminder on day ${dayOfMonth}.`, 'day_of_month');
  }
}

const withSchedule = (handler) => asyncHandler(async (req, res) => {
  const schedule = uuid.safeParse(req.params.id).success ? await schedulesRepo.findById(req.params.id) : null;
  if (!schedule) return notFound(res, 'Reminder date');
  return handler(req, res, schedule);
});
async function saveSchedule(req, res, schedule, fields, action, detail = '') {
  const saved = await schedulesRepo.update(schedule, fields);
  if (!saved) throw new BillingInputError('This date just ran or was changed. Reload and try again.');
  await audit(req, action, `${label(saved)}${detail}`);
  res.json(scheduleWire(saved));
}

router.get('/schedules', asyncHandler(async (req, res) => {
  const now = new Date();
  res.json((await schedulesRepo.list()).map((s) => scheduleWire(s, now)));
}));

router.post('/schedules', asyncHandler(async (req, res) => {
  const body = z.object({ day_of_month: day, send_hour: hour.default(10) }).parse(req.body);
  await refuseSameDay(body.day_of_month);
  const schedule = await schedulesRepo.create({ ...body, created_by: req.adminId });
  await audit(req, 'payment_reminder_schedule_created', label(schedule));
  res.status(201).json(scheduleWire(schedule));
}));

router.patch('/schedules/:id', withSchedule(async (req, res, schedule) => {
  const change = z.object({ enabled: z.boolean({ message: 'Choose on or off.' }).optional(), day_of_month: day.optional(), send_hour: hour.optional() }).parse(req.body);
  if (change.day_of_month) await refuseSameDay(change.day_of_month, schedule.id);
  await saveSchedule(req, res, schedule, rules.planEdit(schedule, change), 'payment_reminder_schedule_changed',
    `, ${(change.enabled ?? schedule.enabled) ? 'on' : 'off'} (was ${label(schedule)}, ${schedule.enabled ? 'on' : 'off'})`);
}));

router.delete('/schedules/:id', withSchedule(async (req, res, schedule) => {
  await schedulesRepo.remove(schedule.id);
  await audit(req, 'payment_reminder_schedule_deleted', label(schedule));
  res.json({ ok: true });
}));

// This time only: another date, or null to skip it.
router.post('/schedules/:id/move', withSchedule(async (req, res, schedule) => {
  const { date: to } = z.object({ date: date('Pick a date.').nullable() }).parse(req.body);
  const fields = rules.planMove(schedule, to);
  await saveSchedule(req, res, schedule, fields, to ? 'payment_reminder_schedule_moved' : 'payment_reminder_schedule_skipped',
    `: ${fields.moved_from || to}${to ? ` -> ${to}` : ' skipped'}`);
}));

router.delete('/schedules/:id/move', withSchedule(async (req, res, schedule) => {
  await saveSchedule(req, res, schedule, rules.planUndoMove(schedule), 'payment_reminder_schedule_move_undone', `: ${schedule.moved_from}`);
}));

// Who gets the reminder on a day (default: now), worked out for the hour it goes out.
router.get('/audience', asyncHandler(async (req, res) => {
  const now = new Date();
  const on = req.query.at === undefined ? istDate(now) : date('Pick a date.').parse(req.query.at);
  if (on < istDate(now)) throw new BillingInputError('Pick today or a later day.', 'at');
  const run = (await schedulesRepo.listEnabled()).flatMap((s) => rules.scheduleRuns(s, now, 2)).find((r) => r.on === on);
  const at = req.query.at === undefined ? now : new Date(Math.max(now, run?.at || istInstant(on, 10)));
  const { included, left_out: leftOut } = await reminderAudience.forRun(at);
  res.json({ included: included.map(({ id, name, phone }) => ({ id, name, phone })), left_out: leftOut });
}));

// ---- Follow-up rules ----
router.get('/settings', asyncHandler(async (req, res) => {
  res.json(await billingSettings.get());
}));

// ?check=1 saves nothing: it lists the clients whose dates would change.
router.put('/settings', asyncHandler(async (req, res) => {
  const next = billingSettings.validate(req.body);
  const current = await billingSettings.get();
  if (req.query.check === '1') {
    return res.json({ changes: billingSettings.changes(await clientsRepo.listBilling(), current, next) });
  }
  const saved = await billingSettings.save(next);
  const changed = Object.keys(saved).filter((k) => JSON.stringify(saved[k]) !== JSON.stringify(current[k]));
  if (changed.length) {
    await audit(req, 'billing_settings_changed', changed.map((k) => `${k} ${JSON.stringify(current[k])} -> ${JSON.stringify(saved[k])}`).join('; '));
  }
  return res.json(saved);
}));

// 400 { error, field? } in plain words.
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  if (err instanceof BillingInputError) return res.status(400).json({ error: err.message, field: err.field });
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues[0].message, field: err.issues[0].path[0] });
  return next(err);
});

module.exports = router;
