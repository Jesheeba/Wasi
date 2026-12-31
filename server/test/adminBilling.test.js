// Admin Billing: this month, extra time, offline payments, monthly dates, who
// gets a reminder, follow-up rules (build-docs/features/admin-billing-spec.md,
// payment-followup-settings.md). Real app and local database; WhatsApp stubbed.
// The runner's own steps are in paymentReminder.test.js, date rules in
// paymentReminderSchedules.test.js.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { start, DAY } = require('./helpers/billingHarness');

const runner = require('../src/services/paymentReminderRunner');
const billingSettings = require('../src/services/billingSettings');
const billingOverview = require('../src/services/billingOverview');
const reminderAudience = require('../src/services/reminderAudience');
const renewalCheck = require('../src/services/renewalCheck');
const { istDate, addDays, istInstant } = require('../src/utils/istDate');

const DEFAULTS = {
  joining_day_reminder: true, skip_new_days: 0, skip_paid_ahead: false, steps: [{ days: 3, kind: 'warning' }],
  suspend_enabled: true, suspend_after_days: 5, online_grace_days: 3, online_warning: false,
};
const today = () => istDate();
const ago = (days) => new Date(Date.now() - days * DAY);
let h;
before(async () => { h = await start('__test_suite__adminbill_'); });
after(async () => { await h.pool.query('delete from payment_reminder_schedules'); await h.stop(); });
beforeEach(async () => {
  h.sent.length = 0; h.failFor.clear(); h.beforeSend = null;
  await h.pool.query('delete from payment_reminder_schedules');
  await h.resetSettings();
});

const lastAudit = async (action) => (await h.pool.query('select target, actor_type from audit_log where action = $1 order by created_at desc limit 1', [action])).rows[0];
async function rowOf(id, now) {
  const body = now ? await billingOverview.month(now) : (await h.billing('GET', '/month')).body;
  return JSON.parse(JSON.stringify(body.rows.find((r) => r.id === id)));
}
const addSchedule = async (o) => (await h.pool.query(
  "insert into payment_reminder_schedules (day_of_month, send_hour, created_at, last_run_on) values ($1, $2, '2026-01-01', $3) returning id", [o.day, o.hour ?? 10, o.last ?? null])).rows[0].id;

// ---- Access ----
test('AC7 billing and full admins only: support gets 403 on every route, no login 401', async () => {
  const x = '00000000-0000-4000-8000-000000000000';
  for (const [m, p] of [['GET', '/month'], ['POST', `/clients/${x}/hold`], ['POST', `/clients/${x}/told`], ['GET', '/offline-payments'], ['POST', '/offline-payments'],
    ['GET', '/schedules'], ['POST', '/schedules'], ['POST', `/schedules/${x}/move`], ['GET', '/audience'], ['GET', '/settings'], ['PUT', '/settings'], ['GET', '/coupons'], ['GET', '/plans']]) {
    assert.equal((await h.billing(m, p, m === 'GET' ? undefined : {}, 'support')).status, 403, `${m} ${p}`);
  }
  assert.equal((await h.billing('GET', '/month', undefined, 'billing')).status, 200);
  assert.equal((await fetch(`${h.base}/api/admin/billing/month`)).status, 401);
});

test('unknown ids are 404, wrong input 400 with the field', async () => {
  const x = '00000000-0000-4000-8000-000000000000';
  for (const p of [`/clients/${x}/hold`, '/clients/nope/hold', `/schedules/${x}/move`, `/offline-payments/${x}/void`]) {
    assert.equal((await h.billing('POST', p, { until: null, date: null, reason: 'x' })).status, 404, p);
  }
  const bad = await h.billing('POST', '/schedules', { day_of_month: 32 });
  assert.deepEqual([bad.status, bad.body], [400, { error: 'Enter a day from 1 to 31.', field: 'day_of_month' }]);
});

// ---- This month ----
test('month: each state, and what happens next', async () => {
  const check = await h.client({ activated_at: ago(400) });
  const paid = await h.client();
  await h.call('POST', `/api/clients/${paid}/payment-status`, { paid: true });
  const online = await h.client(); await h.subscription(online, new Date(Date.now() + 10 * DAY));
  const unpaid = await h.client();
  await h.call('POST', `/api/clients/${unpaid}/payment-status`, { paid: false });
  const hold = await h.client({ payment_hold_until: addDays(today(), 3) });
  const off = await h.client({ status: 'suspended', auto_suspended_for_nonpayment: true });
  const byAdmin = await h.client({ status: 'suspended' });
  const trial = await h.client({ status: 'trial', trial_ends_at: new Date(Date.now() + DAY) });
  const cannot = await h.client({ payment_status: 'unpaid', payment_marked_unpaid_at: ago(4) });
  await h.warning(cannot, ago(0.5), 'failed');

  const { body } = await h.billing('GET', '/month');
  const by = Object.fromEntries(body.rows.map((r) => [r.id, r]));
  const states = { [check]: 'check', [paid]: 'paid', [online]: 'paid', [unpaid]: 'unpaid', [hold]: 'hold', [off]: 'off', [trial]: 'trial', [cannot]: 'cannot_warn' };
  for (const [id, state] of Object.entries(states)) assert.equal(by[id].state, state);
  assert.equal(by[byAdmin], undefined, 'switched off by an admin: not a billing matter');
  assert.equal(body.counts.all, body.rows.length);
  for (const s of ['check', 'paid', 'unpaid', 'hold', 'off', 'cannot_warn']) assert.equal(body.counts[s], body.rows.filter((r) => r.state === s).length, s);

  assert.equal(by[paid].paid_confirmed_on, today());
  assert.deepEqual([by[online].source, by[online].paid_until], ['online', istDate(Date.now() + 10 * DAY)]);
  assert.equal(by[unpaid].unpaid_since, today());
  assert.deepEqual([by[unpaid].next_action.kind, by[unpaid].next_action.on], ['warning', istDate(Date.now() + 3 * DAY)]);
  assert.equal(by[hold].hold_until, addDays(today(), 3));
  assert.equal(by[check].next_action.kind, 'reminder', 'the joining day');
  assert.equal(by[off].next_action, null);
  assert.equal(by[cannot].last_message.status, 'failed');
});

