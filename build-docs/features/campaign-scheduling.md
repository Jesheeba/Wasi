# Campaign scheduling (Send later)

Status: approved and built 2026-12-31 with D1-D3 as recommended; verified locally
against a faked Meta. Not deployed; needs migration 180 on production before the code.

## Purpose
A campaign starts sending the moment Launch is clicked. The owner wants to
prepare one now and have it go out at a chosen day and time.

## What exists today
- Wizard step 4 is named "Schedule" but has only pace and Smart Sending.
- `broadcasts.scheduled_date` is a date with no time, compared with the
  database's `current_date` (UTC), so it would start about 5:30 am India time.
  Only tests use it; no screen sends it.
- `broadcastRunner.tick` (every 5 s) already moves due 'Scheduled' campaigns to
  'Sending'. The Campaigns list already has a Scheduled filter and badge.

## Behaviour
- Step 4: **Send now** (default) or **Send later** with date and time, always
  India time and labelled so. At least 5 minutes ahead, at most 30 days.
- Review shows "Sends Sat 2 Jan 2027, 10:00 am India time"; the button reads
  "Schedule campaign".
- The list shows the send time on a Scheduled campaign, with **Change time**,
  **Send now** and **Cancel** (Cancel and Send now ask first).
- Cancelled campaigns stay in the list as "Cancelled". Nothing is deleted.
- Owner/Admin/Manager only, same as launching.

## Decisions for the owner
- **D1 Who gets it.** Recommended: the people ticked on Review, fixed when
  scheduled, so what was reviewed is what is sent. A contact tagged later is not
  added. Anyone who opts out or is blocked before the send time is still skipped.
  Alternative: work out the audience again at send time.
- **D2 Running late.** If a campaign could not start on time (server down, or the
  account was suspended), start it if it is under 2 hours late. Later than that,
  mark it "Missed" and do not send, so an old offer or a 3 am message never goes
  out. The owner can pick a new time.
- **D3 Night hours.** Recommended: warn for times between 9 pm and 9 am, never block.

## Architecture
- Migration `180_broadcasts_schedule.js`. 180-184 also exist on the unmerged
  feat/team-inbox branch: whichever is applied to production second must be
  renumbered above the first, or node-pg-migrate refuses it. Adds
  `broadcasts.scheduled_at timestamptz` and `status_reason text`, both nullable,
  plus an index on `scheduled_at` where status is 'Scheduled'.
- `scheduled_date` is also filled with the India day. The current runner treats
  an empty date as due now, so without this a code rollback would send every
  scheduled campaign at once.
- `broadcastCreateSchema.scheduledAt`: ISO time with offset, range checked on the
  server. The browser sends `+05:30` explicitly, never the computer's own zone.
- `broadcastsRepo.promoteDue`: one conditional UPDATE from 'Scheduled' to
  'Sending' that returns the rows. Replaces select-then-`markStatus`, which could
  overwrite a Cancel clicked in between.
- `PATCH /api/broadcasts/:id/schedule` `{scheduledAt}`, `POST /:id/send-now`,
  `POST /:id/cancel`. Each updates only while the status allows it, otherwise 409
  "This campaign has already started". Each writes one `audit_log` row.
- At start time the template is checked once. If it is no longer approved, the
  campaign becomes "Missed" with the reason, not a failure for every contact.
- A Limited-Time Offer's expiry is counted from the send time. Today it counts
  from the Launch click, so a scheduled offer could arrive already expired. It
  moves when the time is changed.

## Impact map
| Touches | What could break |
|---|---|
| `services/broadcastRunner.js` `tick` | Every client's campaigns; one failure must not stop the others |
| `repositories/broadcastsRepo.js` `create`, `listDueScheduled`, `list` | Send now must behave exactly as before; blocked accounts stay held |
| `routes/broadcasts.js`, `utils/validate.js` | Pause/resume rules, consent and daily-limit warnings |
| `app.js` wizard, Review, submit, campaigns table and detail | Recipient review ticks, variable check, form reset |
| `index.html` step 4, status filter | Accessibility tests (labels), dark mode |
| Smart Sending | Already checked per contact at send time; no change |
| Daily limit warning | Worked out when scheduling, so worded as an estimate for today |
| Hub API, flows, sequences | None |

## Edge cases
- Time in the past, bad format or over 30 days: 400 with a plain message.
- Cancel or Change time at the moment it starts: one side wins, the other gets 409.
- Server restarts: the time is in the database, so nothing is lost.
- Two campaigns due together: both start and share the number's send pacing.
- Contact deleted before the send: must not break the rest (test it).
- WhatsApp disconnected at the send time: existing per-contact failure reasons.
- Reviewed audience is empty: no scheduling, same as today's empty campaign.
- Computer set to another time zone: the screen and the send still use India time.

## Acceptance criteria
1. Send now creates the same campaign as before this change.
2. A campaign for time T sends nothing before T and starts within 10 s after T.
3. The time shown in Review, list and detail is the India time chosen, also with
   the browser in another time zone.
4. Change time, Send now and Cancel work while Scheduled; 409 once started.
5. A cancelled campaign never sends, including a cancel racing the runner.
6. A contact who opts out after scheduling is skipped.
7. Under 2 h late starts; over 2 h late is Missed, with nothing sent.
8. An unapproved template at start time gives Missed with the reason.
9. A Limited-Time Offer expiry is counted from the send time.
10. Agents get 403; another client's campaign gives 404.

## Build order
1. Migration, repository, runner, routes, tests for 1, 2 and 4-10.
2. Wizard, list actions, detail, browser tests for 3 and 4.
3. Regression: pacing, pause/resume, retry, detail, recipient review, variable
   check, automation-blocked-account, accessibility. Tests use a local database
   and a faked Meta.
4. Commit, push. Then, only on the owner's go-ahead: migration on production
   before the code, deploy, and one live check to the approved test number.

## Out of scope
Repeating campaigns, each contact's own time zone, best-time suggestions,
scheduling through the Hub API, editing the message of a scheduled campaign
(cancel and create it again).
