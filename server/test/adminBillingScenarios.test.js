// Long, realistic billing stories through the real routes and the real hourly
// check, on one controlled clock for app and database (helpers/billingStory.js).
// Dates and the forecast: adminBillingScenariosDates.test.js. Contract: build-docs/features/admin-billing-spec.md. Times are India time.
const { start, T, ist, HOUR } = require('./helpers/billingStory');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

let s;
before(async () => { s = await start('__test_suite__story_'); });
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

// ------------------------------------------------------ 2. pays outside Wasi

test('2a offline: Unpaid, warning, off, Paid, on again; then nothing more', async () => {
  await s.set('2027-03-01 11:30');
  const id = await s.client();
  await s.paid(id, false);
  await s.run('2027-03-03 23:30');
  await s.paid(id, false); // pressed again: keeps the first date
  await s.run('2027-03-06 20:30');
  assert.deepEqual(s.got(id), ['suspension_warning @ 2027-03-04 11:30', 'service_suspended @ 2027-03-06 11:30']);
  assert.equal(s.log.find((m) => m.id === id).params.days_remaining, '2');
  assert.equal(await status(id), 'suspended');
  assert.deepEqual([(await s.month(id)).state, (await s.month(id)).off_since], ['off', '2027-03-06']);
  await s.paid(id, true);
  assert.equal(await status(id), 'active');
  assert.equal((await s.month(id)).state, 'paid');
  await s.run('2027-03-20 20:30', { step: 6 });
  assert.equal(s.got(id).length, 2);
  assert.equal(await status(id), 'active');
});

test('2b the warning fails: never off, tried once a day, shown; it works on day 6 and goes off a day later', async () => {
  await s.set('2027-03-01 11:30');
  const id = await s.client();
  await s.paid(id, false);
  s.failFor.add(id);
  await s.run('2027-03-07 10:30');
  assert.deepEqual(s.got(id), ['04', '05', '06'].map((d) => `suspension_warning FAILED @ 2027-03-${d} 11:30`));
  assert.equal((await s.month(id)).state, 'cannot_warn');
  s.failFor.clear();
  await s.run('2027-03-08 13:30');
  assert.deepEqual(s.got(id).slice(3), ['suspension_warning @ 2027-03-07 11:30', 'service_suspended @ 2027-03-08 11:30']);
  assert.equal(await status(id), 'suspended');
});

test('2c "I told them" on day 4 after a failed warning: off on day 5, not before', async () => {
  await s.set('2027-03-01 11:30');
  const id = await s.client();
  await s.paid(id, false);
  s.failFor.add(id);
  await s.run('2027-03-05 09:30');
  await s.admin('POST', `/billing/clients/${id}/told`, {});
  assert.equal((await s.month(id)).state, 'unpaid');
  await s.run('2027-03-06 10:30');
  assert.equal(await status(id), 'active');
  await s.run('2027-03-06 11:30');
  assert.equal(await status(id), 'suspended');
});

test('2d extra time in the middle, then again after switch-off: silent while it lasts, a new warning each time', async () => {
  await s.set('2027-03-01 11:30');
  const id = await s.client();
  await s.admin('POST', '/billing/schedules', { day_of_month: 8, send_hour: 10 });
  await s.paid(id, false);
  await s.run('2027-03-04 15:30'); // warned today
  await s.hold(id, '2027-03-10');
  await s.run('2027-03-10 23:30');
  assert.equal(s.got(id).length, 1, 'no reminder on the 8th either');
  await s.run('2027-03-12 03:30');
  assert.deepEqual(s.got(id).slice(1), ['suspension_warning @ 2027-03-11 00:30', 'service_suspended @ 2027-03-12 00:30']);
  await s.hold(id, '2027-03-15');
  assert.equal(await status(id), 'active');
  await s.run('2027-03-15 23:30');
  assert.equal(await status(id), 'active');
  await s.run('2027-03-17 23:30');
  assert.deepEqual(s.got(id).slice(3), ['suspension_warning @ 2027-03-16 00:30', 'service_suspended @ 2027-03-17 00:30']);
  // Ended early after another round: also warned first.
  await s.hold(id, '2027-04-10');
  await s.run('2027-03-20 12:30');
  await s.hold(id, null);
  await s.run('2027-03-21 11:30');
  assert.equal(await status(id), 'active');
  await s.run('2027-03-21 14:30');
  assert.equal(await status(id), 'suspended');
});

