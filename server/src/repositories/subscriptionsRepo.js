// The current subscription: the newest one that was paid for (or a trial). A
// checkout opened but not paid only counts when there is nothing else, so it
// never hides the plan the client is on (partnerPlan.activePlan agrees).
async function findByClientId(db, clientId) {
  const { rows } = await db.query(
    "select * from subscriptions where client_id = $1 order by (status in ('active', 'trial', 'cancelled')) desc, created_at desc limit 1",
    [clientId]
  );
  return rows[0] || null;
}

async function create(db, { client_id, plan, status, payment_provider_ref }) {
  const { rows } = await db.query(
    `insert into subscriptions (client_id, plan, status, payment_provider_ref)
     values ($1, $2, coalesce($3, 'pending_payment'), $4)
     returning *`,
    [client_id, plan, status, payment_provider_ref || null]
  );
  return rows[0];
}

// Looked up by provider ref rather than client_id - used both by the
// Razorpay webhook (privileged connection, no client context at all) and by
// billing.js's client-initiated cancel route (req.db); RLS's policy still
// applies on top of whatever WHERE clause is here, so either caller is safe.
async function updateByProviderRef(db, payment_provider_ref, fields) {
  const columns = Object.keys(fields);
  const setClause = columns.map((col, i) => `${col} = $${i + 2}`).join(', ');
  const values = columns.map((col) => fields[col]);
  const { rows } = await db.query(
    `update subscriptions set ${setClause} where payment_provider_ref = $1 returning *`,
    [payment_provider_ref, ...values]
  );
  return rows[0] || null;
}

// The first confirmation of an order, or null when it was confirmed before.
// created_at becomes the payment time: the current plan is the newest PAID
// one, and an order can be paid well after it was opened.
async function activate(db, id, renewsAt) {
  const { rows } = await db.query(
    `update subscriptions set status = 'active', renews_at = $2, created_at = clock_timestamp()
      where id = $1 and status in ('pending_payment', 'payment_failed') returning *`, [id, renewsAt]);
  return rows[0] || null;
}

// A failed attempt never undoes a confirmed payment on the same order.
async function markFailed(db, orderId) {
  const { rows } = await db.query(
    "update subscriptions set status = 'payment_failed' where payment_provider_ref = $1 and status = 'pending_payment' returning *", [orderId]);
  return rows[0] || null;
}

// The plan row this client is on, read inside the caller's transaction. Same
// choice as partnerPlan.activePlan.
async function currentPlan(db, clientId) {
  const { rows } = await db.query(
    `select p.* from subscriptions s join plans p on p.id = s.plan
      where s.client_id = $1 and (s.status in ('active', 'trial') or (s.status = 'cancelled' and s.renews_at is not null))
      order by s.created_at desc limit 1`, [clientId]);
  return rows[0] || null;
}

// Current subscription per client (same choice as findByClientId), joined with client identity - powers the
// admin Billing page (spec §5 "Billing" row). Admin-only, privileged.
async function listAllWithClient(db) {
  const { rows } = await db.query(`
    select distinct on (s.client_id)
      s.*, c.name as client_name, c.email as client_email, c.tenant_slug
    from subscriptions s
    join clients c on c.id = s.client_id
    order by s.client_id, (s.status in ('active', 'trial', 'cancelled')) desc, s.created_at desc
  `);
  return rows;
}

module.exports = { findByClientId, create, activate, markFailed, currentPlan, updateByProviderRef, listAllWithClient };
