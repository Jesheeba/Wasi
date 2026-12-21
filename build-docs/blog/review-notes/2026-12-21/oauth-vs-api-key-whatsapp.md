# Notes: oauth-vs-api-key-whatsapp (topic 165)

## (a) Wasi claims and where each was verified
- Hub API auth is `Authorization: Bearer wasi_...`; `GET /api/v1/account` exists: marketing/developers.html lines 164, 199-200; server/src/middleware/requireApiKey.js (Bearer scheme, `missing_bearer_token` / `invalid_api_key`).
- Keys created in Settings > Developer / API, "New API Key" button, shown once ("copy it now, it won't be shown again"): index.html lines 1702, 1956-1973; developers.html line 159.
- One key per integration, revoke/delete "stops working immediately", inbox shows which key sent each message: developers.html lines 203-204; CLAUDE.md feature row "messages_api_key_id" (sent_via_app).
- Key list shows "Last used": index.html line 1966 table header; app.js ~11129 (`last_used_at`).
- Only a SHA-256 hash is stored, raw key returned once: server/src/repositories/apiKeysRepo.js `hashKey`/`create` (`wasi_` + 24 random bytes hex).
- Cannot revoke/delete the only active key (409 `last_active_key`): server/src/routes/apiKeys.js `wouldLeaveNoActiveKeys` / LAST_KEY_ERROR; app.js ~11118 disables the buttons.
- Keys are not scoped (any active key reaches the whole Hub API of the account): migration 014_hub_capability.js `api_keys` has no scope column; CLAUDE.md Hub API automation row "no per-key scopes". The post says "unscoped keys" in the hygiene list.
- Zapier app: private beta, API key pasted into a custom-auth field: zapier-app/authentication.js (`type: 'custom'`, `api_key` field); product-notes.md section 10(b).
- n8n node "Wasi API" credential, Bearer: n8n-nodes-wasi/credentials (line 52 `Bearer {{$credentials.apiKey}}`); product-notes.md section 10.
- MCP server reads `WASI_API_KEY`, sends Bearer: mcp-server/src/hubClient.js lines 27, 62.
- Wasi has no OAuth for third-party apps: CLAUDE.md Known Gaps (OAuth "Connected Apps" not started).
- Connect with Wasi: registered redirect only, `state` echoed, 10-minute single-use code, server exchange with partner secret (sha256, constant-time) for a normal Hub API key, no access/refresh tokens, disconnect from settings: server/src/routes/partner.js (CODE_LIFETIME_MS line 31, secret check lines 60-65, /token lines 120-162 with used_at, /authorize line 374); build-docs/features/partner-connect.md; CLAUDE.md feature row. No partner named in the post.
- Connecting a number uses Embedded Signup; developers never handle the Meta token: developers.html line 146.

## (b) Platform facts NOT in facts.md (official URL + sentence it supports)
- RFC 6749 abstract: "enables a third-party application to obtain limited access to an HTTP service"; section 1: owners "cannot revoke access to an individual third party without revoking access to all third parties"; 3.3 scope parameter; 1.4/1.5 access and refresh tokens; 4.1.2 code "MUST expire shortly", "maximum ... 10 minutes is RECOMMENDED", "MUST NOT use the authorization code more than once": https://www.rfc-editor.org/rfc/rfc6749.html
- RFC 9700 (BCP 240, January 2025): PKCE MUST for public clients, RECOMMENDED for confidential (2.1.1); "SHOULD NOT use the implicit grant" (2.1.2); refresh tokens for public clients "MUST be sender-constrained or use refresh token rotation" (2.2.2); privileges "SHOULD be restricted to the minimum required" (2.3): https://www.rfc-editor.org/rfc/rfc9700.html
- RFC 6750 abstract: any party in possession of a bearer token "can use it to get access to the associated resources"; 5.3: "Bearer tokens SHOULD NOT be passed in page URLs": https://www.rfc-editor.org/rfc/rfc6750.html
- OWASP Secrets Management Cheat Sheet: least privilege across secrets (2.3); environment variables "not recommended unless the other methods are not possible" and leak via process listing, crash dumps, logs (5.1, 2.7); revoke immediately when no longer required or on suspicion of compromise (2.7): https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html
- Embedded Signup returns an exchangeable token code that must be exchanged "for a business token using a server-to-server call"; built on Facebook Login for Business configuration: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview (and /implementation, cited in the sibling post).