test('paid last month is "not checked yet" again, and nothing starts', async () => {
  const id = await h.client({ paid_confirmed_on: '2027-01-31' });
  assert.equal((await rowOf(id, new Date('2027-01-31T18:00:00Z'))).state, 'paid');
  const feb = new Date('2027-01-31T19:00:00Z'); // 1 Feb in India
  assert.equal((await rowOf(id, feb)).state, 'check');
  assert.equal(await runner.followUpClient(id, await billingSettings.get(), feb), null);
});

test('a partial refund is shown, a missed date is listed, off_since comes from the log', async () => {
  const id = await h.client();
  await h.subscription(id, new Date(Date.now() + 10 * DAY));
  await h.pool.query("insert into invoices (client_id, plan, amount_inr, status, refunded_inr) values ($1, 'Starter', 1000, 'paid', 400)", [id]);
  assert.equal((await rowOf(id)).refund_note, 'Rs 400 of Rs 1000 refunded');

  const s = await addSchedule({ day: 1, last: '2027-01-01' });
  assert.deepEqual((await billingOverview.month(istInstant('2027-02-03', 9))).missed, [{ schedule_id: s, on: '2027-02-01' }]);
  assert.deepEqual((await billingOverview.month(istInstant('2027-01-03', 9))).missed, []);

  const lapsed = await h.client();
  await h.subscription(lapsed, ago(10));
  await renewalCheck.suspendLapsed();
  const row = await rowOf(lapsed);
  assert.deepEqual([row.state, row.off_since, row.cover_ended], ['off', today(), true]);
});

// ---- Extra time, reminders off, told, undo ----
test('extra time: checked, audited, kept in the countdown, and it stops messages', async () => {
  const id = await h.client({ payment_status: 'unpaid', payment_marked_unpaid_at: ago(6) });
  const hold = (until) => h.billing('POST', `/clients/${id}/hold`, { until });
  for (const bad of [today(), addDays(today(), 61), '2026-02-31', 'soon']) {
    const r = await hold(bad);
    assert.deepEqual([r.status, r.body.field], [400, 'until'], bad);
  }
  assert.equal((await hold(addDays(today(), 60))).status, 200);
  assert.equal((await hold(addDays(today(), 2))).body.hold_until, addDays(today(), 2));
  assert.match((await lastAudit('payment_hold_given')).target, new RegExp(`^${id}: until`));
  assert.equal((await h.row(id)).payment_status, 'unpaid');
  const s = await billingSettings.get();
  assert.equal(await runner.followUpClient(id, s), null);
  assert.equal((await rowOf(id)).next_action.on, addDays(today(), 3), 'the day after the last day');
  assert.equal((await h.billing('POST', `/clients/${id}/told`)).status, 400, 'nothing to tell during extra time');

  assert.deepEqual((await hold(null)).body, { ok: true, hold_until: null });
  assert.equal((await rowOf(id)).hold_until, null);
  assert.equal(await runner.followUpClient(id, s), 'warning', 'warned again before switch-off');
  assert.equal((await hold(null)).status, 400);
});

test('extra time brings back an account that non-payment switched off, not one an admin switched off', async () => {
  const until = addDays(today(), 5);
  const auto = await h.client({ status: 'suspended', auto_suspended_for_nonpayment: true, payment_status: 'unpaid', payment_marked_unpaid_at: ago(6) });
  await h.warning(auto, ago(2));
  assert.equal((await h.billing('POST', `/clients/${auto}/hold`, { until })).body.service_back_on, true);
  const row = await h.row(auto);
  assert.deepEqual([row.status, row.auto_suspended_for_nonpayment, row.payment_status], ['active', false, 'unpaid']);
  const s = await billingSettings.get();
  const over = istInstant(addDays(until, 1), 1);
  assert.equal(await runner.followUpClient(auto, s, over), 'warning', 'the old warning does not count');

  const manual = await h.client({ status: 'suspended' });
  await h.billing('POST', `/clients/${manual}/hold`, { until });
  assert.equal((await h.row(manual)).status, 'suspended');
});

test('no reminders stops monthly reminders only', async () => {
  const id = await h.client({ payment_status: 'unpaid', payment_marked_unpaid_at: ago(3.5) });
  assert.equal((await h.billing('POST', `/clients/${id}/reminders`, { enabled: 'no' })).status, 400);
  await h.billing('POST', `/clients/${id}/reminders`, { enabled: false });
  assert.ok(await lastAudit('billing_reminders_stopped'));
  const { left_out: out } = await reminderAudience.forRun();
  assert.equal(out.find((c) => c.id === id).reason, 'Reminders are stopped for this client');
  assert.equal(await runner.followUpClient(id, await billingSettings.get()), 'warning');
});

test('told: only for unpaid; then switch-off follows on its day', async () => {
  const id = await h.client();
  assert.equal((await h.billing('POST', `/clients/${id}/told`)).status, 400);
  await h.clientsRepo.update(h.pool, id, { payment_status: 'unpaid', payment_marked_unpaid_at: ago(6) });
  await h.warning(id, ago(1), 'failed');
  assert.equal((await rowOf(id)).state, 'cannot_warn');
  assert.equal((await h.billing('POST', `/clients/${id}/told`)).status, 200);
  assert.equal((await rowOf(id)).next_action.kind, 'service_off');
  assert.equal(await runner.followUpClient(id, await billingSettings.get()), 'service_off');
});

test('undo Paid: back to not checked, nothing starts', async () => {
  const id = await h.client();
  await h.call('POST', `/api/clients/${id}/payment-status`, { paid: true });
  await h.billing('POST', `/clients/${id}/undo-paid`);
  const row = await h.row(id);
  assert.deepEqual([row.paid_confirmed_on, row.payment_status, row.payment_marked_unpaid_at], [null, 'paid', null]);
  assert.equal((await rowOf(id)).state, 'check');
});

// ---- Offline payments ----
const payment = (id, o = {}) => ({ client_id: id, plan: 'Starter', amount_inr: 1499, gst_inr: 229, paid_on: today(), method: 'upi', reference: 'UPI 1', covers_until: addDays(today(), 30), note: '', ...o });

