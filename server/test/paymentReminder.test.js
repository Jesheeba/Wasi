// Joining-day reminder and the follow-up after "Unpaid"
// (build-docs/features/admin-billing-spec.md, payment-followup-settings.md).
// Real local database, a fixed clock, WhatsApp sending stubbed.
//
// Rewritten 2026-12-31. The earlier file was quarantined (it left its server
// open) and pinned two things the contract changes: the joining day was read in
// UTC, and an account was suspended on day 5 without having been warned (B4).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { start, DAY } = require('./helpers/billingHarness');

const runner = require('../src/services/paymentReminderRunner');
const billingSettings = require('../src/services/billingSettings');
const rules = require('../src/services/billingRules');
const auditLogRepo = require('../src/repositories/auditLogRepo');

const T0 = new Date('2026-07-01T06:00:00Z'); // Unpaid pressed, 11:30 in India
const at = (days) => new Date(T0.getTime() + days * DAY);
let h;
before(async () => { h = await start('__test_suite__followup_'); });
after(() => h.stop());
beforeEach(async () => { h.sent.length = 0; h.failFor.clear(); h.beforeSend = null; await h.resetSettings(); });

const unpaid = (fields = {}) => h.client({ payment_status: 'unpaid', payment_marked_unpaid_at: T0, ...fields });
async function check(id, days) {
  const did = await runner.followUpClient(id, await billingSettings.get(), at(days));
  await h.stamp(id, at(days));
  return did;
}
const audited = async (id) => (await auditLogRepo.list({ clientId: id })).map((a) => a.action);

// ---- Joining day ----
const joined = (o) => ({ activated_at: '2026-06-15T00:00:00.000Z', ...o });

test('joining day: same day of the month, never in the month they joined, not before 10:00 India time', () => {
  assert.equal(runner.isJoiningDayDue(joined(), new Date('2026-06-15T12:00:00Z')), false);
  assert.equal(runner.isJoiningDayDue(joined(), new Date('2026-07-15T12:00:00Z')), true);
  assert.equal(runner.isJoiningDayDue(joined(), new Date('2026-07-14T12:00:00Z')), false);
  assert.equal(runner.isJoiningDayDue(joined(), new Date('2026-07-15T04:00:00Z')), false, '09:30 in India');
  assert.equal(runner.isJoiningDayDue(joined({ activated_at: null }), new Date()), false);
});

test('joining day is an India date: joined 01:00 on the 16th in India (15th in UTC) means the 16th', () => {
  const c = joined({ activated_at: '2026-06-15T19:30:00Z' });
  assert.equal(runner.isJoiningDayDue(c, new Date('2026-07-15T12:00:00Z')), false);
  assert.equal(runner.isJoiningDayDue(c, new Date('2026-07-16T12:00:00Z')), true);
});

test('joining day 31 uses the last day of a shorter month', () => {
  const c = joined({ activated_at: '2026-01-31T06:00:00Z' });
  assert.equal(runner.isJoiningDayDue(c, new Date('2026-04-30T12:00:00Z')), true);
  assert.equal(runner.isJoiningDayDue(c, new Date('2026-04-29T12:00:00Z')), false);
  assert.equal(runner.isJoiningDayDue(c, new Date('2026-05-31T12:00:00Z')), true);
});

test('joining day: sent once that day and logged; the switch turns it off; a failed one is not repeated that day', async () => {
  const now = new Date('2026-07-15T12:00:00Z');
  const go = async (id, settings) => runner.sendJoiningDayIfDue((await h.clientsRepo.listBilling(id))[0], { ...await billingSettings.get(), ...settings }, now);
  const id = await h.client(joined());
  assert.equal(await go(id, { joining_day_reminder: false }), null);
  assert.equal(await go(id), 'sent');
  assert.equal(await go(id), null);
  assert.deepEqual(h.sentTo(id), ['wasi_payment_reminder']);
  assert.ok((await audited(id)).includes('payment_reminder_sent'));

  const bad = await h.client(joined());
  h.failFor.add(bad);
  assert.equal(await go(bad), 'failed');
  await h.stamp(bad, now);
  assert.equal(await go(bad), null);
  assert.equal(h.sentTo(bad).length, 1);
});

