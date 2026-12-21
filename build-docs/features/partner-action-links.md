# One-time links: pay or connect Facebook Pages without a Wasi login

## Purpose
Zeedra's tenants should never log in to Wasi (Zeedra's request 3.1 and 3.3).
Today a tenant whose month is unpaid (402) and a tenant who wants lead forms
must open `wasi.sirahagents.com/app` and log in. Instead the partner asks Wasi
for a short-lived link with the tenant's API key and opens it in a popup.
Chosen over billing Zeedra as the partner: keeps the agreed ₹2,500 per tenant.

## Architecture
- Migration 146 `partner_action_links`: `id`, `token_hash` (sha256, unique),
  `client_id` (cascade), `api_key_id` (set null), `purpose`
  (`pay` | `facebook_pages`), `expires_at` (30 min), `used_at`, `created_at`.
  Privileged pool only, no wasi_app grant.
- `POST /api/v1/account/links` `{purpose}` with the tenant API key. Works
  for an unpaid or suspended account (the one Hub API route that does), so a
  402 can be fixed. Answers `{url, purpose, expires_at}`; the token is in
  the URL fragment (`#t=`), so it never reaches server logs or referrers.
  - `pay`: the account's latest subscription plan; 409 `no_plan` without one.
  - `facebook_pages`: 403 `social_not_enabled` / 409 `lead_ads_unavailable`
    when Lead Ads is off for the account or not set up on the server.
- Public routes (`routes/partner.js`, POST bodies so the token is never in a
  URL): `/api/partner/link` (what the page shows), `/link/checkout` (Razorpay
  order for that plan), `/link/verify-payment` (signature check, then the
  same `confirmSubscriptionPayment` as the CRM), `/link/facebook-pages`
  (Meta OAuth URL; the signed state carries the link id so the existing
  callback returns to the link page). A link works until it expires or its
  purpose is done (`used_at`).
- Coupons (2026-12-21, `coupon-sirah1year.md`): `/link/coupon` preview and
  `couponCode` on `/link/checkout`, same rules as the CRM checkout.
- Page `marketing/partner-action.html`: pay or connect, then "You can close
  this window". Same theme and styles as the other site pages, noindex.

## Impact map
- `middleware/requireApiKey.js`: same checks, one variant that lets a blocked
  account through (used only by the links route).
- `routes/apiV1Account.js`, `routes/partner.js`, `routes/ads.js`
  (`signState` takes an optional extra), `routes/leadAds.js` callback
  (redirect back to the link page when the state says so).
- Billing: reuses `confirmSubscriptionPayment`, `subscriptionsRepo`,
  `invoicesRepo`, `razorpayClient`; CRM checkout unchanged.
- Tests that list marketing pages: marketingBrand, seoAeo (noindex).
- Docs: `/developers` (new endpoint and error codes), handover, guide.

## Edge cases
- Expired, unknown or done link: the page says so; nothing is charged.
- Payment dismissed or failed: the link still works until it expires.
- A paid link cannot be paid again (`used_at`); another order is refused.
- A Razorpay order from another client, or one not created through this
  link's account, is refused at verify.
- Facebook cancel or failure: redirect back with the reason; link reusable.
- Token guessing: 256-bit random tokens, stored hashed, rate-limited routes.

## Acceptance criteria
Tests: `server/test/partnerActionLinks.test.js` (AC numbers match).
- AC1 An unpaid (402) account creates a pay link with its API key: 201, URL
  with `#t=`, about 30 minutes; only the token's sha256 is stored.
- AC2 That account is still 402 on every other Hub API call.
- AC3 Unknown purpose 400; pay without any subscription 409 `no_plan`; no key 401.
- AC4 `facebook_pages` is 403 `social_not_enabled` without Lead Ads, 201 on a
  partner plan.
- AC5 `POST /api/partner/link` shows business, plan and price, `no-store`;
  unknown token 404 `link_invalid`.
- AC6 Expired link 404; a Pages link cannot start a payment.
- AC7 Checkout makes an order for the plan price with a pending subscription
  and invoice; a bad signature is 400 and leaves the link usable; a valid one
  activates the account, uses up the link, and the API works again.
- AC8 Verify refuses an order of another account (404 `order_not_found`).
- AC9 The Pages link opens Facebook with a signed state naming the account and
  the link; cancel returns to the page and keeps the link; a connect returns
  with `#fb=connected&n=1` and uses up the link.
- AC10 The CRM's own Lead Ads connect still returns to `/app ... #ctwa`.
