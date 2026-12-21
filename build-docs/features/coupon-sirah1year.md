# Coupon SIRAH1YEAR (Zeedra plan)

## Purpose
Owner, 2026-12-21: a coupon that makes the first month of the Zeedra plan cost ₹1.

## Decisions (owner)
- ₹1 for the **first month only**: a payment unlocks 30 days (`RENEWAL_PERIOD_DAYS`),
  then the normal ₹2,500. The name says "1year"; the owner chose one month anyway.
- **Zeedra plan only.** Any other plan: "This coupon is only for the Zeedra plan."
- **Once per account**: refused once an invoice charged with it is `paid`. An
  abandoned checkout (`created`) does not count, so the client can retry.
- **Expires** at the end of 31 Dec 2026 India time (`2026-12-31T18:30:00Z`).
- Code is case-insensitive (`Sirah1year` works).

## Architecture
- `routes/billing.js` `COUPONS.SIRAH1YEAR` with optional `plans`, `expiresAt`,
  `oncePerClient`; `couponRefusal(db, clientId, code, planId, now)` runs on both
  `POST /coupon` (preview) and `POST /checkout`. WASIMR10 unchanged (no limits).
- Migration 147: `invoices.coupon_code` (+ partial index). `invoicesRepo.create`
  stores it; `invoicesRepo.hasPaidWithCoupon`.
- `marketing/signup.js`: the Zeedra connect signup no longer hides the coupon box.
- CRM renewal (choose-plan modal) already had a coupon box and calls the same routes.

## Impact map
- `invoices` (new nullable column, table-level `wasi_app` grant from 013).
- Signup page in partner mode (coupon box visible), `partnerConnectUI.test.js`.
- Not covered: the partner pay link (`/api/partner/link/checkout`) has no coupon
  field and always charges the plan price.

## Edge cases
- Two checkouts with the coupon paid at the same time: both go through (the check
  is at checkout). At most one extra month for ₹1; accepted.
- A checkout made before the expiry and paid after it is honoured.
- Expired / used / wrong plan: 400 with a readable message, shown under the box.

## Acceptance criteria
1. `sirah1year` on Zeedra previews ₹1 (from ₹2,500); checkout charges 100 paise and the invoice stores `SIRAH1YEAR`.
2. Any other plan is refused on preview and checkout.
3. An unpaid checkout does not use it up; after a paid one the same account is refused, another is not.
4. Works at 23:59:59 IST on 31 Dec 2026, refused at 00:00 IST on 1 Jan 2027.
5. WASIMR10 and unknown codes behave as before.