test('offline payment: saved, marks Paid, ends extra time, brings service back, listed', async () => {
  const id = await h.client({ status: 'suspended', auto_suspended_for_nonpayment: true, payment_status: 'unpaid', payment_marked_unpaid_at: ago(9), payment_hold_until: addDays(today(), 3) });
  await h.subscription(id, ago(20));
  const { status, body } = await h.billing('POST', '/offline-payments', payment(id));
  assert.equal(status, 201);
  assert.deepEqual([body.amount_inr, body.paid_on, body.covers_until, body.note], [1499, today(), addDays(today(), 30), null]);
  const row = await h.row(id);
  assert.deepEqual([row.status, row.payment_status, row.payment_marked_unpaid_at, row.payment_hold_until, row.paid_confirmed_on], ['active', 'paid', null, null, today()]);
  await renewalCheck.suspendLapsed();
  assert.equal((await h.row(id)).status, 'active', 'the old online month no longer switches it off');
  const m = await rowOf(id);
  assert.deepEqual([m.state, m.source, m.paid_until], ['paid', 'offline', addDays(today(), 30)]);
  const list = (await h.billing('GET', `/offline-payments?clientId=${id}`)).body;
  assert.deepEqual(list.map((p) => p.id), [body.id]);
  assert.match((await lastAudit('offline_payment_recorded')).target, /Rs 1499, upi/);
});

test('offline payment does not lift an admin\'s own suspension', async () => {
  const id = await h.client({ status: 'suspended' });
  await h.billing('POST', '/offline-payments', payment(id));
  assert.equal((await h.row(id)).status, 'suspended');
});

test('offline payment: refused input names the field and saves nothing', async () => {
  const id = await h.client();
  for (const [o, field] of [
    [{ client_id: 'x' }, 'client_id'], [{ client_id: '00000000-0000-4000-8000-000000000000' }, 'client_id'], [{ amount_inr: 0 }, 'amount_inr'], [{ amount_inr: 10.5 }, 'amount_inr'],
    [{ gst_inr: 1500 }, 'gst_inr'], [{ paid_on: addDays(today(), 1) }, 'paid_on'], [{ covers_until: addDays(today(), -1) }, 'covers_until'],
    [{ covers_until: '2099-01-01' }, 'covers_until'], [{ method: 'gold' }, 'method'], [{ plan: 'Nope' }, 'plan'], [{ note: 'x'.repeat(501) }, 'note']]) {
    const r = await h.billing('POST', '/offline-payments', payment(id, o));
    assert.deepEqual([r.status, r.body.field], [400, field], JSON.stringify(o).slice(0, 80));
  }
  assert.deepEqual((await h.billing('GET', `/offline-payments?clientId=${id}`)).body, []);
});

test('an online payment after an offline one starts the day after its cover; a cancelled one does not count', async () => {
  const id = await h.client();
  const until = addDays(today(), 12);
  const p = (await h.billing('POST', '/offline-payments', payment(id, { covers_until: until }))).body;
  assert.equal((await renewalCheck.nextPeriodStart(id)).getTime(), istInstant(addDays(until, 1), 0).getTime());
  assert.equal((await h.billing('POST', `/offline-payments/${p.id}/void`, { reason: ' ' })).status, 400);
  assert.equal((await h.billing('POST', `/offline-payments/${p.id}/void`, { reason: 'Typed twice' })).body.void_reason, 'Typed twice');
  assert.ok(Math.abs(await renewalCheck.nextPeriodStart(id) - Date.now()) < 60_000);
  assert.equal((await rowOf(id)).state, 'check', 'and it is no longer marked paid');
  assert.equal((await h.billing('POST', `/offline-payments/${p.id}/void`, { reason: 'again' })).status, 404);
  assert.equal((await h.billing('GET', `/offline-payments?clientId=${id}`)).body.length, 1, 'kept in the list');
});

test('writing down an old payment that has run out does not mark the client paid; a cover that ended is shown', async () => {
  const id = await h.client({ payment_status: 'unpaid', payment_marked_unpaid_at: ago(1) });
  await h.billing('POST', '/offline-payments', payment(id, { paid_on: addDays(today(), -60), covers_until: addDays(today(), -30) }));
  assert.equal((await h.row(id)).payment_status, 'unpaid');
  const m = await rowOf(id);
  assert.deepEqual([m.state, m.cover_ended], ['unpaid', true]);
});

// ---- Monthly dates ----
test('dates: add, move, undo, skip, edit, switch, remove - each audited', async () => {
  const day = Number(addDays(today(), 10).slice(8)); // about ten days away
  const made = await h.billing('POST', '/schedules', { day_of_month: day, send_hour: 11 });
  assert.equal(made.status, 201);
  const id = made.body.id;
  const next = istDate(made.body.next_run_at);
  assert.equal(new Date(made.body.next_run_at).getTime(), istInstant(next, 11).getTime());
  assert.equal((await h.billing('POST', '/schedules', { day_of_month: day })).status, 400, 'one reminder a day');

  const to = addDays(next, 1);
  const moved = (await h.billing('POST', `/schedules/${id}/move`, { date: to })).body;
  assert.deepEqual([moved.moved_from, moved.moved_to, istDate(moved.next_run_at)], [next, to, to]);
  assert.match((await lastAudit('payment_reminder_schedule_moved')).target, new RegExp(`${next} -> ${to}`));
  const past = await h.billing('POST', `/schedules/${id}/move`, { date: addDays(today(), -1) });
  assert.deepEqual([past.status, past.body.field], [400, 'date']);
  assert.equal((await h.billing('DELETE', `/schedules/${id}/move`)).body.moved_from, null);
  assert.equal((await h.billing('DELETE', `/schedules/${id}/move`)).status, 400);

  const skipped = (await h.billing('POST', `/schedules/${id}/move`, { date: null })).body;
  assert.deepEqual([skipped.moved_from, skipped.moved_to], [next, null]);
  assert.ok(istDate(skipped.next_run_at) > next);
  const edited = (await h.billing('PATCH', `/schedules/${id}`, { send_hour: 12 })).body;
  assert.deepEqual([edited.send_hour, edited.moved_from, istDate(edited.next_run_at)], [12, null, next], 'editing clears the skip');
  assert.equal((await h.billing('PATCH', `/schedules/${id}`, { enabled: false })).body.next_run_at, null);
  assert.equal((await h.billing('GET', '/schedules')).body.length, 1);
  assert.equal((await h.billing('DELETE', `/schedules/${id}`)).status, 200);
  assert.ok(await lastAudit('payment_reminder_schedule_deleted'));
  assert.deepEqual((await h.billing('GET', '/schedules')).body, []);
});

