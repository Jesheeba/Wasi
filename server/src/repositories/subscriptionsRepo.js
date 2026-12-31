// The current subscription: the newest one that was paid for (or a trial). A
// checkout opened but not paid only counts when there is nothing else, so it
// never hides the plan the client is on (partnerPlan.activePlan agrees). A
// channel paid on its own comes after a real plan (fair-plan-changes.md).
async function findByClientId(db, clientId) {
  const { rows } = await db.query(
    "select * from subscriptions where client_id = $1 order by (status in ('active', 'trial', 'cancelled')) desc, (addon_channel is null) desc, created_at desc limit 1",
    [clientId]
  );
  return rows[0] || null;
}

async function create(db, { client_id, plan, status, payment_provider_ref, renews_at = null, addon_channel = null }) {
  const { rows } = await db.query(
    `insert into subscriptions (client_id, plan, status, payment_provider_ref, renews_at, addon_channel)
     values ($1, $2, coalesce($3, 'pending_payment'), $4, $5, $6)
     returning *`,
    [client_id, plan, status, payment_provider_ref || null, renews_at, addon_channel]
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

// Current subscription per client (same choice as findByClientId), joined with client identity - powers the
// admin Billing page (spec §5 "Billing" row). Admin-only, privileged.
async function listAllWithClient(db) {
  const { rows } = await db.query(`
    select distinct on (s.client_id)
      s.*, c.name as client_name, c.email as client_email, c.tenant_slug
    from subscriptions s
    join clients c on c.id = s.client_id
    order by s.client_id, (s.status in ('active', 'trial', 'cancelled')) desc, (s.addon_channel is null) desc, s.created_at desc
  `);
  return rows;
}

module.exports = { findByClientId, create, updateByProviderRef, listAllWithClient };
