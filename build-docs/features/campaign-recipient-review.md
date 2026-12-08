# Campaign recipient review

Status: complete + verified locally 2026-12-08 (owner approved: "yes build",
30-day cutoff, red unticked by default); live check pending (MANUAL_TESTS.md #41).

## Purpose
The campaign Review step only named the audience ("Tag: X"). The owner could
not see how many contacts or who would get the message, could not leave
anyone out, and had no hint who was likely to be held back by Meta (131049).

## Behaviour
- Review lists every contact in the chosen audience: a tick box, a colour
  with a text label, name, phone and a reason.
  - Green "Likely": replied in the last 30 days.
  - Yellow "Unsure": last reply more than 30 days ago, or never replied.
  - Red "Unlikely" (Marketing templates only): opted out; not opted in
    while the account has not attested marketing consent (both are skipped
    by the sender anyway); or Meta held back one of our marketing messages
    to them (131049) in the last 30 days and they have not written since.
- Red contacts start unticked. Anyone can be ticked or unticked.
- Summary line: "Sending to X of N contacts", counts per colour as filters,
  a search box, a tick-all box for the rows shown, 100 rows then "Show more".
- Launch sends `excludeContactIds`; the server leaves those contacts out.
  All unticked: Launch is refused with a message.

## Architecture
- `broadcastRecipientsRepo.audienceCondition(source, offset)`: the one
  WHERE clause over `contacts` for a tag / list / segment audience, used by
  both the preview and recipient creation, so the list shown is exactly who
  gets the message. The three `createFrom*` functions become one
  `createForAudience(db, broadcastId, clientId, source, excludeIds)`.
- `broadcastRecipientsRepo.previewAudience(db, clientId, source)`: contact
  fields + latest `chats.last_inbound_at` + latest 131049 in 30 days.
- `utils/recipientRisk.js` `recipientRisk(row, {marketing, now})`: pure,
  returns `{level, reason}`.
- `POST /api/broadcasts/audience-preview` (Admin/Manager): body
  `{tag_id?|contact_list_id?|segment_id?, templateName?}`, returns
  `{total, counts:{green,yellow,red}, contacts:[...], truncated}`; the list
  is capped at 5,000 rows, red first.
- `broadcastCreateSchema.excludeContactIds`: up to 10,000 uuids.

## Impact map
- `routes/broadcasts.js` POST `/`: recipient creation path changes (same
  SQL rules, one shared function). Consent/tier warnings unchanged; they
  count the recipients actually created.
- `broadcastRecipientsRepo.js`: createFrom* replaced; no other callers.
- `app.js` Review step + submit; `index.html` one container; CSS in
  `design-system.css` utility block.
- No migration. Hub API, broadcast runner, campaign detail: unchanged.

## Edge cases
- Excluded id not in the audience or another client's: ignored (it only
  ever removes rows from this client's audience).
- Audience with zero contacts: list says so; Launch behaves as before.
- Preview fails or times out (big segment): message shown, nobody is left
  out, Launch still works.
- Audience changed after visiting Review: choices reset to the defaults.
- Over 5,000 contacts: list shows the first 5,000 (red first); the rest are
  always included and the screen says so.
- Utility/Authentication template: 131049 does not apply, so held-back
  contacts are not red (opt-out still is).

## Acceptance criteria
1. Risk: replied 10 days ago = green; 40 days / never = yellow; opted out =
   red; held back 5 days ago, no reply since, Marketing = red; same for a
   Utility template = not red; held back but replied after = by reply date.
2. Preview returns exactly the contacts a broadcast to the same audience
   would create (tag, list, segment), counts per colour, other clients'
   contacts never included.
3. Create with `excludeContactIds` leaves those contacts out; foreign ids
   change nothing.
4. UI: Review shows "Sending to X of N", red rows unticked, unticking a row
   updates the count, Launch creates recipients without the unticked ones;
   all unticked blocks Launch.

## Tests
`server/test/campaignRecipientReview.test.js` (AC1-AC3) and
`campaignRecipientReviewUI.test.js` (AC4 + axe). Results in TESTING.md.
