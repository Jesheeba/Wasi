# Campaign follow-up

## Purpose
After a campaign, message only the people who read it and did not reply, replied, tapped a button, have not seen it, or were not reached.

## Architecture
- `broadcastRecipientsRepo.followUpCounts` / `addFollowUpToList`: one SQL rule for both the numbers and the list.
- `GET /api/broadcasts/:id/follow-up`: counts. `POST /api/broadcasts/:id/follow-up` `{outcome}`: copies that group into a new contact list. Owner, Admin, Manager.
- The campaign's detail window opens New Campaign with the list chosen. There is no second sending path, so recipient review, consent, limits, pacing and opt-outs apply as always. No migration.

## Groups
| Group | Rule |
|---|---|
| Read it, no reply | read, and no message from them since |
| Delivered, not seen | delivered, not read (may also mean read receipts are off), no message since |
| Replied | any message from them since the campaign |
| Tapped a button | their message answers this campaign and is one of the template's quick-reply buttons |
| Not reached | sending failed |

## Impact map
- `contact_lists`: follow-up lists appear beside imported ones, named `<campaign> - <group> (<time>)`.
- New Campaign wizard: opened through `openNewCampaign(followUp)`; the campaign name is now cleared on every open.
- Campaign detail outcome bar: fixed, it added running totals together (separate commit).

## Edge cases
- Opted-out and blocked contacts are in no group; deleted contacts neither.
- The list is a snapshot: someone who replies later stays in it.
- Empty group: cannot be chosen; the server answers 400 and makes no list.
- "Replied" and "Tapped" overlap, the others do not.
- Website link clicks: Meta does not report who clicked. The screen says so.

## Acceptance criteria
1. Each group counts the right people; opted-out and blocked are in none.
2. Following up makes a list of exactly those people and sends nothing.
3. Empty or unknown group, another account's campaign and Agents are refused.
4. The campaign window shows the groups with numbers and opens New Campaign with the list and name filled.
5. Works at phone width; a plain New Campaign still starts empty.
