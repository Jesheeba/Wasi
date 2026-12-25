# Number quality alerts

## Purpose
Meta rates every WhatsApp number High, Medium or Low from how often people block or report it. Until now a client saw the rating only in a small label, and that label was usually out of date: Wasi saved it when the number was connected and rarely after.

## Architecture
- `sendabilityMonitorRunner` (every 4 hours, already asks Meta for this number's details) now saves `wabas.quality_rating`. No extra Meta call.
- `phone_number_quality_update` webhook: runs the same check at once. Its payload shape is unconfirmed, so nothing in it is read or trusted.
- `sendabilityMessages.describeSendability`: wording and order for the existing notice at the top of every CRM page (and the admin client page): blocked, low, limited, medium, then the 250-a-day notice.
- `alertRunner.checkQualityRating`: admin alert for medium and low only. UNKNOWN (not rated yet) used to raise a false alert.
- No migration.

## Impact map
- Sendability notice (client and admin), Campaigns limit card (shows the now-current rating), Hub API `GET /api/v1/account` quality value, admin alerts.
- Layout: the notice is pinned to the top (it left an empty strip below itself) and its advice text wraps (long text ran off the screen). Both also affected the older 250-a-day notice.

## Edge cases
- Meta leaves the rating out or the check fails: the last known rating stays.
- Closing the notice hides it for that browser session; a change of rating shows it again.
- Everyone in the team sees it, Agents too: they are often the ones messaging.

## Acceptance criteria
1. The regular check stores the current rating and never erases a known one.
2. Meta's quality webhook updates the rating at once, whatever its payload.
3. Wording and order as above; nothing for High or not rated.
4. Admin alerts for medium and low only.
5. The notice shows on every page, desktop and phone, fits the screen and can be closed.

## Not built
Email or WhatsApp notice to the client: production has no email key (`RESEND_API_KEY`).
