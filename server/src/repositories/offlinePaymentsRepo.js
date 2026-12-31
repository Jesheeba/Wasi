// Payments made outside Wasi, written down by an admin (admin-billing-spec.md).
// Admin only: privileged pool. Never deleted, only voided with a reason.
const { pool } = require('../db/pool');

const COLUMNS = `id, client_id, client_name, plan, amount_inr, gst_inr, paid_on::text as paid_on, method, reference,
  covers_until::text as covers_until, note, recorded_by, voided_at, void_reason, created_at`;

async function list(clientId = null) {
  const { rows } = await pool.query(
    `select ${COLUMNS} from offline_payments where ($1::uuid is null or client_id = $1)
      order by offline_payments.paid_on desc, created_at desc limit 500`, [clientId]);
  return rows;
}

async function create(db, p) {
  const { rows } = await db.query(
    `insert into offline_payments (client_id, client_name, plan, amount_inr, gst_inr, paid_on, method, reference, covers_until, note, recorded_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning ${COLUMNS}`,
    [p.client_id, p.client_name, p.plan, p.amount_inr, p.gst_inr, p.paid_on, p.method, p.reference, p.covers_until, p.note, p.recorded_by]);
  return rows[0];
}

async function voidPayment(db, id, reason) {
  const { rows } = await db.query(
    `update offline_payments set voided_at = now(), void_reason = $2 where id = $1 and voided_at is null returning ${COLUMNS}`, [id, reason]);
  return rows[0] || null;
}

module.exports = { list, create, voidPayment };
