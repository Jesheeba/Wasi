// One controlled clock for the app AND the database, so a year of hourly
// billing checks can run through the real routes, SQL and column defaults.
// Local test databases only. Load this BEFORE anything from src/.
//
// How: a schema with its own now()/clock_timestamp() is put before pg_catalog
// in the search_path, and every `default now()` column is pointed at it until
// stop(). With no time set, both fall back to the real clock.
const { mock } = require('node:test');

const url = new URL(process.env.DATABASE_URL || 'postgres://none');
if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('The fake clock only runs on a local database.');
url.searchParams.set('options', '-c search_path=fakeclock,pg_catalog,public');
process.env.DATABASE_URL = url.toString();

let pool;
const defaults = async (from, to) => {
  const { rows } = await pool.query(
    `select format('alter table public.%I alter column %I set default ${to}', table_name, column_name) as sql
       from information_schema.columns where table_schema = 'public' and column_default ~ $1`, [from]);
  for (const r of rows) await pool.query(r.sql);
};

const clock = {
  async start() {
    ({ pool } = require('../../src/db/pool'));
    await pool.query(`
      create schema if not exists fakeclock;
      create table if not exists fakeclock.clock (t timestamptz);
      create sequence if not exists fakeclock.seq;
      create or replace function fakeclock.now() returns timestamptz language sql volatile as
        'select coalesce((select t from fakeclock.clock limit 1), pg_catalog.now())';
      -- strictly rising within one moment, so "newest first" stays decided
      create or replace function fakeclock.clock_timestamp() returns timestamptz language sql volatile as
        'select coalesce((select t from fakeclock.clock limit 1) + nextval(''fakeclock.seq'') * interval ''1 microsecond'', pg_catalog.clock_timestamp())';
      grant usage on schema fakeclock to public;
      grant select on fakeclock.clock to public;
      grant usage on sequence fakeclock.seq to public;
      delete from fakeclock.clock;
      insert into fakeclock.clock values (null);`);
    await defaults('^(pg_catalog\\.)?now\\(\\)$', 'fakeclock.clock_timestamp()');
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
  },
  async set(t) {
    const at = new Date(t);
    mock.timers.setTime(at.getTime());
    await pool.query("with r as (select setval('fakeclock.seq', 1)) update fakeclock.clock set t = $1 from r", [at]);
    return at;
  },
  // Call before the pool is closed.
  async stop() {
    mock.timers.reset();
    await defaults('^clock_timestamp', 'pg_catalog.now()');
    await pool.query('drop schema fakeclock cascade');
  },
};
module.exports = clock;
