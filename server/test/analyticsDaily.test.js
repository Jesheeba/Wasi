// pro-redesign-program phase 2: GET /api/analytics/daily and admin Statistics in
// India time (build-docs/features/chart-placement.md, honesty rules 3, 4, 5, 6, 9).
// Needs a database: run against a LOCAL Postgres (TEST_DATABASE_URL), never the
// shared one. India-time moments are computed in SQL so the machine's own clock
// and time zone can't change the result.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

let server, base, tokenA, tokenB, clientA, clientB, adminToken;
const stamp = Date.now();
const IST = "'Asia/Kolkata'";
// SQL for "<IST day offset> at HH:MM India time" as a timestamptz.
const istAt = (dayOffset, hhmm) =>
  `((((now() at time zone ${IST})::date + ${dayOffset})::timestamp + time '${hhmm}') at time zone ${IST})`;

async function register(label) {
  const r = await fetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `__test_suite__daily_${label}`, email: `test-suite-daily-${label}-${stamp}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((x) => x.json());
  assert.ok(r.token && r.client && r.client.id, `register ${label}`);
  return r;
}
const get = (path, token) => fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  const a = await register('a');
  const b = await register('b');
  tokenA = a.token; clientA = a.client.id; tokenB = b.token; clientB = b.client.id;

  const { rows: [chat] } = await pool.query(`insert into chats (client_id, name) values ($1, 'daily test chat') returning id`, [clientA]);
  const msg = (sentAtSql, direction, status, source = 'api') => pool.query(
    `insert into messages (chat_id, client_id, direction, body, status, source, sent_at)
     values ($1, $2, $3, 'x', $4, $5, ${sentAtSql})`, [chat.id, clientA, direction, status, source]);
  await msg(istAt(-40, '12:00'), 'out', 'read');            // data starts 40 days ago
  await msg(istAt(-10, '12:00'), 'out', 'read');            // previous 7-day window
  await msg(istAt(-10, '12:30'), 'out', 'read');
  await msg(istAt(-1, '23:30'), 'out', 'delivered');        // yesterday, late evening IST
  await msg(istAt(0, '00:30'), 'out', 'read');              // today, just after IST midnight (UTC: yesterday)
  await msg(istAt(0, '00:30'), 'out', 'failed');
  await msg(istAt(0, '00:30'), 'out', 'pending');
  await msg(istAt(0, '00:30'), 'in', 'delivered');      // inbound rows use delivered/sent
  await msg(istAt(0, '00:30'), 'out', 'sent', 'whatsapp_app'); // owner's phone: excluded
  await pool.query(`insert into contacts (client_id, name, phone, created_at) values ($1, 'Daily Test', '91900${String(stamp).slice(-7)}', ${istAt(0, '00:30')})`, [clientA]);

  const login = await fetch(`${base}/api/admin/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  }).then((x) => x.json());
  adminToken = login.token;
});

