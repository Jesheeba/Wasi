// razorpay_order_id is set by attachOrder once Razorpay has answered.
async function create(db, { client_id, subscription_id, plan, amount_inr, razorpay_order_id = null, coupon_code = null, gst_inr = 0, list_price_inr = null }) {
  const { rows } = await db.query(
    `insert into invoices (client_id, subscription_id, plan, amount_inr, razorpay_order_id, coupon_code, gst_inr, list_price_inr)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning *`,
    [client_id, subscription_id, plan, amount_inr, razorpay_order_id, coupon_code, gst_inr, list_price_inr]
  );
  return rows[0];
}

async function attachOrder(db, id, orderId) {
  await db.query('update invoices set razorpay_order_id = $2 where id = $1', [id, orderId]);
}

// This account's newest unpaid order for exactly the same payment, also in what
// it buys: a channel on its own, or an upgrade that keeps this end date. A
// failed one counts: Razorpay lets the same order be paid again.
async function findOpen(db, { client_id, plan, amount_inr, coupon_code, addon_channel, renews_at, minutes }) {
  const { rows } = await db.query(
    `select i.*, i.razorpay_order_id is null and i.created_at > now() - interval '20 seconds' as opening
       from invoices i join subscriptions s on s.id = i.subscription_id
      where i.client_id = $1 and i.plan = $2 and i.amount_inr = $3 and i.coupon_code is not distinct from $4
        and s.addon_channel is not distinct from $6 and s.renews_at is not distinct from $7
        and i.status in ('created', 'failed') and i.created_at > now() - make_interval(mins => $5)
        and (i.razorpay_order_id is not null or i.created_at > now() - interval '20 seconds')
      order by i.created_at desc limit 1`,
    [client_id, plan, amount_inr, coupon_code, minutes, addon_channel, renews_at]);
  return rows[0] || null;
}

// A coupon counts as used once an invoice charged with it is paid, also after
// a refund. An abandoned checkout does not count, so the client can retry.
async function hasPaidWithCoupon(db, clientId, couponCode, exceptOrderId = null) {
  const { rowCount } = await db.query(
    "select 1 from invoices where client_id = $1 and coupon_code = $2 and status in ('paid', 'refunded') and ($3::text is null or razorpay_order_id is distinct from $3) limit 1",
    [clientId, couponCode, exceptOrderId]
  );
  return rowCount > 0;
}

// Razorpay events are looked up by order/payment id, not a known client_id,
// so these run on the privileged connection. They can arrive twice and in any
// order: money received is never overwritten by an earlier failed attempt,
// and a refund is never undone.
async function markPaid(db, orderId, paymentId) {
  await db.query(
    `update invoices set status = 'paid', razorpay_payment_id = coalesce($2, razorpay_payment_id)
      where razorpay_order_id = $1 and status in ('created', 'failed')`, [orderId, paymentId || null]);
}

async function markFailed(db, orderId) {
  await db.query("update invoices set status = 'failed' where razorpay_order_id = $1 and status = 'created'", [orderId]);
}

// refundedPaise: everything refunded on this payment so far (null = all of
// it). 'refunded' only once the whole amount went back.
async function recordRefund(db, paymentId, refundedPaise) {
  const { rows } = await db.query(
    `update invoices set
       refunded_inr = greatest(refunded_inr, least(amount_inr, coalesce(floor($2::numeric / 100)::int, amount_inr))),
       status = case when coalesce($2::numeric, amount_inr * 100) >= amount_inr * 100 then 'refunded' else status end
     where razorpay_payment_id = $1 and status in ('paid', 'refunded') returning *`,
    [paymentId, refundedPaise ?? null]
  );
  return rows[0] || null;
}

async function listByClientId(db, clientId) {
  const { rows } = await db.query(
    'select * from invoices where client_id = $1 order by created_at desc',
    [clientId]
  );
  return rows;
}

module.exports = { create, attachOrder, findOpen, hasPaidWithCoupon, markPaid, markFailed, recordRefund, listByClientId };
