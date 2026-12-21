# Hub API fixes for partner apps (from Zeedra's review, 2026-12-21)

## Purpose
Zeedra's review of `build-docs/handover/zeedra-wasi-integration.md` found
four gaps that hurt any partner app calling Wasi for many tenants. Owner
approved fixing all four.

## 1. Rate limit per API key
- Problem: `/api/v1/*` allowed 300 requests/minute per source IP. A partner
  calls for every tenant from one server, so one tenant's burst blocked all.
- Fix: `rateLimit.js` `apiLimiter` = [per-IP ceiling 3,000/min, no headers]
  + [300/min per API key, bucket = sha256 of the bearer token, X-RateLimit-*
  headers]. No token = counted per IP.
- Why the IP ceiling: per-key buckets alone let random tokens skip limiting.
- Impact: every `/api/v1/*` route (mounted with `apiLimiter`),
  `GET /api/v1/account/rate-limit` text, `/developers`, integration guide.
  In-memory store, one process (same as before).
- AC: two keys from one IP have separate counts; an unknown key gets its own
  bucket, still counted before auth; headers show the key's own count.

## 2. Wasi's message id in `message.status`
- Problem: a send queued for retry answers 202 with Wasi's `id` and no Meta id
  yet; later `message.status` events carried only Meta's id, so the partner
  could not match them.
- Fix: `message.status` data gains `wasi_message_id` (the `id` returned by
  `POST /api/v1/messages`), null when the status is for a message Wasi does
  not know. Additive: no field removed or renamed.
- Impact: `metaWebhook.js` status handling, webhook docs, forwarding tests.
- AC: a status for a message sent through Wasi carries its Wasi id; an
  unknown Meta id carries null.

## 3. Partner revoke
- Problem: disconnecting in the partner only deleted the partner's copy; the
  key stayed valid until the tenant disconnected in Wasi.
- Fix: `POST /api/partner/revoke` `{partner, secret, api_key}` (partner secret
  checked like `/token`). If the key belongs to an active connection of that
  partner: revoke the key, mark the connection revoked, remove the partner
  webhook. Same code path as the client's Disconnect. Always 200 `{ok:true}`
  for a valid partner, even when the key is unknown or already revoked
  (nothing to learn by probing).
- AC: after revoke the key answers 401 and the webhook row is gone; a key of
  another partner or a plain client key is not touched; wrong secret 401.

## 4. Download customer media
- Problem: inbound photos/documents were stored as `[image]` with no Meta
  media id, so nothing could fetch them (Zeedra needs EB-bill photos).
- Fix: migration `messages.media jsonb` = Meta's `{id, mime_type, sha256,
  filename, caption}` plus `kind` for inbound image / video / audio /
  document / sticker. `message.received` gains `message.media` =
  `{kind, mime_type, filename, caption}` on media messages only (Meta's media
  id stays internal; other messages keep their exact key set).
  `GET /api/v1/messages/{id}/media` (id = Wasi id or Meta `message_id`)
  fetches the file from Meta with the tenant's token and returns the bytes
  with its content type.
- Errors: 404 `message_not_found` / `media_not_found` (not a media message,
  or one received before this change), 410 `media_expired` (Meta keeps
  inbound media about 30 days), 502 `media_download_failed`.
- Impact: `metaWebhook.js` inbound insert and forward destructure (CLAUDE.md
  rule: a new `messages` column must be handled there), `chatsRepo.insertInbound`,
  new route in `apiV1Messages.js`, `/developers` drift test, webhook docs.
  The CRM inbox still shows `[image]` (not in scope).
- Edge: echoes and outbound rows never get `media`. Files up to Meta's own
  limits (100 MB) are held in memory once per request.
- AC: an inbound image stores its media info, forwards `message.media`
  without Meta's id, and the route returns the bytes; text messages forward
  no `media` key; another client's message is 404.

## As built (2026-12-21)
- #2 `metaWebhook.js` `handleStatuses` looks the wamid up (`chatsRepo.findByMetaMessageId`) and adds `wasi_message_id` (null if not ours).
- #3 `routes/partner.js`: `checkPartnerSecret` and `disconnect()` shared by the client's Disconnect and `POST /api/partner/revoke` (`tokenLimiter`, `no-store`, always `{ok:true}` for a valid secret, audit row `partner_disconnected ... (by partner)`).
- #4 `utils/inboundMedia.js`, migration `144_messages_media.js` (jsonb, table-level grant covers it), `chatsRepo.insertInbound` `media`, forward destructure excludes the raw column and adds `publicMedia` (no Meta id), `apiV1Messages.js` `GET /:id/media` (Wasi uuid or wamid, inbound only; 404 `message_not_found`/`media_not_found`, 410 `media_expired` after 29 days, 502 `media_download_failed`).
- Tests: `server/test/partnerApiFixes.test.js`.

## 5. Follow-ups from Zeedra's questions (2026-12-21)
- `wasi_template_id` added to `message_template_status_update` (each status update returns the matched ids; one match = that id, else null).
- `/api/v1/leads` 403 uses `sendApiError` (CRM routes keep their own `{error, code}` shape).

## Not done
- Timestamp in the webhook signature (replay): partner dedupe by id covers it
  for now.
