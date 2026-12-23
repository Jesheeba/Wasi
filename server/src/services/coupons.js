// Coupons (build-docs/features/coupon-sirah1year.md). Single source of truth
// for coupon pricing, used by every checkout: signup and CRM renewal
// (routes/billing.js) and the partner pay link (routes/partner.js), each with a
// live preview and the real checkout, so the price shown can't drift from what
// is charged. Hardcoded rather than a coupons table: no admin UI requested yet.
const invoicesRepo = require('../repositories/invoicesRepo');

// Optional per coupon: plans (only these plan ids), expiresAt (instant it
// stops working) and oncePerClient (refused once an invoice charged with it is paid).
const COUPONS = {
  WASIMR10: { amountInr: 1 },
  // Owner, 2026-12-21: Zeedra plan only, Rs 1 for the first month, once per
  // account, until the end of 31 Dec 2026 India time (build-docs/features/coupon-sirah1year.md).
  SIRAH1YEAR: { amountInr: 1, plans: ['Zeedra'], expiresAt: '2026-12-31T18:30:00Z', oncePerClient: true },
};

// amountInr is what is charged: price plus the plan's GST (instagram-plans.md).
// A coupon amount is a fixed total with no separate GST line.
const planTotal = (planRow) => planRow.price_inr + (planRow.gst_inr || 0);

function resolveCouponAmount(planRow, couponCode) {
  const code = (couponCode || '').trim().toUpperCase();
  if (!code) return { amountInr: planTotal(planRow), gstInr: planRow.gst_inr || 0, couponApplied: null };
  const coupon = COUPONS[code];
  if (!coupon) return { amountInr: null, couponApplied: null };
  return { amountInr: coupon.amountInr, gstInr: 0, couponApplied: code };
}

// Why this client may not use a known coupon right now, or null.
async function couponRefusal(db, clientId, code, planId, now = new Date()) {
  const coupon = COUPONS[code];
  if (coupon.plans && !coupon.plans.includes(planId)) return `This coupon is only for the ${coupon.plans.join(' / ')} plan.`;
  if (coupon.expiresAt && now >= new Date(coupon.expiresAt)) return 'This coupon has expired.';
  if (coupon.oncePerClient && await invoicesRepo.hasPaidWithCoupon(db, clientId, code)) {
    return 'This coupon has already been used on your account.';
  }
  return null;
}

module.exports = { COUPONS, planTotal, resolveCouponAmount, couponRefusal };
