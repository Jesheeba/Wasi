# Connecting a Client's CRM to Wasi

> Public developer docs (for clients' developers, no login):
> https://wasi.sirahagents.com/developers (`marketing/developers.html`).
> This file stays the internal guide; keep both in step.

How to let a client's own CRM send WhatsApp messages through Wasi's Meta
connection, and receive replies/status updates back. This is the "Hub
capability" from `wasi-build-plan.md` Phase 5 — already built and running
(`server/src/routes/apiV1Messages.js`, `apiV1Templates.js`,
`server/src/routes/admin.js`'s `/api-keys` and `/clients/:id/hub-forward`).

Nothing below requires a new Meta app or a separate WhatsApp number — the
client's own WABA, already connected via Embedded Signup, is what sends.

---

## 1. Every new client gets an API key automatically

As of this change, `POST /api/clients` (the admin panel's "Create Client"
button) auto-generates a Hub API key at the same time it creates the client
and password. The response — and the admin panel's create-client success
screen — shows it once:

```json
{
  "id": "...", "name": "...", "email": "...",
  "loginUrl": "...", "temporaryPassword": "...",
  "apiKey": "wasi_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
}
```

**Copy it immediately** — like the password, it's shown once and never
retrievable again (only its hash is stored). If it's lost, issue a
replacement from the admin panel's **API Keys** page (`Settings > API Keys`
in the nav, or `GET/POST /api/admin/api-keys`) — the old one keeps working
until explicitly revoked, so losing the display isn't an outage.

The **API Keys** page (`admin/index.html`'s "API Keys" view) is also where
you go to look up a key for an *existing* client created before this change,
issue an extra key for a second integration, or revoke one.

## 2. Hand the client's CRM developer this

**Auth**: `Authorization: Bearer <api_key>` on every request.

**Send a message** — `POST /api/v1/messages`

```bash
curl -X POST https://<wasi-host>/api/v1/messages \
  -H "Authorization: Bearer wasi_..." \
  -H "Content-Type: application/json" \
  -d '{
    "client_id": "<the client'"'"'s UUID>",
    "to": "91XXXXXXXXXX",
    "type": "template",
    "template": "order_shipped",
    "params": { "1": "Priya", "2": "#4821" }
  }'
```

- `type: "template"` — required outside the 24-hour customer-service
  window. Requires an **approved** template (see below).
- `headerMediaUrl` (only for a template whose header is IMAGE/VIDEO/GIF/DOCUMENT)
  — a public `https://` URL to *your* file for this one send (e.g. an
  invoice PDF you generated for this order). Wasi fetches it, uploads it to
  Meta, and sends with the resulting media id — no need to upload anything
  through the Wasi UI first. The URL must be reachable by Wasi's server
  without auth, and must match the header type's limits: JPEG/PNG up to 5MB
  for IMAGE, MP4 up to 16MB for VIDEO, MP4 up to 3.5MB for GIF, PDF up to 100MB for DOCUMENT. Omit it
  to use the template's default approval-time sample instead.

```bash
curl -X POST https://<wasi-host>/api/v1/messages \
  -H "Authorization: Bearer wasi_..." \
  -H "Content-Type: application/json" \
  -d '{
    "client_id": "<the client'"'"'s UUID>",
    "to": "91XXXXXXXXXX",
    "type": "template",
    "template": "invoice_document",
    "params": { "1": "Priya" },
    "headerMediaUrl": "https://yourcrm.example.com/invoices/4821.pdf"
  }'
```
- `type: "text"` with `"body"` instead of `template`/`params` — only works
  within 24 hours of the customer's last inbound message (WhatsApp's
  session-message rule). Outside that window this call is rejected, not
  silently downgraded.
- `type: "image" | "video" | "document"` with an https `"mediaUrl"`
  (optional `"caption"`, and `"filename"` for documents) - same 24h rule
  as text. The file is fetched and uploaded to Meta once per number (a
  sha256 cache), so the same poster to many recipients is one upload. A bad
  file is `media_resolution_failed`. Outside 24h use an image-header
  template + `headerMediaUrl` (cached the same way).
- MCP server: `npx -y @sirahdigital/wasi-mcp-server` (npm, Sirah Digital's
  scope only). The same package is also downloadable from
  `https://wasi.sirahagents.com/downloads/wasi-mcp-server-<version>.tgz`
  (Dockerfile `mcp-pack` stage). `@wasi/mcp-server` is not ours.
- **Authentication (OTP / Copy code) templates**: pass the one-time code as
  the only param, under any key — `"params": { "code": "123456" }`. Wasi
  sends it as both the body parameter and the Copy code button's parameter,
  which Meta requires (you don't build the button component yourself).
  `params` must have exactly one entry, a non-empty string or a number
  (numbers are sent as text). Anything else — no params, several params,
  null/boolean/object/array/empty values, or a code over 15 characters
  (Meta's limit) — is rejected with `auth_code_invalid` (409) and a message
  saying what was wrong; nothing is sent to Meta.
- **Only approved templates send.** A template that is still pending Meta's
  review, or rejected, paused or disabled, is refused with
  `template_not_approved` (409); nothing is sent to Meta. Wasi re-checks the
  status with Meta once before refusing, in case its copy is stale. An
  approved template that you edited stays sendable while Meta re-reviews it
  (Meta keeps sending the old approved version).
- **GIF headers** (`header.type: "GIF"`) are a short MP4 that plays by itself.
  Meta allows them only on Marketing templates sent through its Marketing
  Messages API, so creating, editing or sending one on an account without that
  switch, or after Meta moved it to another category, is refused with
  `gif_not_available` (409); nothing is sent to Meta.
- `to` (and `phone` on `/api/v1/contacts/consent`) must be a phone number
  **with country code**, e.g. `919876543210`. Spaces, dashes, brackets, a
  leading `+` and invisible characters are removed; what's left must be
  10-15 digits, otherwise the request is refused with `invalid_phone` (400)
  and nothing is created. A value of `undefined` or empty usually means the
  automation is reading a field that doesn't exist.
- **Hidden phone numbers**: a customer can hide their number on WhatsApp.
  `message.received` then has `contact.wa_id: null` and `contact.user_id`
  (e.g. `IN.13491208655302741918`), WhatsApp's ID for that customer with your
  business. Pass it as `to` (or `phone` for consent) to reply. Authentication
  templates cannot be sent to it: `phone_number_hidden` (409).
- For a template send, `params` must match the template's `{{...}}`
  variables exactly: same names, none missing, none extra, none empty. A
  template with no variables takes no `params`. Otherwise the request is
  refused with `params_mismatch` (400) and the message names what's wrong,
  instead of Meta's `#132000`.
- `client_id` in the body is optional — the API key already identifies the
  client. If you send it, it must match the client the key belongs to, or
  the request is refused with `client_id_mismatch` (403); a key can't be
  pointed at another tenant even by mistake.
- **Marketing consent** (Marketing templates only; Utility and
  Authentication are not affected). Enforced centrally in
  `messagingService.sendChatMessage`, the same function the Wasi chat UI
  calls, so the CRM API isn't a side door around it:
  - contact opted out (e.g. replied STOP) → `contact_opted_out` (409),
    always. Don't retry; only the contact can opt back in.
  - contact opted in → sent.
  - opt-in not recorded → sent only if the business owner or an Admin has
    confirmed in Wasi **Settings > Marketing consent** that the business
    collects opt-in; otherwise `consent_required` (409).
  - To record opt-in from your own system, add
    `"optIn": { "method": "website_form", "note": "optional" }` to the send.
    It is recorded before the send, with your API key as the source.
    `method` is one of `website_form`, `in_store`,
    `existing_customer_agreement`, `other`. An opt-in for an opted-out
    contact is refused with `contact_opted_out` and nothing is sent.
  - Or record consent separately:
    `POST /api/v1/contacts/consent` with
    `{ "phone": "9198...", "status": "opted_in", "method": "website_form" }`
    (or `"status": "opted_out"`, no method needed). Creates the contact if
    it's new; returns `id`, `phone`, `opt_in_status`, `opt_in_at`,
    `opt_out_at`.
  - Passing `optIn` or `status: "opted_in"` means you confirm that this
    person agreed to receive WhatsApp marketing from the business and that
    the business can show evidence of it.
- Errors come back in one consistent shape across every `/api/v1/*`
  endpoint: `{ "error": { "code": "...", "message": "...", ... } }` — a
  stable, machine-readable `code` to branch on, a human-readable `message`,
  and endpoint-specific extra fields nested alongside them (e.g. `metaError`
  with Meta's real error body attached when the rejection happened at Meta,
  not swallowed; `details` for a list of validation failures). For example:
  ```json
  { "error": { "code": "send_failed", "message": "Meta rejected the send.", "metaError": { "code": 131047, "message": "..." } } }
  ```
- **Queued sends (202)**: if Wasi can't reach Meta (network problem, or a
  temporary Meta error) even after quick retries, the message is **not
  lost**. The send answers **202** with `"status": "pending"` and
  `"queued": true`, and Wasi keeps retrying in the background for about 70
  minutes. Check `GET /api/v1/messages/:id/status` (`next_retry_at`,
  `retry_count`); it becomes `sent` once Meta accepts it, or `failed` with
  the reason. The `message.status` webhook carries the same id as
  `wasi_message_id`. **Don't resend a queued message yourself**, or the customer may
  get it twice. Sends from one number are also paced (about 15 per second),
  so a large batch is queued instead of refused.
- **Safe retries**: send an `Idempotency-Key` header (up to 255 printable
  characters) on `POST /api/v1/messages`. A retry with the same key and body
  within 24 hours returns the first answer (`Idempotent-Replayed: true`) and
  does not send again; another body with the same key is 422
  `idempotency_key_reused`, a request still running is 409
  `idempotency_key_in_progress`. 5xx answers are not stored.
- **One-time links**: `POST /api/v1/account/links` with `{"purpose": "pay"}`
  or `{"purpose": "facebook_pages"}` returns a URL your user opens to pay the
  plan or connect Facebook Pages without a Wasi login. It works even when the
  account answers 402; a link works once, for 30 minutes.
- **Marketing consent from a partner app**: `PUT /api/v1/account/marketing-consent`
  with `{"confirmed": true, "confirmed_by": "<name or email>", "statement_version": "v1"}`
  does what Settings > Marketing consent does; `"confirmed": false` withdraws.
  Only a key issued by Connect with Wasi may call it (403
  `partner_key_required`). The wording and its version are in
  `marketing_consent.statement` of `GET /api/v1/account`; an old version is
  409 `statement_outdated`. Opted-out contacts stay blocked.
- **Rate limits**: every `/api/v1/*` response carries live
  `X-RateLimit-Limit` / `X-RateLimit-Remaining` / `X-RateLimit-Reset`
  headers so a well-behaved integration can self-throttle before hitting a
  429, rather than discovering the ceiling by trial and error. The limit is
  300 requests/minute per API key (also available as a
  static reference via `GET /api/v1/account/rate-limit`). A 429 response
  uses the same error shape as above: `{ "error": { "code": "rate_limited", "message": "Too many requests." } }`.

**Read conversations** — `GET /api/v1/conversations` (same auth). Newest
activity first. Query parameters:
- `limit` (1-100, default 20).
- `offset` (default 0) — skip that many; page with `offset=0`, `100`,
  `200`... until fewer than `limit` come back.
- `updated_after` (ISO time, e.g. `2026-11-25T09:00:00Z`; `since` is an
  alias) — only conversations with a message after that time. For a
  poller: pass the time of your previous poll.
- Any other parameter (e.g. `page`) is refused with `validation_failed`
  (400) rather than silently ignored.

`GET /api/v1/conversations/:id/messages?limit=` (1-200, default 50) returns
that conversation's most recent messages, oldest first.

**Manage templates** — `GET /api/v1/templates`, `POST /api/v1/templates`,
`PUT /api/v1/templates/{id}` (edit; name, category and language fixed; back to
`pending`, the old approved version keeps sending meanwhile; a media header
needs its file again), `DELETE /api/v1/templates/{id}` (on Meta, then in Wasi;
`meta_template_delete_failed` 502 keeps it) (same auth). A template must be Meta-approved before it can be used in a
`type: "template"` send; submitted templates go through the normal
approval turnaround (minutes to a day, per Meta).

Templates with an **image, video or document header** need the file at
submission time (Meta reviews the sample). Send it one of two ways:

- **Multipart upload**: `multipart/form-data` with the file in a `file`
  part and the template JSON (same fields as a plain submit) in a `data`
  part:
  ```bash
  curl -X POST https://wasi.sirahagents.com/api/v1/templates     -H "Authorization: Bearer <API key>"     -F 'data={"name":"event_reminder","category":"Marketing","language":"en_US","header":{"type":"IMAGE"},"body":"See you at the event on 12 December."}'     -F "file=@poster.jpg;type=image/jpeg"
  ```
- **Public URL**: plain JSON with `"headerMediaUrl": "https://..."` (a
  public https file; Wasi downloads it).

**Category changed by Meta.** Meta may approve a template in a different
category from the one you submitted (most often Utility approved as
Marketing). The create response then has `"category": "Marketing"`,
`"previous_category": "Utility"` and a `warnings` array explaining it.
Template objects from `GET /api/v1/templates` also carry
`previous_category`, `category_changed_at` and, when Meta has announced a
change that has not happened yet, `upcoming_category` /
`upcoming_category_at`. Marketing templates follow the consent rules
above (opted-in contacts, or any not-opted-out contact once the business
has confirmed it collects opt-in).

Limits: IMAGE JPEG/PNG up to 5MB, VIDEO MP4 up to 16MB, GIF MP4 up to 3.5MB, DOCUMENT PDF up to
100MB. Error codes: `header_media_required`, `invalid_header_media`,
`unexpected_header_media`, `invalid_upload`, `whatsapp_not_connected`
(409), `template_name_taken` (409, same name + language already exists),
`header_media_upload_failed` (502). The uploaded file also becomes the
template's default header for sends, so nothing more is needed once Meta
approves it. Carousel templates are not supported through the API yet.

**Daily sending limit** — `GET /api/v1/account` includes
`messaging_limit`: `tier`, `limit_per_24h`, `used_last_24h`,
`remaining`, `unlimited`, `checked_at`. Meta caps how many unique
people a number can message first (outside an open 24-hour customer window)
per rolling 24 hours, and rejects sends over it. `used_last_24h` is Wasi's
estimate from messages sent through Wasi. Check `remaining` before a bulk
run and send in batches that fit.

**Automation rules and flows (switch on/off)** — the rules on Wasi's
Automation page (keyword auto-replies and "start a flow" rules) and the flows
behind them can be listed and switched on or off from your own system. They
are still created and edited in Wasi; a rule added there shows up in the list
straight away.

```
GET   /api/v1/automation/rules
PATCH /api/v1/automation/rules/:id   {"status": "Enabled"}  or  {"status": "Disabled"}
GET   /api/v1/automation/flows
PATCH /api/v1/automation/flows/:id   {"status": "active" | "draft" | "archived"}
```

```bash
curl -X PATCH https://wasi.sirahagents.com/api/v1/automation/rules/RULE_ID \
  -H "Authorization: Bearer YOUR_API_KEY" -H "Content-Type: application/json" \
  -d '{"status": "Disabled"}'
```

Each rule comes back as `{ id, title, trigger, responds_with ("flow" | "text"),
reply_text, status, flow: {id, name, status} | null, will_run, created_at }`
(lists are wrapped in `data`). `will_run` is what actually happens: a rule
that starts a flow does nothing unless that flow is `active`, and enabling such
a rule returns a `warning` saying so. Activating a flow runs the same check as
Wasi's editor; a flow with problems is refused with 400 `flow_invalid` and the
list in `error.issues` (fix it in Wasi). An id from another account is 404
`not_found`. Turning a rule off stops new matches; a flow already running in a
chat finishes. Every switch is recorded in the account's audit log under the
API key's name. Any active key on the account can switch any of its rules, so
call this from your server, never from a public page or a plain link. The automation endpoints are switched on per account by Wasi; on an account
without them every call returns 403 `feature_not_enabled`.

### API versioning & deprecation policy

The Hub API is versioned in its path (`/api/v1/...`) and this policy governs
what can change under that version without breaking your integration, and
what requires a new one.

**Non-breaking (ships any time, no notice needed):**
- Adding a new optional request field.
- Adding a new field to a response.
- Adding a new endpoint.
- Loosening a validation rule (accepting something that used to be rejected).

**Breaking (requires the deprecation process below, never shipped silently):**
- Removing a response field, or changing its type or meaning.
- Removing an endpoint, or making an optional request field required.
- Tightening a validation rule (rejecting something that used to be
  accepted).

**The deprecation process, when a breaking change is unavoidable:** the old
behavior keeps working, but every response from the deprecated
endpoint/field carries:
- `X-Wasi-API-Deprecation: true`
- `X-Wasi-API-Deprecation-Sunset: <YYYY-MM-DD>` — the date it stops working
- `X-Wasi-API-Deprecation-Info` — what to migrate to, when present

Minimum notice: **90 days** between the first response carrying these
headers and the sunset date. Check for `X-Wasi-API-Deprecation` on your
responses periodically rather than finding out at the sunset date itself.

As of this writing, nothing in `/api/v1/*` is deprecated.

## 3. Inbound forwarding (replies, template/account status)

So the client's CRM finds out when a customer replies, or when one of its
templates gets paused/rejected by Meta, without polling Wasi.

In the admin panel, open the client's detail page (**Clients → [client
name]**) — once their WABA shows "connected," a **CRM Inbound Forwarding**
section appears in the WhatsApp Business Account card. Enter the CRM's
webhook URL and tick which events to forward, then Save. Equivalent API:

