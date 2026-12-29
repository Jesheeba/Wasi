// A browser that disconnects while its request is still saving: the save finishes as one, inside
// its transaction and as wasi_app. Before 2026-12-26 the connection was released under the
// handler and the rest was saved statement by statement. Real embedded Postgres.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');
const express = require('express');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

let pgServer; let pool; let server; let base; let tenant; let clientId; let running; let step;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tags = async () => (await pool.query('select name from tags where client_id = $1 order by name', [clientId])).rows.map((r) => r.name);

before(async () => {
  pgServer = await startEmbeddedPostgres();
  process.env.DATABASE_URL = pgServer.url; process.env.TEST_DATABASE_URL = pgServer.url;
  ({ pool } = require('../src/db/pool'));
  tenant = require('../src/middleware/tenantContext');
  clientId = crypto.randomUUID();
  await pool.query("insert into clients (id, name, email, password_hash, tenant_slug) values ($1, 'Disconnect', 'disconnect@wasi.local', 'x', 'disconnect')", [clientId]);
  const app = express();
  app.use((req, res, next) => { req.clientId = clientId; next(); }, tenant.withTenantContext);
  app.post('/save/:name', async (req, res, next) => {
    let done; running = new Promise((r) => { done = r; });
    try {
      const add = (n) => req.db.query('insert into tags (client_id, name) values ($1, $2)', [clientId, `${req.params.name}${n}`]);
      await add(1);
      step(); // the browser goes away here
      await wait(300);
      await add(2);
      req.role = (await req.db.query('select current_user u')).rows[0].u;
      if (req.query.fail) throw new Error('no');
      res.json({ ok: true });
    } catch (err) { next(err); } finally { done(req.role); }
  });
  app.use((err, req, res, next) => { res.status(500).json({ error: err.message }); });
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await pool.end(); await pgServer.stop(); });

async function dropped(path) {
  const gone = new AbortController();
  step = () => gone.abort();
  await assert.rejects(fetch(`${base}${path}`, { method: 'POST', signal: gone.signal }));
  const role = await running;
  await wait(200);
  assert.equal(pool.idleCount, pool.totalCount, 'every connection is back');
  return role;
}

test('the browser disconnects during a save: everything is saved, still as wasi_app', async () => {
  assert.equal(await dropped('/save/a'), 'wasi_app');
  assert.deepEqual(await tags(), ['a1', 'a2']);
});

test('the browser disconnects and the save then fails: nothing is saved', async () => {
  await dropped('/save/b?fail=1');
  assert.deepEqual(await tags(), ['a1', 'a2']);
});

test('a handler that never answers after the disconnect loses its connection for good', async () => {
  const calls = [];
  const connect = mock.method(pool, 'connect', async () => ({ query: async (q) => { calls.push(q.trim().split(/\W/)[0]); }, release: (destroy) => calls.push(destroy ? 'destroyed' : 'released') }));
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const res = Object.assign(new EventEmitter(), { headersSent: false, statusCode: 200, json() {}, send() {} });
    await new Promise((next) => tenant.withTenantContext({ clientId }, res, next));
    res.emit('close');
    await new Promise(setImmediate);
    assert.deepEqual(calls, ['BEGIN']);
    mock.timers.tick(60000);
    await new Promise(setImmediate);
    assert.deepEqual(calls, ['BEGIN', 'ROLLBACK', 'destroyed']);
  } finally { mock.timers.reset(); connect.mock.restore(); }
});
