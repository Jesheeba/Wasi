# Public API documentation page

## Purpose
- The Hub API (`/api/v1/*`) was documented only in `crm-integration-guide.md` (internal, cites repo files and admin steps) and the admin panel's API Guide (staff only). Prospects and clients' developers had nothing public to read.
- Ship one public, no-login page: `https://wasi.sirahagents.com/developers`.

## Architecture
- Static page `marketing/developers.html` (same nav/footer/fonts as the other marketing pages), styles in `marketing/marketing.css` under `.docs-*`.
- Route `GET /developers` in `server/src/app.js` (same `sendFile` pattern as `/`). `marketing/` is already copied by the Dockerfile, so no Dockerfile change.
- Landing page footer links to it.
- Small inline script: copy buttons on code blocks and highlighting the current section in the table of contents. No dependencies.

## Content scope (public)
- Auth, base URL, errors, rate limits, versioning policy.
- Endpoints: messages (send, status), templates (list, get, create incl. media headers), conversations (list, messages), contacts (search, consent), account (status + messaging limit, rate limit), subscriptions (REST hooks), automation (marked "enabled per account on request").
- Webhooks: setup in Settings > Webhook, envelope, 4 event types, signature verification, retry schedule, at-least-once delivery.
- Common questions (2026-12-04, from a client review): image/poster, `client_id`, message id, webhooks, errors, official API. Media sends: `build-docs/features/hub-api-media-messages.md`. `/api` redirects here.
- Excluded on purpose: admin routes, client names, env var names, repo file paths, internal ids.

## Impact map
- `server/src/app.js`: one new GET route. Breaks nothing (no auth, no DB).
- `marketing/marketing.css`: new `.docs-*` rules only; no existing selector changed.
- `marketing/index.html`: one footer link.
- Drift risk: the API changes and the page does not. Mitigated by a test that checks every `router.<verb>` path in `routes/apiV1*.js` appears on the page.

## Edge cases
- Mobile: TOC collapses above the content at <=900px; code blocks scroll horizontally, never overflow the page.
- No JS: page fully readable; only copy buttons are missing.
- Clipboard API unavailable (http, old browser): button reports "Copy failed" instead of throwing.
- Secrets: examples use placeholders only (`wasi_YOUR_API_KEY`).

## Acceptance criteria
1. `GET /developers` returns 200 HTML without auth.
2. Every live `/api/v1` endpoint is documented on the page.
3. The page names no internal surfaces (`/api/admin`, env vars, repo paths).
4. Every webhook event type in `WEBHOOK_EVENT_TYPES` is documented.
5. Every send error code (`MessagingError` codes) is documented.
6. Landing page footer links to `/developers`.
