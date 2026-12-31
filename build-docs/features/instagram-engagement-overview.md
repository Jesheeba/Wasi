# Instagram engagement: everything our current permissions allow

Status: approved by the owner 2026-12-29 with D1-D5 as recommended. Feature 1 live. The new Instagram screens are on master since 2026-12-29, so 2 and 3 can start.

## Goal
A shop owner keeps comments clean, answers people from posts, lives, links and ads, and
sees what happened, without learning a tool. Uses only `instagram_basic`,
`instagram_manage_comments`, `instagram_manage_messages`.

## Already built, not planned again
- On origin/master: comment/DM/story rules, comment to DM, files, cards, buttons, reminders,
  follow invitation, number capture, past comments, STOP, waiting line, AI DM replies.
- On `feat/instagram-screens` (not merged): Automations list, quick setup, phone preview, Test, Go live.

## What 10 leading products do (help centres read 2026-12-29; several only as search extracts)
- Bot builders (ManyChat, Chatfuel, Wati, Interakt, Respond.io, Kommo) do comment to DM.
- Social suites (Sprout, Agorapulse, NapoleonCat, Hootsuite) do hiding and moderation.
- None of the 10 was found documenting auto-hide, live comments and links together. No moderation
  "try it first" was found in any. "Not found" is not proof that it does not exist.
- Repeated user complaints: a trigger silently does nothing; only some people get the DM;
  reconnecting does not help. So every feature here says why something did not happen.

## Features and build order
| # | Feature | Why here | Doc | Size |
|---|---|---|---|---|
| 1 | Hide, unhide, delete + automatic clean-up | Works alone, no wait for the open branch | [instagram-comment-clean-up](instagram-comment-clean-up.md) | L |
| 2 | Start from a link, QR or Instagram ad | Brings new people in | [instagram-links-and-ads](instagram-links-and-ads.md) | M |
| 3 | Live video comments | Reuses 2's start picker (built 2026-12-30) | [instagram-live-comments](instagram-live-comments.md) | M |
| 4 | "What happened" on every comment + results per automation | Joins the planned history step of the new builder; no second history | [instagram-what-happened](instagram-what-happened.md), built 2026-12-30 | M |
| 5 | Reply to @mentions; comments on/off per post | Built 2026-12-31, live check pending | [instagram-comments-workspace](instagram-comments-workspace.md) | S |
| 6 | AI public replies to comments: suggested, a person sends | Built 2026-12-31, closed until the legal gate (`AI_IG_LIVE_CLIENTS`) | [instagram-comments-workspace](instagram-comments-workspace.md) | M |
| 7 | Like comments | Built 2026-12-31, closed (`IG_LIKES_CLIENTS`) until App Review | [instagram-comments-workspace](instagram-comments-workspace.md) | S |

2 and 3 start only after `feat/instagram-screens` is merged: they add starts to its picker.
Each feature: tests, docs, one commit, push, then the next.

## Rules for every screen
- One job per screen, a working default already chosen, at most 3 decisions before "Turn on".
- Plain words: "Hide comments with links", not "moderation rule" or "regex".
- Try before live: show it on the client's own recent comments, or in the phone preview.
- Every automatic action shows what, why and when, with Undo where Instagram allows it.
- A blocked feature says the reason and offers the fix as a button.
- Existing design system only: tokens in `breakpoints.css`; `.wasi-toggle`, option cards, stat tiles,
  list rows, `.as-drawer`, tabs, skeleton/empty/error states. No new colours or inline styles.
- 375 px, keyboard, light/dark, zero axe findings. Buttons answer at once and roll back on failure.

## Not planned, and why
- "Follow, like or share to get it": Meta's spam policy forbids it (removed 2026-12-25).
- Automatic deleting: cannot be undone. Hide is the automatic action.
- Hide/delete on live videos, liking stories, DMs to people who never wrote: Meta does not allow them.
- Publishing posts, account insights: need `instagram_content_publish`, `instagram_manage_insights`.
- Follow to DM: no documented Meta webhook found.
- 7-day human replies: needs the separate Human Agent feature.

## Live checks before relying on them (own test account only)
1. Hide/unhide works with our Unified Login token; a DM reply still works on a hidden comment.
2. `live_comments` and `messaging_referral` are accepted in our subscription.
3. A link click in an existing chat: does it open the 24-hour window?
4. `/mentions` works without `pages_read_engagement`; exact field for comments on/off.
5. `POST /{ig-user}/likes` with our token type.

## Risks
- Many branches touch the same files (`igAutomation.js`, `instagramService.js`, `app.js`): build in a
  separate worktree from origin/master, never this checkout (49 commits behind on 2026-12-29).
- Migration numbers: take the next free one across all branches at build time.
- Changing webhook fields affects connected accounts: add with the existing fallback chain, so a
  refused field never drops comments or DMs.

## Owner decisions
- D1: automatic clean-up only hides, never deletes. Recommended: yes.
- D2: clean-up is off until the client turns it on. Recommended: yes.
- D3: comments with a phone number: answer first, then hide, so competitors do not see the lead.
  Recommended: offer it, unticked.
- D4: live videos get their own limit of 300 replies per live, apart from the 100 an hour. Recommended: yes.
- D5: finish and merge `feat/instagram-screens` before features 2 and 3. Recommended: yes.
