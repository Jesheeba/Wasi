async function create(db, { client_id, subscription_id, plan, amount_inr, razorpay_order_id, coupon_code = null, gst_inr = 0 }) {
  const { rows } = await db.query(
    `insert into invoices (client_id, subscription_id, plan, amount_inr, razorpay_order_id, coupon_code, gst_inr)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning *`,
    [client_id, subscription_id, plan, amount_inr, razorpay_order_id, coupon_code, gst_inr]
  );
  return rows[0];
}

// A coupon counts as used once an invoice charged with it is paid. An
// abandoned checkout ('created') does not count, so the client can retry.
async function hasPaidWithCoupon(db, clientId, couponCode) {
  const { rowCount } = await db.query(
    "select 1 from invoices where client_id = $1 and coupon_code = $2 and status = 'paid' limit 1",
    [clientId, couponCode]
  );
  return rowCount > 0;
}

// Razorpay-webhook-triggered - looked up by order/payment id, not a known
// client_id, so these always run on the privileged connection.
async function markStatusByOrderId(db, orderId, status, paymentId) {
  const { rows } = await db.query(
    `update invoices set status = $2, razorpay_payment_id = coalesce($3, razorpay_payment_id)
     where razorpay_order_id = $1 returning *`,
    [orderId, status, paymentId || null]
  );
  return rows[0] || null;
}

async function markStatusByPaymentId(db, paymentId, status) {
  const { rows } = await db.query(
    `update invoices set status = $2 where razorpay_payment_id = $1 returning *`,
    [paymentId, status]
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

module.exports = { create, hasPaidWithCoupon, markStatusByOrderId, markStatusByPaymentId, listByClientId };
