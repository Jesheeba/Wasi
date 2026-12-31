# Fair plan changes (2026-12-31)

## Purpose
A client with Instagram who added WhatsApp was asked for the full price of both. Rule now: **never pay twice for a channel that is already on, never lose paid days.**

## What is charged
| Client has | Wants | Pays now | Runs until |
|---|---|---|---|
| Instagram (or Growth) paid here, more than 3 days left | the other channel | price difference x days left / 30 | same end date; then the full price of both |
| the same, 3 days or less left | the other channel | full Growth + Instagram | end date + 30 days; the new channel is on at once |
| Instagram on without a Wasi payment (admin switch, offline billing) | WhatsApp | Growth only | 30 days, that channel only |
| WhatsApp on without a Wasi payment | Instagram | Instagram only | 30 days, that channel only |
| a paid plan | a plan without a channel they paid for | refused until 3 days before the end | - |
| the same plan | - | full price | end date + 30 days |
| nothing | any plan | full price | 30 days |

Examples: Instagram with 9 days left adds WhatsApp: 2,999 x 9/30 = ₹900 now, then ₹3,943 a month.

## Architecture
- `services/planQuote.js` decides price, end date and the sentence shown. `GET /api/billing/quotes` shows it, `POST /api/billing/checkout` charges it; the browser never sends a price.
- `subscriptions.renews_at` on an unpaid order = an upgrade that keeps its end date.
- `subscriptions.addon_channel` (migration 178) = one channel paid on its own. Not the account's plan (`partnerPlan.activePlan` skips it), never touches the other channel. When it ends, `renewalCheck.endLapsedAddons` (hourly) switches off only that channel after `billing_settings.online_grace_days` (3) and any extra time.
- Same upgrade opened in two tabs within 30 minutes: one order, so it can be paid only once. An older order paid as well, or an upgrade paid after its end date, becomes extra days.
- A channel that is paid for but switched off by an admin: "Message the Wasi team", never a payment (`partnerPlan.channelPaid`).

## Impact map
`billing.js`, `subscriptionPayment.js`, `renewalCheck.js`, `partnerPlan.js`, `subscriptionsRepo.js`, `paymentReminderRunner.js`, `auth.js` (`whatsappInPlan`), `instagram.js` (`inPlan`), `app.js` plan window, renewal banner, Instagram locked page. Partner pay links are unchanged.

## Edge cases
- Coupons are refused on a part payment.
- More than 30 paid days left: the part payment covers all of them, so it can be above one month's price.
- A separately paid channel is never put on top of a bigger plan: the plan starts after its days.
- Not covered: refunds, and automatic monthly charging (Razorpay orders are one-off).

## Razorpay window
Logo, name "Wasi", the design system green #143518 (`--brand-strong`) and the client's name, email and phone filled in. More styling is in the Razorpay Dashboard: Accounts & Settings > Checkout Styling (background, font, border, sidebar graphic). A page fully our own needs Razorpay Custom Checkout; not built.

## Acceptance criteria
- AC1 one channel paid, the other added: only the new one, only days left, same end date; GST split right.
- AC2 both bought the same day cost the same as together.
- AC3 a channel on without a Wasi payment is never charged or changed.
- AC4 a separately paid channel ends alone, after 3 days.
- AC5 near the end: the next month of both, no days lost.
- AC6 a plan that drops a paid channel is refused early.
- AC7 double payment becomes days. AC8 repeated webhook changes nothing.
- AC9 paid but switched off: no payment offered. AC10 coupons. AC11 no double charge inside a bigger plan.

Tests: `server/test/fairPlanChanges.test.js`.
