# Notes: whatsapp-cloud-api-access-token (topic 166)

## (a) Wasi claims and where each was verified
- Hub API users never hold a Meta token; they use a Wasi API key: marketing/developers.html line 146 ("You never handle a Meta access token: you authenticate to Wasi with a Wasi API key").
- Wasi's server exchanges the Embedded Signup code with its app secret: server/src/routes/onboarding.js line 147 (`metaClient.exchangeCodeForToken(code)`); server/src/utils/metaClient.js lines 90-103 (`oauth/access_token` with `client_id` = META_APP_ID, `client_secret` = META_APP_SECRET, `code`). Note: onboarding.js line 148 then runs `exchangeForLongLivedToken` (fb_exchange_token); the post deliberately does not describe that second step (see section c).
- Token stored encrypted, AES-256-GCM: onboarding.js line 187 and services/wabaConnectionService.js line 151 (`access_token_encrypted: encrypt(accessToken)`); server/src/utils/encryption.js line 14 (`aes-256-gcm`). The post does not say where the key lives or claim KMS (encryption.js header says it is an env-held key, not KMS).
- API keys managed under Settings > Developer / API: product-notes.md line 94 (Settings sections) and line 350; routes/apiKeys.js lines 52, 72, 91 (create/revoke/delete). Wording avoids "revoke any time" because apiKeys.js refuses revoking the last active key (line ~61-67).
- "Connect a number in a few minutes": facts.md line 366.
- Wasi is a tech provider on Meta's platform: style-guide.md (Accuracy) and facts.md line 366.

## (b) Platform facts NOT in facts.md (official URL + sentence it supports)
- Three token types, who each is for, how each is generated, user tokens "expire quickly ... every few hours", API setup panel generates a new token on each visit, system tokens "long-lived", "Under Token expiration, select 60 days" for tests, Admin vs Employee system user asset access, permissions list (business_management, whatsapp_business_management, whatsapp_business_messaging), "If you are a Tech Provider, use a Business Integration System User access token", business tokens "scoped to individual onboarded customers" and used "without ... requiring future re-authentication", "Do not parse, decode, or make assumptions about the format", variable-length storage, record portfolio/app/system-user IDs and admin contact, revoke "revokes every token for the system user across all apps": https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens (read as .md 2026-12-21). Supports the table, "Why is the API setup token not enough?", "Create the system user and token", "How much access should a token have?".
- Code exchange request (GET oauth/access_token with client_id, client_secret, code; response access_token + token_type bearer) and "Perform all of the requests ... using server-to-server requests": https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider (Meta's example uses v21.0; the post shows v27.0 for consistency with Meta's other current examples). Supports "Which token does a tech provider use?".
- "The exchangeable token code has a time-to-live of 5 minutes": https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation. Supports the 5-minute sentence and worked example step 2.
- debug_token: input_token, called with an app access token or app developer's user token; fields is_valid, expires_at (unixtime), app_id, scopes, granular_scopes (scope + target_ids), error (code, message, subcode): https://developers.facebook.com/docs/graph-api/reference/debug_token/. Supports the debug_token section.
- granular_scopes target_ids list "every Messaging account that has granted your app a given permission", newest first; sample response shape: https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-accounts. Supports the JSON sample and the granular_scopes bullet.
- Permission purposes; business_management "only needed if you need to programmatically access your business portfolio"; partners need App Review and Advanced access per permission, else clients cannot grant it via Embedded Signup: https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions.
- "Do not depend on these lifetimes remaining the same"; app secret only in server-side code, never hard-coded in client apps; system user tokens in Business Manager do not expire based on time but can be invalidated: https://developers.facebook.com/docs/facebook-login/guides/access-tokens/.

## (c) Unsure / for review
- System user token expiry options: Meta's WhatsApp page mentions only "60 days" for tests and "choose a token expiration preference". The post does not claim a "Never" option.
- `expires_at` value for a non-expiring token (often 0) is not on the reference page; the post avoids stating it (left in claims_to_check in case a reviewer wants to add it).
- Passing the app token as a Bearer header to debug_token: Meta's reference says the call needs an app access token; Wasi's own code passes it as the `access_token` query parameter (metaClient.js line 140). The header form avoids the secret appearing in URLs/logs. Reviewer: confirm the header form works.
- v27.0 in the curl examples: matches Meta's current examples (manage-accounts page); Meta's code-exchange example still shows v21.0.
- Wasi's second exchange step (fb_exchange_token on what Meta calls a business token) is not mentioned. Whether it changes the token's lifetime is not documented by Meta; do not add a lifetime claim for Wasi's stored token.
- Kochi agency and clinics are illustrative, not customers.
- Internal link /blog/whatsapp-embedded-signup-oauth is the sibling post in this batch; it fails the link check until that post exists.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (1,938 words), cross-post ok. All Meta pages re-read today (WhatsApp pages as raw .md, Graph/Login pages via WebFetch).

