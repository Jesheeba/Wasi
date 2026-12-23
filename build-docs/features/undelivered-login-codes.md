# Login codes that never arrived

## Purpose
A LexDraft login code stayed at "sent" on 2026-12-23 and nobody was told. Meta tries an Authentication message for 10 minutes, only on the customer's primary phone, then drops it; its docs say to assume a drop when no "delivered" arrives ([time-to-live](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/time-to-live)). By that day 11 of 301 login codes had ended like this.

Wasi cannot make an unreachable phone receive a code. It can say so.

## Architecture
- Migration 153: `messages.undelivered_at`, a small partial index, and `message.undelivered` in the forward-event CHECKs.
- `undeliveredCodesRunner` (every 60 s) flags Authentication sends still `sent` after 11 minutes (85 when the send went through the retry queue, which keeps the first `sent_at`), at most 24 hours old, then forwards `message.undelivered` through the normal webhook queue.
- `status` stays `sent`. Readers treat a message as undelivered only while `status = 'sent'`, so a late `delivered`, `read` or `failed` wins.
- `GET /api/chats/undelivered-codes`: last 24 hours, for Home "Needs you now" (5 rows, then a count). The chat bubble shows "Not delivered"; no Retry, the code has expired.
- Hub API `GET /api/v1/messages/{id}/status` returns `undelivered_at`.

## Impact map
- `metaWebhook.enqueueForwards`: reused. `undelivered_at` is left out of `message.received`.
- Webhook settings (CRM, admin, partner Connect): one more event. Existing subscriptions unchanged.
- `messageRetryRunner`: unchanged; its queued sends get the longer wait.
- Public API page and `crm-integration-guide.md`: new event and field.

## Edge cases
- Two runners at once: row lock plus `undelivered_at is null`, so one flag and one event.
- Crash between the flag and the webhook: the notice shows, the event is lost.
- No WhatsApp account row: flagged, nothing forwarded.
- A template made outside Wasi with a longer time limit (Meta allows 15 minutes, or 30 days) can be flagged early; a later `delivered` corrects it.
- Old messages at deploy: only the last 24 hours are looked at.

## Acceptance criteria
- AC1: an overdue code is flagged once; `status` stays `sent`.
- AC2: the subscribed webhook gets exactly one `message.undelivered`.
- AC3: recent, non-Authentication, delivered, failed and older than 24 hours are not flagged; a retried send waits longer.
- AC4: a late `delivered` removes it from the list and the status answer.
- AC5: without the event switched on, no webhook; the notice still shows.
- AC6: another account never sees it; no login is refused.
- AC7: Home and the chat show it in plain words.
