# Meta social foundation (second Meta app)

## Purpose
Lead Ads and Instagram run on the "Sirah CRM Leads" Meta app (App ID
1671800907458020), which holds the approved permissions. WhatsApp stays on
Wasi's own app. Wasi needs a second, isolated set of credentials, its own
webhook endpoint and Meta's required callbacks, without touching the WhatsApp path.

## Architecture
- `server/src/utils/socialMeta.js`: `config()` reads `SOCIAL_META_APP_ID`,
  `SOCIAL_META_APP_SECRET`, `SOCIAL_META_VERIFY_TOKEN`, `SOCIAL_IG_CONFIG_ID`,
  `SOCIAL_GRAPH_VERSION` (v21.0, Pages/leads), `SOCIAL_IG_GRAPH_VERSION`
  (v27.0, Instagram). Fails closed (503) when unset. `verifySignature()` and
  `graph()` (`metaClient.graphFetch`, now exported, same error shape). Never
  reads `META_APP_*`.
- Webhook: new mount `/webhooks/meta-social` (GET handshake with
  `SOCIAL_META_VERIFY_TOKEN`; POST verifies `x-hub-signature-256` with
  `SOCIAL_META_APP_SECRET`, timingSafeEqual, 401 on mismatch). Dispatch by
  `object`: `page` (changes field `leadgen`) → lead ads; `instagram`
  (`messaging[]`, changes `comments|mentions|messages`) → IG ingest. Handlers
  register in `socialWebhook.HANDLERS[object]`. Not logged to
  `meta_webhook_log`: admin health reads it as "last WhatsApp webhook".
- Callbacks on the same app: `/webhooks/meta-social/data-deletion`
  (`metaDataDeletion.js` turned into `createDataDeletionRouter(getSecret)`;
  status URL built from `req.baseUrl`, so the WhatsApp one is unchanged) and
  `/webhooks/meta-social/deauthorize` (verified, audit-logged; lead-ads and
  Instagram features add the actual revocation).
- Tokens: `encryption.encrypt/decrypt` (AES-256-GCM), `*_encrypted` columns,
  never sent to the browser. This is better than Sirah, which stored tokens as plaintext.
- OAuth state: HMAC-signed with TTL, same as `routes/ads.js`.

## Impact map
- `app.js` (server): new mounts only. `/webhooks/meta` and its
  `verifySignature` are **unchanged**, so the existing ~20 WhatsApp webhook test files keep passing unmodified.
- `server/.env.example`, `server/.env.production` on VPS (owner sets values).
- `routes/metaDataDeletion.js`: now a factory; the WhatsApp export and its
  URL/behaviour are unchanged (regression test). `metaClient.js`: `graphFetch`
  exported (additive).
- Rate limiter: reuse `webhookLimiter`.

## Edge cases
- Wrong/missing signature → 401, nothing stored. Bad JSON → 400.
- Env unset → webhook GET 403, POST 503; settings UI shows "not configured".
- Same payload delivered twice → idempotent downstream (unique keys).
- Unknown `object` / field → logged as unhandled, 200.
- Handler error → 500 so Meta retries (Wasi convention).

## Acceptance criteria
1. Signed `page` and `instagram` fixtures reach their handlers; WhatsApp-signed
   payloads to the social URL get 401, and the reverse also gets 401.
2. All existing WhatsApp webhook tests pass unchanged.
3. Data-deletion returns `{url, confirmation_code}` under its own mount; the
   status URL resolves; a WhatsApp-signed request is refused.
4. Deauthorize: valid request audit-logged, invalid 401.
("No token in responses" moved to lead-ads / Instagram, where tokens exist.)