after(async () => {
  await pool.query('delete from clients where id = any($1::uuid[])', [[clientA, clientB]]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('rule 9: days are India time - a message at 00:30 IST counts on today, 23:30 IST on yesterday', async () => {
  const body = await get('/api/analytics/daily?days=7', tokenA).then((r) => r.json());
  assert.equal(body.timezone, 'Asia/Kolkata');
  assert.equal(body.series.length, 7);
  const today = body.series[6];
  const yesterday = body.series[5];
  assert.equal(today.date, body.today);
  assert.match(today.date, /^\d{4}-\d{2}-\d{2}$/, 'plain date text, not a shifted timestamp');
  assert.deepEqual(
    { sent: today.sent, delivered: today.delivered, seen: today.seen, failed: today.failed, notDelivered: today.notDelivered, received: today.received, newContacts: today.newContacts },
    { sent: 3, delivered: 1, seen: 1, failed: 1, notDelivered: 1, received: 1, newContacts: 1 },
    'own-phone echo excluded; buckets by furthest stage');
  assert.equal(yesterday.sent, 1);
  assert.equal(yesterday.delivered, 1);
  assert.equal(yesterday.seen, 0);
});

test('rule 4: today is marked partial; current vs previous are equal-length windows', async () => {
  const body = await get('/api/analytics/daily?days=7', tokenA).then((r) => r.json());
  assert.equal(body.series[6].partial, true);
  assert.equal(body.series.filter((d) => d.partial).length, 1);
  assert.equal(body.totals.current.sent, 4);
  assert.ok(body.totals.previous, 'data covers the previous 7 days, so it is compared');
  assert.equal(body.totals.previous.sent, 2);
  assert.equal(body.totals.previous.seen, 2);
});

test('rule 5 + 6: rates carry their counts and say when the sample is too small', async () => {
  const body = await get('/api/analytics/daily?days=7', tokenA).then((r) => r.json());
  assert.deepEqual(body.rates.delivered, { count: 2, of: 4, value: 0.5, enough: false });
  assert.equal(body.minSample, 20);
});

test('rule 3: days before the account had data are unknown (null), not zero; previous needs full coverage', async () => {
  const body = await get('/api/analytics/daily?days=90', tokenA).then((r) => r.json());
  assert.equal(body.series.length, 90);
  const unknown = body.series.filter((d) => !d.known);
  const known = body.series.filter((d) => d.known);
  assert.ok(unknown.length >= 48 && unknown.length <= 50, `about 49 unknown days, got ${unknown.length}`);
  assert.ok(unknown.every((d) => d.sent === null && d.received === null));
  assert.equal(known[0].date, body.dataSince);
  assert.ok(known.every((d) => typeof d.sent === 'number'), 'known days are real numbers, zero included');
  assert.equal(body.totals.previous, null, 'previous 90 days not covered by data');
});

test('a new account with no data has no known days and no comparison', async () => {
  const body = await get('/api/analytics/daily?days=30', tokenB).then((r) => r.json());
  assert.equal(body.dataSince, null);
  assert.ok(body.series.every((d) => d.known === false && d.sent === null));
  assert.equal(body.totals.current.sent, 0);
  assert.equal(body.totals.previous, null);
});

test('tenant isolation: another account never sees these messages', async () => {
  const body = await get('/api/analytics/daily?days=7', tokenB).then((r) => r.json());
  assert.equal(body.totals.current.sent, 0);
  assert.equal(body.totals.current.received, 0);
});

test('only 7, 30 or 90 days are accepted', async () => {
  for (const d of ['10', '0', 'abc', '365']) {
    const r = await get(`/api/analytics/daily?days=${d}`, tokenA);
    assert.equal(r.status, 400, `days=${d}`);
  }
  assert.equal((await get('/api/analytics/daily', tokenA)).status, 200, 'defaults to 30');
  assert.equal((await fetch(`${base}/api/analytics/daily`)).status, 401, 'needs a login');
});

test('admin Statistics: India-time day keys as plain text, 00:30 IST messages on today', async () => {
  assert.ok(adminToken, 'admin login (set TEST_ADMIN_PASSWORD for a non-local database)');
  const stats = await get('/api/admin/stats?days=7', adminToken).then((r) => r.json());
  const { rows: [{ today, yesterday }] } = await pool.query(
    `select to_char((now() at time zone ${IST})::date, 'YYYY-MM-DD') as today,
            to_char((now() at time zone ${IST})::date - 1, 'YYYY-MM-DD') as yesterday`);
  for (const key of ['messageVolume', 'clientGrowth', 'webhookDaily', 'apiKeyDaily']) {
    for (const row of stats[key] || []) assert.match(String(row.date), /^\d{4}-\d{2}-\d{2}$/, `${key} date ${row.date}`);
  }
  const todayRow = stats.messageVolume.find((r) => r.date === today);
  const ydayRow = stats.messageVolume.find((r) => r.date === yesterday);
  assert.ok(todayRow && todayRow.messages_sent >= 4 && todayRow.messages_received >= 1, 'today (IST) holds the 00:30 messages');
  assert.ok(ydayRow && ydayRow.messages_sent >= 1, 'yesterday (IST) holds the 23:30 message');
  assert.ok(stats.clientGrowth.some((r) => r.date === today && r.new_clients >= 2), 'test clients counted on today (IST)');
});
