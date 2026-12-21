# Wasi's answers to Zeedra's requests (2026-12-21)

Answers to "Requests from Zeedra to Wasi". Every answer is checked against
Wasi's code or a real delivered payload, not written from memory. Wasi
production is at commit 0b53111.

## 1. Partner app: done

- `zeedra` is registered with redirect `https://zeedra.sirahdigital.in/api/wasi/callback`
  and webhook host `zeedra.sirahdigital.in`. Connect is on.
- The secret was written straight to a root-only file on the Wasi server and
  has not been shown in any chat, ticket or log. Wasi stores only its sha256.
  It is the only copy: if it is lost, Wasi issues a new one and the old one
  stops working. The Zeedra owner collects it from the Wasi owner and puts it
  in Vercel as `WASI_PARTNER_SECRET`; the file is then deleted.
- Each tenant's `webhook_url` must be `https://zeedra.sirahdigital.in/...`;
  any other host is refused at the token exchange.

## 2. Answers

### 2.1 `POST /api/v1/messages` → 202

The 202 body is the same stored message as the 201, with `queued: true`,
`status: "pending"` and `meta_message_id: null`. It always has Wasi's `id`.

```json
{
  "id": "6f1c2c8e-1b7a-4c0e-9d3b-2f9a7e5b1c44",
  "chat_id": "0b9d6a51-8f4e-4c63-a1d2-7e0f5c3b9a12",
  "direction": "out",
  "status": "pending",
  "meta_message_id": null,
  "error_reason": "Queued for retry: ...",
  "next_retry_at": "2026-12-21T12:01:30.000Z",
  "retry_count": 0,
  "queued": true
}
```

The body also carries a few internal fields; ignore any field not listed
here.

