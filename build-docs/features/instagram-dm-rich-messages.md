# Instagram DMs: files, media and rich messages (IG4) - approved 2026-12-12; phases A + C + B built

## Purpose
Instagram DMs in Wasi send plain text only, and an incoming photo/PDF/voice note shows as an empty message.
Meta's Instagram Messaging API also allows PDF, images, video, audio, the heart sticker, reactions, quoted replies,
quick-reply buttons, card carousels, sharing your own post, typing/seen, ice breakers and a 7-day human-agent window.
Main use case (TNPSC Mentors): "comment SYLLABUS" -> a DM with the syllabus PDF.

## Source (Meta docs, read 2026-12-12)
- Send: `POST graph.instagram.com/<v>/<IG_ID>/messages`, `recipient.id` = IGSID, perms `instagram_business_basic` + `instagram_business_manage_messages`.
- Text: 1000 BYTES max (UTF-8). Tamil is ~3 bytes/char = ~330 characters.
- Image png/jpeg 8MB (up to 10 per message); audio aac/m4a/wav/mp4 25MB; video mp4/ogg/avi/mov/webm 25MB; file **pdf** 25MB. Sent by `payload.url` (Meta fetches it) or `attachment_id`.
- `like_heart` sticker; `sender_action` react/unreact (emoji on a message); `reply_to.mid` (quote).
- Quick replies: up to 13, title 20 chars, text-only, **not shown on desktop**.
- Generic template: up to 10 cards, title/subtitle 80 chars, 3 buttons (postback / web_url), **not on desktop**.
- MEDIA_SHARE: only the account's own posts.
- 24h window; up to 7 days after a Click-to-Direct ad; separate 7-day window with the human-agent tag.
- Private reply to a comment: one message within 7 days; follow-ups only after the person replies.
- Not verified yet (check before building that phase): ice breakers, persistent menu, typing/seen on Instagram Login, human-agent tag JSON and permission, attachments inside a private reply, inbound attachment types list.

## Found while scoping (bug, fix in phase A)
- `routes/instagram.js` `replyBody` and rule `dmText` allow 2200 characters for DMs. 2200 is the comment limit; DMs are 1000 bytes, so a long or Tamil DM is refused by Meta. Validate DM text by bytes.

## Phases (each its own commit, tests, deploy)
- **A. Files in DMs (inbox).** Attach button in the Instagram inbox reply box: PDF, image (up to 10), video, audio; optional caption sent as a second text message. File stored by Wasi, given to Meta through a short-lived signed URL (`/media/ig/<token>`, expires in 1h, no login), type/size checked against the table above before upload. Sent message shows file name/thumbnail in the thread. DM byte-limit fix.
- **B. Incoming media.** Store and show incoming image/video/audio/file/shared post/reel/story reply as a viewable item, not an empty message. Meta's CDN links expire, so Wasi copies the file when it arrives.
- **C. Files in automation.** Comment rules and DM keyword rules can attach a file ("comment SYLLABUS -> PDF"). Because a private reply may be text only, the rule sends the text private reply with a "Send me the PDF" quick reply; when the person taps it (opening the 24h window) Wasi sends the file. Live-test whether Meta accepts a file inside the private reply directly; if it does, send it directly.
- **D. Rich messages.** Quick-reply buttons and card carousels in the composer and in rules; taps arrive as payloads that rules and AI can act on. Reactions (heart/emoji on a customer message), quoted replies, heart sticker, share own post.
- **E. Account settings.** Ice breakers (up to 4 FAQ starters) and persistent menu, editable in Wasi. Typing/seen when a reply is being written. Human-agent 7-day tag for staff replies after 24h (needs Meta permission review - check first).

