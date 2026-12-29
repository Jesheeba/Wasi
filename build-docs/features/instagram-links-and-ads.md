# Instagram: start an automation from a link, QR code or ad

Status: approved 2026-12-29, not built, waits for `feat/instagram-screens`. Part of [instagram-engagement-overview](instagram-engagement-overview.md).
Needs `feat/instagram-screens` merged.

## Purpose
A shop puts one link in its bio, story, poster or bill and the right automation starts; people from an
Instagram ad get the answer for that ad.

## What the client sees
- "When someone..." gets two more choices: **opens my link** and **comes from my Instagram ad**.
- Link: the name is suggested from the automation; Copy link and Download QR are ready at once.
- Ad: "Any ad" (default) or one ad people already came from (name and picture from Meta's event).
- If no conversation starters are set: "New people will not get this until you add a starter question",
  with an Add button that fills in one. Note: links do not work on instagram.com in a browser.

## Architecture
- Link `https://ig.me/m/{username}?ref={ref}`; ref = letters, digits, `-`, `_`, `=`; unique per client.
- Two inputs: `messaging_referral` webhook (existing chat) and `referral` inside a message or postback
  (new chat, or ad with `source: ADS`, `ad_id`, `ads_context_data`). Parsed in `instagramService.parseEntry`.
- `ig_events.kind` gains `link_open` (a click with no text). `ig_events.referral jsonb`.
  `ig_rules.applies_to` gains `link`, `ad`; new `ig_rules.source_key` (ref or ad id, null = any ad).
- Order in `automate`: STOP and blocked words first, then link/ad, then the running flow and word rules.
- `messaging_referral` is added in front of `FIELD_SETS`; connected accounts are subscribed again by a
  one-time script, and keep their old fields if Meta refuses.
- QR drawn in the browser; check for an existing helper (WhatsApp QR codes) before adding anything.

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `FIELD_SETS`, `webhookCurrent` | Comments/DMs stop, false "update" notice | Fallback chain; fixtures per refused field |
| `parseEntry` | DMs from ads counted twice | One event per message id |
| `ig_rules`/`ig_events` checks | Old rules | Constraints only widened; down() refuses while rows exist |
| Drafts, checks, Test, `igMatch` | Publish refuses a new start | `igAutomationScreensApi`, `igAutomationsUI` |
| WhatsApp ad starts (MC-4) | None, separate tables | WhatsApp trigger suite |

## Edge cases
- Click without a message outside the 24-hour window: nothing can be sent; shown as "Opened the link".
- Same person, same link: once a day, as other automations. Opted-out person: nothing.
- Unknown or old ref: treated as an ordinary message. Username changed: link rebuilt, warning on old QR.
- Ad and word rule both match: the ad wins. Two automations for one ad: refused at Go live.
- Automation paused: the link opens the chat, no automatic answer; the page says so.

## Acceptance criteria
1. A signed link event in an existing chat starts the automation once; the replay starts nothing.
2. A first message carrying a ref or ad id starts the right automation, not the word rule.
3. Any ad / this ad / other ad pick the right one.
4. Meta refusing `messaging_referral` leaves comments and DMs subscribed.
5. Missing starters give the warning; Add fixes it.
6. Outside the window nothing is sent and the reason is shown.
7. Link ready in at most 4 clicks from an existing automation; 375 px, keyboard, axe.
