// Admin monthly schedule: due-date logic and the run path. Stubs only (the
// repo's DB guard refuses tests that reach the shared database). Nothing is
// sent to Meta.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const runner = require('../src/services/paymentReminderRunner');
const schedulesRepo = require('../src/repositories/paymentReminderSchedulesRepo');
const rules = require('../src/services/billingRules');
const reminderAudience = require('../src/services/reminderAudience');
const clientsRepo = require('../src/repositories/clientsRepo');
const auditLogRepo = require('../src/repositories/auditLogRepo');
const paymentNotificationService = require('../src/services/paymentNotificationService');

const real = {
  claim: schedulesRepo.claimForDate, summary: schedulesRepo.recordSummary,
  forRun: reminderAudience.forRun, claimReminder: clientsRepo.claimReminder, release: clientsRepo.releaseReminder,
  audit: auditLogRepo.record, send: paymentNotificationService.sendAndLog,
};
afterEach(() => {
  schedulesRepo.claimForDate = real.claim; schedulesRepo.recordSummary = real.summary;
  reminderAudience.forRun = real.forRun; clientsRepo.claimReminder = real.claimReminder; clientsRepo.releaseReminder = real.release;
  auditLogRepo.record = real.audit; paymentNotificationService.sendAndLog = real.send;
});

// 10:30 India time on 15 Oct 2026 == 05:00 UTC.
const IST_15_OCT_1030 = new Date('2026-10-15T05:00:00Z');
const sched = (o = {}) => ({ id: 's1', enabled: true, day_of_month: 15, send_hour: 10, last_run_on: null, ...o });

test('isScheduleDue: right day and hour reached, not yet run today', () => {
  assert.equal(rules.isScheduleDue(sched(), IST_15_OCT_1030), true);
});

test('isScheduleDue: wrong day, hour not reached, disabled, or already run today are all not due', () => {
  assert.equal(rules.isScheduleDue(sched({ day_of_month: 16 }), IST_15_OCT_1030), false);
  assert.equal(rules.isScheduleDue(sched({ send_hour: 11 }), IST_15_OCT_1030), false);
  assert.equal(rules.isScheduleDue(sched({ enabled: false }), IST_15_OCT_1030), false);
  assert.equal(rules.isScheduleDue(sched({ last_run_on: '2026-10-15' }), IST_15_OCT_1030), false);
  // a run from last month doesn't block this month
  assert.equal(rules.isScheduleDue(sched({ last_run_on: '2026-09-15' }), IST_15_OCT_1030), true);
});

test('isScheduleDue: catches up later the same day if the exact hour was missed', () => {
  const lateEvening = new Date('2026-10-15T15:00:00Z'); // 20:30 IST
  assert.equal(rules.isScheduleDue(sched(), lateEvening), true);
});

test('isScheduleDue: day 31 falls back to the last day of a shorter month', () => {
  const nov30 = new Date('2026-11-30T06:00:00Z'); // 11:30 IST, November has 30 days
  assert.equal(rules.isScheduleDue(sched({ day_of_month: 31 }), nov30), true);
  assert.equal(rules.isScheduleDue(sched({ day_of_month: 31 }), new Date('2026-11-29T06:00:00Z')), false);
});

test('uses India time, not UTC, for the date: 23:00 UTC on the 14th is already the 15th in IST', () => {
  const lateUtc = new Date('2026-10-14T23:00:00Z'); // 04:30 IST on the 15th
  assert.equal(rules.isScheduleDue(sched({ send_hour: 4 }), lateUtc), true);
});

// Since 2026-12-31 who gets it comes from reminderAudience (the preview uses the
// same list), and a client is claimed in the database before it is messaged.
test('runScheduleIfDue: sends to the audience, skips one another check just reminded, records the summary', async () => {
  const sent = []; let summary; const released = [];
  schedulesRepo.claimForDate = async () => ({ id: 's1' });
  schedulesRepo.recordSummary = async (id, s) => { summary = s; };
  reminderAudience.forRun = async () => ({ included: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], left_out: [{ id: 'd', name: 'D', reason: 'On trial' }] });
  clientsRepo.claimReminder = async (id, day) => { assert.equal(day, '2026-10-15'); return id !== 'b'; };
  clientsRepo.releaseReminder = async (id) => { released.push(id); };
  auditLogRepo.record = async () => {};
  paymentNotificationService.sendAndLog = async (client, opts) => {
    sent.push([client.id, opts.trigger]);
    return client.id === 'c' ? { ok: false, error: 'x' } : { ok: true };
  };
  const result = await runner.runScheduleIfDue(sched(), IST_15_OCT_1030);
  assert.deepEqual(result, { total: 4, sent: 1, failed: 1, skipped: 2 });
  assert.deepEqual(sent, [['a', 'admin_schedule'], ['c', 'admin_schedule']]);
  assert.equal(summary, '1 sent, 1 failed, 2 left out');
  assert.deepEqual(released, ['c'], 'a failed one may be sent again today');
});