// -------------------------------------------------------- 3 and 4. pays online

test('3 online: Rs 1 with a coupon, full price early, lapses with a longer wait set in admin, pays late', async () => {
  await s.set('2027-01-05 09:30');
  const id = await s.client({ status: 'pending_setup' });
  const c = await s.coupon({ once_per_client: true });
  assert.equal((await s.pay(id, 'Growth', c.code)).rupees, 1);
  assert.equal(await status(id), 'payment_confirmed');
  assert.equal((await s.checkout(id, 'Growth', c.code)).status, 400, 'once per account');
  await s.run('2027-01-30 09:30', { step: 6 });
  assert.equal((await s.pay(id, 'Growth')).rupees, 2999);
  assert.equal((await s.month(id)).paid_until, '2027-03-06', '30 + 30 days: nothing lost');
  await settings({ online_grace_days: 7 });
  await s.run('2027-03-06 09:30', { step: 6 });
  await s.run('2027-03-13 08:30');
  assert.equal(await status(id), 'payment_confirmed');
  await s.run('2027-03-13 10:30');
  assert.equal(await status(id), 'suspended');
  await s.run('2027-03-20 09:30', { step: 6 });
  await s.pay(id, 'Growth');
  assert.equal(await status(id), 'active');
  assert.equal((await s.month(id)).paid_until, '2027-04-19', 'from the day it was paid');
  assert.deepEqual(s.got(id), [], 'online clients get no follow-up message by default');
  await s.run('2027-04-25 09:30', { step: 6 });
  assert.equal(await status(id), 'active');
});

test('3b online with the wait warning on: one warning at the end of the month, then off', async () => {
  await s.set('2027-01-05 09:30');
  const id = await s.client();
  await s.pay(id, 'Starter');
  await settings({ online_warning: true });
  await s.run('2027-02-04 05:30', { step: 6 });
  await s.run('2027-02-08 09:30');
  assert.deepEqual(s.got(id), ['suspension_warning @ 2027-02-04 09:30']);
  assert.equal(s.log.at(-1).params.days_remaining, '3');
  assert.equal(await status(id), 'suspended');
});

// The check starts while a payment is being saved (it holds the client row) and
// has to wait for it.
async function checkDuring(work) {
  const { clientsRepo } = s;
  const realUpdate = clientsRepo.update;
  let check;
  clientsRepo.update = async (...args) => {
    if (!check) { check = require('../src/services/renewalCheck').suspendLapsed(); await new Promise((r) => setTimeout(r, 400)); }
    return realUpdate(...args);
  };
  try { await work(); await check; } finally { clientsRepo.update = realUpdate; }
}
for (const [how, save] of [['pays online', (id) => s.pay(id, 'Growth')], ['has an offline payment recorded', (id) => offline(id, '2027-04-30')]]) {
  test(`3c a client who ${how} at the moment the hourly check runs is switched off right after paying`, async () => {
    await s.set('2027-03-04 11:30');
    const id = await s.client();
    await s.subscription(id, T('2027-03-01 11:00')); // the wait ended half an hour ago
    await checkDuring(() => save(id));
    assert.equal(await status(id), 'active');
  });
}

test('4 marked Unpaid, pays online on day 4: stays on, no more messages', async () => {
  await s.set('2027-03-01 11:30');
  const id = await s.client();
  await s.paid(id, false);
  await s.run('2027-03-05 11:30');
  await s.pay(id, 'Growth');
  const row = await s.row(id);
  assert.deepEqual([row.status, row.payment_status, row.payment_last_step_day], ['active', 'paid', 0]);
  await s.run('2027-03-12 11:30', { step: 3 });
  assert.equal(await status(id), 'active');
  assert.equal(s.got(id).length, 1);
});