test('AC1 end to end: 1 Jan moved to 2 Jan sends once, on 2 Jan, then 1 Feb; two checks at once send once', async () => {
  const id = await h.client();
  await h.setSettings({ joining_day_reminder: false });
  const s = await addSchedule({ day: 1, last: '2026-12-01' });
  await h.pool.query("update payment_reminder_schedules set moved_from = '2027-01-01', moved_to = '2027-01-02' where id = $1", [s]);
  const tick = (day) => runner.runDueSchedules(istInstant(day, 10));
  await tick('2027-01-01');
  assert.deepEqual(h.sentTo(id), []);
  await Promise.all([tick('2027-01-02'), tick('2027-01-02')]);
  assert.equal(h.sentTo(id).length, 1);
  await runner.runDueSchedules(istInstant('2027-01-02', 15));
  await tick('2027-01-31');
  assert.equal(h.sentTo(id).length, 1);
  await tick('2027-02-01');
  assert.equal(h.sentTo(id).length, 2);
});

test('missed run: Send now marks it done', async () => {
  const yesterday = addDays(today(), -1);
  const s = await addSchedule({ day: Number(yesterday.slice(8)) });
  // Only meaningful when the day exists as typed in that month, which yesterday's does.
  assert.equal((await h.billing('GET', '/schedules')).body[0].missed_on, yesterday);
  const send = (body) => h.call('POST', '/api/admin/payment-notifications/send-reminders', body);
  assert.equal((await send({ schedule_id: s })).status, 400, 'needs confirm');
  assert.equal((await send({ confirm: true, schedule_id: s })).status, 200);
  const [row] = (await h.billing('GET', '/schedules')).body;
  assert.deepEqual([row.missed_on, row.last_run_on], [null, yesterday]);
  assert.match(row.last_run_summary, /sent/);
});

// ---- Who gets it ----
test('AC2 / AC3 the preview, the run and Send now reach the same clients, with a reason for the rest', async () => {
  await h.setSettings({ joining_day_reminder: false, skip_paid_ahead: true, skip_new_days: 15 });
  const old = { activated_at: ago(300) };
  const plain = await h.client(old);
  const ended = await h.client(old); await h.subscription(ended, ago(1), { checked: false });
  const expect = {
    [await h.client({ ...old, status: 'trial' })]: /On trial/,
    [await h.client({ ...old, status: 'suspended', auto_suspended_for_nonpayment: true })]: /Switched off/,
    [await h.client({ ...old, payment_hold_until: addDays(today(), 5) })]: /Extra time until/,
    [await h.client({ ...old, billing_reminders: false })]: /stopped/,
    [await h.client({ ...old, contact_phone: null })]: /No phone number/,
    [await h.client({ ...old, last_reminder_sent_on: today() })]: /Already reminded today/,
    [await h.client({ activated_at: ago(3) })]: /^Joined /,
  };
  const online = await h.client(old); await h.subscription(online, new Date(Date.now() + 5 * DAY)); expect[online] = /Paid online until/;
  const offline = await h.client(old); await h.billing('POST', '/offline-payments', payment(offline)); expect[offline] = /Paid until/;

  const { body } = await h.billing('GET', '/audience');
  const mine = (list) => list.filter((c) => h.ids.includes(c.id));
  for (const [id, words] of Object.entries(expect)) assert.match(body.left_out.find((c) => c.id === id)?.reason || 'included', words);
  const included = mine(body.included).map((c) => c.id);
  assert.ok(included.includes(plain) && included.includes(ended));

  const res = await h.call('POST', '/api/admin/payment-notifications/send-reminders', { confirm: true });
  assert.deepEqual([...new Set(h.sent.map((m) => m.id))].sort(), body.included.map((c) => c.id).sort());
  assert.equal(res.body.sent, body.included.length);
  assert.equal((await h.call('POST', '/api/admin/payment-notifications/send-reminders', { confirm: true })).body.sent, 0, 'pressed twice');
});

test('the preview for a later day equals that day\'s run, and the overview promises the same', async () => {
  await h.setSettings({ joining_day_reminder: false, skip_paid_ahead: true });
  const on = addDays(today(), 20);
  await addSchedule({ day: Number(on.slice(8)), hour: 18, last: today() < on.slice(0, 8) ? today() : null });
  const covered = await h.client(); await h.subscription(covered, istInstant(addDays(on, 2), 0));
  const runsOut = await h.client(); await h.subscription(runsOut, istInstant(on, 12)); // ends that noon, before 18:00
  const held = await h.client({ payment_hold_until: addDays(on, -1) });
  const [s] = (await h.billing('GET', '/schedules')).body;
  const runDay = istDate(s.next_run_at);
  const { body } = await h.billing('GET', `/audience?at=${runDay}`);
  const overview = (await h.billing('GET', '/month')).body;
  await runner.runDueSchedules(new Date(s.next_run_at));
  const sent = new Set(h.sent.map((m) => m.id));
  assert.deepEqual([...sent].sort(), body.included.map((c) => c.id).sort());
  assert.ok(sent.has(held));
  if (runDay === on) assert.deepEqual([sent.has(covered), sent.has(runsOut)], [false, true]);
  for (const r of overview.rows.filter((x) => h.ids.includes(x.id) && x.next_action?.kind === 'reminder')) {
    assert.equal(sent.has(r.id), r.next_action.on === runDay, r.name);
  }
  assert.equal((await h.billing('GET', `/audience?at=${addDays(today(), -1)}`)).status, 400);
  assert.equal((await h.billing('GET', '/audience?at=tomorrow')).status, 400);
});

test('one client failing in a run does not stop the others, and it can be sent again the same day', async () => {
  const a = await h.client(); const b = await h.client();
  h.failFor.add(a);
  await h.call('POST', '/api/admin/payment-notifications/send-reminders', { confirm: true });
  assert.equal(h.sentTo(b).length, 1);
  h.failFor.clear();
  await h.call('POST', '/api/admin/payment-notifications/send-reminders', { confirm: true });
  assert.equal(h.sentTo(a).length, 2);
  assert.equal(h.sentTo(b).length, 1);
});

