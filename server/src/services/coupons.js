// Coupon rules and prices (build-docs/features/admin-billing-spec.md). Coupons
// are made in admin (routes/adminCoupons.js). Every place that shows or charges
// a coupon price uses discountedPrice, so they cannot disagree. A coupon is for
// one payment; the next month is full price.
const { pool } = require('../db/pool');
const couponsRepo = require('../repositories/couponsRepo');
const invoicesRepo = require('../repositories/invoicesRepo');

const MAX_DAYS_AHEAD = 35;
const INVALID = 'Invalid coupon code.';
const ON_UPGRADE = 'Coupons cannot be used here, because you pay only for what you add.';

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

// The same price rule on what this client pays now (planQuote.js).
const couponPrice = (quote, coupon) => discountedPrice({ price_inr: quote.amountInr - quote.gstInr, gst_inr: quote.gstInr }, coupon);
const tooFarAhead = (start, now) => start - now > MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000;

// Why this account may not use this coupon for this payment now, or null.
// quote: planQuote.quote. A coupon is for a full month, not for an upgrade.
async function refusalFor(db, coupon, { clientId, planId, quote, now = new Date() }) {
  if (quote.kind === 'blocked') return quote.message;
  if (!coupon) return INVALID;
  if (quote.kind === 'upgrade') return ON_UPGRADE;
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
  if (tooFarAhead(quote.start, now)) {
    return `Your account is already paid for more than ${MAX_DAYS_AHEAD} days ahead. Use this coupon closer to your renewal date.`;
  }
  return null;
}

// Was more sold with this coupon than it allows? Asked when an order is paid
// (old orders can be paid later), before its own days are added. The coupon row
// is locked by the caller. start: the end of what is already paid.
async function overLimit(db, coupon, { clientId, orderId, start, now = new Date() }) {
  if (coupon.once_per_client && await invoicesRepo.hasPaidWithCoupon(db, clientId, coupon.code, orderId)) return 'already used on this account';
  if (coupon.max_uses && await couponsRepo.countPaid(db, coupon.code, orderId) >= coupon.max_uses) return `used ${coupon.max_uses} times already`;
  return tooFarAhead(start, now) ? `paid more than ${MAX_DAYS_AHEAD} days ahead` : null;
}

// The price shown when a client presses Apply: { refusal } or the answer the
// three checkout pages use. Privileged pool: coupons are not readable as wasi_app.
async function preview(clientId, planRow, code, quote, now) {
  const coupon = await couponsRepo.findByCode(pool, code);
  const refusal = await refusalFor(pool, coupon, { clientId, planId: planRow.id, quote, now });
  if (refusal) return { refusal };
  return {
    couponApplied: coupon.code,
    amountInr: couponPrice(quote, coupon).amountInr,
    originalAmountInr: quote.amountInr,
    ...(coupon.extra_instagram_days && !quote.addonChannel ? { extraInstagramDays: coupon.extra_instagram_days } : {}),
  };
}

module.exports = { MAX_DAYS_AHEAD, planTotal, discountedPrice, couponPrice, refusalFor, overLimit, preview };
