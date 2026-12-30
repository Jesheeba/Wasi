# Instagram: start an automation from a link, QR code or ad

Status: built and verified locally 2026-12-30 (Meta faked), not deployed. Needs migration 173 before the code; live check is manual test 109. Part of [instagram-engagement-overview](instagram-engagement-overview.md).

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
- Link `https://ig.me/m/{username}?ref={ref}`; ref = letters, digits, `-`, `_`, `=`; unique per client
  among live starts, checked at Go live and Turn on again (no unique index).
- Two inputs: `messaging_referral` webhook (existing chat) and `referral` inside a message or postback
  (new chat, or ad with `source: ADS`, `ad_id`, `ads_context_data`). Parsed in `instagramService.parseEntry`.
- `ig_events.kind` gains `link_open` (a click with no text). `ig_events.referral jsonb`.
  `ig_rules.applies_to` gains `link`, `ad`; new `ig_rules.source_key` (ref or ad id, null = any ad).
- Order in `automate`: STOP and blocked words first, then link/ad, then the running flow and word rules.
- `messaging_referral` is added in front of `FIELD_SETS`; connected accounts are subscribed again by a
  one-time script, and keep their old fields if Meta refuses.
- QR drawn in the browser by `qrcode-generator` (MIT), served at `/qrcode.js`.
- An ad tap without a message does not open the 24-hour window; a link visit does (Meta says so only for links).

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `FIELD_SETS`, `webhookCurrent` | Comments/DMs stop, false "update" notice | Fallback chain; fixtures per refused field |
| `parseEntry` | DMs from ads counted twice | One event per message id |
| `ig_rules`/`ig_events` checks | Old rules | Constraints only widened; down() refuses while rows exist |
| Drafts, checks, Test, `igMatch` | Publish refuses a new start | `igAutomationScreensApi`, `igAutomationsUI` |
| WhatsApp ad starts (MC-4) | None, separate tables | WhatsApp trigger suite |

## Edge cases
- Click without a message outside the 24-hour window: nothing can be sent; the visit is shown with the reason, and
  nobody on the team is alerted. Their first message then starts it.
- Same person, same link: once a day, as other automations. Opted-out person: nothing.
- Unknown or old ref: treated as an ordinary message. Username changed: the link follows, and the
  page says to share the link and QR code again (no automatic check).
- A question that carries the link right after its answer is an ordinary message, not a second start.
- A renamed live link says it answers only after publishing.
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

## Known limits
- Several connected accounts: the link, the starter question button and "Turn it on" use the first one.
- Connected accounts hear about link visits from people they already chatted with only after "Turn it on"
  (or a one-time resubscribe after deploy). The Meta app itself must have `messaging_referral` ticked for Instagram.
- In the Rules tab a link or ad start is only shown, with a button to its automation.
- Links do not work on instagram.com in a browser (Meta).