// ---- Rules ----
test('settings start as today; a bad change is refused with its field and saves nothing', async () => {
  assert.deepEqual((await h.billing('GET', '/settings')).body, DEFAULTS);
  const w = { days: 3, kind: 'warning' };
  for (const [o, field] of [
    [{ steps: [] }, 'steps'], [{ steps: [1, 2, 3, 4, 5].map((days) => ({ days, kind: 'warning' })), suspend_after_days: 9 }, 'steps'], [{ steps: [w, w] }, 'steps'],
    [{ steps: [{ days: 0, kind: 'warning' }] }, 'steps'], [{ steps: [{ days: 61, kind: 'warning' }], suspend_after_days: 90 }, 'steps'], [{ steps: [{ days: 3, kind: 'sms' }] }, 'steps'],
    [{ steps: [{ days: 3, kind: 'reminder' }] }, 'steps'], [{ suspend_enabled: false }, 'steps'], [{ suspend_after_days: 3 }, 'suspend_after_days'], [{ suspend_after_days: 91 }, 'suspend_after_days'],
    [{ online_grace_days: 31 }, 'online_grace_days'], [{ skip_new_days: -1 }, 'skip_new_days'], [{ online_warning: 'yes' }, 'online_warning'], [{ joining_day_reminder: undefined }, 'joining_day_reminder']]) {
    const r = await h.billing('PUT', '/settings', { ...DEFAULTS, ...o });
    assert.deepEqual([r.status, r.body.field], [400, field], JSON.stringify(o));
  }
  assert.deepEqual((await h.billing('GET', '/settings')).body, DEFAULTS);
});

test('settings: check=1 lists exactly who is affected and saves nothing; saving is audited', async () => {
  const unpaid = await h.client({ payment_status: 'unpaid', payment_marked_unpaid_at: ago(1) });
  const fine = await h.client();
  const online = await h.client(); await h.subscription(online, ago(1));
  const next = { ...DEFAULTS, steps: [{ days: 6, kind: 'warning' }], suspend_after_days: 10, online_grace_days: 7 };
  const { body } = await h.billing('PUT', '/settings?check=1', next);
  const of = (id) => body.changes.filter((c) => c.id === id).map(({ what, was, now }) => ({ what, was, now }));
  const inDays = (n) => istDate(Date.now() + n * DAY);
  assert.deepEqual(of(unpaid), [{ what: 'warning', was: inDays(2), now: inDays(5) }, { what: 'service_off', was: inDays(4), now: inDays(9) }]);
  assert.deepEqual(of(online), [{ what: 'service_off', was: inDays(2), now: inDays(6) }]);
  assert.deepEqual(of(fine), []);
  assert.deepEqual((await h.billing('GET', '/settings')).body, DEFAULTS);
  assert.deepEqual((await h.billing('PUT', '/settings', next)).body, next);
  assert.match((await lastAudit('billing_settings_changed')).target, /suspend_after_days 5 -> 10/);
  assert.equal((await rowOf(unpaid)).next_action.on, inDays(5), 'the overview follows at once');
});

// ---- Paid online ----
test('online wait: the setting and extra time move the switch-off, everywhere the same', async () => {
  const id = await h.client(); await h.subscription(id, ago(4));
  await h.setSettings({ online_grace_days: 6 });
  await renewalCheck.suspendLapsed();
  assert.equal((await h.row(id)).status, 'active');
  assert.equal((await rowOf(id)).next_action.on, istDate(Date.now() + 2 * DAY));
  assert.ok(Math.abs((await renewalCheck.status(id)).graceEndsAt - (Date.now() + 2 * DAY)) < 60_000);
  await h.setSettings({ online_grace_days: 0 });
  const until = addDays(today(), 3);
  await h.billing('POST', `/clients/${id}/hold`, { until });
  await renewalCheck.suspendLapsed(new Date(istInstant(addDays(until, 1), 0) - 1000));
  assert.equal((await h.row(id)).status, 'active', 'last day included');
  await renewalCheck.suspendLapsed(istInstant(addDays(until, 1), 0));
  assert.equal((await h.row(id)).status, 'suspended');
});

test('online warning: off by default; on: once, only after the paid month ends, not to API-only accounts', async () => {
  const id = await h.client(); await h.subscription(id, ago(1));
  const running = await h.client(); await h.subscription(running, new Date(Date.now() + DAY));
  const apiOnly = await h.client(); await h.subscription(apiOnly, ago(1), { plan: 'Zeedra' });
  await runner.runFollowUps();
  assert.deepEqual(h.sentTo(id), []);
  await h.setSettings({ online_warning: true });
  await Promise.all([runner.runFollowUps(), runner.runFollowUps()]);
  await runner.runFollowUps();
  assert.deepEqual(h.sentTo(id), ['wasi_suspension_warning']);
  assert.equal(h.sent.find((m) => m.id === id).bodyParams.days_remaining, '2');
  assert.deepEqual([...h.sentTo(running), ...h.sentTo(apiOnly)], []);
});

// ---- The hourly check as a whole ----
test('a whole check run twice at once sends each message once; one broken job does not stop the rest', async () => {
  const id = await h.client({ payment_status: 'unpaid', payment_marked_unpaid_at: ago(3.5) });
  const lapsed = await h.client(); await h.subscription(lapsed, ago(9));
  const real = renewalCheck.suspendLapsed;
  await h.setSettings({ joining_day_reminder: false });
  await Promise.all([runner.tick(), runner.tick()]);
  assert.deepEqual(h.sentTo(id), ['wasi_suspension_warning']);
  assert.equal((await h.row(lapsed)).status, 'suspended');
  const other = await h.client({ payment_status: 'unpaid', payment_marked_unpaid_at: ago(3.5) });
  renewalCheck.suspendLapsed = async () => { throw new Error('boom'); };
  try { await runner.tick(); } finally { renewalCheck.suspendLapsed = real; }
  assert.equal(h.sentTo(other).length, 1);
});