test('joining day waits for an admin date later the same day', async () => {
  const id = await h.client(joined());
  const { rows: [s] } = await h.pool.query("insert into payment_reminder_schedules (day_of_month, send_hour, created_at) values (15, 20, '2026-01-01') returning id");
  try {
    await runner.sendJoiningDayReminders(new Date('2026-07-15T12:00:00Z'));
    assert.deepEqual(h.sentTo(id), []);
    await runner.runDueSchedules(new Date('2026-07-15T14:31:00Z'));
    await runner.sendJoiningDayReminders(new Date('2026-07-15T14:31:00Z'));
    assert.deepEqual(h.sentTo(id), ['wasi_payment_reminder']);
  } finally {
    await h.pool.query('delete from payment_reminder_schedules where id = $1', [s.id]);
  }
});

// ---- Unpaid follow-up ----
test('AC6 with settings untouched: nothing before 3 full days, warning at 3 (2 days left), off at 5', async () => {
  const id = await unpaid();
  assert.equal(await check(id, 2.99), null);
  assert.equal(await check(id, 3.01), 'warning');
  assert.equal(h.sent.at(-1).bodyParams.days_remaining, '2');
  assert.equal(await check(id, 3.05), null, 'once');
  assert.equal(await check(id, 4.99), null);
  assert.equal((await h.row(id)).status, 'active');
  assert.equal(await check(id, 5.01), 'service_off');
  const row = await h.row(id);
  assert.equal(row.status, 'suspended');
  assert.equal(row.auto_suspended_for_nonpayment, true);
  assert.deepEqual(h.sentTo(id), ['wasi_suspension_warning', 'wasi_service_suspended']);
  const log = await audited(id);
  assert.ok(log.includes('payment_suspension_warning_sent') && log.includes('auto_suspended_nonpayment'));
});

test('B4 / AC5 never switched off without a warning: a late one goes first, then 24 hours', async () => {
  const id = await unpaid();
  assert.equal(await check(id, 9), 'warning', 'server was down from day 3 to day 9');
  assert.equal(h.sent.at(-1).bodyParams.days_remaining, '1');
  assert.equal(await check(id, 9.9), null);
  assert.equal(await check(id, 10.01), 'service_off');
});

test('B4 a warning that failed does not count: retried at most once a day, no switch-off, shown as cannot warn', async () => {
  const id = await unpaid();
  h.failFor.add(id);
  assert.equal(await check(id, 3.01), 'warning');
  assert.ok((await audited(id)).includes('payment_suspension_warning_failed'));
  const now = async () => (await h.clientsRepo.listBilling(id))[0];
  assert.equal(rules.cannotWarn(await now(), at(3.1)), true);
  assert.equal(await check(id, 3.5), null);
  assert.equal(await check(id, 4.02), 'warning');
  assert.equal(await check(id, 5.03), 'warning');
  assert.equal(await check(id, 5.5), null);
  assert.equal((await h.row(id)).status, 'active');
  h.failFor.clear();
  assert.equal(await check(id, 6.04), 'warning');
  assert.equal(rules.cannotWarn(await now(), at(6.1)), false);
  assert.equal(await check(id, 6.9), null);
  assert.equal(await check(id, 7.05), 'service_off');
});

test('B4 a warning Meta reports as failed later stops the switch-off too', async () => {
  const id = await unpaid();
  await check(id, 3.01);
  await h.pool.query("update payment_notifications set status = 'failed' where client_id = $1", [id]);
  assert.equal(await check(id, 5.02), 'warning');
  assert.equal((await h.row(id)).status, 'active');
});

test('B4 "I told them" replaces the warning', async () => {
  const id = await unpaid();
  h.failFor.add(id);
  await check(id, 3.01);
  await h.clientsRepo.update(h.pool, id, { payment_told_at: at(3.2) });
  assert.equal(await check(id, 4.5), null, 'no more tries');
  assert.equal(await check(id, 5.01), 'service_off');
});