- **Live since today:** every `message.status` webhook carries
  `wasi_message_id` (= this `id`) next to `message_id` (WhatsApp's wamid). Store
  `id` on every send and match on `wasi_message_id`; ticks then work for queued
  sends too.
- When a queued send goes out, its first `message.status` (`sent`) brings the
  wamid. You can also poll `GET /api/v1/messages/{id}/status`:

```json
{
  "id": "6f1c2c8e-1b7a-4c0e-9d3b-2f9a7e5b1c44",
  "chat_id": "0b9d6a51-8f4e-4c63-a1d2-7e0f5c3b9a12",
  "direction": "out",
  "status": "sent",
  "error_reason": null,
  "meta_error_code": null,
  "meta_message_id": "wamid.HBgMOTE5...",
  "sent_at": "2026-12-21T12:01:31.000Z",
  "next_retry_at": null,
  "retry_count": 1
}
```

  `status` is `pending` → `sent` → `delivered` → `read`, or `failed` with
  `error_reason` and `meta_error_code`. Wasi retries about 70 minutes, then
  marks it `failed`.

### 2.2 Rate-limit headers

- `X-RateLimit-Reset` is a **Unix epoch in seconds**.
- `RateLimit-Reset` (also sent) and `Retry-After` (on a 429) are **seconds
  until reset**.
- **Live since today:** the limit is 300 requests a minute **per tenant API
  key**, plus a ceiling of 3,000 a minute per source address across all keys.
  You can drop the shared 4-sends-a-second pacing. Keep it per tenant: 300 a
  minute is 5 a second on average per tenant.

### 2.3 `GET /api/v1/templates`

- Not paged: a bare JSON array of every template on the account, newest first.
- Each item has `id` (Wasi uuid), `name`, `language` (`en_US`), `category`
  (`Marketing` | `Utility` | `Authentication`), `status` (lower case:
  `pending`, `approved`, `rejected`, `paused`, `disabled`), `body`, `header`,
  `footer`, `buttons`, `bodyParamExamples`, and `meta_template_id`
  (Meta's id, a string).

### 2.4 `POST` / `PUT /api/v1/templates`

- Always return the full template, including `id` and `status`.
- `POST` answers 201, `PUT` answers 200. After an edit, `status` is `pending`.
- Both may add `warnings: ["..."]`, a category hint; the template was still
  submitted.

### 2.5 `message_template_status_update`

`data` is Meta's own payload, plus `waba_id` and `enqueued_at`. A real one
(names changed):

```json
{
  "event": "APPROVED",
  "reason": "NONE",
  "message_template_id": 1173526842109709,
  "message_template_name": "service_rating",
  "message_template_category": "UTILITY",
  "message_template_language": "en_US",
  "waba_id": "2605949703192074",
  "enqueued_at": "2026-12-19T11:18:11.972Z"
}
```

- Fields:
  - `event`: `APPROVED`, `REJECTED`, `PAUSED`, `DISABLED`, ...
  - `reason`: `"NONE"` unless rejected.
  - `message_template_language`: `en_US`.
- After Wasi's next deploy, `data.wasi_template_id` is Wasi's template `id`
  (the one `GET /api/v1/templates` returns), or `null` when Wasi could not tell
  which template it was. Match on it first. Until then, and when it is `null`,
  match `message_template_id` to the template's `meta_template_id` (compare as
  strings), then name + language.

### 2.6 Leads

- **`lead.received`:** `data` is `{ "lead": { ... } }` plus `waba_id` and
  `enqueued_at`.
- **`GET /api/v1/leads`:** returns `{ "leads": [ ... ], "next_since": ... }`,
  oldest first, `limit` 1-500 (default 100).

Each lead looks like this in both:

```json
{
  "id": "3c1d6b0e-5f2a-4d8e-9b71-0a2f4c6e8d10",
  "source": "fb_lead_ads",
  "leadgen_id": "1234567890123456",
  "page_id": "112233445566778",
  "form_id": "998877665544332",
  "form_name": "Rooftop solar enquiry",
  "ad_id": "120211223344556",
  "ad_name": "Chennai rooftop",
  "adset_id": "120211223344557",
  "campaign_id": "120211223344558",
  "campaign_name": "December",
  "name": "Priya",
  "email": "priya@example.com",
  "phone": "+919876543210",
  "contact_id": "7d2e...",
  "status": "new",
  "answers": { "full_name": "Priya", "monthly_bill": "3000-5000" },
  "created_time": "2026-12-21T09:30:00.000Z",
  "created_at": "2026-12-21T09:30:04.512Z"
}
```

- **Types:**
  - `id` is Wasi's uuid, a string.
  - `leadgen_id` is Meta's id, a string, and always present.
  - `created_time` (Meta's time) and `created_at` (Wasi received) are ISO
    strings. `created_time` can be null.
  - Any of `form_*`, `ad_*`, `campaign_*`, `name`, `email`, `phone`,
    `contact_id` can be null.
- `answers` is an **object**: field name → value. A field with several
  values is joined with `", "`.
- `source` is `fb_lead_ads` or `ig_lead_ads`.
- **`since` and `next_since`:**
  - `since` is an ISO timestamp with an offset. Treat `next_since` as opaque
    and pass it back exactly: it keeps microseconds, so the last lead of a
    page is not returned again.
  - `next_since` is `null` when the page is not full: you are caught up, so
    keep your last value.
  - When the last page is exactly full you get one extra call that returns
    `{ "leads": [], "next_since": null }`.
- **A rejected `since`:**
  - Anything that is not ISO with an offset gives 400 `validation_failed`.
  - A `next_since` Wasi returned is never rejected.
  - To recover, call without `since`, which starts from the oldest lead, and
    dedupe on `leadgen_id`.
- If Lead Ads is not available to the account, the answer is
  `403 {"error": "...", "code": "social_not_enabled"}`. That is a different
  error shape (Wasi will align it). It does not happen for a tenant connected
  through Zeedra.

### 2.7 Button and list taps (`message.received`)

`data.message.interactive` is an **object**, and `null` for an ordinary
message:

```json
{ "type": "button_reply", "id": "book_visit", "title": "Book a visit" }
{ "type": "list_reply", "id": "kw_5", "title": "5 kW", "description": "Most homes" }
{ "type": "nfm_reply", "flow_token": "...", "response": { } }
```

- `data.message.body` is the tapped title.
- For a template quick-reply button, `interactive` is `null` and `body` is the
  button text.

### 2.8 `account_update`

`data` is Meta's payload unchanged, plus `waba_id` and `enqueued_at`. No
`account_update` has been forwarded to a client yet, so this follows Meta's
documentation:

```json
{
  "event": "ACCOUNT_RESTRICTION",
  "restriction_info": [{ "restriction_type": "RESTRICTED_ADD_PHONE_NUMBER_ACTION", "expiration": 1767225600 }],
  "waba_id": "2605949703192074",
  "enqueued_at": "2026-12-21T10:00:00.000Z"
}
```

- Other `event` values include `ACCOUNT_VIOLATION` (`violation_info`),
  `DISABLED_UPDATE` (`ban_info`), `ACCOUNT_UPDATE`, `PARTNER_ADDED`,
  `VERIFIED_ACCOUNT` and `MM_LITE_TERMS_SIGNED`.
- Storing `data.event` and showing it, as Zeedra does, is right. Never act on it
  automatically.

## 3. Changes

| # | Request | State |
|---|---|---|
| 4 | Revoke | **Live.** `POST /api/partner/revoke` with `{ "partner": "zeedra", "secret": WASI_PARTNER_SECRET, "api_key": <tenant key> }`. It takes the tenant's key, not a client id (Zeedra always has the key). Answers `200 {"ok": true}`, also when already revoked, and `401` on a wrong secret. The key stops working, and Zeedra's webhook is removed from that account. Call it in Zeedra's disconnect before clearing the stored values. |
| 5 | Per-key rate limits | **Live** (see 2.2). |
| 6 | Media download | **Live.** `message.received` for a photo, video, voice note, sticker or document has `data.message.media = { kind, mime_type, filename, caption }`. `GET /api/v1/messages/{data.message_id}/media` with the tenant key returns the file itself. Errors: 404 `media_not_found`, 410 `media_expired` (WhatsApp keeps files about 30 days), 502 `media_download_failed` (try again). Download and store it when the webhook arrives. |
| 7 | Idempotency key | **Built; live after Wasi's next deploy.** Send `Idempotency-Key: <your id>` (1-255 printable characters, no spaces) on `POST /api/v1/messages`. The same key and body within 24 hours returns the first answer with `Idempotent-Replayed: true` and sends nothing. Same key, other body: 422 `idempotency_key_reused`. First request still running: 409 `idempotency_key_in_progress` (retry in a few seconds). 5xx answers are not stored, so a retry after a 5xx really retries. Keys are per API key. Use your outbound message's own id as the key. |
| 3 | Facebook Pages without leaving Zeedra | **Built; live after Wasi's next deploy.** `POST /api/v1/account/links` `{ "purpose": "facebook_pages" }` with the tenant key returns `{ url, purpose, expires_at }`. Open `url` in a popup: the tenant logs in to Facebook and picks Pages; the page then says they can close it, and leads arrive through `lead.received` and `GET /api/v1/leads`. The link works once, for 30 minutes; make a new one per click. Errors: 403 `social_not_enabled`, 409 `lead_ads_unavailable`. |
| 1 | Partner billing / pay without a Wasi login | **Pay link built; live after Wasi's next deploy.** Billing stays per tenant. On a `402` (`payment_required` or `subscription_suspended`), call `POST /api/v1/account/links` `{ "purpose": "pay" }` with the tenant key (it works while the account is 402) and open `url` in a popup: Razorpay checkout for the plan (₹2,500), no Wasi login. Within seconds of paying, the key stops answering 402. 409 `no_plan` if the account never chose a plan. Billing Zeedra as the partner instead remains an owners' decision. |
| 2 | Embedded Signup on Zeedra's domain | Wasi recommends against it; see below. |

**1. Billing.**
- The first payment already happens inside the connect popup, so a new tenant
  never logs in to Wasi separately.
- The open case is a later `402` (an unpaid month). Billing Zeedra as the
  partner, instead of each tenant, changes who pays Wasi. That is for the two
  owners to agree.
- Without that change, the one-time pay link above covers it: Zeedra opens it
  in a popup with no Wasi login.

**2. Embedded Signup on Zeedra's domain.**
- The Meta signup belongs to Wasi's Meta app (Wasi is the Tech Provider).
  Running it on Zeedra's page would put Wasi's Meta app settings and
  browser-side signup code into Zeedra.
- That code had several Meta-specific failures fixed in Wasi this autumn.
  Every future Meta change would then need fixing in two places.
- The tenant already stays in Zeedra's window: the Wasi page only runs inside
  Zeedra's popup.

**Popup note.** Wasi's pages cut the link back to the window that opened the
popup (a browser security setting Meta's signup needs). So your callback page
always takes its fallback: it opens Settings inside the popup window. To make
the original tab update, have it re-check `GET /api/v1/account` when it gets
focus, or poll it while the popup is open.

**Fix in Zeedra now.**
1. Disconnect: call `/api/partner/revoke` first.
2. Store `id` from every send, and match `message.status` on `wasi_message_id`.
3. Download `message.media` files.
4. Match template status on `wasi_template_id`, then `meta_template_id`, then name + language.
6. After Wasi's next deploy: send `Idempotency-Key` on every send, and offer "Pay now" and "Connect Facebook Pages" through `POST /api/v1/account/links`.
5. Replace `build-docs/wasi-handover.md` with Wasi's updated
   `build-docs/handover/zeedra-wasi-integration.md`.

## 4. Media downloads and redirects (Zeedra's question, 2026-12-21)

1. `GET /api/v1/messages/{message_id}/media` always answers with the file's
   bytes itself (`200`), or a JSON error (`404`, `410`, `502`). It never
   redirects: Wasi fetches the file from WhatsApp with the tenant's token and
   passes it on. No change to this is planned; if it ever changes, it will be
   announced with notice. Keep `redirect: "error"`.
2. Not applicable: there is no redirect.
3. Yes. Every `200` carries `Content-Length` (the whole file is read before it
   is sent) and `Content-Type` (the type WhatsApp reported for the file, else
   `application/octet-stream`), plus `Content-Disposition: attachment;
   filename="..."` and `Cache-Control: private, no-store`. WhatsApp's own
   limits: documents up to 100 MB, video 16 MB, images 5 MB, so check
   `Content-Length` against your 10 MB cap before reading the body.