// ---- One channel paid on its own (fair-plan-changes.md) ----
const addOn = async (id, renewsAt, channel = 'instagram') => (await h.pool.query(
  "insert into subscriptions (client_id, plan, status, renews_at, addon_channel) values ($1, $2, 'active', $3, $4) returning id",
  [id, channel === 'instagram' ? 'Instagram' : 'Growth', renewsAt, channel])).rows[0].id;

test('add-on: a client billed offline stays offline: no paid date, no switch-off, no warning, still reminded', async () => {
  const id = await h.client({ instagram_enabled: true, activated_at: ago(400) });
  const sub = await addOn(id, ago(1));
  await h.pool.query("insert into invoices (client_id, subscription_id, plan, amount_inr, status) values ($1, $2, 'Instagram', 944, 'paid')", [id, sub]);
  await h.setSettings({ online_warning: true, skip_paid_ahead: true, skip_new_days: 10 });
  const r = await rowOf(id);
  assert.deepEqual([r.source, r.paid_until, r.plan, r.state, r.cover_ended], [null, null, null, 'check', false]);
  assert.notEqual(r.next_action?.kind, 'service_off');
  await runner.runFollowUps();
  assert.deepEqual(h.sentTo(id), []);
  assert.ok((await reminderAudience.forRun()).included.some((c) => c.id === id), 'the payment here does not make it a new client');
  await h.billing('POST', '/offline-payments', { client_id: id, amount_inr: 500, paid_on: today(), method: 'upi', covers_until: addDays(today(), 20) });
  const after = await rowOf(id);
  assert.deepEqual([after.source, after.paid_until, after.state], ['offline', addDays(today(), 20), 'paid']);
});

test('add-on next to a plan paid here: paid_until and the switch-off come from the plan', async () => {
  const id = await h.client();
  await h.subscription(id, new Date(Date.now() + 5 * DAY), { plan: 'Growth' });
  await addOn(id, new Date(Date.now() + 25 * DAY));
  const r = await rowOf(id);
  assert.deepEqual([r.source, r.plan, r.paid_until], ['online', 'Growth', istDate(Date.now() + 5 * DAY)]);
});

test('add-on ends in the hourly check, by the setting and after extra time, and only its channel stops', async () => {
  const id = await h.client({ instagram_enabled: true, whatsapp_enabled: true });
  await addOn(id, ago(4));
  await h.setSettings({ online_grace_days: 6 });
  await runner.tick();
  assert.equal((await h.row(id)).instagram_enabled, true, 'waits as long as the setting says');
  const until = addDays(today(), 3);
  await h.setSettings({ online_grace_days: 0 });
  await h.billing('POST', `/clients/${id}/hold`, { until });
  const end = istInstant(addDays(until, 1), 0);
  assert.equal((await renewalCheck.status(id)).graceEndsAt.getTime(), end.getTime(), 'the client is told the same date');
  await renewalCheck.endLapsedAddons(new Date(end - 1000));
  assert.equal((await h.row(id)).instagram_enabled, true, 'last day included');
  await Promise.all([renewalCheck.endLapsedAddons(end), renewalCheck.endLapsedAddons(end)]);
  const c = await h.row(id);
  assert.deepEqual([c.status, c.instagram_enabled, c.whatsapp_enabled], ['active', false, true]);
  assert.equal((await h.pool.query("select 1 from audit_log where action = 'addon_lapsed' and target like $1", [`${id}:%`])).rowCount, 1);
});

test('add-on ends but the channel stays while it is paid another way or free days run', async () => {
  const [plan, again, free] = [await h.client({ instagram_enabled: true }), await h.client({ instagram_enabled: true }), await h.client({ instagram_enabled: true })];
  for (const id of [plan, again, free]) await addOn(id, ago(4));
  await h.subscription(plan, new Date(Date.now() + 5 * DAY), { plan: 'Growth + Instagram' });
  await addOn(again, new Date(Date.now() + 5 * DAY));
  await h.pool.query('insert into feature_grants (client_id, ends_at, turned_on) values ($1, $2, true)', [free, new Date(Date.now() + DAY)]);
  await renewalCheck.endLapsedAddons();
  for (const id of [plan, again, free]) assert.equal((await h.row(id)).instagram_enabled, true);
});

test('free Instagram days end in the hourly check, but not after an admin used the switch', async () => {
  const grant = async (id) => {
    const { rows: [c] } = await h.pool.query('select id from coupons limit 1');
    await h.pool.query('insert into feature_grants (client_id, coupon_id, ends_at, turned_on) values ($1, $2, $3, true)', [id, c.id, ago(1)]);
  };
  const a = await h.client({ instagram_enabled: true }); await grant(a);
  const b = await h.client({ instagram_enabled: false }); await grant(b);
  await h.call('PATCH', `/api/clients/${b}`, { instagram_enabled: true });
  await runner.tick();
  assert.equal((await h.row(a)).instagram_enabled, false);
  assert.equal((await h.row(b)).instagram_enabled, true);
});

