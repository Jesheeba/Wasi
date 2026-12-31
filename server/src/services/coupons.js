// Coupon rules and prices (build-docs/features/admin-billing-spec.md). Coupons
// are made in admin (routes/adminCoupons.js). Every place that shows or charges
// a coupon price uses discountedPrice, so they cannot disagree. A coupon is for
// one payment; the next month is full price.
const { pool } = require('../db/pool');
const couponsRepo = require('../repositories/couponsRepo');
const invoicesRepo = require('../repositories/invoicesRepo');
const renewalCheck = require('./renewalCheck');

const MAX_DAYS_AHEAD = 35;
const INVALID = 'Invalid coupon code.';

// What is charged: the plan's price plus its GST (instagram-plans.md).
const planTotal = (planRow) => planRow.price_inr + (planRow.gst_inr || 0);

// Total with GST after the offer: at least Rs 1 (Razorpay's minimum) and never
// more than the normal price. The GST share goes down in proportion.
function discountedPrice(planRow, offer) {
  const total = planTotal(planRow);
  const wanted = {
    fixed_price: () => offer.offer_value,
    amount_off: () => total - offer.offer_value,
    percent_off: () => Math.round((total * (100 - offer.offer_value)) / 100),
  }[offer.offer_type]();
  const amountInr = Math.min(total, Math.max(1, wanted));
  return { amountInr, gstInr: Math.round(((planRow.gst_inr || 0) * amountInr) / total) };
}

// End of the time already paid for. Takes a pool connection of its own, so
// read it before opening a transaction.
const paidAheadUntil = (clientId) => renewalCheck.nextPeriodStart(clientId, '');

// Why this account may not use this coupon for this plan now, or null.
async function refusalFor(db, coupon, { clientId, planId, now = new Date(), paidAhead }) {
  if (!coupon) return INVALID;
  if (!coupon.enabled) return 'This coupon is switched off.';
  if (now < coupon.starts_at) return 'This coupon has not started yet.';
  if (coupon.ends_at && now >= coupon.ends_at) return 'This coupon has expired.';
  if (!coupon.plans.includes(planId)) return `This coupon is only for the ${coupon.plans.join(' / ')} plan${coupon.plans.length > 1 ? 's' : ''}.`;
  if (coupon.once_per_client && await invoicesRepo.hasPaidWithCoupon(db, clientId, coupon.code)) {
    return 'This coupon has already been used on your account.';
  }
  if (coupon.max_uses && await couponsRepo.countTaken(db, coupon.code, { clientId, planId }) >= coupon.max_uses) {
    return 'This coupon has been used the most times it allows.';
  }
  if (paidAhead - now > MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000) {
    return `Your account is already paid for more than ${MAX_DAYS_AHEAD} days ahead. Use this coupon closer to your renewal date.`;
  }
  return null;
}

// The price shown when a client presses Apply: { refusal } or the answer the
// three checkout pages use. Privileged pool: coupons are not readable as wasi_app.
async function preview(clientId, planRow, code, now) {
  const coupon = await couponsRepo.findByCode(pool, code);
  const paidAhead = coupon && await paidAheadUntil(clientId);
  const refusal = await refusalFor(pool, coupon, { clientId, planId: planRow.id, now, paidAhead });
  if (refusal) return { refusal };
  return {
    couponApplied: coupon.code,
    amountInr: discountedPrice(planRow, coupon).amountInr,
    originalAmountInr: planTotal(planRow),
    ...(coupon.extra_instagram_days ? { extraInstagramDays: coupon.extra_instagram_days } : {}),
  };
}

module.exports = { MAX_DAYS_AHEAD, planTotal, discountedPrice, paidAheadUntil, refusalFor, preview };
