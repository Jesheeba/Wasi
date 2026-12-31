# Renewal check (block when a paid month runs out)

Status: built + verified locally 2026-12-22; live check pending (MANUAL_TESTS #75).
Needs migration 149 on production before the code.

## Purpose
`subscriptions.renews_at` (paid date + 30 days) is never checked. After one
Razorpay payment an account works forever unless an admin marks it Unpaid.
Found while building partner-trial.md; owner asked for this next.

## Production today (read-only check 2026-12-22, 17 real accounts)
- 14 have no Wasi subscription: they pay offline, billing via admin's manual
  Paid/Unpaid (paymentReminderRunner). Must not be touched.
- 1 Starter with no end date (renews_at null): not touched.
- Sirah Digital (Zeedra test, paid 2026-12-21): ends 2027-01-20.
- TNPSC mentors NEW (Starter, paid online 2026-11-10): ended 2026-12-10, still
  sending daily. Would be blocked on deploy without a launch rule.

## How it works
- Scope: only accounts whose latest active subscription has a `renews_at`
  (they paid through Wasi). Offline accounts unchanged.
- Hourly (paymentReminderRunner tick, next to trial expiry): when
  `renews_at + GRACE_DAYS` has passed and the account is `active` or
  `payment_confirmed`, set `status = 'suspended'`,
  `auto_suspended_for_nonpayment = true`, audit `renewal_lapsed`.
  Hub API answers 402 `subscription_suspended`; pay link still works.
- Paying (CRM billing, pay link, webhook) already lifts an auto non-payment
  suspension (`confirmSubscriptionPayment`). New: paying before the end
  extends from the current end, not from today (no days lost).
- During grace the CRM shows a banner "Your plan ended on X. Pay by Y to keep
  Wasi running" (Billing link). `GET /api/v1/account` adds `paid_until`.
- No WhatsApp/email sent by Wasi in v1 (no automatic sends to clients without
  the owner's OK).

- A channel paid on its own (`subscriptions.addon_channel`, `fair-plan-changes.md`) never suspends the account: only that channel is switched off, after the same 3 days.

## Impact map
paymentReminderRunner, subscriptionPayment (period start), serviceAccess (none:
reuses `suspended`), apiV1Account, app.js banner, admin (badge exists),
partner-trial (trial accounts untouched: renews_at on a trial row is not paid).

## Edge cases
- Admin's own suspension stays (flag false); admin Service toggle still overrides.
- Several active rows: the latest `renews_at` counts.
- Cancelled subscription: status 'cancelled', not active, so it lapses at its end
  only if an older active row exists; treat cancel as "ends at renews_at".

## Acceptance criteria
- AC1 An account past renews_at + grace is suspended (auto flag) and gets 402.
- AC2 Within grace it still works and `paid_until` / banner show the date.
- AC3 Offline accounts (no dated subscription) and trial accounts are never touched.
- AC4 Paying lifts it; paying early extends from the current end.
- AC5 An admin suspension is not lifted by paying (unchanged rule).
- AC6 Admin turning the account on, or marking it Paid, stops the check.

## Decisions (owner, 2026-12-22)
- Grace: 3 days after `renews_at` (`renewalCheck.GRACE_DAYS`).
- TNPSC mentors NEW (paid online, ended 2026-12-10, billed offline since):
  left out. Migration 149 sets `renewal_checked = false` on every paid row
  already past its end at deploy, which is only TNPSC today.
- Admin turning an account on (Service toggle / status active) or marking it
  Paid sets `renewal_checked = false`: that account is billed offline from
  then on, until it pays online again (a new subscription row is checked).
- Does not set `payment_status` and sends no WhatsApp: the manual Paid/Unpaid
  runner would otherwise send its own day-3 / day-5 messages.

## Built
- Migration 149: `subscriptions.renewal_checked boolean not null default true`.
- `services/renewalCheck.js`: `status`, `suspendLapsed` (hourly, in
  paymentReminderRunner after `expireTrials`), `stopChecking`, `nextPeriodStart`.
- `subscriptionPayment`: period starts at `greatest(now, trial end, latest paid
  end without this order)`. Fixes a partner-trial bug: the webhook's second
  confirmation of the same payment restarted the month from today.
- `GET /api/v1/account` `paid_until`; `/api/auth/me` and login `renewal`.
- CRM banner `#renewal-banner` (from 3 days before the end; Pay now opens the
  plan picker). Not on the API-only page: Zeedra tenants see `paid_until`
  through Zeedra.