```bash
curl -X POST https://<wasi-host>/api/admin/clients/<client_id>/hub-forward \
  -H "Authorization: Bearer <admin JWT>" \
  -H "Content-Type: application/json" \
  -d '{
    "forward_to_url": "https://client-crm.example.com/webhooks/wasi",
    "events": ["message.received", "message_template_status_update", "account_update"]
  }'
```

Deliveries are signed `x-wasi-signature-256: sha256=<hmac>` (HMAC-SHA256 of
the raw JSON body, keyed by a per-WABA secret) so the receiving CRM can
verify origin. Delivery is queued and retried with backoff
(`webhookDeliveriesRepo`), not fire-and-forget.

**Event types available today**: `message.received` (a customer's reply),
`message.status` (per-message delivery lifecycle, `sent → delivered → read
→ failed`), `message_template_status_update` (Meta approved/paused/rejected
a template), `account_update` (WABA restriction/ban/quality changes). All
four are live and wired into `enqueueForwards`
(`server/src/routes/metaWebhook.js`) — this paragraph previously said
`message.status` wasn't forwarded yet; that was corrected once it shipped
(migration `032_widen_forward_events.js`).

**Login code not delivered** (`message.undelivered`): sent once when a one-time
code (Authentication template) has no delivery confirmation after about 11
minutes. WhatsApp drops a code after 10 minutes without a `failed` status, so
`message.status` stays at `sent`. Data: `message_id`, `wasi_message_id`, `to`,
`template`, `sent_at`, `reason` (`delivery_not_confirmed`). A later `delivered`
status corrects it. Switch the event on in Settings > Webhook.

**Completed WhatsApp Forms** arrive as a normal `message.received`. Its
`body` is readable text ("Form submitted: <form>" followed by one
"Label: answer" line per field). Its `interactive` field is
`{ "type": "nfm_reply", "flow_token": "wasi_flow:<form id>", "response": { ...raw answers } }`.
Dropdown answers in `response` are option ids (`opt_1`, `opt_2`, ...);
`body` already shows the option text.

**Customer files** (photo, video, voice note, sticker, document): the
`message.received` message has `media: { kind, mime_type, filename,
caption }`. Download the file with `GET /api/v1/messages/{message_id}/media`
(WhatsApp's `message_id` or Wasi's id; the response is the file). Wasi
fetches it from WhatsApp each time and keeps no copy; WhatsApp keeps it
about 30 days (`media_expired`, 410, after that).

**Messages WhatsApp doesn't share** arrive with `message_type: "unsupported"`
and `body: "[unsupported]"`. If WhatsApp sends the real content afterwards,
you get another `message.received` with the **same** `message_id`: replace the
placeholder instead of ignoring it as a duplicate.

## 4. What's still manual per client

- **Inbound forwarding URL** — inherently client-specific, can't be
  automated at client-creation time; also requires their WABA to already
  be connected (no WABA = nothing to forward from yet). Set it once you
  have the CRM's real webhook URL, via the client detail page above.
- **Template creation** — a CRM can submit templates via
  `POST /api/v1/templates`, but Meta's approval is not instant; don't
  build a client integration that assumes same-request approval.

## Scope note

This auto-generates a key for clients **created by an admin** via
`POST /api/clients` (the normal Sirah-team onboarding flow). Self-signup
(`POST /api/auth/register`, the public marketing signup page) does **not**
get one automatically — there's no admin in that loop to hand the key off.
A self-signed-up client isn't stuck without one, though: **Settings →
Developer** in the root CRM app is a full client-authenticated `/api/api-keys`
surface — list, create (`POST /`, shows the raw key once), revoke, and
delete, all scoped to the caller's own account (`server/src/routes/apiKeys.js`).

## 5. No-code connector: Zapier (private/beta)

For a client who wants message automation without writing integration code
at all, `zapier-app/` is a private/beta Zapier Platform CLI app built on
top of everything above — same `POST /api/v1/messages` for its "Send
WhatsApp Message" action, same Bearer API key auth (a client pastes their
own key from Settings → Developer into Zapier's connection dialog, no
different in kind from handing it to a CRM developer above). Its "New
WhatsApp Message Received" trigger is an instant REST Hook, riding the
exact same `webhook_deliveries`/`forwardRunner.js` queue described in
§3 above, via a new per-Zap subscription (`POST`/`DELETE
/api/v1/subscriptions`) rather than the single `forward_to_url` this
section covers. See `zapier-app/README.md` for setup and scope — not
submitted to Zapier's certified app directory yet.
