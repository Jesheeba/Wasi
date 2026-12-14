# MC-5 Sequences (drip messages over days)

Status: complete + verified locally (2026-12-14); live check pending (`build-docs/MANUAL_TESTS.md` #57).
Migration 136 (apply 133-136 before deploying). Implementation decisions (changes from the draft):
- Steps send approved templates only; "start a flow instead" is left out (a flow's
  first message would usually fall outside the 24h window and fail).
- Rule enrolment = a rule that starts a flow whose step is "Subscribe to sequence";
  no third rule action kind (avoids a second path and a constraint change).
- At most once per step: `sequence_sends` row (unique enrolment+step) is claimed
  before the send; a failed send can be re-claimed for a retry, a sent one never.
- Claim: CTE `FOR UPDATE SKIP LOCKED` on due active enrolments, leased by pushing
  `next_due_at` 5 minutes ahead; the original due time drives the 24h-overdue skip.
- Send window: hour range in India time (same clock as MC-2's time check); outside
  it the step waits for the next window start.
- STOP / opt-out: `consentRepo.recordEvent` stops the contact's enrolments in the
  same transaction (immediate), and the runner re-checks before each send.
- Errors: opted out -> stopped; template missing/not approved -> paused with reason;
  anything else -> retried at the next tick after 1h, up to 3 tries, then the step is
  skipped with the reason.
- Sequence status: draft | active | paused | archived. Enrolment only into active;
  paused holds enrolments; archive stops them.
- Deferred: a contact's sequences in the contact detail panel. The API exists
  (`GET /api/sequences/enrolments?contact_id=`); the drawer shows who is in each
  sequence with Resume / Remove. Add the panel when the contact view is next touched.

## Purpose
Follow-ups like "day 1 welcome, day 3 tips, day 7 offer" need a person or a broadcast
today. ManyChat sequences send them per contact from the day the contact joined.

## Architecture
- Tables (tenant-scoped, RLS + grant like migration 013's pattern):
  `sequences` (name, status), `sequence_steps` (order, delay days/hours, send window
  hours, approved template + param mappings, optional flow to start instead),
  `sequence_enrolments` (contact, sequence, next_step, next_due_at, status
  active/completed/stopped, stop_reason).
- Enrol from: flow action `subscribe_sequence` / `unsubscribe_sequence` (MC-1 action
  kinds), contact bulk bar, rule action.
- `sequenceRunner` (setInterval poller, CTE `FOR UPDATE SKIP LOCKED` claim, per-row
  try/catch, privileged pool scoped by client_id - forwardRunner pattern).
- Sends: approved templates always (a day-3 message is usually outside 24h), via
  `sendChatMessage` so consent, approval and pacing guards apply.
- Send window: only within the step's hours in the client's timezone; else roll forward.

## Impact map
- New migration, repos, runner registered in `server/src/index.js`, routes, Automation
  page tab "Sequences", contact detail shows enrolments, flow editors (2 action kinds),
  messaging limit (sequence sends count toward the tier like broadcasts).
- Live background workers rule (CLAUDE.md): tests use `processEnrolment(row)` directly,
  with rows the live runner's query excludes.

## Edge cases
- Contact opts out / sends STOP -> enrolment stopped (`opted_out`), never sends again.
- Template becomes unapproved -> step stalls, enrolment paused, shown with reason.
- Contact deleted -> cascade. Sequence archived -> enrolments stopped.
- Re-enrol an active contact -> no duplicate (unique contact+sequence where active).
- Meta 131049/limit errors -> retry next window, max 3, then skip step with reason.
- Server down for a day -> catches up once per step, never sends a backlog burst
  (skip steps more than 24h overdue, logged).

## Acceptance criteria
1. A 3-step sequence sends each step at its due time inside the window (clock stubbed).
2. STOP / opt-out stops it immediately.
3. No step is ever sent twice (concurrent tick test).
4. Overdue backlog is skipped and logged, not burst.
5. Enrol/unenrol works from flow, bulk bar and rule.
