// Free Instagram days from a coupon (admin-billing-spec.md "Coupon extra").
// They start when the payment is confirmed and end on the hourly tick.
// Everything here locks the client row first, so a payment and the tick
// cannot undo each other.
const { pool } = require('../db/pool');
const { inTransaction } = require('../utils/transaction');
const subscriptionsRepo = require('../repositories/subscriptionsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');

// db: the payment's transaction, holding the client row, after the plan's own
// switches are set. turned_on = these days are the reason Instagram is on, so
// ending them switches it off; an admin's own "on" is left alone.
async function startFromCoupon(db, clientId, coupon, planRow) {
  if (!coupon?.extra_instagram_days || !planRow || planRow.instagram || planRow.api_only) return;
  const { rows: old } = await db.query(
    'update feature_grants set closed_at = now() where client_id = $1 and closed_at is null returning ends_at, turned_on', [clientId]);
  const { rowCount: switchedOn } = await db.query(
    'update clients set instagram_enabled = true where id = $1 and not instagram_enabled', [clientId]);
  const oldEnd = old.reduce((max, g) => (g.ends_at > max ? g.ends_at : max), new Date(0));
  await db.query(
    `insert into feature_grants (client_id, coupon_id, ends_at, turned_on)
     values ($1, $2, greatest(now() + make_interval(days => $3), $4), $5)`,
    [clientId, coupon.id, coupon.extra_instagram_days, oldEnd, switchedOn > 0 || old.some((g) => g.turned_on)]);
}

// Hourly. Returns how many accounts had Instagram switched off.
async function endDue() {
  const { rows } = await pool.query('select distinct client_id from feature_grants where closed_at is null and ends_at <= now()');
  let off = 0;
  for (const { client_id: clientId } of rows) {
    try {
      const switchedOff = await inTransaction(async (db) => {
        await db.query('select 1 from clients where id = $1 for no key update', [clientId]);
        const { rows: ended } = await db.query(
          'update feature_grants set closed_at = now() where client_id = $1 and closed_at is null and ends_at <= now() returning turned_on', [clientId]);
        if (!ended.some((g) => g.turned_on)) return false;
        if ((await subscriptionsRepo.currentPlan(db, clientId))?.instagram) return false;
        if (await subscriptionsRepo.isPaidAlone(db, clientId, 'instagram')) return false;
        return (await db.query('update clients set instagram_enabled = false where id = $1 and instagram_enabled', [clientId])).rowCount > 0;
      });
      if (switchedOff) {
        off += 1;
        await auditLogRepo.record({ actor_type: 'system', actor_id: clientId, action: 'instagram_extra_ended', target: `${clientId}: free Instagram days from a coupon are over` });
      }
    } catch (err) {
      console.error(`[featureGrants] could not end the free days of ${clientId}:`, err.message);
    }
  }
  return off;
}

// The plan or channel that also paid for Instagram is gone. True while free days
// are still running: they are now the reason it is on, so their end switches it off.
async function takeOver(db, clientId, at = new Date()) {
  const { rowCount } = await db.query(
    'update feature_grants set turned_on = true where client_id = $1 and closed_at is null and ends_at > $2::timestamptz', [clientId, at]);
  return rowCount > 0;
}

// An admin used the Instagram switch: their choice stays.
async function closeForClient(clientId) {
  await pool.query('update feature_grants set closed_at = now() where client_id = $1 and closed_at is null', [clientId]);
}

module.exports = { startFromCoupon, takeOver, endDue, closeForClient };