// ------------------------------------------------------ 5. free Instagram days

const ig = async (id) => (await s.row(id)).instagram_enabled;
async function withExtra({ days = 10, instagram = false } = {}) {
  const id = await s.client({ instagram_enabled: instagram });
  const c = await s.coupon({ extra_instagram_days: days });
  await s.pay(id, 'Growth', c.code);
  assert.equal(await ig(id), true);
  return id;
}
const flip = (id, on) => s.admin('PATCH', `/clients/${id}`, { instagram_enabled: on });

test('5a free Instagram days: they end on time; an admin off, on, or off and on again during them wins', async () => {
  await s.set('2027-05-01 10:30');
  const plain = await withExtra();
  const off = await withExtra();
  const offOn = await withExtra();
  const before_ = await withExtra({ instagram: true });
  await s.run('2027-05-03 10:30', { step: 6 });
  await flip(off, false);
  await flip(offOn, false);
  await flip(offOn, true);
  await s.run('2027-05-11 09:30', { step: 1 });
  assert.deepEqual([await ig(plain), await ig(off), await ig(offOn), await ig(before_)], [true, false, true, true]);
  await s.run('2027-05-11 10:30');
  assert.deepEqual([await ig(plain), await ig(off), await ig(offOn), await ig(before_)], [false, false, true, true]);
});

test('5c two coupons: the later end counts, never the earlier; an admin "off" is undone by a new coupon only', async () => {
  await s.set('2027-05-01 10:30');
  const id = await s.client();
  const [long, short] = [await s.coupon({ extra_instagram_days: 20 }), await s.coupon({ extra_instagram_days: 5, plans: ['Starter'] })];
  await s.pay(id, 'Growth', long.code);
  await s.run('2027-05-04 10:30', { step: 6 });
  await s.pay(id, 'Starter', short.code);
  await s.run('2027-05-20 10:30', { step: 6 });
  assert.equal(await ig(id), true);
  await s.run('2027-05-21 10:30', { step: 6 });
  assert.equal(await ig(id), false);
});

test('5b free Instagram days and a paid Instagram plan: after going back to one without it (fair-plan-changes.md: at the end of the month) the days left still count, also when an admin had it on, then it goes off', async () => {
  await s.set('2027-05-01 10:30');
  const ids = [await withExtra({ days: 45 }), await withExtra({ days: 45, instagram: true })];
  const over = await withExtra({ days: 10 });
  await s.run('2027-05-03 10:30', { step: 6 });
  for (const id of [...ids, over]) await s.pay(id, 'Growth + Instagram');
  await s.run('2027-05-29 10:30', { step: 6 });
  for (const id of [...ids, over]) await s.pay(id, 'Growth');
  assert.deepEqual([await ig(ids[0]), await ig(ids[1]), await ig(over)], [true, true, false]);
  await s.run('2027-06-15 09:30', { step: 1 });
  assert.deepEqual([await ig(ids[0]), await ig(ids[1])], [true, true]);
  await s.run('2027-06-15 11:30', { step: 1 });
  assert.deepEqual([await ig(ids[0]), await ig(ids[1])], [false, false]);
});

// ------------------------------------------------------- 6. offline payments

const offline = (id, covers, more = {}) => s.admin('POST', '/billing/offline-payments', { client_id: id, plan: 'Growth', amount_inr: 2999, paid_on: ist(Date.now()).slice(0, 10), method: 'upi', covers_until: covers, ...more });

test('6a offline cover, then pays online: the month starts after the cover; the cover ending starts nothing', async () => {
  await s.set('2027-03-01 11:30');
  const id = await s.client();
  await s.paid(id, false);
  await s.run('2027-03-04 12:30');
  await offline(id, '2027-04-30');
  await s.run('2027-04-20 11:30', { step: 12 });
  assert.equal(await status(id), 'active');
  await s.pay(id, 'Growth');
  assert.equal((await s.month(id)).paid_until, '2027-05-31');
  await s.run('2027-06-01 00:30', { step: 12 });
  const onlyOffline = await s.client();
  await offline(onlyOffline, '2027-06-05');
  await s.run('2027-06-06 11:30');
  assert.equal(await status(id), 'suspended', 'online account, 3 days after its month');
  await s.run('2027-07-02 11:30', { step: 12 });
  const row = await s.month(onlyOffline);
  assert.deepEqual([row.state, row.cover_ended, row.status], ['check', true, 'active']);
  assert.deepEqual(s.got(onlyOffline), []);
});

