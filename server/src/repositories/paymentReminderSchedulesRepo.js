const { pool } = require('../db/pool');

// Dates as text: a `date` read as a JS Date shifts by a day when the server is not on UTC.
const COLUMNS = `id, day_of_month, send_hour, enabled, last_run_on::text as last_run_on, last_run_summary,
  moved_from::text as moved_from, moved_to::text as moved_to, missed_move::text as missed_move, created_by, created_at`;

async function list() {
  const { rows } = await pool.query(`select ${COLUMNS} from payment_reminder_schedules order by day_of_month, send_hour`);
  return rows;
}

async function listEnabled() {
  const { rows } = await pool.query(`select ${COLUMNS} from payment_reminder_schedules where enabled order by day_of_month, send_hour`);
  return rows;
}

async function findById(id) {
  const { rows } = await pool.query(`select ${COLUMNS} from payment_reminder_schedules where id = $1`, [id]);
  return rows[0] || null;
}

async function create({ day_of_month, send_hour, created_by }) {
  const { rows } = await pool.query(
    `insert into payment_reminder_schedules (day_of_month, send_hour, created_by) values ($1, $2, $3) returning ${COLUMNS}`,
    [day_of_month, send_hour, created_by || null]
  );
  return rows[0];
}

// fields come from services/billingRules.js (planMove, planEdit...), worked out
// on `schedule`. Null when it ran, or was changed, in the meantime.
async function update(schedule, fields) {
  const columns = Object.keys(fields);
  const { rows } = await pool.query(
    `update payment_reminder_schedules set ${columns.map((c, i) => `${c} = $${i + 5}`).join(', ')}
      where id = $1 and last_run_on is not distinct from $2::date
        and moved_from is not distinct from $3::date and moved_to is not distinct from $4::date
      returning ${COLUMNS}`,
    [schedule.id, schedule.last_run_on, schedule.moved_from, schedule.moved_to, ...columns.map((c) => fields[c])]
  );
  return rows[0] || null;
}

async function remove(id) {
  const { rowCount } = await pool.query('delete from payment_reminder_schedules where id = $1', [id]);
  return rowCount > 0;
}

// Atomic once-per-day claim. Returns the row only for the caller that wins;
// a second tick/instance on the same date gets null and must not send.
// Claimed BEFORE sending (at-most-once): a crash mid-send skips the rest of
// that day's run rather than risking a double reminder.
async function claimForDate(id, dateString) {
  const { rows } = await pool.query(
    `update payment_reminder_schedules set last_run_on = $2::date
     where id = $1 and enabled and (last_run_on is null or last_run_on < $2::date) returning ${COLUMNS}`,
    [id, dateString]
  );
  return rows[0] || null;
}

async function recordSummary(id, summary) {
  await pool.query('update payment_reminder_schedules set last_run_summary = $2 where id = $1', [id, summary]);
}

module.exports = { list, listEnabled, findById, create, update, remove, claimForDate, recordSummary };
