# Payment failure warning and campaign stop

Status: BUILT and tested locally 2027-01-02 (owner approved, D1-D3 as recommended, plus the UPI step below). Not deployed. Live check: `MANUAL_TESTS.md` #128.

## Purpose
Meta charges each client directly for templates. When it cannot take the money it fails every paid template with 131042. Wasi shows that only on the single failed message, so nobody notices: one client lost 2,060 messages in a month (8 Oct to 6 Nov 2026) and the problem came back on 1 Jan 2027. Five accounts have had it. Wasi cannot fix the payment; it can tell people the same day and stop wasting a campaign.

## What the data shows (production, read-only, 2027-01-02)
- All 2,235 timed failures came through the status webhook: 3 s median after sending, 17 s at most. The send itself looks fine, so only the webhook knows.
- Some templates still get through during the problem (600 of about 2,660 in October), so **one delivered template does not mean it is fixed**. The longest run of deliveries between two failures was 14, apart from one of 69.
- Failures pause overnight (13 to 18 h) and over a Sunday (40 h), so a few quiet hours do not mean it is fixed either.
- Nearly all of it is the client's own CRM sending through the API. Only 31 were campaign messages. The warning matters more than the campaign stop.

## Architecture (no migration)
- **One rule**, `services/paymentProblem.js`: a problem is open when the last 48 hours have 3 or more 131042 failures and fewer than 20 templates were delivered since the last one. Read from `messages` when asked (index on client_id, sent_at); returns `{since, failed, lastAt}` or null.
- **Client notice**: `GET /api/onboarding/whatsapp/status` adds `payment_problem`; `sendabilityMessages.describeSendability` gets one more case, so the existing notice at the top of every page shows it. Text: "Meta can't take payment for your template messages, so they are failing (82 in the last 48 hours). Normal replies still work." with the steps to fix it in Help.
- **Admin**: a "Payment problems at Meta" list on the Dashboard (client, since when, how many, last failure), the same notice on Client Detail, and **Copy message for client**. `alertRunner` also raises `payment_failure` like its other alerts.
- **Campaign stop**: when the webhook reports 131042 for a campaign message and that campaign has 3 or more in 30 minutes, one conditional UPDATE moves it from `Sending` to `Paused` with a `status_reason`. Resume works as today. It reacts only to new failures, so old ones never stop a campaign resumed after the fix.
- **Before launch**: the Review step shows the same warning when a problem is open. It warns, it does not block.

- **UPI step** (added with the approval): a fourth step in Settings > WhatsApp "How connecting works", a line in the signup's connect step, a "How to pay Meta" link beside a connected number, and a help answer `wa-payment` with a link to Meta's Billing Hub. The notice's "See how" opens the same answer. Facts from Meta's billing help: UPI at first set-up means prepaid, a saved card means invoiced, and it cannot be changed later; there is no API to read the balance or add money, so Wasi cannot warn before it reaches zero.

## Impact map
| Touches | What could break |
|---|---|
| `metaWebhook.handleStatuses` | Must never fail or slow the answer to Meta: own try/catch, runs only for 131042 |
| `broadcastRunner` | None changed; it stops claiming when the status is not `Sending`. The last batch must not turn `Paused` into `Completed`: `broadcastsRepo.complete` skips a `Paused` campaign |
| Campaign list and detail | `status_reason` is shown only for `Missed` in the list today; add `Paused`, and clear it on Resume |
| Notice order | A real block still comes first, then payment, then quality |
| Scheduled campaigns | Start as usual, then stop after the first failures |
| Flows, sequences, Hub API, retry queue | Not stopped (decision D2) |

## Edge cases
- Repeated webhook for the same failure: counted by message row, so once.
- Up to about 25 to 50 messages already on their way still fail; the rest stay waiting.
- People who failed before the stop: the existing follow-up group "Not reached" makes a list of them. Nothing is resent automatically.
- After Resume, one new failure within 30 minutes of the earlier ones stops it again, because the payment is clearly still broken. Meta repeating an old failure does not.
- Campaign paused by hand or finished meanwhile: the UPDATE matches nothing.
- Very slow pacing (under 3 in 30 minutes): not stopped; the account notice still shows.
- Nothing sent for 48 hours: the notice goes away although the payment may still be broken; it returns after 3 new failures.
- Login codes (Authentication templates) are paid too: the notice counts them.
- Another account's data: every query is limited to one client; the admin list is admin-only.

## Decisions for the owner
- **D1 Who sees the client notice?** Recommended: everyone in the client's team, like the other notices. Agents are often the first to hear "I didn't get it".
- **D2 Should Wasi also refuse API and flow templates while the problem is open?** Recommended: no. Some still get through, and blocking would lose those.
- **D3 Should Wasi also send the client a WhatsApp message about it?** Recommended: not now. It needs a new approved template and your yes for each kind of message. Start with Copy message for client.

## Acceptance criteria
- AC1 The rule opens at 3 failures in 48 hours; stays open with up to 19 deliveries after the last one; closes at 20, or after 48 hours without a failure.
- AC2 The client notice shows the count and what to do, on every page, phone and desktop, light and dark; it goes away when the rule closes.
- AC3 Admin sees every account with an open problem, newest first, and can copy a ready message. One account never sees another's.
- AC4 A sending campaign stops on its third payment failure, shows why, keeps the rest waiting, and never turns into Completed by itself.
- AC5 After Resume it continues, and old failures do not stop it again. New ones do.
- AC6 The Review step warns when a problem is open and still lets the campaign go.
- AC7 Other failure codes change nothing. An error inside this code never affects the webhook's answer.

## Build order
1. The rule, and the client notice (AC1, AC2, AC7).
2. Admin list, copy message, alert (AC3).
3. Campaign stop and Review warning (AC4 to AC6).
4. Regression: webhook statuses, campaigns (pause, retry, schedule, follow-up), notices, accessibility.