test('runScheduleIfDue: losing the once-per-day claim sends nothing', async () => {
  let called = false;
  schedulesRepo.claimForDate = async () => null;
  reminderAudience.forRun = async () => ({ included: [{ id: 'a', name: 'A' }], left_out: [] });
  paymentNotificationService.sendAndLog = async () => { called = true; return { ok: true }; };
  assert.equal(await runner.runScheduleIfDue(sched(), IST_15_OCT_1030), null);
  assert.equal(called, false);
});

// ---- Move, skip, edit (admin-billing-spec.md) ----
const ist = (day, hhmm = '09:00') => new Date(`${day}T${hhmm}:00+05:30`);
const s1 = (o = {}) => sched({ day_of_month: 1, moved_from: null, moved_to: null, created_at: ist('2026-01-01'), last_run_on: '2026-12-01', ...o });
const runs = (s, now, n) => rules.scheduleRuns(s, now, n).map((r) => r.on);
const refused = (fn, words) => assert.throws(fn, (e) => e instanceof rules.BillingInputError && words.test(e.message));

test('AC1 1 Jan moved to 2 Jan: nothing on 1 Jan, one run on 2 Jan, next is 1 Feb', () => {
  let s = s1();
  s = { ...s, ...rules.planMove(s, '2027-01-02', ist('2026-12-31')) };
  assert.equal(s.moved_from, '2027-01-01');
  assert.equal(rules.isScheduleDue(s, ist('2027-01-01', '23:00')), false);
  assert.equal(rules.isScheduleDue(s, ist('2027-01-02', '09:59')), false);
  assert.equal(rules.isScheduleDue(s, ist('2027-01-02', '10:00')), true);
  s.last_run_on = '2027-01-02';
  assert.equal(rules.isScheduleDue(s, ist('2027-01-02', '11:00')), false);
  assert.deepEqual(runs(s, ist('2027-01-02', '11:00'), 2), ['2027-02-01', '2027-03-01']);
});

test('moved across months (31 Jan to 2 Feb): one run for that month, then the normal 28 Feb', () => {
  let s = s1({ day_of_month: 31, last_run_on: '2026-12-31' });
  s = { ...s, ...rules.planMove(s, '2027-02-02', ist('2027-01-20')) };
  assert.deepEqual(runs(s, ist('2027-01-20'), 2), ['2027-02-02', '2027-02-28']);
  s.last_run_on = '2027-02-02';
  assert.deepEqual(runs(s, ist('2027-02-03'), 2), ['2027-02-28', '2027-03-31']);
});

test('moved earlier: runs once, not again on the normal day', () => {
  let s = s1({ day_of_month: 20, last_run_on: '2026-12-20' });
  s = { ...s, ...rules.planMove(s, '2027-01-10', ist('2027-01-05')) };
  s.last_run_on = '2027-01-10';
  assert.equal(rules.isScheduleDue(s, ist('2027-01-20', '12:00')), false);
  assert.deepEqual(runs(s, ist('2027-01-11')), ['2027-02-20']);
});

test('refused moves: past, on or after the next normal date, while going out, switched off', () => {
  const now = ist('2026-12-31', '12:00');
  refused(() => rules.planMove(s1(), '2026-12-31', now), /already passed/);
  refused(() => rules.planMove(s1(), '2027-02-01', now), /before the next one, 1 Feb/);
  refused(() => rules.planMove(s1(), '2027-01-02', ist('2027-01-01', '10:30')), /going out now/);
  refused(() => rules.planMove(s1({ enabled: false }), '2027-01-02', now), /off/);
  refused(() => rules.planMove(s1({ day_of_month: 20, last_run_on: '2027-01-02' }), '2027-01-02', ist('2027-01-02')), /./);
});

test('after this month has run, a move is for next month', () => {
  const s = s1({ last_run_on: '2027-01-01' });
  assert.equal(rules.planMove(s, '2027-02-05', ist('2027-01-10')).moved_from, '2027-02-01');
});

test('skip: that month does not run and is not "missed"; it cannot be skipped twice; undo works until the time passes', () => {
  let s = s1();
  s = { ...s, ...rules.planMove(s, null, ist('2026-12-31')) };
  assert.deepEqual([s.moved_from, s.moved_to], ['2027-01-01', null]);
  assert.deepEqual(runs(s, ist('2026-12-31')), ['2027-02-01']);
  assert.equal(rules.missedOn(s, ist('2027-01-03')), null);
  refused(() => rules.planMove(s, null, ist('2026-12-31')), /already skipped/);
  assert.deepEqual(rules.planUndoMove(s, ist('2026-12-31')), { moved_from: null, moved_to: null });
  refused(() => rules.planUndoMove(s, ist('2027-01-01', '11:00')), /./);
  refused(() => rules.planUndoMove(s1(), ist('2026-12-31')), /no change/);
  // Replacing a skip that has passed must not make January look missed.
  const later = { ...s, ...rules.planMove(s, '2027-02-03', ist('2027-01-04')) };
  assert.equal(rules.missedOn(later, ist('2027-01-04')), null);
});

