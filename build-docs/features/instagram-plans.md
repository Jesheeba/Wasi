# Instagram plans

> Since 2026-12-30 `clients.whatsapp_enabled` decides WhatsApp access, not `plans.whatsapp` directly (`whatsapp-admin-switch.md`). Paying for this plan switches it off.

## Purpose
Sell Instagram automation without an env change per client: Instagram on its
own, or together with Growth.

## Owner decisions (2026-12-23)
| Plan | Price | GST | Charged a month |
|---|---|---|---|
| Instagram | 800 | 144 | 944 |
| Growth + Instagram | 3,799 (2,999 + 800) | 144, on the Instagram part only | 3,943 |

- Growth and Zeedra are charged exactly as before (no GST line).
- "Growth + Instagram" is a combined plan, not a second subscription: Wasi has
  one current plan per client, and an add-on row would replace Growth.
- Upgrading: full new price, unused days carried over (existing renewal rule).
- AI replies on Instagram are not part of either plan (`AI_IG_LIVE_CLIENTS` unchanged).
- Later the same day: Instagram is off unless paid for, and an admin can switch
  it on or off per account, so access no longer depends on the plan. See
  [instagram-admin-switch.md](instagram-admin-switch.md).

## Architecture
- Migration 152: `plans.instagram`, `plans.whatsapp`, `plans.gst_inr`,
  `invoices.gst_inr`; two plan rows. `price_inr` is before GST; an invoice's
  `amount_inr` is the total charged and `gst_inr` the part of it that is GST.
- `partnerPlan.activePlan`: newest paid or trial subscription. An unpaid checkout
  never changes the plan. `subscriptionsRepo.findByClientId` picks the same row.
- `partnerPlan.instagramAllowed`: not switched off by an admin and the account
  is not blocked (instagram-admin-switch.md). Used by the Instagram routes,
  the connect callback and webhook ingest.
- `requireActiveSubscription`: an Instagram-only plan can read everything (empty
  lists) but changes on WhatsApp routes answer 403 `plan_no_whatsapp`.
- Checkout refuses the Instagram-only plan while a WhatsApp number is connected
  (409 `whatsapp_connected`), so a payment never cuts off a working number.
- Paying for Instagram only sets the account `active` (no number to wait for).
- CRM: `applyPlanGating` hides WhatsApp pages, settings and Home sections; Home
  shows Instagram setup steps; Bot flows are always Instagram flows.
- Signup: step 3 is "Connect Instagram" for the Instagram plan.

## Impact map
- Zeedra partner plan (activePlan, checkout, pay link), renewal check, message
  limit, admin billing, Lead Ads (unchanged), Instagram inbox / flows / webhook,
  signup wizard, landing page, JSON-LD and llms.txt.

## Edge cases
- Checkout opened, not paid: current plan, API-only and message limit stay.
- Cancelled plan: keeps working until the renewal check suspends the account.
- Suspended for non-payment: Instagram events are no longer processed.
- Switched off by an admin: off on any plan; paying for a plan with Instagram switches it back on.
- Coupon: fixed total, invoice GST 0. `WASIMR10` works on these plans too (all plans).

## Known risks
- Unused days carry over one for one, so days bought at ₹944 count as full days
  after moving to Growth + Instagram.
- No GST invoice document or GSTIN; amounts are recorded only.

## Acceptance criteria
- AC1 both plans are listed with GST; Growth has none.
- AC2 checkout charges 94400 and 394300 paise; invoice stores total and GST; Growth 299900.
- AC3 paying for Instagram switches it on at once and the account is active.
- AC4 Growth switched off by an admin has no Instagram.
- AC5 an unpaid checkout changes nothing (plan, API-only, Instagram).
- AC6 Instagram-only: WhatsApp changes 403, reads work, Instagram works.
- AC7 Instagram-only checkout refused with a connected WhatsApp number.
- AC8 suspended: Instagram events ignored; paid again: processed.
- AC9 UI: Instagram-only menu (WhatsApp pages locked since 2026-12-30, `whatsapp-admin-switch.md`), Home steps, Settings, team member; Growth unchanged.
- AC10 UI: Billing, signup and landing page show price and GST.
- AC11 the migration goes down and up; down refuses while a plan is in use.
