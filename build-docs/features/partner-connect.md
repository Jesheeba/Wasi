# Connect with Wasi (partner apps, first partner: Zeedra)

## Purpose
A Zeedra tenant clicks "Connect WhatsApp" in Zeedra and comes back connected,
with no API key to copy and no webhook to set up. Wasi stays the only holder
of Meta tokens and App Secrets; Zeedra holds only a Wasi API key per tenant.
Replaces the separate "WhatsApp gateway" proposed in the Zeedra session:
Wasi already does Embedded Signup, token exchange, subscribed_apps, register,
template sync, signed and retried forwarding, and Lead Ads.

## Why not full OAuth (CLAUDE.md Known Gaps "Connected Apps")
Wasi's Hub API already authenticates with a per-client API key that can be
revoked. The code exchange hands Zeedra one of those keys, so no access or
refresh tokens, no token refresh and no second auth path in `requireApiKey`.
The parts of OAuth kept: registered redirect URIs, `state`, a single-use
10-minute code, a server-side exchange with the partner secret, a consent
screen, and revoke from Wasi.

## Architecture
Tables (next free migration numbers; platform-internal, privileged pool only,
no `wasi_app` grant unless a tenant route reads them):
- `partner_apps`: `id` text PK ('zeedra'), `name`, `secret_hash` (sha256 of a
  32-byte random secret, shown once when created by a script), `redirect_uris`
  text[] (exact match), `webhook_hosts` text[] (allowed hosts for
  `webhook_url`), `created_at`.
- `partner_auth_codes`: `code_hash`, `partner_app_id`, `client_id`,
  `redirect_uri`, `expires_at` (10 min), `used_at`, `api_key_id`.
- `partner_connections`: `partner_app_id`, `client_id` (unique together),
  `api_key_id`, `connected_at`, `revoked_at`.

Flow:
1. Zeedra server redirects the tenant's browser to
   `https://wasi.sirahagents.com/partner/connect?partner=zeedra&redirect_uri=...&state=...`.
2. Wasi checks `partner` and that `redirect_uri` exactly matches a registered
   one. On mismatch it shows an error page and never redirects (open redirect).
3. One page (`marketing/partner-connect.html`, reusing `signup.js` pieces and
   `embeddedSignup.js`) walks the tenant through, skipping steps already done:
   a. Sign up or log in to Wasi (existing auth).
   b. Pay the Zeedra plan (`partner-plan.md`) unless a paid plan is active.
   c. Connect WhatsApp (existing Embedded Signup + `/api/onboarding/whatsapp/connect`).
   d. Optional: connect Facebook Pages for leads (existing Lead Ads connect;
      its callback returns to this page).
   e. Consent: "Zeedra will be able to send WhatsApp messages, create
      templates, read your leads and receive your messages." Allow / Deny.
4. Allow -> `POST /api/partner/authorize` (client auth, Owner/Admin) stores a
   code and returns `redirect_uri?code=...&state=...`. Deny -> `?error=access_denied&state=...`.
5. Zeedra server calls `POST /api/partner/token`
   `{partner, secret, code, redirect_uri, webhook_url}`. Wasi checks the
   secret (constant-time), the code (unused, unexpired, same partner and
   redirect_uri), and that `webhook_url` is https on an allowed host. Then in
   one transaction: mark the code used, create an API key (app_name "Zeedra"),
   set the client webhook to `webhook_url` with events `message.received`,
   `message.status`, `message_template_status_update`, `account_update`,
   `lead.received`, revoke any earlier Zeedra key for this client, upsert
   `partner_connections`. Response (shown once):
   `{clientId, apiKey, webhookSecret, phoneNumber, displayName, qualityRating}`.
6. Afterwards Zeedra uses the existing Hub API: `POST /api/v1/messages`,
   `GET/POST /api/v1/templates`, `GET /api/v1/leads`, and verifies
   `x-wasi-signature-256` on its webhook.

Disconnect: Wasi Settings > Developer lists connected apps; Disconnect revokes
the key and clears the webhook. Zeedra then gets 401 and shows "reconnect".
Quality drops and number changes already reach Zeedra as `account_update`.