test('6b a cancelled (void) offline payment does not count any more', async () => {
  await s.set('2027-03-01 11:30');
  const id = await s.client();
  const p = await offline(id, '2027-12-31');
  assert.equal((await s.month(id)).state, 'paid');
  await s.admin('POST', `/billing/offline-payments/${p.id}/void`, { reason: 'wrong client' });
  assert.equal((await s.month(id)).state, 'check');
  assert.equal((await s.admin('POST', `/billing/offline-payments/${p.id}/void`, { reason: 'again' }, false)).status, 404);
  await s.pay(id, 'Growth');
  assert.equal((await s.month(id)).paid_until, '2027-03-31');
});

test('6c a mistaken offline payment, voided the same minute, leaves an online client never switched off again', async () => {
  await s.set('2027-03-01 11:30');
  const id = await s.client();
  await s.pay(id, 'Growth'); // paid until 31 March, checked
  const p = await offline(id, '2027-03-02');
  await s.admin('POST', `/billing/offline-payments/${p.id}/void`, { reason: 'typed on the wrong client' });
  await s.run('2027-04-10 11:30', { step: 12 });
  assert.equal(await status(id), 'suspended', 'paid online until 31 March, never renewed');
});

// --------------------------------------------- 8. untouched settings = old timing

test('8a untouched settings: warning at 3 days, off at 5, online off 3 days after the month, as before', async () => {
  await s.set('2027-03-01 11:30');
  const saved = await s.admin('GET', '/billing/settings');
  assert.deepEqual(saved, { joining_day_reminder: true, skip_new_days: 0, skip_paid_ahead: false, steps: [{ days: 3, kind: 'warning' }], suspend_enabled: true, suspend_after_days: 5, online_grace_days: 3, online_warning: false });
  const [fresh, midway, online, unchecked] = [await s.client(), await s.client(), await s.client(), await s.client()];
  await s.paid(fresh, false);
  // Warned by the old code before the update: the migration marks step 3 as done.
  await s.clientsRepo.update(s.pool, midway, { payment_status: 'unpaid', payment_marked_unpaid_at: T('2027-02-25 12:00'), payment_warning_sent_at: T('2027-02-28 12:30'), payment_last_step_day: 3 });
  await s.warning(midway, T('2027-02-28 12:30'));
  await s.subscription(online, T('2027-03-01 13:00'));
  await s.subscription(unchecked, T('2027-03-01 13:00'), { checked: false });
  const offAt = {};
  await s.run('2027-03-07 11:30', { each: async (tick) => { await tick(); for (const [k, id] of Object.entries({ fresh, midway, online, unchecked })) if (!offAt[k] && await status(id) === 'suspended') offAt[k] = ist(Date.now()); } });
  assert.deepEqual(offAt, { fresh: '2027-03-06 11:30', midway: '2027-03-02 12:30', online: '2027-03-04 13:30' });
  assert.deepEqual(s.got(fresh), ['suspension_warning @ 2027-03-04 11:30', 'service_suspended @ 2027-03-06 11:30']);
  assert.deepEqual(s.got(midway), ['service_suspended @ 2027-03-02 12:30']);
  assert.deepEqual([...s.got(online), ...s.got(unchecked)], []);
});

