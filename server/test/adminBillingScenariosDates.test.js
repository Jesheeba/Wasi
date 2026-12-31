// Second half of adminBillingScenarios.test.js, split for time: the monthly
// dates over a year, and whether "what happens next" on the screen is what the
// hourly check then does. One controlled clock for app and database.
// Contract: build-docs/features/admin-billing-spec.md. Times are India time.
const { start, T, ist, HOUR } = require('./helpers/billingStory');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

let s;
before(async () => { s = await start('__test_suite__dates_'); });
after(() => s.stop());
beforeEach(async () => {
  s.log.length = 0; s.failFor.clear();
  await s.resetSettings();
  await s.pool.query('delete from payment_reminder_schedules');
  // Earlier stories' clients stay out of the way.
  await s.pool.query("update clients set status = 'pending_setup' where id = any($1)", [s.ids]);
});
const status = async (id) => (await s.row(id)).status;
const settings = async (change) => s.admin('PUT', '/billing/settings', { ...(await s.admin('GET', '/billing/settings')), ...change });

// ---------------------------------------------------------------- 1. a year

test('1 a year of two monthly dates (day 1 at 10:00, day 31 at 23:00): one send per month, with moves, a skip and outages', async () => {
  await s.set('2026-12-20 09:30');
  const id = await s.client();
  const first = await s.admin('POST', '/billing/schedules', { day_of_month: 1, send_hour: 10 });
  const last = await s.admin('POST', '/billing/schedules', { day_of_month: 31, send_hour: 23 });
  const move = (sch, date) => s.admin('POST', `/billing/schedules/${sch.id}/move`, { date });
  const seen = async (sch) => (await s.admin('GET', '/billing/schedules')).find((x) => x.id === sch.id);
  // Every hour on the days around a date, every 12 hours on quiet days.
  const busy = (t) => /-(27|28|29|30|31|01|02)$/.test(ist(t).slice(0, 10));
  const go = async (until) => {
    while (Date.now() < T(until).getTime()) {
      const step = busy(Date.now()) || busy(Date.now() + 12 * HOUR) ? 1 : 12;
      await s.run(new Date(Math.min(T(until), Date.now() + step * HOUR)), { step: Math.min(step, (T(until) - Date.now()) / HOUR) });
    }
  };

  await go('2026-12-31 15:30');
  await move(first, '2027-01-02'); // "it is a holiday"
  assert.equal(ist((await seen(first)).next_run_at), '2027-01-02 10:00');
  await go('2027-01-20 09:30');
  await move(last, '2027-02-02'); // across the month end
  await go('2027-03-20 09:30');
  await move(first, null); // skip April
  await go('2027-05-20 09:30');
  await move(first, '2027-05-30'); // June's, earlier and in another month
  await go('2027-07-31 23:30');
  // The server is down for the whole of 1 August.
  await s.set('2027-08-02 00:30');
  await s.runner.tick();
  assert.equal((await seen(first)).missed_on, '2027-08-01');
  const done = await s.admin('POST', '/payment-notifications/send-reminders', { confirm: true, schedule_id: first.id });
  assert.ok(done.sent >= 1);
  assert.equal((await seen(first)).missed_on, null, 'sending now makes up for it');
  await go('2027-09-30 23:30');
  // Down only around the hour: sent later the same day.
  await s.set('2027-10-01 16:30');
  await s.runner.tick();
  await go('2028-01-02 09:30');

  const days = s.got(id).map((m) => m.replace('payment_reminder @ ', ''));
  assert.deepEqual(days, [
    '2026-12-31 23:30',
    '2027-01-02 10:30', '2027-02-01 10:30', '2027-02-02 23:30', '2027-02-28 23:30',
    '2027-03-01 10:30', '2027-03-31 23:30', /* April skipped */ '2027-04-30 23:30',
    '2027-05-01 10:30', '2027-05-30 10:30', '2027-05-31 23:30', '2027-06-30 23:30',
    '2027-07-01 10:30', '2027-07-31 23:30', '2027-08-02 00:30', '2027-08-31 23:30',
    '2027-09-01 10:30', '2027-09-30 23:30', '2027-10-01 16:30', '2027-10-31 23:30',
    '2027-11-01 10:30', '2027-11-30 23:30', '2027-12-01 10:30', '2027-12-31 23:30',
    '2028-01-01 10:30',
  ]);
});

test('1b a new date whose first month was skipped cannot be moved, skipped or edited afterwards (500)', async () => {
  await s.set('2026-12-20 09:30');
  const sch = await s.admin('POST', '/billing/schedules', { day_of_month: 1, send_hour: 10 });
  await s.admin('POST', `/billing/schedules/${sch.id}/move`, { date: null });
  await s.run('2027-01-03 09:30', { step: 6 }); // January skipped, it never ran
  const answers = {
    move: await s.admin('POST', `/billing/schedules/${sch.id}/move`, { date: '2027-02-02' }, false),
    skip: await s.admin('POST', `/billing/schedules/${sch.id}/move`, { date: null }, false),
    edit: await s.admin('PATCH', `/billing/schedules/${sch.id}`, { day_of_month: 5 }, false),
  };
  assert.notEqual(answers.move.status, 500, 'move');
  assert.notEqual(answers.skip.status, 500, 'skip');
  assert.notEqual(answers.edit.status, 500, 'edit');
});

