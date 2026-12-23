# Zeedra on Wasi: setup and integration handover

For: whoever builds the Zeedra side (the Zeedra Claude session or a developer),
plus the steps only the owner can do. Written 2026-12-21. Wasi side is live at
`https://wasi.sirahagents.com` (commit 3f86940). Updated the same day with the
Wasi fixes from Zeedra's review (rate limit per key, `wasi_message_id`,
partner revoke, customer files); those need the next Wasi deploy.

## 1. What Zeedra gets and what it must not build

Wasi is already the WhatsApp gateway: Meta Embedded Signup, Meta tokens,
number registration, template submission and sync, signed and retried
webhooks, and Facebook Lead Ads. **Do not build `services/wasi` or any
gateway.** Zeedra never holds a Meta token or App Secret.

Each Zeedra tenant gets its own Wasi account, its own WhatsApp number, its
own Wasi API key and its own webhook secret. The tenant pays Wasi ₹2,500 a
month (the "Zeedra" plan, no Wasi message limit; Meta bills its own charges
to the tenant's WhatsApp account). A tenant on that plan cannot make its own
API keys and cannot use the Wasi inbox: Zeedra is their screen.

## 2. Who does what

| Step | Who |
|---|---|
| Give Wasi Zeedra's production callback URL and webhook host | Owner |
| Register Zeedra on Wasi (`scripts/create-partner-app.js`), receive the partner secret | Wasi session / owner |
| Put the secret in Zeedra's server environment as `WASI_PARTNER_SECRET` | Owner |
| Build the Zeedra side (sections 4-8) | Zeedra session |
| End-to-end test with one tenant (section 10) | Owner |

## 3. Environment variables in Zeedra

Replace the current `WASI_API_KEY` and `WASI_SIGNING_SECRET` (they belong to
the old gateway idea and are not used by Wasi):

```
WASI_URL=https://wasi.sirahagents.com
WASI_PARTNER_SECRET=wps_...        # given once by Wasi; server only, never logged
WASI_ENCRYPTION_KEY=...            # Zeedra's own key for encrypting each tenant's
                                   # Wasi API key and webhook secret at rest
```

`WASI_ENCRYPTION_KEY` is Zeedra's, not something Wasi issues: generate it once
(e.g. 32 random bytes, base64), keep it in the server env only. Without it
the per-tenant key and secret cannot be stored safely.

Per-tenant values live in the database, not in env (section 5).

## 4. Connect button ("Connect WhatsApp")

1. Create a random `state` (32+ bytes), store it in the tenant's server-side
   session together with the tenant id.
2. Redirect the browser to:

```
https://wasi.sirahagents.com/marketing/signup.html
  ?partner=zeedra
  &redirect_uri=<the exact registered callback URL>
  &state=<state>
```

`redirect_uri` must match the registered URL character for character (no
extra query string). Any mismatch shows an error page on Wasi and nothing
comes back.

What the tenant does on Wasi: sign up or log in, pay ₹2,500 (Razorpay),
connect their WhatsApp number through Meta's popup, then click **Allow**
("Zeedra will be able to send WhatsApp messages, create, change and delete
templates, read leads, receive messages and delivery updates"). A tenant who
is already paid and connected goes straight to Allow.

**7-day free trial (since 2026-12-22).** On the plan step a new tenant can
pick "Start 7-day free trial" instead of paying. The trial is once per Wasi
account and once per WhatsApp number (a number that already had a trial
gets no second one). During the trial everything works. `GET /api/v1/account`
returns `trial_ends_at` (null when not on trial): show "Free trial until
<date>" and a "Pay now" button (`POST /api/v1/account/links {"purpose":"pay"}`).
Paying early loses no days: the paid month starts when the trial ends. When
the trial ends (checked hourly) Wasi answers `402 payment_required`, the same
as an unpaid account.

**Monthly renewal (since 2026-12-22).** `GET /api/v1/account` returns
`paid_until`, the end of the paid month. Show "Plan ends on <date>" with the
same "Pay now" link from 3 days before it. Three days after `paid_until`,
unless the next month is paid, Wasi answers `402 subscription_suspended`;
paying through the pay link lifts it at once. Paying early loses no days (the
new month starts when the current one ends).

## 5. Callback route (server side)

Wasi sends the browser back to `redirect_uri` with either
`?code=...&state=...` or `?error=access_denied&state=...`.

1. Check `state` equals the stored one (constant-time), then discard it.
2. `error=access_denied`: show "WhatsApp not connected" with a retry button.
3. Otherwise, **from the server only**, exchange the code (it works once,
   for 10 minutes):

```
POST https://wasi.sirahagents.com/api/partner/token
Content-Type: application/json

{
  "partner": "zeedra",
  "secret": "<WASI_PARTNER_SECRET>",
  "code": "<code>",
  "redirect_uri": "<the same registered callback URL>",
  "webhook_url": "https://<registered webhook host>/api/webhooks/wasi/<zeedraTenantId>"
}
```

`webhook_url` must be `https` on the registered host. Putting the Zeedra
tenant id in the path tells the webhook route which tenant (and which
secret) a delivery belongs to.

Response `200` (shown once; store it now, encrypted at rest):

```json
{
  "clientId": "uuid of the Wasi account",
  "apiKey": "wasi_...",
  "webhookSecret": "hex",
  "phoneNumber": "+91 ...",
  "displayName": "Business name on WhatsApp",
  "qualityRating": "GREEN"
}
```

Errors: `401 {"error":"invalid_client"}` (wrong partner secret),
`400 {"error":"invalid_grant"}` (code used, expired, or for another
redirect), `400 {"error":"invalid_request"}` (missing field, or webhook not
https on the registered host). Never retry with the same code; send the
tenant through Connect again. A code used twice also cancels the key it
gave out.

Suggested tenant fields (Prisma): `wasiClientId`, `wasiApiKey` (encrypted),
`wasiWebhookSecret` (encrypted), `wasiPhoneNumber`, `wasiDisplayName`,
`wasiQualityRating`, `wasiConnectedAt`, `wasiStatus`
(`connected | reconnect_needed | payment_needed`).

Connecting again (same tenant) gives a new key and a new webhook secret and
cancels the old key: overwrite both.

## 6. Calling Wasi

Every call: `Authorization: Bearer <tenant wasiApiKey>`, JSON body. No other
signing. Full field lists: https://wasi.sirahagents.com/developers

| Purpose | Call |
|---|---|
| Account, number, quality, limit | `GET /api/v1/account` |
| List / read templates | `GET /api/v1/templates`, `GET /api/v1/templates/{id}` |
| Create template | `POST /api/v1/templates` (JSON, or multipart `data` + `file` for an image/video/document header) |
| Edit template | `PUT /api/v1/templates/{id}` (goes back to Meta review; old text keeps sending meanwhile) |
| Delete template | `DELETE /api/v1/templates/{id}` → 204 |
| Send | `POST /api/v1/messages` (send `Idempotency-Key: <Zeedra's message id>` so a retry never sends twice) |
| One-time link for the tenant (pay, connect Facebook Pages) | `POST /api/v1/account/links` `{ "purpose": "pay" \| "facebook_pages" }` → `{ url, purpose, expires_at }`; open `url` in a popup; works once, 30 minutes |
| Marketing consent state and exact wording | `GET /api/v1/account` → `marketing_consent: { confirmed, confirmed_at, statement: { version, text } }` |
| Confirm or withdraw marketing consent | `PUT /api/v1/account/marketing-consent` `{ "confirmed": true, "confirmed_by": "<name or email>", "statement_version": "<version shown>" }`. Show `statement.text` unchanged with an unticked box, to the tenant's owner or admin only; never confirm for them. 409 `statement_outdated`: show the new text and ask again |
| A message's status | `GET /api/v1/messages/{id}/status` (`id` = Wasi's `id` from the send) |
| A customer's photo / video / voice note / document | `GET /api/v1/messages/{message_id}/media` (returns the file, not JSON) |
| Leads | `GET /api/v1/leads?since=<next_since>` (first call without `since`; `next_since: null` = caught up) |

Create a template:

```json
{
  "name": "order_shipped",
  "category": "Utility",
  "language": "en_US",
  "body": "Hi {{customer_name}}, your order {{order_id}} has shipped.",
  "bodyParamExamples": { "customer_name": "Priya", "order_id": "4821" }
}
```

Variables are named (`{{customer_name}}`), never `{{1}}`. Only templates Meta
has approved can be sent; status arrives by webhook
(`message_template_status_update`) or `GET /api/v1/templates`.

Send a template (works any time, needs Meta approval):

```json
{ "to": "919876543210", "type": "template", "template": "order_shipped",
  "params": { "customer_name": "Priya", "order_id": "4821" } }
```

Send free text (only within 24 hours of the customer's last message):

```json
{ "to": "919876543210", "type": "text", "body": "Thanks, we will call you at 4 pm." }
```

Phone numbers: digits with country code, e.g. `919876543210`.

A send answers `201` with `id` (Wasi's) and `meta_message_id` (WhatsApp's
`wamid...`), or `202` with `"queued": true` and no `meta_message_id` yet when
Wasi could not reach Meta; Wasi retries it for about 70 minutes, so do not
resend. Store `id` on every send: `message.status` webhooks carry it as
`wasi_message_id`, which also matches a queued send.

Rate limit: 300 requests a minute per tenant API key (one tenant's burst
does not slow the others), plus a ceiling of 3,000 a minute from one server
address across all keys. Spread bulk work over time.

Error shape on `/api/v1/*`: `{ "error": { "code": "...", "message": "..." } }`.
Handle at least:

| Status | Meaning | Zeedra should |
|---|---|---|
| 401 | Key cancelled (tenant disconnected in Wasi, or reconnected) | set `reconnect_needed`, show "Reconnect WhatsApp" |
| 402 | Wasi plan unpaid or suspended | set `payment_needed`; "Pay now" calls `POST /api/v1/account/links` `{ "purpose": "pay" }` (allowed while 402) and opens `url` in a popup; no Wasi login |
| 409 / 400 | Request problem (template not approved, window closed, params mismatch...) | show `error.message` to the user |
| 429 | Rate limited | retry after `X-RateLimit-Reset` |
| 502 | Meta refused | show `error.message`; do not retry blindly |

## 7. Webhook route `/api/webhooks/wasi/[tenantId]`

1. Read the **raw** body (before JSON parsing).
2. Load the tenant by `tenantId`; unknown tenant → 404.
3. Check `x-wasi-signature-256` equals
   `"sha256=" + HMAC-SHA256(tenant.wasiWebhookSecret, rawBody)` as hex, with
   a constant-time compare. Mismatch → 401. (No timestamp is involved.)
4. **Save the event first, then answer 200.** Wasi does not retry an event
   it got a 200 for, so an event lost after the 200 (a crash, a deploy, a
   serverless function frozen after the response) is lost for good. Either
   process it before answering, or write it to Zeedra's database (an inbox
   table) and process from there. Answer within 10 seconds; anything else
   than 2xx is retried with backoff (1 min, 5 min, 30 min, 2 h, 6 h).
5. Make processing idempotent: a retry can repeat an event (dedupe on
   `data.message_id` + `event`, `data.wasi_message_id` + `data.status`,
   lead `id`).

Body: `{ "event": "...", "data": { ... } }`. Events:

| Event | Use |
|---|---|
| `message.received` | incoming customer message (`data.contact.wa_id`, `data.message.body`). A photo, video, voice note, sticker or document also has `data.message.media` = `{kind, mime_type, filename, caption}`: download it with `GET /api/v1/messages/{data.message_id}/media` and store it in Zeedra, since WhatsApp keeps it only about 30 days |
| `message.status` | sent / delivered / read / failed for a message you sent (`data.message_id` = WhatsApp's id, `data.wasi_message_id` = the `id` from the send, `data.error`) |
| `message_template_status_update` | template APPROVED / REJECTED (`data.reason`); `data.wasi_template_id` = Wasi's template `id`, or `null` (then match `data.message_template_id` to `meta_template_id`) |
| `account_update` | account-level news from Meta about the tenant's WhatsApp account (e.g. restrictions, limit changes): show it, do not act on it automatically |
| `lead.received` | a new Facebook lead form submission |

## 8. Facebook leads

Leads come from the tenant's own Facebook Pages, connected in Wasi (Wasi
holds Meta's Lead Ads permission). In Zeedra, a "Connect Facebook Pages"
button calls `POST /api/v1/account/links` `{ "purpose": "facebook_pages" }` and
opens the returned `url` in a popup: the tenant logs in to Facebook and picks
Pages, with no Wasi login. (Since 2026-12-22 a tenant who logs in to
`https://wasi.sirahagents.com/app` only sees "Your account is managed in
Zeedra" with a link back to Zeedra: pay, Facebook Pages and Disconnect are
done from Zeedra.)
New leads then arrive as `lead.received` webhooks; use
`GET /api/v1/leads` to backfill or catch up.

## 9. Disconnect

The tenant can disconnect Zeedra from Wasi (the same page, "Connected apps").
Zeedra's key then answers 401 and webhooks stop: show "Reconnect WhatsApp".

To disconnect from Zeedra's side (tenant leaves Zeedra, tenant deleted),
call Wasi from Zeedra's server, then delete the stored key and secret:

```
POST https://wasi.sirahagents.com/api/partner/revoke
Content-Type: application/json

{ "partner": "zeedra", "secret": "<WASI_PARTNER_SECRET>", "api_key": "<tenant wasiApiKey>" }
```

Answer `200 {"ok": true}` (also when the key was already cancelled), `401`
for a wrong partner secret. The key stops working at once and Wasi removes
Zeedra's webhook from the tenant's account. The tenant's Wasi account and
plan are not cancelled by this; tell them how to stop the ₹2,500 plan.

## 10. Go-live checklist (owner)

1. Send the Wasi session: Zeedra's production callback URL (e.g.
   `https://app.zeedra.in/api/wasi/callback`) and webhook host (e.g.
   `app.zeedra.in`).
2. Wasi runs on the server:
   `node scripts/create-partner-app.js --id=zeedra --name=Zeedra --redirect=<callback URL> --webhook-host=<host>`
   and gives you the secret once. Put it in Zeedra's server env as
   `WASI_PARTNER_SECRET`; never paste it into chat, tickets or logs. Running
   the script again issues a new secret (the old one stops working).
3. Deploy Zeedra with sections 4-9.
4. Test with one tenant: Connect → sign up → pay ₹2,500 → connect a test
   WhatsApp number → Allow → back in Zeedra showing the number. Create a
   template in Zeedra and see it in WhatsApp Manager; after approval send one
   test message (to 9092766740 only). Disconnect in Wasi → Zeedra shows
   "Reconnect". Connect again, then disconnect from Zeedra (the revoke call)
   → the key answers 401.
5. Wasi-side checks are manual tests #69 and #70 in
   `build-docs/MANUAL_TESTS.md` of the Wasi repo.

## Reference

- Contract details and edge cases: Wasi repo `build-docs/features/partner-connect.md` ("As built").
- Plan rules: Wasi repo `build-docs/features/partner-plan.md`.
- Public API reference: https://wasi.sirahagents.com/developers
