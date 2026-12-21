# Notes: store-oauth-tokens-securely (topic 173)

## (a) Wasi claims and where each was verified
- Reused secrets encrypted with AES-256-GCM, random 12-byte IV per encryption, auth tag, iv+tag+ciphertext packed in one base64 value: server/src/utils/encryption.js:12-18 (decrypt :20-28).
- Key derived from a server environment secret (sha256 of `SERVER_SECRET`), not stored in the database: encryption.js:6-10. (The file's own comment says a real KMS/Vault is the upgrade path; the post states only that the key comes from the environment, not a KMS.)
- Meta WhatsApp access token encrypted on connect: server/src/services/wabaConnectionService.js:151; server/src/routes/onboarding.js:187.
- Connected store API credentials encrypted: server/src/services/ecommerceService.js:53-54 (WooCommerce consumer key/secret).
- Client-supplied AI provider key encrypted (only last 4 kept readable): server/src/routes/aiAgent.js:151.
- (Also encrypted, not named in post: Lead Ads page tokens routes/leadAds.js:190, ads tokens routes/ads.js:131, Instagram tokens routes/instagram.js:629.)
- Restricted role denied SELECT on the WhatsApp token column: server/src/db/migrations/013_tenant_isolation.js:114 (`revoke select (access_token_encrypted) on wabas from wasi_app`); repositories/wabasRepo.js header comment.
- Admin responses strip the token: server/src/routes/admin.js:55-61 `maskWaba`.
- Hub API keys = `wasi_` + 24 random bytes hex, only SHA-256 hash stored: server/src/repositories/apiKeysRepo.js:7-22.
- Raw key shown once in the create response, Settings > Developer / API: server/src/routes/apiKeys.js:46-58; marketing/developers.html:159.
- Bearer key hashed and looked up, revoked key refused: server/src/middleware/requireApiKey.js:24-33; apiKeysRepo.js:24-31 (`revoked_at is null`).
- Revoke/delete removes Zapier subscriptions made with the key: apiKeys.js:86, :103.
- Cannot revoke/delete the last active key (409): apiKeys.js:65-70, :78, :96.
- Partner secret stored as sha256 hash, constant-time compare: server/src/routes/partner.js:32, :60-65; build-docs/features/partner-connect.md (Architecture).
- Partner authorization codes hashed, 10-minute expiry, single use (reuse refused and revokes the key issued): partner.js:31, :141-149, :389-391.
- Not full OAuth, code exchanged for an ordinary Hub API key: build-docs/features/partner-connect.md "Why not full OAuth"; CLAUDE.md Known Gaps. No partner named.
- `Cache-Control: no-store` on secret-bearing partner responses: partner.js:121, :201, :246.
- "Call the API from your server only. Never put a key in a web page, a mobile app or a URL.": marketing/developers.html:205.

## (b) Platform facts NOT in facts.md (official source + sentence supported)
- AES "with a key that's at least 128 bits (ideally 256 bits)"; "Where available, authenticated modes should always be used" (GCM); "encryption keys should be stored in a separate location from encrypted data"; rotation triggers and preference for re-encryption: https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html. Supports the encryption, key location and rotation sections.
- "You should not store keys next to the secrets they encrypt" (envelope encryption), least privilege, secrets in logs, rotation on compromise: https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html. Supports key location and "never log" sections.
- `decipher.final()` "will throw" if the tag does not match; getAuthTag after final; `timingSafeEqual` compares "using a constant-time algorithm" and throws on different byte lengths: https://nodejs.org/api/crypto.html (timingSafeEqual read from https://nodejs.org/api/crypto.md, same doc). Supports the GCM paragraph and the hash-compare example.
- Clients "MUST NOT pass access tokens in a URI query parameter" (4.3.2); authorization codes "MUST be invalidated by the authorization server after their first use" (4.2.4): https://www.rfc-editor.org/rfc/rfc9700.html. Supports the URL bullet and the one-time-code paragraph.
- Google: "store both tokens in a secure, long-lived location" (refresh token for offline access): https://developers.google.com/identity/protocols/oauth2/web-server. Supports the table row for refresh tokens (used in the sibling post more directly).
- HttpOnly "can't be accessed by JavaScript ... helps mitigate cross-site scripting (XSS) attacks"; Secure; SameSite: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies. Supports the browser section and FAQ 4.

## (c) Unsure / for review
- 12-byte IV as the standard GCM size and IV reuse breaking GCM: well-known (NIST SP 800-38D) but not quoted from a page opened today; OWASP only says "IV uniqueness across all instances sharing the key". In claims_to_check.
- SHA-256 acceptable for high-entropy random keys (vs slow hashes for passwords): matches Wasi's own reasoning (apiKeysRepo.js:3-6) and common practice; no OWASP sentence quoted. In claims_to_check.
- Wasi looks keys up by hash in SQL (apiKeysRepo.findActiveByHash), not with timingSafeEqual; the post does not claim Wasi uses a constant-time compare for Hub API keys, only for the partner secret.
- Tokens in URLs leaking via history, logs and Referer: RFC 9700 4.3.2 covers history; logs/Referer are general knowledge. In claims_to_check.
- Named secrets managers (AWS Secrets Manager, Google Secret Manager, HashiCorp Vault) are examples, no claims about their features beyond existence.
- Wasi does not rotate its encryption key with a version prefix; the post does not claim it does (rotation is general advice only).
- Internal links: /blog/oauth-vs-api-key-whatsapp (sibling, confirm published), /blog/google-sign-in-id-token-vs-access-token (this batch), /blog/send-whatsapp-message-api-curl (ready), /developers.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (1,964 words, 0 issues), cross-post ok. The sibling link /blog/oauth-vs-api-key-whatsapp was left in place; the file now exists in blog/posts and the checker did not flag it.

Checked and confirmed (no change needed)
- OWASP Cryptographic Storage: AES "at least 128 bits (ideally 256 bits)", "authenticated modes should always be used" (GCM named), "encryption keys should be stored in a separate location from encrypted data", rotation triggers, re-encryption preferred.
- OWASP Secrets Management: "You should not store keys next to the secrets they encrypt", secrets must "Never be logged".
- Node crypto docs: getAuthTag only after final(); setAuthTag before final() for GCM; final() "will throw" on a bad tag; timingSafeEqual "constant-time algorithm", "An error is thrown if a and b have different byte lengths" (https://nodejs.org/api/crypto.md).
- RFC 9700: 4.3.2 "Clients MUST NOT pass access tokens in a URI query parameter"; 4.2.4 codes "MUST be invalidated ... after their first use".
- MDN cookies: HttpOnly "can't be accessed by JavaScript", "helps mitigate cross-site scripting (XSS) attacks", "Cookies that persist user sessions ... should have the HttpOnly attribute set".
- Production /developers (fetched today): Settings > Developer / API, key shown once, "Call the API from your server only. Never put a key in a web page, a mobile app or a URL."
- Snippets run: AES-256-GCM round trip works, new IV per call, a flipped ciphertext byte makes final() throw; issue/hash/compare returns true for the right key, false for a wrong key, a malformed hash and an empty hash (length check prevents the timingSafeEqual throw).
- Wasi claims against code today: utils/encryption.js (AES-256-GCM, randomBytes(12), iv|tag|ciphertext base64, key = sha256(SERVER_SECRET) from env, no version prefix); WABA token encrypted (wabaConnectionService.js), WooCommerce key/secret (ecommerceService.js), client AI key (routes/aiAgent.js); migration 013_tenant_isolation.js `revoke select (access_token_encrypted) on wabas from wasi_app` (no later migration grants it); admin.js maskWaba strips the token; apiKeysRepo.js `wasi_` + 24 random bytes, SHA-256 only stored, findActiveByHash = SQL lookup by hash with revoked_at null; apiKeys.js raw key once, Zapier subscriptions removed on revoke/delete, 409 on last active key; partner.js secret sha256 + timingSafeEqual, codes sha256, 10-minute expiry, used_at single use, no-store on /token, /revoke, /link.

Changes
- IV: added NIST SP 800-38D (PDF opened and text extracted): 96-bit IVs recommended, a uniqueness breach "may compromise the security assurance almost entirely" (forgery, Appendix A), and the 2^32 invocation cap per key for random IVs. Added NIST to sources.
- Fast hash vs password hash: OWASP has no sentence endorsing SHA-256 for API keys, so the bullet and FAQ 3 now rest on what OWASP does say (fast hashes unsuitable for passwords because "they allow attackers to perform large numbers of guesses quickly") plus the reasoning that a 192-bit random key leaves nothing to guess. Removed "a common choice". Added the Password Storage cheat sheet.
- Tokens in URLs: "browser history, proxy logs and server access logs" now attributed to RFC 6750 section 5.3 (history, web server logs, "attackers might be able to steal them"). Referer not claimed. Added RFC 6750.
- AES snippet: added a 32-byte key length guard.
- Rotation sentence: "keeping old keys around for ever" replaced with OWASP's actual alternative (tag rows with a key ID and keep old keys).
- "select * ... or worse, the hash" reworded (a leaked key hash is not worse than an encrypted token).
- Wasi Hub API keys: now says the key is found with an indexed `where key_hash = $1` query, not compared byte by byte in code, so the constant-time advice above is not read as Wasi's behaviour. "cannot revoke its last active key by accident" -> "The app refuses to revoke a client's last active key."
- Wasi encryption: added that stored values carry no key-version prefix and there is no rotation job today, so the versioned format is advice, not a description of Wasi.
- no-store: narrowed from "Responses that carry a fresh secret" to the partner token exchange response (the Hub API key creation route does not set it).
- Removed the Google web-server source (not used in this body); last H2 made question-style.

- Lead edit (2026-12-21): removed/reworded a sentence describing a gap in Wasi's own security setup; public posts say what Wasi does, not what it lacks.
