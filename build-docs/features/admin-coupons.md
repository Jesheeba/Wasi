# Admin: coupons

Status: BUILT 2026-12-31, not live. The first draft; `admin-billing-spec.md` is the agreed contract and wins (for example: no Rs 0 coupons).

## Purpose
Coupons are written in code (`server/src/services/coupons.js`), so every new
offer needs a developer and a deploy. Admin should create, change, stop and
track them.

## Today
- Two codes. `SIRAH1YEAR`: Rs 1, Zeedra plan, once per account, ends
  31 Dec 2026 midnight IST. `WASIMR10`: Rs 1 on EVERY plan, no end date, no
  limit, usable again every month.
- One lookup serves all checkouts: signup, CRM plan picker, partner pay link.
- A coupon price is stored with GST 0, also on Instagram plans (GST Rs 144).

## What the admin sets (new page Billing > Coupons)
- Code (A-Z, 0-9, 3-20 characters, unique) and a private note.
- Offer: Rs off / % off / fixed price to pay.
- Works on: tick plans, each labelled WhatsApp, Instagram or both, from `plans`.
- Free extra (optional): Instagram or WhatsApp on for N days.
- Start and end date, India time, both days included.
- Limits: once per account (default on), total uses (optional).
- On/off switch. Preview: "Growth: Rs 2,999 -> Rs 1,999" for each ticked plan.
- List with status (Scheduled / Live / Ended / Used up / Off), times used, money
  taken, and who used it.

"Facilities" = plans and the two per-account switches that exist
(`instagram_enabled`, `whatsapp_enabled`). Campaigns, flows, templates etc. have
no per-account switch, so a coupon cannot include them one by one.

## Architecture
- Migration (`179_admin_billing.js`):
  - `coupons`: code pk, note, offer_type, offer_value, plans text[],
    extra_feature, extra_days, starts_at, ends_at, once_per_client, max_uses,
    enabled, created_by, timestamps. Seeded with the two current codes.
  - `feature_grants`: client_id, feature, coupon_code, turned_on (bool),
    ends_at, ended_at.
  - Checkout runs partly as `wasi_app`: read coupons on the privileged pool, no grant.
- `services/coupons.js`: `COUPONS` removed; same functions, now async and from
  the table. Price rules stay in this one file for all three checkouts.
- Admin routes `/api/admin/coupons` (list, create, change, usage), roles full +
  billing, each change in audit_log.
- `subscriptionPayment.confirmSubscriptionPayment` starts the free extra once
  (first confirmation only). Hourly tick ends it.

## Impact map
- `routes/billing.js`, `routes/partner.js`: await the lookup; Rs 0 path.
- `subscriptionPayment.js`: extras; must stay safe when the browser and the
  webhook both confirm.
- `marketing/signup.js`, `app.js`, `partner-action.html`: wording "Rs X/month"
  becomes "Rs X for this payment" (renewals are full price); Rs 0 skips Razorpay.
- `partnerPlan`, Instagram/WhatsApp switches: a grant must not undo an admin's choice.
- Tests: couponSirah1year, instagramPlans, partnerActionLinks, partnerConnectUI.

## Edge cases
- Total Rs 0: Razorpay's minimum is Rs 1. Activate without Razorpay through the
  same confirm function. A Rs 0 coupon must have a total-uses limit (new emails
  could otherwise claim it without end).
- Discount bigger than the price: pays Rs 0, never below.
- Last use taken twice at once: lock the coupon row; count paid uses plus
  checkouts opened in the last 30 minutes. Money already paid is never refused.
- Checkout opened before the end date and paid after: honoured at that price.
- Used coupon: code, offer and plans locked; dates, limits and on/off editable.
  Delete only if never used.
- Extra ends: switched off only if the grant switched it on, and the current plan
  does not include it. Paying for such a plan during the free days keeps it on.
- WhatsApp as an extra on an account with an API-only partner plan: refused.
- GST: discount is on the total; the GST share is reduced in proportion
  (confirm with the accountant).
- Unknown, ended, not started, wrong plan, used: a separate clear message for each.
  Existing rate limits stay.

## Acceptance criteria
- AC1 An admin creates a coupon and it works at signup, CRM and pay link, no deploy.
- AC2 It works from the start of the start date to the end of the end date, IST.
- AC3 Preview, amount shown and amount charged are always equal.
- AC4 Plan, once-per-account and total-use rules are enforced by the server.
- AC5 A free extra switches on after payment and off after N days, per the rules above.
- AC6 A Rs 0 coupon activates without Razorpay, once.
- AC7 Support admins cannot see or change coupons; every change is in the audit log.
- AC8 Existing codes behave as before, apart from what the owner decides on WASIMR10.

## Open questions
1. WASIMR10: switch off when moved (recommended), or keep?
