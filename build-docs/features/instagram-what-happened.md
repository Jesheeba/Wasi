# Instagram: "What happened" and results

Status: built 2026-12-30, live check pending (manual test 114). Feature 4 of [instagram-engagement-overview](instagram-engagement-overview.md). Needs migration 176.

## Purpose
The most repeated complaint about tools like this: a trigger silently does nothing. An owner must see, for
every comment and message, what Wasi did or why it did nothing, and what each automation brought.

## What the client sees
1. **Inbox**: under every comment and message one line, e.g. `Answered by "Brick prices".`,
   `Not answered: no automation listens for these words.`, `Replied under the comment, but the private message did not go out: ...`.
2. **Automations > What happened**: the newest comments and messages with that line. All / Not answered / Answered. A row opens the chat.
3. **Results** on an automation, last 30 days: people reached, wrote back, gave their number, reached the end, not reached and
   why, "See each comment". The list shows "Reached 12 people in 30 days".

## Architecture
- No second history. The line is worked out from `ig_sends`, `contact_flow_state` and `ig_events`. Only what leaves no trace today
  (no word matched, blocked word, asked for a person...) is noted on the event itself: `ig_events.auto_note` jsonb `{ code, ... }`.
- `services/igOutcome.js`: `note()`, `forConversation()`, `recent()` (activity), `results()`. One pure function `outcomeOf(row)`
  gives `{ state, text }`; state: `answered`, `team`, `waiting`, `missed`, `other` (nothing was owed, e.g. STOP).
- `GET /api/instagram/automations/activity?show=&automation=&before=`, `GET .../results` (all, for the list), `GET .../:id/results`.
  Everyone in the team may read them, like the inbox.
- Migration 176: `ig_events.auto_note`; indexes `ig_sends(event_id)`, `ig_events(client_id, created_at)`,
  `contact_flow_state(ig_conversation_id, created_at)`.

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `igAutomation.answerEvent` (every incoming event) | A failing note stops an answer | `note()` never throws; all `ig*` suites |
| `igWaitingLine` | Line and note disagree | Sends and the waiting state come before notes; test |
| Inbox timeline | Skipped sends shown twice | An empty skipped send is left out when the line above says it |
| Automations page | Slow list | Numbers load after the list, on their own |

## Edge cases
- Public reply out, private message refused: counts as not answered, with the reason. This is "only some people get the DM".
- Later step of an automation fails: "started, but a message did not go out".
- Instagram gave no answer to a send: counted as sent, as everywhere else.
- Already got it today / 10 minutes ago: not a miss.
- A person replied afterwards: "Your team replied".
- Events from before this feature: no note, so no line rather than a guess.
- Renamed automation: the present name; deleted: "a deleted automation".
- Other clients' ids: nothing. Reasons and names are escaped.

## As built
- A message belongs to an automation's run only until the next run of that conversation starts, so one run never claims the next one's messages.
- A stopped run counts as a miss unless a failed message already explains it.
- AI handovers and offers to help are "passed to your team", not answers.
- "Not answered" looks at the newest 1,000 events per page request, then goes on from there.
- 60,000 events: list numbers 0.7 s, one automation 50 ms, the activity page under 0.3 s, a conversation 3 ms.

## Acceptance criteria
1. Every kind of outcome has its own true line (table test over real webhook deliveries).
2. A failing note never stops or repeats an answer.
3. Partly sent is "Not answered" with the reason; a later success in the same place is not.
4. Results count people, not messages, with old rules, live, past comments and "Go to" included; numbers match the rows.
5. "Not answered" pages through old rows without loss or repeats; another client sees nothing.
6. Screens: keyboard, 375 px, light/dark, zero axe findings, loading / empty / error states.
