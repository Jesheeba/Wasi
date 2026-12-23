# Inbox: customer files, second copies, unsupported messages (2026-12-23)

**Purpose:** customers' photos, videos, voice notes and documents showed only as `[image]`; messages Meta won't share showed as `[unsupported]` with no reason (1,218 since August); a second copy with the real content was thrown away.

**Architecture** (no migration)
- `GET /api/chats/:id/messages/:messageId/media` streams the file from Meta on each click, stored nowhere. Shared with the Hub API route through `services/inboundMediaFile.js`, which tries every number the client has connected (messages don't record which number received them).
- Inbox: View / Play / Download button plus caption. Photos, videos and audio open in the chat; documents are only ever saved, never opened (an HTML file must not run on Wasi's origin).
- Unsupported: Meta's `unsupported.type` (or error title) goes in `messages.error_reason`, the code in `meta_error_code`. `body` stays `[unsupported]`, so rules, flows and webhooks are unchanged; only the inbox words differ (`unsupportedText`).
- Second copy: `chatsRepo.fillUnsupported` writes the real content into the same row, then it is handled like a new message (STOP/START, flows, AI, forwarding), without a second unread or usage count. An open chat re-reads for 2 minutes to pick it up.
- 131060 placeholders are not queued for the AI: one AI job per message, kept for the real content.

**Impact map:** `metaWebhook.js`, `chatsRepo.js`, `routes/chats.js`, `routes/apiV1Messages.js` (media route), `app.js` bubbles/quotes/reply banner. Forwarding: receivers may get a second `message.received` with the same `message_id`.

**Limits**
- Content Meta never sends (OTPs from other businesses, polls, edits) cannot be shown by any Cloud API tool.
- Second copies are reported by Chatwoot (issue 16680), not in Meta's docs, and not seen in our logs, which can't tell. Payload details are from Meta's docs, not a live capture.
- Files older than about 30 days are gone; messages from before migration 144 have no file id and still show `[image]`.
- If a catch-all rule answered the placeholder, a keyword rule may answer the real content too.
- Echoes from the phone app still show `[image]`. Not built here: locations, shared contacts, customers with no phone number.

**Acceptance criteria**
1. The inbox opens a customer's file as an uncached attachment, Tamil names included.
2. Other accounts, no login, or a message with no file get nothing.
3. Meta failing is 502; an expired file is 410.
4. Kind and code are kept, odd payloads never break, webhook fields unchanged.
5. A second copy fills the same row, runs automations once, counts once; a third does nothing.
6. An unsupported copy never overwrites real content; STOP in a second copy opts out.
7. Photo opens with caption as plain text; document downloads; expired file says so.
8. No `[unsupported]` in the inbox, old messages included.
9. Real content appears in the open chat without a reload.
