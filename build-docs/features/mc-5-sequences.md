# MC-5 Sequences (drip messages over days)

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
