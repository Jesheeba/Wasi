# Instagram: hide, delete and automatic comment clean-up

Status: built and tested locally 2026-12-29 (Meta faked); live check: MANUAL_TESTS 107. Migration 172 before the code. Part of [instagram-engagement-overview](instagram-engagement-overview.md).

## Purpose
Spam links, abuse and exposed phone numbers sit under a client's posts until someone opens Instagram.

## What the client sees
1. **Conversations:** each comment gets Hide / Show again / Delete buttons. A hidden comment stays in the
   thread, marked "Hidden" with the reason. Delete asks for confirmation: "This cannot be undone".
2. **Clean-up tab** (Owner/Admin/Manager): one main switch and four options. Every change saves by itself:
   - Links (the client's own website can be allowed)
   - Bad words (a starter list in English, Tamil and Hindi, fully editable)
   - My words (comma separated, whole words)
   - Phone numbers ("we answer first, then hide")
   Below: "Never hide comments from" (usernames).
3. **Try it on your comments:** before turning on, "Would have hidden 7 of your last 200", with the list
   and the matching word marked. "This one is fine" adds the username to the never-hide list.
4. **Hidden list:** comment, person, post, reason, time, Show again. A refusal by Instagram shows its reason and "Try again".
"Never hide" and the reason on every row are the answer to wrong hides.

## Architecture
- `services/igCommentCleanup.js`: `setHidden`, `remove`, `autoHide`,
  `reasonToHide(cleanup, {text, handle})` (pure; also used by Try it, so both always agree).
  Meta: `POST /{comment-id}?hide=true|false`, `DELETE /{comment-id}`.
- Word matching reuses `igMatch.hasWord`/`matchesTrigger` (whole words: "class" is not "ass").
- In `igAutomation.automate`, comments only, before the blocked-words check: links, bad words, my words =
  hide and stop, nothing is answered. Phone number = automations run, then hide.
- Existing "Blocked words" keep their meaning (no reply, needs a person). If a word is in both, hide wins.
- Data (migration 172): `ig_events.hidden_at, hidden_reason, hidden_detail, hidden_by, hide_error, deleted_at`;
  `ig_settings.cleanup jsonb`. No separate actions table (planned first, not needed): the comment holds its
  state, `audit_log` holds who did what.
- `routes/igComments.js`: `POST /api/instagram/comments/:eventId/hide|show` and `DELETE` (hide/show: any role; delete:
  managers), `GET/PUT /cleanup`, `POST /cleanup/try`, `GET /cleanup/hidden`. A person's hide, show
  and delete, and switching clean-up on or off, go to `audit_log`.
- Release the tenant connection before the Meta call (`commitAndRelease`), as in `routes/templates.js`.

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `igAutomation.automate` | Comment rules stop answering | Clean-up off = no change; all rule suites |
| `igPastComments`, `igWaitingLine` | Reply to a hidden/deleted comment | Leave out hidden (except phone number) and deleted ones; tests |
| Conversations thread, `app.js` | Timeline display | `instagramUI` |
| `ig_settings` PUT | Losing clean-up on save | Separate route and column |

## Edge cases
- Own comments: never hidden (Instagram always shows them); no menu item.
- Live video comments: Instagram refuses; the reason is shown.
- Already deleted on Instagram: mark deleted, no error for the user.
- Meta error or dead token: reason saved, chat flagged, existing reconnect banner; a person presses "Try again". No automatic retry.
- "Rs.500" or "9.30am" is not a link; phone number = 10-digit Indian mobile or +country code, not a price.
- Two people act at once: last action wins, both logged. Same webhook twice: one hide.
- Spam wave: each comment is hidden as it arrives. If Meta's limit is reached, the rest show "Could not hide" with "Try again".
- Shown again by a person: never hidden again automatically.
- Empty comment or emoji only: never hidden.
- Instagram off or account unpaid: nothing runs.

## Acceptance criteria
1. Hide, show again and delete work from the thread and appear in the log with who did it.
2. With clean-up off, results for every existing fixture are unchanged.
3. Each option hides its fixtures and leaves the look-alikes ("class", "Rs.500", own website) alone.
4. A hidden spam comment gets no rule, flow or AI reply, also not via past comments or the waiting line.
5. A comment with a phone number is answered, then hidden; if the answer waits, the hide does not.
6. Try it sends nothing to Meta and marks exactly what live would hide.
7. Agent: hide/show yes, delete and settings 403. Another client's comment: 404.
8. A Meta failure is visible in the list with its reason.
9. Turn on in at most 3 clicks; 375 px, keyboard, axe, light and dark.
