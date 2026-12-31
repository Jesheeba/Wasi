# Instagram: the Comments page (mentions, likes, AI suggestions, comments on/off)

Status: live since 2026-12-31 (migration 177 applied). Tested with Meta and the AI model faked. Live check pending: `build-docs/MANUAL_TESTS.md` #116. Features 5, 6 and 7 of [instagram-engagement-overview](instagram-engagement-overview.md), and a plain message when Instagram refuses private messages. Migration 177.

## Purpose
An owner answers every comment and mention from one calm list, in seconds. Today the inbox is per person, mentions
(21 received by 2026-12-30, all readable) are shown nowhere, and a comment can only be answered by opening a chat.

## One page, not three features
New tab **Comments** after Conversations, with two views:
1. **Comments**: To answer (default) / All / Mentions. Each row: who, what, on which post, one main action **Reply**, a heart, and "more" (Reply in DM, Done, Hide, Delete, Open on Instagram).
   Reply opens in the row. **Suggest a reply** fills the box; a person edits and presses Send. The next row is one key away.
2. **Posts**: own posts with a switch "Comments on".

"To answer" = the last 30 days, not from us, not hidden or deleted, not marked done, and no answer. An answer is one of:
- what Wasi sent to this comment (public or private; an automatic message counts only here);
- anything a person of the team sent to the same person afterwards, public, private or as a message;
- a reply typed in the Instagram app: under the comment, unless it begins with the @name of somebody else; or, for a reply to a reply, a later one in the same thread that names its author. Wasi's own replies come back from Instagram too and never count here.

The number, the list and the shown answer use one definition (`ANSWERS` in `services/igEngage.js`).

## API (all under /api/instagram, tenant-scoped, instagram gate as today)
- `GET /engage?show=todo|all|mentions&before=<at>&beforeId=<uuid>` anyRole ->
  `{ items: Item[], next: {before, beforeId}|null, counts: {todo, mentions}, can: {like, ai: {on, why}}, }`
  Item: `{ id, kind:'comment'|'mention', where:'comment'|'caption', handle, text, at, media:{id, permalink|null, own:boolean}, conversationId|null,
  liked, done, hidden, answer: {by:'automation'|'team'|'instagram'|'ai', name|null, text|null, at}|null, outcome: {state,text}|null }`.
  `counts.mentions` = mentions still to answer. Counts and a post's `todo` stop at 100 (100 = 100 or more, show "99+"); `counts` is null when `before` is given. `can.ai.why`: null or one of `off, not_open, no_consent, no_key, no_knowledge, cap`.
- `GET /engage/counts` anyRole -> `{todo, mentions}`, for polling.
- `POST /engage/:id/reply {text, suggestionId?, answered?}` anyRole -> `{ item }`, public answer; 409/502 `{error}` with a plain reason. `answered: false` = the person saw no answer: if there is one by now, nothing is sent and 409 also gives the fresh `item`.
- `POST /engage/:id/done {on}` anyRole -> `{ item }`.
- `POST /engage/:id/like {on}` anyRole -> `{ item }`; 403 `{error, code:'likes_not_open'}` while `can.like` is false.
- `POST /engage/:id/suggest` anyRole -> `{ id, text }` or `{ id:null, text:null, why, message }`. Never sends.
- `GET /posts?after=` anyRole -> `{ items:[{id, caption, thumbnail, type, permalink, at, comments, on: true|false|null}], next }`.
- `GET /posts?ids=a,b` (at most 50, the pictures for rows on screen) -> `{ items }`, same shape; ids Instagram does not give are left out.
- Posts items also have `todo` (comments still to answer); `GET /engage` takes `media=<id>` (only that post).
- `PUT /posts/:mediaId/comments {on}` managers -> `{ id, on }` as Instagram reports it afterwards.
- `GET /settings` and `PUT /settings` gain `suggestReplies` (boolean).
- `GET /status`: each account gains `dmBlocked: {at}|null`.
- Hide, show, delete: the existing `/comments/:eventId/...` routes.
- Details: `counts` are always for the whole account, also with `media`. `all` and `mentions` go back without a limit; comments on a live video are in the inbox only, never here.
  A repeated press answers 409 while somebody is answering and for 5 seconds after (`ig_events.reply_lock_until`). Too many likes: 429. Empty or too long text: 400. No answer from Instagram: 502, the row stays in To answer.
  `comments` of a post can be null. `PUT /posts/:mediaId/comments` gives `on: null` when Instagram took the change but did not confirm it; 404 for a post that is not ours, 409 for a live video.
  502 when Instagram does not say whose post it is. `media.id` of a comment on an advert is the post the advert was made from.
  `GET /posts?ids=` knows our posts by the comments they got; `media.permalink` is null when Instagram is slow or does not give it, and is asked for again after 5 minutes.