test('B4 a warning from an earlier countdown does not count', async () => {
  const id = await unpaid();
  await h.warning(id, at(-20));
  assert.equal(await check(id, 6), 'warning');
});

test('AC4 changed steps are what happens; several overdue sends only the latest; a finished step never repeats', async () => {
  await h.setSettings({ steps: [{ days: 1, kind: 'reminder' }, { days: 4, kind: 'warning' }, { days: 6, kind: 'reminder' }], suspend_after_days: 8 });
  const id = await unpaid();
  assert.equal(await check(id, 1.01), 'reminder');
  assert.equal(await check(id, 6.5), 'reminder', 'day 4 was missed: only day 6 is sent');
  assert.equal(await check(id, 7), null);
  assert.equal(await check(id, 8.01), 'warning', 'and still a warning before switch-off');
  assert.equal(await check(id, 9.02), 'service_off');

  const mid = await unpaid({ payment_last_step_day: 4 });
  await h.warning(mid, at(4.01));
  await h.setSettings({ steps: [{ days: 2, kind: 'warning' }], suspend_after_days: 5 });
  assert.equal(await check(mid, 4.5), null, 'an earlier day does not send the step again');
});

test('a shorter time never switches off the same day without a warning first', async () => {
  const id = await unpaid();
  assert.equal(await check(id, 2.5), null);
  await h.setSettings({ steps: [{ days: 1, kind: 'warning' }], suspend_after_days: 2 });
  assert.equal(await check(id, 2.6), 'warning');
  assert.equal(await check(id, 3), null);
  assert.equal(await check(id, 3.61), 'service_off');
});

test('switch-off turned off: messages only', async () => {
  await h.setSettings({ steps: [{ days: 3, kind: 'reminder' }], suspend_enabled: false });
  const id = await unpaid();
  assert.equal(await check(id, 3.01), 'reminder');
  assert.equal(await check(id, 60), null);
  assert.equal((await h.row(id)).status, 'active');
});

test('extra time: last day included, nothing sent, then a new warning before switch-off', async () => {
  const id = await unpaid();
  await check(id, 3.01); // 4 July
  await h.clientsRepo.update(h.pool, id, { payment_hold_until: '2026-07-10' });
  assert.equal(await runner.followUpClient(id, await billingSettings.get(), new Date('2026-07-10T18:29:00Z')), null, '23:59 in India');
  const after1 = new Date('2026-07-10T18:31:00Z');
  assert.equal(await runner.followUpClient(id, await billingSettings.get(), after1), 'warning');
  await h.stamp(id, after1);
  assert.equal(await check(id, 10.2), null);
  assert.equal(await check(id, 10.6), 'service_off');
});

test('two checks at once send one message; Paid pressed during a check wins', async () => {
  const id = await unpaid();
  const s = await billingSettings.get();
  const both = await Promise.all([runner.followUpClient(id, s, at(3.01)), runner.followUpClient(id, s, at(3.01))]);
  assert.deepEqual(both.filter(Boolean), ['warning']);
  assert.equal(h.sentTo(id).length, 1);

  const other = await unpaid();
  const [stale] = await h.clientsRepo.listBilling(other);
  await h.call('POST', `/api/clients/${other}/payment-status`, { paid: true });
  assert.equal(await h.clientsRepo.claimSuspension(stale), false);
  assert.equal(await h.clientsRepo.claimFollowUp(stale, { step: 3, warning: true, now: at(3) }), false);
});

test('one client failing does not stop the others', async () => {
  const a = await unpaid();
  const b = await unpaid();
  const real = auditLogRepo.record;
  auditLogRepo.record = async (r) => { if (r.target?.startsWith(a)) throw new Error('boom'); return real(r); };
  try { await runner.runFollowUps(at(3.01)); } finally { auditLogRepo.record = real; }
  assert.equal(h.sentTo(b).length, 1);
});

