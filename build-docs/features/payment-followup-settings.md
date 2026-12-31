# Admin: payment reminder dates and follow-ups

Status: BUILT 2026-12-31, not live. The first draft; `admin-billing-spec.md` is the agreed contract and wins.

## Today (code + read-only production check, 2026-12-31)
Four separate things, checked hourly by `paymentReminderRunner`:
1. Admin schedule: day 1, 10:00 IST, every active account. Last run 1 Dec:
   6 sent, 3 failed, 1 skipped. Next: 1 Jan 2027.
2. Joining-day reminder: each account again on its own activation day (UTC).
   Not shown or changeable in admin. So many clients get two a month
   (LEADERS CONNECT, GV Mart, RD interblocks: day 1 and day 14).
3. Follow-up: starts ONLY when an admin sets Unpaid. Day 3 warning, day 5
   suspended + notice. Fixed in code. No account is Unpaid and none was ever
   sent a warning or a suspension notice.
4. Paid online: suspended 3 days after the paid month ends. No WhatsApp, CRM banner only.

Problems
- P1 A date cannot be moved for one month; a schedule can only be switched or deleted.
- P2 Reminders go to people who owe nothing: online-paid (Sirah Digital, paid to
  20 Jan) and new accounts (Gardensip 22 Dec, Auratel 23 Dec, Zeedra Digital 30 Dec).
- P3 A warning that fails to send still counts; the account is suspended on day 5
  without having been told.
- P4 Nothing asks "who has not paid?", so the follow-up never starts.

## What the admin gets (page renamed "Payments & reminders")
A. Dates. Each schedule shows its next run. Edit day/time; "Change next date"
   (this time only, then back to normal); "Skip next".
B. Who gets it. Skip accounts paid online and still running, on trial, or joined
   within N days (default 15). Joining-day reminder: one switch.
   Before a run: list of who will and will not get it, and why.
C. Follow-up steps. Editable list, up to 5: "N days after Unpaid: reminder /
   warning", then "N days: switch service off" (can be off). Online grace days too.
D. This month. One row per active account: last reminder, delivered or not, next
   step and date, with Paid / Unpaid / Give more days (until a date) / No reminders.

Message wording is an approved Meta template, so it is not editable here.

## Architecture
- Migration (after coupons):
  - `payment_reminder_schedules`: `moved_from` date, `moved_to` date (null = skip).
  - `billing_settings`: one row: joining_day_reminder, skip_new_days,
    followup_steps jsonb, suspend_after_days, online_grace_days.
  - `clients`: `payment_step` smallint, `payment_hold_until` date,
    `billing_reminders` boolean (add to SAFE_COLUMNS with the wasi_app grant).
- `isScheduleDue`: not due on `moved_from`; due on `moved_to`; every later month
  as normal, no clean-up needed.
- `renewalCheck.GRACE_DAYS`, `WARNING_AFTER_DAYS`, `SUSPEND_AFTER_DAYS` read from settings.
- One shared "who gets it" function for schedule, joining-day, send-now and preview.

## Impact map
paymentReminderRunner, renewalCheck (also the CRM banner and
`GET /api/v1/account`), routes/admin.js, routes/clients.js payment-status,
admin Client Detail (hardcoded 3 and 5), paymentReminder / paymentNotifications /
renewalCheck tests.

## Edge cases
- Move across months (31 Jan to 2 Feb): one send for that cycle, then normal.
- Moved date in the past, or after the next normal date: refused.
- Two admins editing: last save wins, both in the audit log.
- Settings changed while an account is mid-countdown: finished steps never repeat;
  a shorter time never suspends the same day without a warning first.
- Day-1 due and hold active: hold wins; countdown continues when it ends.
- Warning not sent: do not suspend; show "Could not warn" on the page.
- Server down all day: not sent late; the page shows "Missed" with Send now.

## Acceptance criteria
- AC1 1 Jan moved to 2 Jan: nothing on 1 Jan, one send on 2 Jan, next is 1 Feb.
- AC2 The preview list equals who is messaged.
- AC3 Paid-online, trial and new accounts are not told a payment is due.
- AC4 Changed steps and days are what the runner does, without a deploy.
- AC5 No suspension for non-payment without a warning that was sent.
- AC6 With settings untouched, step timing stays day 3 and day 5.
- AC7 Billing and full admins only; every change audited.

## Decisions proposed
- Unpaid stays a person's click. Automatic Unpaid would suspend a paying client
  whenever someone forgets to press Paid (most accounts pay outside Wasi).

## Open questions
1. Joining-day reminder: switch off (recommended) or keep both?