## Screen (chosen 2026-12-31 from three concepts; pictures are not kept in the repo)
Layout of "context", flow of "speed", words and phone of "calm".
- Page tabs: Conversations, **Comments** (with the number to answer), Automations, Rules, Clean-up, Settings. On a phone they slide, as today.
- One row of views under it, underlined: `To answer 6` / `All` / `Mentions 2` / `Posts`. No other level. The connection card is not shown on Comments while the account is fine.
- List in one card, rows divided by a line. Row: post picture 56 px (an @ tile for a mention), name + short time, the words (largest), one muted line (post caption cut to one line, or `Mentioned you in a post` / `Mentioned you in a comment`), then heart, more, `Reply`. Phone: the actions go on their own line, 44 px targets, the list touches both edges.
- From 1200 px: the post of the active row stands beside the list and stays in view: picture, caption (3 lines), date and comments, `Comments on` switch, `Show only this post`, `Open on Instagram`. A mention shows its own words there and `Open on Instagram`, no picture. Narrower: no panel, the switch lives in Posts.
- Reply opens in the row: label `Your reply` + `Everyone can see it`, box, `Suggest a reply` left, `Cancel` and `Send` right. Send is the only filled button on the page.
- After Send the answered row leaves "To answer" and the next row takes its place with the box open and focused. In All and Mentions the row stays and shows the answer. A message is read out: `Sent to meena_home`. Nothing left: the empty state.
- A refusal brings the row, the box and the text back: `Not sent. <reason> Your text is still here.` + `Try again`.
- Somebody else answered meanwhile: `Not sent. This comment already has an answer. Your text is still here.`, their answer above the box, and `Send anyway`.
- A row with unsent text says `Continue reply`. A comment over 600 letters is cut to 6 lines with `Show all`.
- Suggestion: `Writing...`, then the text in the box, `Check it before you send.` and `Suggest another`. Typing meanwhile is never overwritten. No answer: `Wasi does not know this answer. Write it yourself.`
- Suggestion not available, one line with one way out: off `Suggestions are off.` `Turn on` / no_consent `Allow AI once to use suggestions.` `Open AI settings` / no_key `AI is not set up yet.` `Open AI settings` / no_knowledge `Tell Wasi about your business first.` `Add details` / cap `No suggestions left this month.` / not_open: nothing at all.
- More: `Reply in DM` (opens the person's chat), `Mark as done` / `Put back`, `Hide` / `Show again`, `Open on Instagram`, `Delete` (asks first, not for agents). Mentions: done and open only. Done gives `Marked as done` with `Undo`.
- Answered row: a tick and `Answered by "Brick prices"`, `Answered by your team`, `Answered in the Instagram app`, `Answered by AI`, then the text, muted; `Reply again` is in More.
- Posts: picture 56 px, caption (2 lines), `18 comments, 2 days ago`, `3 to answer` as a button that shows only that post, switch with `Comments on` / `Comments off` / `Saving...`. Refused: `Instagram said no. Comments are still on.` Unknown: `Instagram did not tell us if comments are on.` + `Check again`, never a guessed switch. Agents see words, no switch.
- Only one post shown: a chip `Only this post` with a cross.
- Empty: `All answered` / `New comments show up here.` + `See all comments`. `No comments yet` / `New comments and mentions show up here.` `No mentions yet`, `No posts yet`. Error: `Comments did not load` / `Check your internet and try again.` + `Try again`. Loading: skeleton rows.
- Warning on every Instagram tab: `Instagram is refusing your private messages` + `How to fix`, closed at first; steps: 1 Open the Instagram app on your phone, then Settings. 2 Press Messages and story replies, then Message controls. 3 Press Connected tools. 4 Turn on Allow access to messages. `This message goes away after your next private message is sent.`
- Keys: Up and Down move between rows, Enter on Reply opens, Ctrl+Enter sends, Enter is a new line, Esc closes and keeps the text. New comments: read again every 30 seconds while visible and no box is open; they never move a row someone is using; then `2 new` stands above the list.

## Data (migration 177)
`ig_events.liked_at`, `ig_events.done_at`, `ig_events.reply_lock_until`, `ig_events.post_id` (generated: `original_media_id`, else `media_id`); `ig_accounts.dm_blocked_at`; `ig_settings.suggest_replies` boolean default false;
table `ig_suggestions` (what the AI wrote, what it cost, whether it was sent as written).

## Rules
- Likes are off for everyone until Meta approves the permission: env `IG_LIKES_CLIENTS` (client ids or `*`), unset = nobody. The heart is not shown while off.
- AI suggestions need: `AI_IG_LIVE_CLIENTS` (legal gate), recorded AI consent, a key, knowledge, the monthly cap, and the client's own switch. Only the comment text and the business's knowledge go to the model, no names. Each suggestion counts in the monthly meter: taken before the call, given back when there is no usable answer.
- A mention in a caption is answered with `media_id` only; one in a comment with both ids.
- Private messages refused because message access is off in the Instagram app: `dm_blocked_at` is set, the reason is shown in plain words with the steps, and cleared by the next private message that goes out.

## What Meta says (read 2026-12-31)
- Reply to a mention: `POST /{ig-user}/mentions`; caption `media_id` + `message`, comment also `comment_id`. Works under our permissions for our login type. A private message to someone who only mentioned us is not documented: not offered.
- Reading 21 real mentions worked in production, text and username included; 20 were in captions.
- Comments on/off: `POST /{media}?comment_enabled=true|false`, read `is_comment_enabled`. Not for live videos. What happens to comments already there is not documented, so the page does not promise anything about them.
- Likes: `POST` / `DELETE /{ig-user}/likes` with `comment_id` or `media_id`; needs `instagram_manage_engagement` and App Review. Documented for Facebook Login only; with our login type unconfirmed. More than 50 requests in 5 seconds locks the account for an hour: Wasi stops at 20 in 5 seconds. Instagram does not tell whether we liked something: `liked_at` is what Wasi did.
- Refused private messages: code 200, subcode 2534041. Instagram app: Settings > Messages and story replies > Message controls > Connected tools > Allow access to messages.

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `instagramService.send` (every send) | A wrong catch hides a real reason | All `ig*`, `instagram*`, `mc6*` suites |
| Inbox, What happened, clean-up | Same comment shown in two states | One stored truth: `ig_events`, `ig_sends` |
| AI meter | Suggestions not counted | Test |
| Docker image | New root file not copied | `COPY` line and route in the same change |

## Edge cases
Two people answer at once; comment deleted on Instagram meanwhile; double press; reply with only spaces or over 2,200 characters;
post with comments off (reply refused); account disconnected; no posts; 500 waiting; mention from a private account (no text);
rows from before the feature; suggestion arrives after the row was answered; an agent without manager rights.

## Known limits
- Instagram does not answer our reply to a nested comment: until it reports the reply back, the comment above can look answered.
- `igPastComments.js` and `igWaitingLine.js` use their own older "already answered" check (nested replies count for the comment above).
- With two connected accounts, Posts shows the first one. Typed text is lost on a page reload.

## Acceptance criteria
1. Every comment and mention appears once; "To answer" empties as things are answered, in Wasi, by an automation or in the Instagram app.
2. A reply goes out once, to the right place, for a comment, a mention in a comment and a mention in a caption; a refusal keeps the text and says why.
3. Like and unlike work when open, are not shown when not, and roll back on a refusal.
4. A suggestion is never sent by itself, respects every gate, holds no personal data and is counted.
5. Comments can be switched per post; the switch shows Instagram's own answer, never a guess.
6. Refused private messages say what to do; the warning goes away by itself.
7. Another client's rows never appear; agents cannot switch posts or delete.
8. Keyboard only, 375 px, light and dark, zero axe findings, loading, empty and error states.
