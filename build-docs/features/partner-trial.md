# Partner trial (7 days free for Zeedra tenants)

Status: built 2026-12-22 (owner approved, one trial per number). Tests: server/test/partnerTrial.test.js.

## Purpose
A Zeedra tenant must pay ₹2,500 before they can even connect WhatsApp
(Connect with Wasi, step 2). Owner asked for 7 days free first, payment after.

## How it works
- Signup in partner mode (`?partner=zeedra`): the pay step becomes
  "Start 7-day free trial". `POST /api/billing/start-trial {partner, redirect_uri}`
  (same registered-connect check as checkout, `partnerPlanAllowed`):
  - client must be `pending_setup` and never trialled, never paid;
  - creates `subscriptions` row: plan `Zeedra`, status `trial`, `renews_at` = now + 7 days;
  - sets `clients.status = 'trial'`, `clients.trial_ends_at` = now + 7 days.
- `trial` is not blocked (`serviceAccess.js`): connect WhatsApp, Allow, Hub API,
  Lead Ads all work. `partnerPlan.activePlan` accepts subscription status `trial`
  too, so the account is API-only and gets Lead Ads like a paid one.
- Trial end: hourly runner (`paymentReminderRunner` tick) sets
  `trial` -> `pending_setup` where `trial_ends_at < now()`. Up to 1 hour late.
  From then the Hub API answers 402 `payment_required`; Zeedra shows its pay link
  (`POST /api/v1/account/links {purpose:'pay'}`, already allowed for 402 accounts).
- Paying during or after the trial: `confirmSubscriptionPayment` treats `trial`
  like `pending_setup` (-> `payment_confirmed`). The paid 30 days start at the
  trial end if paying early (no days lost). SIRAH1YEAR still works (₹1 first month).
- `GET /api/v1/account` adds `trial_ends_at` (null when not on trial) so Zeedra
  can show "Trial ends on ...". Documented in developers.html + handover doc.
- Admin Clients list shows "Trial until <date>".

## Data
Migration (next free number): `clients.trial_ends_at timestamptz`, widen
`clients.status` CHECK with `'trial'`, extend the `wasi_app` SELECT grant on
`clients` with the new column (column grant trap, see CLAUDE.md).

## Impact map
- `serviceAccess.js` (all 5 block checks read it) - `trial` must stay unblocked.
- `subscriptionPayment.js`, `billing.js`, `partner.js` link checkout.
- `partnerPlan.activePlan` (API-only page, Lead Ads).
- `signup.js` partner wizard step 2; `routes/auth.js` `/me`.
- Admin client status filters/badges (unknown status must not break them).
- Hub API `GET /api/v1/account`, docs drift test (`publicApiDocs.test.js`).

## Edge cases
- Second trial on the same account: refused (409 `trial_used`).
- New email, same WhatsApp number: the new trial ends when the number connects.
- Paid account: start-trial refused.
- Trial ends mid-campaign: sends stop with 402 like any unpaid account.
- Admin's Service toggle still overrides (sets `active`).

## Acceptance criteria
- AC1 Partner signup can start a trial without paying; account not blocked.
- AC2 Trial account can connect WhatsApp, Allow, use the Hub API, get Lead Ads.
- AC3 After `trial_ends_at` the runner blocks it; Hub API 402; pay link works.
- AC4 Paying during the trial unblocks permanently; renews_at = trial end + 30 days.
- AC5 A second trial on the same account is refused; a paid account cannot start one.
- AC6 Non-partner signup unchanged (still pays first).
- AC7 `GET /api/v1/account` returns `trial_ends_at`.

## Decisions
1. One trial per WhatsApp number: decided yes (owner, 2026-12-22). Checked when the
   number connects; a number that already had a trial ends the new trial at once.
2. Wasi never checks `renews_at` today: after the first payment nothing blocks a
   tenant who stops paying (only admin's manual Unpaid). Out of scope here,
   but it means the trial is the only automatic block.
