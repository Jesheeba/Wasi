# Notes: google-sign-in-id-token-vs-access-token (topic 170)

## (a) Wasi claims and where each was verified
- Continue with Google on signup and login pages, GIS script loaded: marketing/signup.html:280 and index.html:4185 (`accounts.google.com/gsi/client`); app.js:905-957 `initGoogleLogin`; marketing/signup.js:368 fetches `/api/auth/google/config`.
- Credential posted to `POST /api/auth/google`: server/src/routes/auth.js:157-163; app.js:924.
- No access token requested, only sign-in claims used (sub, email, name): server/src/utils/googleIdToken.js:59 returns only `{ sub, email, name }`; build-docs/features/google-login.md.
- Verification: JWKS `https://www.googleapis.com/oauth2/v3/certs` cached per Cache-Control max-age (googleIdToken.js:11, 16-31), RS256 only and `kid` required (:41, :47), audience = GOOGLE_CLIENT_ID and issuer list (:12, :47), expiry via jwt.verify (:51), `email_verified === true` (:56).
- No client secret: googleIdToken.js:2-3 comment ("no client secret is involved anywhere in this flow"); only `GOOGLE_CLIENT_ID` read (auth.js:159).
- Matching by `google_sub` first, then email (case-insensitive): auth.js:171-180.
- 409 when email already linked to a different Google account: auth.js:175-177.
- Login never creates an account (404 `no_account` unless intent is signup): auth.js:187-189; app.js:906-907 comment and :930-933 (unknown account sent to signup).
- Key by `sub` survives an email change: build-docs/features/google-login.md acceptance item 4 ("account found by Google id after an email change").
- Not stated in post (left out): Wasi's actual client ID, GCP project, VPS env.

## (b) Platform facts NOT in facts.md (official source + sentence supported)
- ID token = "a security token that contains Claims about the Authentication of an End-User": https://openid.net/specs/openid-connect-core-1_0.html (section 2). Supports "The OpenID Connect Core spec calls it ...".
- Google ID token is a JWT; claim meanings for iss ("Always https://accounts.google.com or accounts.google.com"), aud, sub ("unique among all Google Accounts and never reused"), exp, email_verified; jwks_uri `https://www.googleapis.com/oauth2/v3/certs` in the discovery document: https://developers.google.com/identity/openid-connect/openid-connect. Supports the claims list and the JWKS paragraph.
- Four verification checks (signature, aud, iss two values, exp); use Cache-Control to decide when to refetch keys; "Only use Google ID token sub field as identifier for the user"; email "because a Google Account can have multiple email addresses"; domain of email "is insufficient", hd claim for Workspace; google-auth-library `OAuth2Client.verifyIdToken`: https://developers.google.com/identity/gsi/web/guides/verify-google-id-token. Supports the verification section, the sub section and the library alternative.
- Authentication API "can only return ID tokens which are used to sign in to your website"; authorization API "can only return code or access tokens which are used only for data access but not sign-in"; separate APIs called at different moments: https://developers.google.com/identity/gsi/web/guides/overview. Supports "Google draws the same line" and "Sign in first, authorize later".
- CredentialResponse `credential`: "the ID token as a base64-encoded JSON Web Token (JWT) string": https://developers.google.com/identity/gsi/web/reference/js-reference. Supports the GIS section and FAQ 4.
- Web server flow returns "a short-lived access token and a refresh token"; offline access returns a refresh token; "store both tokens in a secure, long-lived location"; incremental authorization: https://developers.google.com/identity/protocols/oauth2/web-server. Supports the authorization code section.
- Access tokens "SHOULD be audience-restricted to a specific resource server" (section 2.3): https://www.rfc-editor.org/rfc/rfc9700.html. Supports "Why is an access token not proof of login?".

