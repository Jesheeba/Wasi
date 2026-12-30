# Instagram: answer comments on a live video

Status: built and tested locally 2026-12-30 (real Instagram: manual test 111). Part of [instagram-engagement-overview](instagram-engagement-overview.md).
Needs migration 174, and `live_comments` ticked for Instagram in the Meta App Dashboard > Webhooks.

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

- As built: `services/igLive.js` (a list in memory, 4 at a time; limit; "ended" check; numbers for the page).
  Meta names no error for "live ended": after a refusal `/{ig}/live_media` is asked, and the answer kept for a minute.
- Every send of a live is marked (`ig_sends.extra.live` = the live video). The 300 limit and the numbers read the mark; the
  hourly and daily limits, also those of past comments, leave marked sends out.
- The numbers are `GET /automations/:id/live`: the newest live of the last 7 days, read every 10 seconds while it runs.
- The webhook's limit of 120 requests a minute no longer counts what Meta signed: a live goes over it.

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

## Known limits
- Not tried on real Instagram: that a live comment arrives, and Meta's refusal after the live.
- Near the limit a few less than 300 may be answered, never more.
- Four live answers go out at a time for all accounts together; two very large lives at once would wait for each other.
