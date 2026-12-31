// Shared by the admin billing tests: real app and local database, disposable
// clients, WhatsApp sending stubbed (nothing reaches Meta).
const { ADMIN_PASSWORD } = require('./adminCredentials');

const DAY = 24 * 60 * 60 * 1000;
const realFetch = global.fetch;

async function start(suite) {
  // These tests run whole billing checks, which act on every client in the database.
  if (!['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname)) throw new Error('Billing tests only run on a local database.');
  const { createApp } = require('../../src/app');
  const { pool } = require('../../src/db/pool');
  const { signAdminToken } = require('../../src/utils/auth');
  const clientsRepo = require('../../src/repositories/clientsRepo');
  const clientNotifier = require('../../src/services/clientNotifier');
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://localhost:${server.address().port}`;
  const login = await realFetch(`${base}/api/admin/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@wasi.local', password: ADMIN_PASSWORD }),
  }).then((r) => r.json());
  const { rows: [me] } = await pool.query("select * from admin_users where email = 'admin@wasi.local'");
  const { rows: [{ started }] } = await pool.query('select now() as started');
  const others = (await pool.query('select id, last_reminder_sent_on::text as day from clients')).rows;
  const settings = (await pool.query('select * from billing_settings')).rows[0];

  const h = {
    pool, clientsRepo, base, ids: [], sent: [], failFor: new Set(), beforeSend: null,
    // SQL-level fields of a new client; dates may be Date objects.
    async client(fields = {}) {
      const n = h.ids.length;
      const c = await clientsRepo.create(pool, { name: `${suite}${n}`, email: `${suite}${n}-${Date.now()}@wasi.local`, tenant_slug: `${suite}${n}-${Date.now()}`.replace(/_/g, '-'), status: 'active' });
      h.ids.push(c.id);
      await clientsRepo.update(pool, c.id, { contact_phone: `91900000${String(1000 + n)}`, ...fields });
      return c.id;
    },
    row: async (id) => (await clientsRepo.findById(pool, id)),
    async subscription(id, renewsAt, { plan = 'Starter', status = 'active', checked = true } = {}) {
      await pool.query('insert into subscriptions (client_id, plan, status, renews_at, renewal_checked, payment_provider_ref) values ($1,$2,$3,$4,$5,$6)',
        [id, plan, status, renewsAt, checked, `order_${suite}${id}_${Math.random()}`]);
    },
    async warning(id, at, status = 'sent') {
      await pool.query(
        `insert into payment_notifications (client_id, client_name, kind, trigger, template_name, status, created_at)
         values ($1, 'x', 'suspension_warning', 'nonpayment_timeline', 'wasi_suspension_warning', $2, $3)`, [id, status, at]);
    },
    // Rows written while the clock is faked get the faked time.
    stamp: (id, at) => pool.query("update payment_notifications set created_at = $2 where client_id = $1 and created_at > now() - interval '1 minute' and client_name <> 'x'", [id, at]),
    sentTo: (id) => h.sent.filter((m) => m.id === id).map((m) => m.name),
    async call(method, path, body, role = 'super_admin') {
      const token = role === 'super_admin' ? login.token : signAdminToken({ ...me, role });
      const r = await realFetch(`${base}${path}`, {
        method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    billing: (method, path, body, role) => h.call(method, `/api/admin/billing${path}`, body, role),
    setSettings: (s) => pool.query(`update billing_settings set ${Object.keys(s).map((k, i) => `${k} = $${i + 1}`).join(', ')}`,
      Object.values(s).map((v) => (Array.isArray(v) ? JSON.stringify(v) : v))),
    resetSettings: () => h.setSettings(Object.fromEntries(Object.entries(settings).filter(([k]) => !['id', 'updated_at'].includes(k)))),
    async stop() {
      await h.resetSettings();
      clientNotifier.sendTemplateToClient = realSend;
      await pool.query('delete from payment_notifications where client_id = any($1) or created_at >= $2', [h.ids, started]);
      for (const o of others) await pool.query('update clients set last_reminder_sent_on = $2 where id = $1', [o.id, o.day]);
      await pool.query('delete from offline_payments where client_id = any($1)', [h.ids]);
      await pool.query("delete from audit_log where target like any($1) or (created_at >= $2 and action ~ '^(payment_reminder|billing_settings)')", [h.ids.map((i) => `${i}%`), started]);
      await pool.query('delete from clients where id = any($1)', [h.ids]);
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
      await pool.end();
    },
  };
  const realSend = clientNotifier.sendTemplateToClient;
  clientNotifier.sendTemplateToClient = async (c, { name, bodyParams }) => {
    if (h.beforeSend) await h.beforeSend(c);
    h.sent.push({ id: c.id, name, bodyParams });
    if (h.failFor.has(c.id)) throw new Error('This number is not on WhatsApp');
    return `wamid.${Math.random()}`;
  };
  return h;
}

module.exports = { start, DAY };