test('8b joining day and admin dates fall on the same days as the old code, for every day of the month, over two years', () => {
  const rules = require('../src/services/billingRules');
  const oldJoining = (joined, d) => { // the old isReminderDueToday, for a joining time in India's daytime
    const [now, a] = [new Date(`${d}T06:00:00Z`), new Date(joined)];
    if (a.getUTCFullYear() === now.getUTCFullYear() && a.getUTCMonth() === now.getUTCMonth()) return false;
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    return now.getUTCDate() === Math.min(a.getUTCDate(), last);
  };
  for (let day = 1; day <= 31; day += 1) {
    const joined = new Date(Date.UTC(2026, 11, day, 9)).toISOString();
    const [oldDays, oldSchedule] = [[], []];
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2029, 0, 1); t += 24 * HOUR) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (oldJoining(joined, d)) oldDays.push(d);
      const last = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
      if (Number(d.slice(8)) === Math.min(day, last)) oldSchedule.push(d);
    }
    const from = T('2027-01-01 00:00');
    assert.deepEqual(rules.joiningRuns({ activated_at: joined }, from, 24).map((r) => r.on), oldDays, `joined on day ${day}`);
    const sch = { enabled: true, day_of_month: day, send_hour: 10, created_at: T('2026-01-01 00:00'), last_run_on: null, moved_from: null, moved_to: null };
    assert.deepEqual(rules.scheduleRuns(sch, from, 24).map((r) => r.on), oldSchedule, `date ${day}`);
  }
});

// ---------------------------------------------------------- 9. two checks at once

test('9 three checks at the same moment: one of every message, one switch-off', async () => {
  await s.set('2027-03-01 11:30');
  await settings({ online_warning: true });
  await s.admin('POST', '/billing/schedules', { day_of_month: 4, send_hour: 11 });
  const [warn, off, online, joined, monthly] = [await s.client(), await s.client(), await s.client(), await s.client({ activated_at: T('2026-08-05 12:00') }), await s.client()];
  await s.paid(warn, false);
  await s.subscription(online, T('2027-03-04 11:00'));
  await s.clientsRepo.update(s.pool, off, { payment_status: 'unpaid', payment_marked_unpaid_at: T('2027-02-27 11:30'), payment_last_step_day: 3, billing_reminders: false });
  await s.warning(off, T('2027-03-02 11:30'));
  const three = () => Promise.all([s.runner.tick(), s.runner.tick(), s.runner.tick()]);
  await s.set('2027-03-04 11:30');
  await three();
  await s.set('2027-03-05 11:30');
  await three();
  const names = (id) => s.log.filter((m) => m.id === id).map((m) => m.name).sort();
  assert.deepEqual(names(warn), ['payment_reminder', 'suspension_warning']);
  assert.deepEqual(names(off), ['service_suspended']);
  assert.deepEqual(names(online), ['payment_reminder', 'suspension_warning']);
  assert.deepEqual(names(joined), ['payment_reminder', 'payment_reminder']); // the 4th and the 5th
  assert.deepEqual(names(monthly), ['payment_reminder']);
  assert.equal((await s.pool.query("select 1 from audit_log where action = 'auto_suspended_nonpayment' and target like $1", [`${off}%`])).rowCount, 1);
});

// ----------------------------------------------------- 10. a normal client login

test('10 a client signs up, logs in and reads its own account through the restricted database role', async () => {
  await s.set('2027-03-01 11:30');
  const email = `story-login-${process.pid}@wasi.local`;
  const post = (path, body) => fetch(`${s.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const signup = await post('/api/auth/register', { businessName: 'Story Login', email, password: 'story-pass-123' });
  assert.equal(signup.status, 201);
  s.ids.push((await signup.json()).client.id);
  const login = await post('/api/auth/login', { email, password: 'story-pass-123' });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const get = (path) => fetch(`${s.base}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const me = await get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.match(JSON.stringify(await me.json()), new RegExp(email));
  for (const path of ['/api/billing/plans', '/api/billing/subscription', '/api/billing/invoices']) assert.equal((await get(path)).status, 200, path);
  // The new admin tables stay closed to that role.
  const db = await s.pool.connect();
  try {
    for (const table of ['coupons', 'offline_payments', 'feature_grants', 'billing_settings']) {
      await db.query('begin');
      await db.query('set local role wasi_app');
      await assert.rejects(db.query(`select 1 from public.${table}`), /permission denied/, table);
      await db.query('rollback');
    }
  } finally { db.release(); }
});