// ---- Security review, 2026-12-31 ----
// Holds the client row while `during` changes things and `act` runs into the
// lock, as a payment confirmed at that very moment would.
async function whileLocked(id, act, during) {
  const db = await h.pool.connect();
  try {
    await db.query('begin');
    await db.query('select 1 from clients where id = $1 for no key update', [id]);
    const running = act();
    for (let i = 0; ; i += 1) {
      const { rows } = await h.pool.query("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      if (rows.length) break;
      assert.ok(i < 200, 'never waited for the client row');
      await new Promise((r) => setTimeout(r, 20));
    }
    await during(db);
    await db.query('commit');
    return await running;
  } catch (err) {
    await db.query('rollback');
    throw err;
  } finally { db.release(); }
}
const unpaidFor = (days, o = {}) => ({ payment_status: 'unpaid', payment_marked_unpaid_at: ago(days), ...o });
const setPaid = (id, paid) => h.call('POST', `/api/clients/${id}/payment-status`, { paid });
const checked = async (id) => (await h.pool.query('select renewal_checked from subscriptions where client_id = $1 order by created_at', [id])).rows.map((r) => r.renewal_checked);
const undo = (id) => h.billing('POST', `/clients/${id}/undo-paid`);
const voidIt = (p) => h.billing('POST', `/offline-payments/${p.id}/void`, { reason: 'Mistake' });

test('SR1 a payment confirmed while the renewal check runs is not undone; one failure does not stop the others', async () => {
  const id = await h.client(); await h.subscription(id, ago(10));
  await whileLocked(id, () => renewalCheck.suspendLapsed(), (db) => db.query(
    "insert into subscriptions (client_id, plan, status, renews_at) values ($1, 'Starter', 'active', now() + interval '30 days')", [id]));
  assert.equal((await h.row(id)).status, 'active');

  const a = await h.client(); await h.subscription(a, ago(10));
  const b = await h.client(); await h.subscription(b, ago(10));
  const real = h.clientsRepo.lockById;
  let failed;
  h.clientsRepo.lockById = async (db, x) => { if (!failed) { failed = x; throw new Error('boom'); } return real(db, x); };
  try { await renewalCheck.suspendLapsed(); } finally { h.clientsRepo.lockById = real; }
  assert.ok([a, b].includes(failed));
  assert.equal((await h.row(failed)).status, 'active');
  assert.equal((await h.row(failed === a ? b : a)).status, 'suspended');
  await renewalCheck.suspendLapsed();
  assert.equal((await h.row(failed)).status, 'suspended', 'the next check gets it');
});

test('SR2 undo Paid puts back the countdown and the renewal check; pressing Paid twice is one Paid', async () => {
  const id = await h.client(unpaidFor(2, { payment_last_step_day: 1, payment_told_at: ago(1) }));
  await h.subscription(id, ago(1)); await h.subscription(id, ago(40), { checked: false });
  const was = await h.row(id);
  await setPaid(id, true); await setPaid(id, true);
  assert.deepEqual(await checked(id), [false, false]);
  const { body } = await undo(id);
  assert.equal(body.restored, true);
  assert.match(body.note, /^This client is unpaid again, counted from \d+ \w+\. Service is switched off on /);
  assert.deepEqual(await h.row(id), was);
  assert.deepEqual(await checked(id), [true, false], 'only what Paid had changed');
  assert.deepEqual((await undo(id)).body, { ok: true, restored: false, note: 'This client is not marked paid.' });
});

test('SR2 cancelling an offline payment does the same; service that came back stays on until the hourly check', async () => {
  const id = await h.client(unpaidFor(9, { status: 'suspended', auto_suspended_for_nonpayment: true, payment_last_step_day: 3 }));
  await h.warning(id, ago(6));
  const p = (await h.billing('POST', '/offline-payments', payment(id))).body;
  const { body } = await voidIt(p);
  assert.equal(body.restored, true);
  assert.match(body.note, /Service is switched off at the next hourly check\.$/);
  const row = await h.row(id);
  assert.deepEqual([row.status, row.payment_status, row.payment_last_step_day], ['active', 'unpaid', 3]);
  assert.equal(await runner.followUpClient(id, await billingSettings.get()), 'service_off');
});

test('SR2 undone on a later day: the client is warned again before switch-off', async () => {
  const id = await h.client(unpaidFor(9, { payment_last_step_day: 3 }));
  await h.warning(id, ago(6));
  const p = (await h.billing('POST', '/offline-payments', payment(id))).body;
  await h.pool.query("update clients set paid_undo = jsonb_set(paid_undo, '{0,on}', to_jsonb($2::text)) where id = $1", [id, addDays(today(), -3)]);
  assert.equal((await voidIt(p)).body.restored, true);
  assert.equal(await runner.followUpClient(id, await billingSettings.get()), 'warning');
  assert.equal((await h.row(id)).status, 'active');
});

test('SR2 two payments: cancelling the first keeps the client paid, cancelling both restores the countdown', async () => {
  const id = await h.client(unpaidFor(2));
  const since = (await h.row(id)).payment_marked_unpaid_at;
  const a = (await h.billing('POST', '/offline-payments', payment(id))).body;
  const b = (await h.billing('POST', '/offline-payments', payment(id))).body;
  const first = (await voidIt(a)).body;
  assert.deepEqual([first.restored, first.note], [false, 'A payment marked after this one still counts, so this client stays paid.']);
  assert.equal((await rowOf(id)).state, 'paid');
  assert.equal((await voidIt(b)).body.restored, true);
  const row = await h.row(id);
  assert.deepEqual([row.payment_status, row.payment_marked_unpaid_at, row.paid_confirmed_on], ['unpaid', since, null]);
});

test('SR2 anything newer wins: Unpaid pressed again, extra time, the Service switch, a payment online', async () => {
  const { UNPAID_CLEARED } = require('../src/services/unpaidCountdown');
  const newer = {
    unpaid: (id) => setPaid(id, false),
    hold: (id) => h.billing('POST', `/clients/${id}/hold`, { until: addDays(today(), 5) }),
    service: (id) => h.call('PATCH', `/api/clients/${id}`, { status: 'suspended' }),
    online: (id) => h.clientsRepo.update(h.pool, id, UNPAID_CLEARED), // what every online confirmation writes
  };
  for (const [name, act] of Object.entries(newer)) {
    const id = await h.client(unpaidFor(4)); await h.subscription(id, ago(1));
    const p = (await h.billing('POST', '/offline-payments', payment(id))).body;
    await act(id);
    const before = await h.row(id);
    const { body } = await voidIt(p);
    assert.equal(body.restored, false, name);
    assert.match(body.note, /Something newer was saved/, name);
    assert.deepEqual({ ...await h.row(id), paid_confirmed_on: null }, { ...before, paid_confirmed_on: null }, name);
    assert.deepEqual(await checked(id), [false], name);
  }
});

test('SR2 a cancelled payment that never marked the client paid says nothing; paid_undo is never sent out', async () => {
  const id = await h.client(unpaidFor(1));
  const p = (await h.billing('POST', '/offline-payments', payment(id, { paid_on: addDays(today(), -60), covers_until: addDays(today(), -30) }))).body;
  const { body } = await voidIt(p);
  assert.deepEqual([body.restored, body.note], [false, null]);
  assert.equal((await h.row(id)).payment_status, 'unpaid');
  await h.billing('POST', '/offline-payments', payment(id));
  assert.equal('paid_undo' in (await h.call('GET', `/api/clients/${id}`)).body, false);
  assert.match(require('fs').readFileSync(require.resolve('../src/routes/auth.js'), 'utf8'), /function forBrowser\(\{[^}]*paid_undo/);
});

test('SR3 Paid, Unpaid, extra time and the Service switch use the client as it is after a change made at the same moment', async () => {
  const off = (id) => (db) => db.query("update clients set status = 'suspended', auto_suspended_for_nonpayment = true where id = $1", [id]);
  const a = await h.client(unpaidFor(9));
  assert.equal((await whileLocked(a, () => setPaid(a, true), off(a))).body.status, 'active', 'Paid brings service back');

  const b = await h.client(unpaidFor(9));
  const held = await whileLocked(b, () => h.billing('POST', `/clients/${b}/hold`, { until: addDays(today(), 5) }), off(b));
  assert.equal(held.body.service_back_on, true);
  assert.equal((await h.row(b)).status, 'active');

  const c = await h.client();
  const first = ago(1);
  await whileLocked(c, () => setPaid(c, false), (db) => db.query("update clients set payment_status = 'unpaid', payment_marked_unpaid_at = $2 where id = $1", [c, first]));
  assert.equal((await h.row(c)).payment_marked_unpaid_at.getTime(), first.getTime(), 'the first date stays');

  const d = await h.client(unpaidFor(9));
  await whileLocked(d, () => h.call('PATCH', `/api/clients/${d}`, { status: 'active' }), off(d));
  assert.equal((await h.row(d)).payment_status, 'paid', 'it was off, so switching on ends the countdown');
});

test('SR4 a reminder step and the monthly reminder: one a day, whichever comes first', async () => {
  await h.setSettings({ joining_day_reminder: false, steps: [{ days: 1, kind: 'reminder' }, { days: 3, kind: 'warning' }] });
  const s = await billingSettings.get();
  const monthlyFirst = await h.client(unpaidFor(1.5));
  const sendNow = () => h.call('POST', '/api/admin/payment-notifications/send-reminders', { confirm: true });
  await sendNow();
  assert.equal(await runner.followUpClient(monthlyFirst, s), null);
  assert.equal(h.sentTo(monthlyFirst).length, 1);
  assert.equal(await runner.followUpClient(monthlyFirst, s, new Date(Date.now() + DAY)), null, 'the step is done, not sent tomorrow');

  const stepFirst = await h.client(unpaidFor(1.5, { billing_reminders: false }));
  assert.equal(await runner.followUpClient(stepFirst, s), 'reminder', '"no reminders" does not stop the follow-up');
  await h.billing('POST', `/clients/${stepFirst}/reminders`, { enabled: true });
  await sendNow();
  assert.equal(h.sentTo(stepFirst).length, 1);

  // The day is claimed before sending: the monthly one cannot slip in while the step is on its way.
  const during = await h.client(unpaidFor(1.5));
  h.beforeSend = async (c) => { if (c.id === during && !h.sentTo(during).length) { h.beforeSend = null; await sendNow(); } };
  await runner.followUpClient(during, s);
  assert.equal(h.sentTo(during).length, 1);

  const failing = await h.client(unpaidFor(1.5));
  h.failFor.add(failing);
  await runner.followUpClient(failing, s);
  assert.equal((await h.row(failing)).last_reminder_sent_on, null, 'a failed one does not use up the day');
});

test('SR5 warned by the old version (no step stored): no second warning, switch-off on its day', async () => {
  const id = await h.client(unpaidFor(4, { payment_warning_sent_at: ago(1), payment_last_step_day: 0 }));
  await h.warning(id, ago(1));
  const s = await billingSettings.get();
  assert.equal(await runner.followUpClient(id, s), null);
  assert.deepEqual((await rowOf(id)).next_action, { kind: 'service_off', on: istDate(Date.now() + DAY), hour: null });
  assert.equal(await runner.followUpClient(id, s, new Date(Date.now() + 1.01 * DAY)), 'service_off');
  assert.deepEqual(h.sentTo(id), ['wasi_service_suspended']);
});

test('SR6 the Service switch that ends an Unpaid countdown says so in the log, for support too', async () => {
  const rows = async (id) => (await h.pool.query("select target from audit_log where action = 'unpaid_countdown_cleared' and target like $1", [`${id}%`])).rows;
  const id = await h.client(unpaidFor(6, { status: 'suspended', auto_suspended_for_nonpayment: true }));
  assert.equal((await h.call('PATCH', `/api/clients/${id}`, { status: 'active' }, 'support')).status, 200);
  assert.deepEqual((await rows(id)).map((r) => r.target), [`${id}: Service was switched on, so the Unpaid countdown stopped (unpaid since ${istDate(ago(6))})`]);
  const paid = await h.client({ status: 'suspended' });
  await h.call('PATCH', `/api/clients/${paid}`, { status: 'active' });
  assert.equal((await rows(paid)).length, 0);
});

test('a reminder that failed by itself is not tried again by itself that day; Send now may', async () => {
  await h.setSettings({ joining_day_reminder: false });
  const id = await h.client();
  h.failFor.add(id);
  const list = async () => (await h.clientsRepo.listBilling(id));
  const auto = async () => runner.remindAll(await list(), { trigger: 'admin_schedule' });
  assert.equal((await auto()).failed, 1);
  assert.equal((await auto()).skipped, 1);
  h.failFor.clear();
  assert.equal((await runner.remindAll(await list(), { trigger: 'manual_bulk' })).sent, 1);
  assert.equal(h.sentTo(id).length, 2);
});

test('free Instagram days outlive a channel paid on its own, and then switch Instagram off', async () => {
  const id = await h.client({ instagram_enabled: true });
  await addOn(id, ago(10));
  const { rows: [c] } = await h.pool.query('select id from coupons limit 1');
  await h.pool.query("insert into feature_grants (client_id, coupon_id, ends_at, turned_on) values ($1, $2, now() + interval '5 days', false)", [id, c.id]);
  await renewalCheck.endLapsedAddons();
  assert.equal((await h.row(id)).instagram_enabled, true);
  await h.pool.query("update feature_grants set ends_at = now() where client_id = $1", [id]);
  await runner.tick();
  assert.equal((await h.row(id)).instagram_enabled, false);
});