test('1c changing next month brings back this month\'s old date, after its earlier date was missed', async () => {
  await s.set('2027-11-01 09:30');
  const id = await s.client();
  const sch = await s.admin('POST', '/billing/schedules', { day_of_month: 15, send_hour: 14 });
  await s.admin('POST', `/billing/schedules/${sch.id}/move`, { date: '2027-11-04' });
  await s.set('2027-11-05 09:30'); // the server was down all of the 4th
  await s.runner.tick();
  const after = await s.admin('POST', `/billing/schedules/${sch.id}/move`, { date: '2027-12-10' });
  assert.equal(ist(after.next_run_at), '2027-12-10 14:00', 'the date just chosen');
  await s.run('2027-11-20 09:30', { step: 3 });
  assert.deepEqual(s.got(id), [], 'the 15th had been replaced');
});

test('1d a client whose monthly reminder fails, on their joining day, is tried twice in the same check', async () => {
  await s.set('2027-03-11 20:30');
  await s.admin('POST', '/billing/schedules', { day_of_month: 12, send_hour: 11 });
  const id = await s.client({ activated_at: T('2026-08-12 15:00') });
  s.failFor.add(id);
  await s.run('2027-03-12 23:30');
  assert.deepEqual(s.got(id), ['payment_reminder FAILED @ 2027-03-12 11:30']);
});

// ---------------------------------------------- 7. the screen and the check agree

const KIND = { payment_reminder: 'reminder', suspension_warning: 'warning', service_suspended: 'service_off' };
// Runs hourly; at each hour compares GET /month before the check with what the check did.
async function agree(until, ids) {
  const wrong = [];
  await s.run(until, {
    each: async (tick) => {
      const rows = (await s.admin('GET', '/billing/month')).rows;
      const n = s.log.length;
      await tick();
      const now = ist(Date.now());
      for (const [name, id] of Object.entries(ids)) {
        const { next_action: next, status: was } = rows.find((r) => r.id === id);
        const did = new Set(s.log.slice(n).filter((m) => m.id === id).map((m) => KIND[m.name]));
        if (was !== 'suspended' && await status(id) === 'suspended') did.add('service_off');
        const today = next?.on === now.slice(0, 10);
        const said = next ? `${next.kind} on ${next.on}${next.hour === null ? '' : ` at ${next.hour}:00`}` : 'nothing';
        const hourOk = !next || next.hour === null || Number(now.slice(11, 13)) >= next.hour;
        if (did.size && !(today && did.has(next.kind) && hourOk)) wrong.push(`${name} ${now}: said ${said}, did ${[...did]}`);
        if (!did.size && today && next.hour !== null && Number(now.slice(11, 13)) >= next.hour) wrong.push(`${name} ${now}: said ${said}, did nothing`);
        if (!did.size && today && now.endsWith('23:30')) wrong.push(`${name} ${now}: said ${said}, did nothing all day`);
      }
    },
  });
  return [...new Set(wrong)];
}

test('7 at every hour of 17 days, "what happens next" is what the check then does', async () => {
  await s.set('2027-03-01 08:30');
  await settings({ steps: [{ days: 2, kind: 'reminder' }, { days: 4, kind: 'warning' }], suspend_after_days: 7, online_warning: true });
  await s.admin('POST', '/billing/schedules', { day_of_month: 12, send_hour: 9 });
  const ids = {
    plain: await s.client(), joined5: await s.client({ activated_at: T('2026-08-05 15:00') }),
    unpaid: await s.client({ activated_at: T('2026-08-03 15:00') }), held: await s.client(), fails: await s.client(),
    quiet: await s.client({ billing_reminders: false, activated_at: T('2026-08-06 15:00') }),
    online: await s.client(), onlineHeld: await s.client({ status: 'payment_confirmed' }), noPhone: await s.client({ contact_phone: null }),
  };
  await s.subscription(ids.online, T('2027-03-08 14:15'));
  await s.subscription(ids.onlineHeld, T('2027-03-02 14:15'));
  await s.hold(ids.onlineHeld, '2027-03-09');
  for (const k of ['unpaid', 'held', 'fails', 'quiet']) await s.paid(ids[k], false);
  s.failFor.add(ids.fails);
  assert.deepEqual(await agree('2027-03-04 08:30', ids), []);
  await s.hold(ids.held, '2027-03-10');
  assert.deepEqual(await agree('2027-03-09 08:30', ids), []);
  s.failFor.clear();
  assert.deepEqual(await agree('2027-03-18 08:30', ids), []);
  assert.deepEqual(await Promise.all(['unpaid', 'held', 'fails', 'quiet', 'online', 'onlineHeld'].map((k) => status(ids[k]))), Array(6).fill('suspended'));
});

test('7b a client who joined on the same day as a later admin date: the screen says 10:00, the reminder goes at 18:00', async () => {
  await s.set('2027-03-11 20:30');
  await s.admin('POST', '/billing/schedules', { day_of_month: 12, send_hour: 18 });
  const id = await s.client({ activated_at: T('2026-08-12 15:00') });
  assert.deepEqual(await agree('2027-03-12 23:30', { id }), []);
});

test('7c an online account also marked Unpaid, when extra time ends: the screen says a warning, service goes off', async () => {
  await s.set('2027-03-01 10:30');
  const id = await s.client();
  await s.subscription(id, T('2027-03-05 10:00'));
  await s.paid(id, false);
  await s.run('2027-03-03 10:30', { step: 6 });
  await s.hold(id, '2027-03-12');
  await s.run('2027-03-12 22:30', { step: 6 });
  assert.deepEqual(await agree('2027-03-13 03:30', { id }), []);
});