## (c) Unsure / for review
- "Most WhatsApp provider APIs authenticate with API keys": general observation, not sourced from each provider; worded without naming any provider. Reviewer may soften to "many".
- The Wasi Zapier app's private-beta status could change; re-check product-notes before publish.
- The OWASP environment-variable advice is quoted as "recommends them only when better options are not available", a paraphrase of "not recommended unless the other methods are not possible".
- Chennai agency example is illustrative, not a customer.
- The LAST_KEY_ERROR text in routes/apiKeys.js and app.js still says issuing a new key is admin-only / "contact support"; the Settings page has a self-serve "New API Key" button (POST /api/api-keys). The post says "create a second key first", which matches the code; the stale UI wording is a product issue, not for the post.
- Internal links: /blog/oauth-state-parameter-redirect-uri and /blog/store-oauth-tokens-securely (siblings, both exist as files in blog/posts), /blog/whatsapp-business-management-permission (sibling, this batch), /developers. All siblings must be ready before this post is, or the build reports broken links.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: post ok (1,908 words, 0 issues). Cross-post: one issue, "broken internal link /blog/store-oauth-tokens-securely", because that sibling is still status draft (under parallel review). Not changed here, per the brief: the link is correct and resolves once the sibling is ready. If the sibling stays draft, swap that link for /blog/whatsapp-cloud-api-access-token or drop it (3 links remain). Title 57 chars, description 149.

Checked and confirmed (no change needed)
- RFC 6749 (txt, rfc-editor.org, read 2026-12-21): abstract "enables a third-party application to obtain limited access to an HTTP service"; section 1 "Resource owners cannot revoke access to an individual third party without revoking access to all third parties"; 4.1.2 "maximum authorization code lifetime of 10 minutes is RECOMMENDED" and single use.
- RFC 6750: abstract "can use it to get access to the associated resources"; 5.3 "Bearer tokens SHOULD NOT be passed in page URLs" and "Token servers SHOULD issue short-lived (one hour or less) bearer tokens".
- RFC 9700: 2.1.1 PKCE MUST for public clients, RECOMMENDED for confidential; 2.1.2 "SHOULD NOT use the implicit grant"; 2.2.2 "Refresh tokens for public clients MUST be sender-constrained or use refresh token rotation"; 2.3 privileges "SHOULD be restricted to the minimum required".
- OWASP Secrets Management Cheat Sheet: 5.1 "Using environment variables is therefore not recommended unless the other methods are not possible", leak paths (process listing, crash dumps, logs: 2.7, 5.1); 2.3 least privilege "across all secrets infrastructure", scoped per workload; 2.7 revoke "immediately ... when they are no longer required or upon any suspicion of compromise".
- Meta Embedded Signup overview (.md): exchangeable token code to the spawning window, exchanged "for a business token using a server-to-server call"; built on a Facebook Login for Business configuration (implementation page).
- Wasi: SHA-256 hash only, raw `wasi_` + 24 random bytes returned once (server/src/repositories/apiKeysRepo.js hashKey/create; routes/apiKeys.js POST /); "won't be shown again" (index.html 1958); New API Key prompt asks for a name (app.js ~11145); last active key cannot be revoked/deleted (routes/apiKeys.js wouldLeaveNoActiveKeys, 409 last_active_key); Last used column (index.html 1967); one key per integration, stops working immediately, inbox shows which key sent (marketing/developers.html 203-204); Bearer + GET /api/v1/account (developers.html 164, 200). Zapier app private beta, custom auth with a pasted api_key (zapier-app/authentication.js, zapier-app/README.md line 7). n8n credential Bearer (n8n-nodes-wasi/credentials). MCP server WASI_API_KEY (mcp-server/src/hubClient.js). Connect with Wasi: registered redirect, state echoed, 10-minute code (partner.js CODE_LIFETIME_MS), exchanged with partner secret for a Hub API key, disconnect from Settings (app.js ~11070, partner.js disconnect). No partner named; no OAuth claimed.

Changes
- Worked example step 3 contradicted step 5 (step 3 gave the "Website" key to the furniture store, step 5 said the clinic's website key was untouched). Step 3 now gives the clinic its own "Website" key and has the other two clients create their own agency keys.
- Added RFC 6750's "one hour or less" to the short-lived-token bullet (it was in claims_to_check but not in the body).
- "Most WhatsApp provider APIs" -> "Many" (general observation, unsourced).
- OWASP least privilege: the sheet does not say "enforce least privilege across secrets" in those words; rephrased to least privilege scoped to each workload, and "Wasi keys are not scoped" (true: api_keys has no scope column).
- OWASP environment variables: replaced the paraphrase with the exact quote "not recommended unless the other methods are not possible".
- OWASP revocation: "might be compromised" -> "on any suspicion of compromise" (source wording).
- "no 'Sign in with Wasi' consent screen for any app" -> "no general consent screen that any app can send a business to": the partner flow does show an Allow/Deny screen, so the old wording contradicted the next paragraph.
- Source title for RFC 6750 names section 5.3.

- Lead edit (2026-12-21): removed/reworded a sentence describing a gap in Wasi's own security setup; public posts say what Wasi does, not what it lacks.
