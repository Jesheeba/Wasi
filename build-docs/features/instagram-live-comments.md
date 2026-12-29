# Instagram: answer comments on a live video

Status: approved 2026-12-29, not built, waits for `feat/instagram-screens`. Part of [instagram-engagement-overview](instagram-engagement-overview.md).
Needs `feat/instagram-screens` merged.

## Purpose
In a live sale, people comment "price" by the hundred. Each gets the details in a DM while watching.

## What the client sees
- "When someone..." gets **comments on my live video**: a word or any comment, then the DM. Works for
  every live, so it is set up before going live.
- A line on the form: "Instagram allows these messages only while you are live."
- During a live the automation shows "Live now: 84 sent, 3 waiting"; afterwards the total and who was missed, why.

## Architecture
- Webhook field `live_comments`, same shape as `comments`; `ig_events.kind` gains `live_comment`,
  `ig_rules.applies_to` gains `live`.
- Sends a private reply through `instagramService.send`. No public reply: not confirmed for live.
- Own limit (D4), counted per live video, paced; first come, first served. An item waits at most 10 minutes
  and is dropped when Meta says the live has ended. Never enters the 7-day line of ordinary comments.
- One DM per person per live, whatever number of comments. Webhook answers Meta first, work after.

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| Webhook under burst | Slow answers, Meta retries | 500-comment burst test; stubbed Meta |
| `igWaitingLine`, limits | Ordinary replies starved | Separate count; tests for both |
| Comment rules | "Any comment" rules fire on lives | Live comments match only `live` starts |
| Past comments, clean-up | Offer live comments | Left out; Instagram does not allow it |

## Edge cases
- Live ended between comment and send: "Live ended before we could answer".
- Limit reached: the page says how many were missed; the inbox still has every comment.
- Same person already in a flow: the new start wins, as today. Opted out: nothing.
- Server restart during a live: waiting items continue if younger than 10 minutes, never twice.

## Acceptance criteria
1. A signed live comment with the word gets one DM; ten comments by the same person get one.
2. An ordinary comment rule does not answer a live comment, and the other way round.
3. Meta's "live ended" answer closes the waiting items with that reason.
4. 500 comments in a minute: webhook answers under 1 s, no duplicates, limit kept.
5. Ordinary comments are still answered during a live.
6. Set up in at most 6 clicks; 375 px, keyboard, axe.