## As built (2026-12-21)
- Connect page = the signup wizard in partner mode: `/marketing/signup.html?partner=&redirect_uri=&state=`
  (no new page, no Dockerfile change). Adds a "Log in instead" form for existing
  clients, shows only the partner plan (no coupon box), and replaces "Done" with
  the consent step. A client already paid and connected goes straight to consent.
- Routes (`routes/partner.js`): public `GET /api/partner/app`, `POST /api/partner/token`
  (30 per 15 min per IP); signed-in `GET /api/partner/consent`, `POST /api/partner/authorize`
  (Owner/Admin), `GET /api/partner/connections`, `DELETE /api/partner/connections/:partner`
  (Owner/Admin). Not behind `requireActiveSubscription`: authorize checks payment
  itself, and disconnect must work for a suspended account.
- Migration 143: `partner_auth_codes`, `partner_connections` (`partner_apps` came in 142).
- The webhook secret is new on every connect; reconnecting revokes the old key.
- Checkout for a partner plan needs `partner` + a registered `partnerRedirectUri`.
- Lead Ads is on for a client with an active partner connection, whatever its plan.
- Facebook Pages are not a wizard step: API-only clients connect them from the
  API-only page, others from the Lead Ads page.
- AC4 is covered by config (the client webhook gets the partner URL, a fresh
  secret and all 5 events); signed delivery itself is the existing forwarder
  (`webhookForwarding.test.js`). Real delivery to Zeedra is manual test #70.
- Partner contract (for the Zeedra session): redirect the tenant as in step 1;
  on return, read `code`/`state` (or `error=access_denied`), check `state`, then
  `POST https://wasi.sirahagents.com/api/partner/token` with JSON
  `{partner, secret, code, redirect_uri, webhook_url}` from the server only.
  Errors: 401 `invalid_client`, 400 `invalid_grant` / `invalid_request`.
- 2026-12-22 fix (Kl Solar Tech): after WhatsApp connected, the page showed
  "Connected" and a Next button; the tenant closed it before Allow, so Zeedra
  never got a key. In partner mode the page now goes straight to Allow. The
  CRM's partner page says "<Partner> is not linked to this account yet. Go back
  to <Partner>, click Connect WhatsApp and then Allow" when there is no
  connection. An account that is already paid and connected that opens the
  partner link again goes straight to Allow (after logging in).

## Impact map
- New: `routes/partner.js`, partner page, `scripts/create-partner-app.js`,
  3 migrations' worth of tables, rate limits on `/api/partner/token`
  (`authLimiter`-style) and `/authorize`.
- Reused, not changed: `apiKeysRepo` create/revoke, `clientWebhooksRepo.upsert`,
  `embeddedSignup.js`, onboarding connect, Lead Ads connect, billing checkout.
- `client_webhooks` is one per client: connecting Zeedra replaces an existing
  webhook URL. The consent step shows the current URL and requires a tick to
  replace it.
- `marketing/` page must be added to the Dockerfile COPY if it is a new root
  file (CLAUDE.md: `/design-system.css` 500 incident). Lead Ads callback
  return URL must accept the partner page.
- Risk: the key travels once, server to server, over https; it is never put
  in a URL or the browser.

## Edge cases and failures
- Code reused: 400, and the key issued with it is revoked (OAuth replay rule).
- Code expired or for another partner/redirect: 400 `invalid_grant`.
- Tenant closes the tab mid-flow: next visit resumes at the first unfinished
  step; nothing is sent to Zeedra until Allow.
- WhatsApp connect lands on `needs_manual_resolution`: page says Wasi support
  will finish it; Allow stays disabled until the WABA is connected.
- Same tenant connects twice: old key revoked, one connection row.
- Wrong partner secret: 401, logged; no detail on which part failed.
- Wasi account suspended later: Hub API 402, Zeedra shows renew link.
- Google sign-in on the connect page (fixed 2026-12-22): an existing account
  signs in and continues the connect flow; it is never sent to `/app`.

## Acceptance criteria
1. Unregistered `redirect_uri` never redirects.
2. Full flow on a test account returns to Zeedra with a code; the exchange
   returns a working API key and webhook secret exactly once.
3. A second exchange of the same code fails and revokes that key.
4. After exchange, a `message.received` and a `lead.received` reach the
   Zeedra webhook URL, signed.
5. Disconnect in Wasi makes the key return 401 and stops forwarding.
6. No Meta token, App Secret or partner secret appears in any response or log.