test('moving back to the normal date clears the change', () => {
  const s = s1({ moved_from: '2027-01-01', moved_to: '2027-01-05' });
  assert.deepEqual(rules.planMove(s, '2027-01-01', ist('2026-12-31')), { moved_from: null, moved_to: null });
});

test('a server down all day: not sent late, shown as missed for 7 days, never for a new date', () => {
  assert.equal(rules.isScheduleDue(s1(), ist('2027-01-02', '12:00')), false);
  assert.equal(rules.missedOn(s1(), ist('2027-01-01', '23:00')), null);
  assert.equal(rules.missedOn(s1(), ist('2027-01-02')), '2027-01-01');
  assert.equal(rules.missedOn(s1(), ist('2027-01-08')), '2027-01-01');
  assert.equal(rules.missedOn(s1(), ist('2027-01-09')), null);
  assert.equal(rules.missedOn(s1({ last_run_on: '2027-01-01' }), ist('2027-01-02')), null);
  assert.equal(rules.missedOn(s1({ last_run_on: null, created_at: ist('2027-01-02') }), ist('2027-01-03')), null);
});

test('editing the day or time clears a move and does not send for an hour already passed; one run a month', () => {
  const s = s1({ moved_from: '2027-01-01', moved_to: '2027-01-05' });
  const now = ist('2026-12-31', '12:00');
  const edited = { ...s, ...rules.planEdit(s, { day_of_month: 31 }, now) };
  assert.deepEqual([edited.moved_from, edited.moved_to], [null, null]);
  assert.equal(rules.isScheduleDue({ ...edited, last_run_on: null }, now), false, '10:00 today has passed');
  assert.deepEqual(runs(edited, now), ['2027-01-31'], 'December has run already');
  assert.deepEqual(rules.planEdit(s, { enabled: false }, now), { enabled: false, day_of_month: 1, send_hour: 10 });
  assert.equal(rules.planEdit({ ...s, enabled: false }, { enabled: true }, now).created_at, now);
});

// ---- Found by the long stories (adminBillingScenariosDates.test.js) ----
test('a moved date that was missed stays "missed" after the next one is changed, and its old date never comes back', () => {
  let s = s1({ day_of_month: 15, last_run_on: '2027-10-15', created_at: ist('2027-01-01'), moved_from: '2027-11-15', moved_to: '2027-11-04' });
  const now = ist('2027-11-05');
  assert.equal(rules.missedOn(s, now), '2027-11-04');
  const changes = { move: rules.planMove(s, '2027-12-10', now), early: rules.planMove(s, '2027-11-12', now), skip: rules.planMove(s, null, now), hour: rules.planEdit(s, { send_hour: 18 }, now) };
  const next = { move: '2027-12-10', early: '2027-11-12', skip: '2028-01-15', hour: '2027-12-15' };
  for (const [name, fields] of Object.entries(changes)) {
    const after = { ...s, ...fields };
    assert.equal(runs(after, now)[0], next[name], name);
    assert.equal(rules.missedOn(after, now), '2027-11-04', name);
    assert.equal(rules.missedOn(after, ist('2027-11-12')), null, `${name}: for 7 days`);
    const done = { ...after, ...rules.planMissedDone(after, '2027-11-04') };
    assert.equal(rules.missedOn(done, now), null, name);
    assert.equal(runs(done, now)[0], next[name], name);
    const again = { ...after, ...rules.planEdit(after, { enabled: false }, now) };
    assert.equal(runs({ ...again, ...rules.planEdit(again, { enabled: true }, now) }, now)[0], next[name], `${name}: switched off and on`);
  }
  s = { ...s, enabled: false };
  s = { ...s, ...rules.planEdit(s, { enabled: true }, now) };
  assert.deepEqual([runs(s, now)[0], rules.missedOn(s, now)], ['2027-12-15', null], 'it was switched off on that day');
});

test('a new date whose first month was skipped can be moved, skipped and edited', () => {
  const s = s1({ last_run_on: null, created_at: ist('2026-12-20'), moved_from: '2027-01-01', moved_to: null });
  const now = ist('2027-01-03');
  assert.deepEqual(runs({ ...s, ...rules.planMove(s, '2027-02-02', now) }, now), ['2027-02-02']);
  assert.deepEqual(runs({ ...s, ...rules.planMove(s, null, now) }, now), ['2027-03-01']);
  assert.deepEqual(runs({ ...s, ...rules.planEdit(s, { day_of_month: 5 }, now) }, now), ['2027-01-05']);
});