## Decisions needed
1. Where files live: Postgres table (simple, survives redeploys, 25MB max each, grows the DB) or disk volume on the VPS (cheaper, needs a docker volume + backup). Proposed: disk volume `/opt/wasi/media`, 90-day retention.
2. Order: proposed A -> C -> B -> D -> E (C is TNPSC's use case).

## Impact map
`services/instagramService.js` (`send`, `parseEntry`), `services/igAutomation.js` (rule actions), `routes/instagram.js` (reply, rules, new upload + signed-media route), `server/src/app.js` (public media route), new migration (ig file table or columns on `ig_sends`/`ig_events`, rule attachment), CRM `app.js`/`index.html` Instagram view, Docker compose (volume, if chosen). AI DM replies stay text-only. WhatsApp untouched.

## Edge cases
Wrong type/oversize -> refused before upload, clear message. Window closed -> refused like text today. Meta can't fetch the URL (expired/blocked) -> send fails, row `failed` with Meta's error. Signed URL guessed -> random 32-byte token, expires, single file. Disconnected account / dead token -> existing handling. Desktop users can't see quick replies/carousels -> always include the same text so the message works without buttons.

## Acceptance criteria
- A PDF up to 25MB sent from the inbox arrives on the customer's phone and shows in the Wasi thread.
- A 1,100-byte DM is refused in Wasi with a byte-limit message, not by Meta.
- An incoming photo and PDF are viewable in Wasi after Meta's link expires.
- "Comment SYLLABUS" on a TNPSC post leads to the PDF in the commenter's DMs.
- Quick-reply tap triggers the matching rule.

## Phase D, built 2026-12-12 (migration 130)
- Composer: quick-reply buttons (13 max, 20 chars, text only), heart sticker (`like_heart`), share own post (`MEDIA_SHARE`, picker from `/media`, now open to Agents), quote a message (top-level `reply_to.mid`), heart reaction on a DM (`sender_action` react/unreact, payload `message_id` + `reaction: "love"`; Instagram's send API takes only `love`).
- Rules (DM/story): quick-reply buttons and up to 10 cards (title 80, subtitle 80, PNG/JPEG picture from `/files`, 3 buttons: an https link = `web_url`, anything else = postback). Cards need the reply text (not shown on desktop). Send order: file, cards, then the text; a rule without buttons keeps text first.
- Inbound: a card button / ice-breaker tap (`messaging[].postback`) is stored as a DM whose text is the button label, so rules and AI handle it like typed text; a quick-reply tap already arrives as text. `messaging[].reaction` on our message sets `ig_sends.customer_reaction` (emoji, or the reaction name).
- Webhook fields: `subscribeAccount` tries `messaging_postbacks` + `message_reactions`, then `messaging_reactions`, then without reactions, then the base set; stores what Meta accepted in `ig_accounts.webhook_fields`. Accounts connected earlier show a "Receive button taps and reactions" button (`POST /accounts/:igUserId/resubscribe`).
- Not live-checked: the reactions field name, whether postbacks/reactions reach a Unified Login account, card rendering. Meta's App Dashboard Instagram webhook fields must include `messaging_postbacks` and `message_reactions` too.

## Phase E, built 2026-12-12 (migration 131)
- Settings tab "Conversation starters and menu": up to 4 starter questions (80 chars) and up to 5 menu buttons (30 chars; "Label | https://link" = web_url, else postback). Saved through `POST/DELETE /{ig_user_id}/messenger_profile` with `platform: instagram`; Wasi stores them only after Meta accepts, and shows Meta's error otherwise. Question/label limits are Messenger's; 5 menu buttons is Wasi's own cap.
- A starter or menu tap arrives as a postback, already handled in phase D (DM with the label as text).
- Inbox: opening a DM inside the window sends `mark_seen`; typing in the reply box sends `typing_on` at most every 20 s. Best effort, never blocks or reports.
- Not live-checked: whether `/{ig_user_id}/messenger_profile` and sender actions accept a Unified Login (Business Integration System User) token; Meta documents them with Page tokens.
- Not built: the 7-day human agent tag. It needs Meta's Human Agent permission (App Review) and its Instagram request shape was not confirmed; replies after 24 hours stay refused.

## Live setup, 2026-12-12
- App-level `instagram` webhook now points to Wasi with fields comments, messaging_handover, messages, mentions, messaging_postbacks, message_reactions; Sirah CRM gets everything via the pass-on. @mentorstnpsc re-subscribed with the full field set (`message_reactions` accepted by Meta).