test('the forecast is what then happens, step by step', async () => {
  for (const settings of [{}, { steps: [{ days: 1, kind: 'reminder' }, { days: 3, kind: 'warning' }, { days: 5, kind: 'warning' }], suspend_after_days: 9 }]) {
    for (const fields of [{}, { payment_hold_until: '2026-07-06' }, { payment_last_step_day: 3 }]) {
      await h.resetSettings();
      if (settings.steps) await h.setSettings(settings);
      const id = await unpaid(fields);
      const s = await billingSettings.get();
      const plan = rules.followUps((await h.clientsRepo.listBilling(id))[0], s, T0);
      assert.equal(plan.at(-1).kind, 'service_off');
      const did = [];
      for (let t = T0.getTime(); t < at(15).getTime(); t += 60 * 60 * 1000) { // the hourly check
        const now = new Date(t);
        const kind = await runner.followUpClient(id, s, now);
        if (kind) { did.push({ kind, at: now }); await h.stamp(id, now); }
      }
      assert.deepEqual(did.map((d) => d.kind), plan.map((p) => p.kind));
      did.forEach((d, i) => assert.ok(Math.abs(d.at - plan[i].at) <= 60 * 60 * 1000 * (i + 1), `${d.kind} ${d.at.toISOString()} vs ${plan[i].at.toISOString()}`));
    }
  }
});

// ---- The admin's buttons ----
test('B5 Unpaid twice keeps the first date; Paid clears everything and confirms the month', async () => {
  const id = await h.client();
  const first = await h.call('POST', `/api/clients/${id}/payment-status`, { paid: false });
  assert.equal(first.body.payment_status, 'unpaid');
  await h.clientsRepo.update(h.pool, id, { payment_last_step_day: 3, payment_told_at: new Date() });
  const second = await h.call('POST', `/api/clients/${id}/payment-status`, { paid: false });
  assert.equal(second.body.payment_marked_unpaid_at, first.body.payment_marked_unpaid_at);
  assert.equal(second.body.payment_last_step_day, 3);
  const { body } = await h.call('POST', `/api/clients/${id}/payment-status`, { paid: true });
  assert.equal(body.payment_marked_unpaid_at, null);
  assert.equal(body.payment_last_step_day, 0);
  assert.equal(body.payment_told_at, null);
  assert.equal(body.paid_confirmed_on, require('../src/utils/istDate').istDate());
  assert.equal(body.status, 'active');
});

test('Paid brings service back only after an automatic switch-off', async () => {
  const id = await h.client({ status: 'suspended', auto_suspended_for_nonpayment: true, payment_status: 'unpaid' });
  assert.equal((await h.call('POST', `/api/clients/${id}/payment-status`, { paid: true })).body.status, 'active');
  await h.clientsRepo.update(h.pool, id, { status: 'suspended', auto_suspended_for_nonpayment: false });
  assert.equal((await h.call('POST', `/api/clients/${id}/payment-status`, { paid: true })).body.status, 'suspended');
});

test('B2 Service switched on ends the countdown; activated_at is set once; both are audited', async () => {
  const id = await h.client({ status: 'suspended', auto_suspended_for_nonpayment: true, payment_status: 'unpaid', payment_marked_unpaid_at: T0, payment_last_step_day: 3 });
  const { body } = await h.call('PATCH', `/api/clients/${id}`, { status: 'active' });
  assert.equal(body.status, 'active');
  assert.equal(body.payment_status, 'paid');
  assert.equal(body.payment_marked_unpaid_at, null);
  assert.equal(body.auto_suspended_for_nonpayment, false);
  assert.equal(body.paid_confirmed_on, null, 'switching service on is not a payment');
  assert.ok(body.activated_at);
  assert.equal(await runner.followUpClient(id, await billingSettings.get()), null);
  await h.call('PATCH', `/api/clients/${id}`, { status: 'suspended' });
  assert.equal((await h.call('PATCH', `/api/clients/${id}`, { status: 'active' })).body.activated_at, body.activated_at);
  assert.ok((await audited(id)).includes('client_status_changed'));

  const editing = await unpaid();
  await h.call('PATCH', `/api/clients/${editing}`, { status: 'active', contact_person_name: 'A' });
  assert.equal((await h.row(editing)).payment_status, 'unpaid', 'saving an account that is already on changes nothing');
});