Checked and confirmed (no change needed)
- Three token types, who each is for, API setup token regenerated on each visit, "expire quickly ... every few hours", system tokens "long-lived", 60-day test expiry, "choose a token expiration preference", the three permissions, "Do not parse, decode...", variable-length storage, record portfolio/app/system-user IDs + admin contact, revoke "revokes every token for the system user across all apps", business tokens "scoped to individual onboarded customers" / "without ... requiring future re-authentication", Bearer header and v27.0 in Meta's example: access-tokens page.
- Code exchange request/response and "Perform all of the requests ... using server-to-server requests": onboarding-customers-as-a-tech-provider page (Meta's example still shows v21.0; v27.0 is in Meta's other current examples).
- "time-to-live of 5 minutes": embedded-signup/implementation page.
- granular_scopes quote, newest first, sample response: manage-accounts page.
- Permission purposes, business_management "rarely needed", App Review + Advanced access for partners: permissions page.
- "Do not depend on these lifetimes remaining the same"; long-lived and System User tokens "do not expire based on time" but "still subject to invalidation for other reasons": Facebook Login access-tokens page. Not used as a WhatsApp lifetime claim, because the WhatsApp page lets you choose an expiry when generating.
- Wasi: code exchanged server-side with META_APP_SECRET (server/src/utils/metaClient.js exchangeCodeForToken; server/src/routes/onboarding.js), stored as access_token_encrypted via encrypt() = AES-256-GCM (server/src/utils/encryption.js); "You never handle a Meta access token" (marketing/developers.html); Settings > Developer / API label (index.html sec-nav). fb_exchange_token step not mentioned, per lead's instruction.
- Links resolve: /blog/whatsapp-api-error-190, /blog/whatsapp-embedded-signup-oauth (file exists; still draft, see below), /blog/send-whatsapp-message-api-curl, /developers, /marketing/signup.html.

Changes
- debug_token snippet: was `Authorization: Bearer <APP_ID>|<APP_SECRET>`, a form no Meta page shows. Meta's WhatsApp pages (manage-accounts, permissions) send a system user token in the Authorization header; the Graph reference requires an app access token or an app developer's user token. Snippet now uses `<YOUR_SYSTEM_USER_TOKEN>` in the header, with one sentence naming both documented options. Keeps the secret out of URLs.
- expires_at: added "In Meta's sample response for a system user token, expires_at is 0" (permissions page sample, type SYSTEM_USER). No claim about what 0 means.
- granular_scopes: added that a missing target_ids means the permission applies to all (debug_token reference; Meta's system user sample has none). Without this, a reader with a system token would think it reaches no account. "WhatsApp account IDs" changed to "Messaging account IDs" (Meta's term on the page quoted).
- app_id bullet: replaced the unsourced "fails in confusing ways" with Meta's "tokens must be from the same app" (Login debugging page, added to sources).
- System user step 3: now Meta's actual requirement, Partial or Full access to both the WhatsApp account and the Messaging account, "Messaging account alone is not sufficient"; noted Meta now calls the WABA a Messaging account (onboarding page labels <WABA_ID> "Messaging account ID"). Least-privilege bullet and worked example aligned.
- Table "Created by": removed "A business portfolio admin" for system tokens (the page only says portfolio admins can revoke); now "Your team, in Business settings".
- "Every type can also be revoked before it would expire" replaced with Meta's wording: long-lived tokens "still subject to invalidation for other reasons"; "the usual cause of error 190" softened to "a common cause".
- Added "at the time of writing (December 2026)" for v27.0.
- business_management line now quotes Meta's "rarely needed"; app-secret bullet now quotes Meta's two exact rules (server-side only; never hard-code app access tokens in client code or binaries).
- "catches a revoked token" -> "can catch".
- Sources: added the Login debugging page; retitled permissions and Login sources to what they support.

Open for the lead
- /blog/whatsapp-embedded-signup-oauth exists but is status draft. The checker passes; publish it with or before this post or the link will not render live.