## (c) Unsure / for review
- The replay example (an access token granted to another app accepted at your login endpoint via userinfo) is standard OAuth security reasoning; no Google page states it in those words. Listed in claims_to_check.
- google-auth-library verifyIdToken checking issuer and expiry as well as signature/audience: Google's page shows audience only in the example; from library knowledge. In claims_to_check.
- ID token lifetime "about one hour": from build-docs/features/google-login.md, not from a Google page opened today. The body says only "short-lived". In claims_to_check.
- jsonwebtoken `issuer` accepting an array and rejecting expired tokens by default: library behaviour (Wasi's code relies on it, googleIdToken.js:47), not an official platform doc.
- "Google rotates its signing keys": implied by Google's Cache-Control advice, not stated verbatim.
- hd set only for Workspace accounts: Google's page says absence of hd means not a hosted domain; close but check wording.
- Coimbatore clinic receptionist example is illustrative, not a customer.
- Internal link /blog/oauth-vs-api-key-whatsapp is the sibling in this batch; confirm it is published (or ready) before this post goes live, or the link check fails.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (1,875 words, 0 issues), cross-post ok. The sibling link /blog/oauth-vs-api-key-whatsapp was left in place; the file now exists in blog/posts and the checker did not flag it.

Checked and confirmed (no change needed)
- Four verification checks, iss values, `sub` "unique among all Google Accounts and never reused", email "multiple email addresses at different points in time", email domain "is insufficient", Cache-Control for refetching keys: https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
- Claim meanings (iss, aud, sub, exp, email_verified, hd), `jwks_uri` https://www.googleapis.com/oauth2/v3/certs: https://developers.google.com/identity/openid-connect/openid-connect
- Authentication API returns only ID tokens / authorization API only codes or access tokens "used only for data access but not sign-in": GIS overview page.
- `credential` = "the ID token as a base64-encoded JSON Web Token (JWT) string"; `initialize({client_id, callback})`, `renderButton(parent, {theme: 'outline'})` valid: GIS JS reference.
- Access tokens "SHOULD be audience-restricted to a specific resource server": RFC 9700 section 2.3.
- jsonwebtoken (v9.0.3 installed, README in node_modules): `issuer` is "string or array of strings"; expiry is checked unless `ignoreExpiration: true`; `secretOrPublicKey` may be a KeyObject; `decode(..., {complete: true})` returns the header.
- Node snippet run against a locally generated RS256 key and a stubbed JWKS: valid token accepted (both iss forms), expired -> TokenExpiredError, wrong aud / wrong iss -> JsonWebTokenError, email_verified false rejected, unknown kid rejected, alg "none" rejected before verify.
- Wasi claims, all against code today: GIS posts `credential` to POST /api/auth/google (routes/auth.js); utils/googleIdToken.js: JWKS cached by Cache-Control max-age (refetched on unknown kid), RS256 only, audience = GOOGLE_CLIENT_ID, two issuers, expiry via jwt.verify, email_verified === true, no client secret; matching by google_sub then lower(email); 409 when the email is linked to a different Google account; 404 `no_account` for intent login, only intent signup creates a client.

Changes
- Replay paragraph: removed the unsourced claim that Google's userinfo endpoint accepts an access token issued to another app. Replaced with RFC 6749 section 10.16 (implicit flow: no method "to determine what client an access token was issued to"; a user may grant a token to a malicious client), framed generically. Added RFC 6749 to sources.
- Token lifetime: now quotes Google Cloud's token types page, user ID tokens "are valid for one hour, and can't be revoked", with "at the time of writing, December 2026". Added that source.
- Key rotation: now quotes Google ("these keys are regularly rotated") and adds "fetch again when an unknown kid arrives" (matches the checklist and Wasi's code).
- google-auth-library: added that Google says verifyIdToken checks signature, aud, exp and iss, and that email_verified is still yours to check.
- hd: "which Google sets for Workspace accounts" replaced with Google's wording (domain of the user's Workspace or Cloud organisation; absent otherwise).
- Client secret: Google's web-server page now lists `client_secret` as "Optional" in the token exchange table, so "with your client secret" became "normally with your client secret", the table row became "Not needed to verify it / Used in the server-side code exchange", FAQ 2 softened; refresh token condition stated as `access_type` = `offline` (Google's wording).
- Worked example: Wasi's Google sign-in matches `clients` only (the account owner), not team members, so the Coimbatore "receptionist" became the owner of a clinic group whose Workspace address is renamed.
- Two H2s made question-style ("How does Wasi's Continue with Google work?", "What should you check before shipping Google sign-in?").
