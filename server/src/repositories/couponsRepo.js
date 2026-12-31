// Coupons (migration 179). Admin only tables: always the privileged pool.
const normalize = (code) => String(code || '').trim().toUpperCase();

// An order holds a use for this long after it is opened, so the last use
// cannot be sold twice; a checkout opened again within it reuses the order.
const HOLD_MINUTES = 30;

const USED = "i.status in ('paid', 'refunded')";
const LIST = `select c.*, (now() < c.starts_at) as not_started, (c.ends_at <= now()) as ended,
    u.uses, u.on_invoice, u.revenue_inr, u.discount_inr
  from coupons c cross join lateral (
    select count(*) filter (where ${USED})::int as uses, count(*) > 0 as on_invoice,
      coalesce(sum(i.amount_inr - i.refunded_inr) filter (where ${USED}), 0)::int as revenue_inr,
      coalesce(sum(i.list_price_inr - i.amount_inr) filter (where ${USED}), 0)::int as discount_inr
    from invoices i where i.coupon_code = c.code) u`;

async function findByCode(db, code, { lock = false } = {}) {
  const { rows } = await db.query(`select * from coupons where code = $1${lock ? ' for update' : ''}`, [normalize(code)]);
  return rows[0] || null;
}

async function lockById(db, id) {
  const { rows } = await db.query('select id from coupons where id = $1 for update', [id]);
  return rows[0] || null;
}

async function list(db) {
  return (await db.query(`${LIST} order by c.created_at desc, c.code`)).rows;
}

async function findWithUsage(db, id) {
  return (await db.query(`${LIST} where c.id = $1`, [id])).rows[0] || null;
}

// Paid uses plus orders still open. This account's own open order for the same
// plan is left out: checkout gives that order back instead of a second one.
async function countTaken(db, code, { clientId, planId }) {
  const { rows } = await db.query(
    `select count(*)::int as n from invoices i where i.coupon_code = $1
       and (${USED} or (i.created_at > now() - make_interval(mins => $2) and not (i.client_id = $3 and i.plan = $4)))`,
    [code, HOLD_MINUTES, clientId, planId]);
  return rows[0].n;
}

// Paid uses, without the order being confirmed now.
async function countPaid(db, code, exceptOrderId) {
  const { rows } = await db.query(
    `select count(*)::int as n from invoices i where i.coupon_code = $1 and ${USED} and i.razorpay_order_id is distinct from $2`, [code, exceptOrderId]);
  return rows[0].n;
}

const COLUMNS = ['code', 'note', 'offer_type', 'offer_value', 'plans', 'extra_instagram_days', 'starts_at', 'ends_at', 'once_per_client', 'max_uses', 'enabled'];

async function create(db, coupon, createdBy) {
  const { rows } = await db.query(
    `insert into coupons (${COLUMNS.join(', ')}, created_by) values (${COLUMNS.map((_, i) => `$${i + 1}`).join(', ')}, $${COLUMNS.length + 1}) returning id`,
    [...COLUMNS.map((c) => coupon[c]), createdBy]);
  return rows[0].id;
}

async function update(db, id, coupon) {
  await db.query(
    `update coupons set ${COLUMNS.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() where id = $1`,
    [id, ...COLUMNS.map((c) => coupon[c])]);
}

async function remove(db, id) {
  await db.query('delete from coupons where id = $1', [id]);
}

// Who used it. The subscription's created_at is moved to the payment time
// when it is paid (subscriptionsRepo.activate); invoices have no paid date.
async function listUses(db, id) {
  const { rows } = await db.query(
    `select i.client_id, cl.name as client_name, i.plan, i.amount_inr - i.refunded_inr as paid_inr,
            coalesce(s.created_at, i.created_at) as paid_at, g.ends_at as extra_ends_at,
            coalesce(g.closed_at is null and g.ends_at > now(), false) as extra_open
       from coupons c join invoices i on i.coupon_code = c.code and ${USED}
       join clients cl on cl.id = i.client_id
       left join subscriptions s on s.id = i.subscription_id
       left join lateral (select ends_at, closed_at from feature_grants
         where client_id = i.client_id and coupon_id = c.id and created_at >= i.created_at
         order by created_at limit 1) g on true
      where c.id = $1 order by paid_at desc`, [id]);
  return rows;
}

module.exports = { HOLD_MINUTES, normalize, findByCode, lockById, list, findWithUsage, countTaken, countPaid, create, update, remove, listUses };
