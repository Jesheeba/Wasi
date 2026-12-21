# Notes: oauth-state-parameter-redirect-uri (topic 168)

## (a) Wasi claims and where each was verified
- Meta ad account connection uses Facebook Login for Business, `response_type=code`, `redirect_uri` from server config: server/src/routes/ads.js lines 4-12 (header comment), 22-24 (`STATE_TTL_MS`, `baseUrl()` from `APP_URL`, `redirectUri()`), 66-74 (`/connect` builds `https://www.facebook.com/dialog/oauth` with `config_id`, `response_type=code`, `state`).
- State = HMAC-SHA256-signed base64url payload with client id `c`, expiry `e` (15 min), random nonce `n` (8 bytes): ads.js lines 28-32 `signState`.
- Callback checks signature with length check + `crypto.timingSafeEqual`, then expiry, before exchanging the code: ads.js lines 34-44 `readStateData`; callback lines 112-121 (`readState` before `exchangeAdsCode`; failure -> `back('expired')`).
- Lead Ads uses the same signed state: server/src/routes/leadAds.js lines 6-7, 19, 61 (`signState(clientId, ...)`), 159 (`readStateData`).
- Connect with Wasi is OAuth-like, no access/refresh tokens, ends in a normal API key: build-docs/features/partner-connect.md "Why not full OAuth"; routes/partner.js line ~157 (`apiKeysRepo.create`).
- Exact registered redirect only (`$2 = any(pa.redirect_uris)`, equality): partner.js lines 36-43 `findConnectApp`. Mismatch -> 404/400 `INVALID_LINK`, no redirect: partner.js lines 98-101, 376-377; marketing/signup.js lines 37-38 comment and 55-66 (`initPartner` shows "This connect link does not work", never redirects).
- Partner's state returned unchanged: partner.js lines 369, 379, 396 (`withParams(body.redirect_uri, { code, state: body.state })`).
- Allow needs Owner/Admin: partner.js line 374 `requireRole('Admin')` (Owner always passes, CLAUDE.md role convention).
- Code: 32 random bytes, 10-minute lifetime, only sha256 stored, bound to partner + redirect_uri: partner.js lines 31-32, 387-391; check at exchange lines 141-145.
- Exchange with partner secret, constant-time: partner.js lines 60-65.
- Reused code refused and the key it issued revoked: partner.js lines 146-152.
- Zapier, n8n node, MCP server use Bearer API keys, Wasi has no OAuth provider: CLAUDE.md Known Gaps ("OAuth Connected Apps ... not started"), product-notes.md line 350 (n8n credential = API key), brief hard rule.
- Keys created under Settings > Developer / API: product-notes.md line 350.

## (b) Platform facts NOT in facts.md (official source + sentence supported)
- RFC 6749 4.1.1: state is "RECOMMENDED. An opaque value used by the client to maintain state between the request and callback." https://www.rfc-editor.org/rfc/rfc6749.html (FAQ answer 1).
- RFC 6749 10.12: binding value to the user-agent's authenticated state; "MUST contain a non-guessable value". Same URL ("What attack does the state parameter stop?").
- RFC 6749 4.1.2: "A maximum authorization code lifetime of 10 minutes is RECOMMENDED"; reuse "MUST deny the request" and SHOULD revoke tokens. Same URL ("How long should an authorization code live?").
- RFC 6749 4.1.3: token-request redirect_uri values "MUST be identical". Same URL.
- RFC 9700 2.1: clients MUST prevent CSRF; may rely on PKCE if the AS supports it, otherwise one-time CSRF tokens in state, securely bound to the user agent. https://www.rfc-editor.org/rfc/rfc9700.html
- RFC 9700 2.1 / 4.1.3: "authorization servers MUST utilize exact string matching"; localhost variable port exception for native apps. Same URL ("Why must the redirect URI match exactly?").
- RFC 9700 2.1.1: public clients MUST use PKCE, confidential RECOMMENDED; S256 the only method that does not expose the verifier. Same URL ("Where does PKCE fit?").
- RFC 9700 4.2.4: codes MUST be invalidated after first use. Same URL.
- RFC 9700 4.11.1: "Clients MUST NOT expose open redirectors." Same URL.
- RFC 7636 4.1/4.2: verifier 43-128 characters, 32 random octets base64url recommended; `code_challenge = BASE64URL-ENCODE(SHA256(ASCII(code_verifier)))`; protects against code interception. https://www.rfc-editor.org/rfc/rfc7636.html
- OWASP OAuth2 cheat sheet: one-time CSRF tokens in state bound to the user agent when PKCE/OIDC nonce not used. https://cheatsheetseries.owasp.org/cheatsheets/OAuth2_Cheat_Sheet.html
- Google web-server OAuth: redirect URI must exactly match an authorized redirect URI, including scheme, case and trailing slash; state mitigates CSRF. https://developers.google.com/identity/protocols/oauth2/web-server
- Meta Embedded Signup: "The exchangeable token code has a time-to-live of 5 minutes." https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation

## (c) Unsure / for review
- RFC quotes were read through a summarising fetch tool, not word for word in full; spot-check the quoted fragments ("MUST contain a non-guessable value", "MUST utilize exact string matching", "MUST NOT expose open redirectors", "MUST deny the request").
- The login CSRF walkthrough (attacker links their Google identity, then signs in as the victim) is a standard attack description, not quoted from one source.
- The code example is illustrative; it was not run. `AUTHORIZE_URL` and `OAUTH_CLIENT_ID` are placeholders, no provider endpoint is named on purpose.
- Deliberately NOT claimed for Wasi: that its Meta ads / Lead Ads state is bound to the browser session or single-use. The ads.js comment says no session cookie exists to tie the redirect back to; the nonce is not recorded as used. The post says only "signed, account ID, nonce, 15-minute expiry, checked before exchange". The lead may want to raise this as a hardening item separately (the post's own advice is to bind state to the browser).
- Partner name intentionally omitted.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (1,728 words, 0 issues), cross-post ok (the link to the COOP post resolves now that it is ready too).

Open items resolved
- Google exact match: confirmed on https://developers.google.com/identity/protocols/oauth2/web-server: "The value must exactly match one of the authorized redirect URIs for the OAuth 2.0 client" and "Note that the http or https scheme, case, and trailing slash ('/') must all match." Post and FAQ unchanged.
- Meta code TTL: confirmed on the Embedded Signup implementation page (.md read today): "The exchangeable token code has a time-to-live of 5 minutes". Kept with "at the time of writing (December 2026)".
- RFC 9700 localhost rule: confirmed in the RFC text, section 2.1 ("MUST utilize exact string matching except for port numbers in localhost redirection URIs of native apps") and 4.1.3 ("The only exception is native apps using a localhost URI ... MUST allow variable port numbers"). Unchanged.
- Account-linking attack: kept, but anchored to RFC 6749 section 10.12, which describes the same injection ("inject its own authorization code ... the client using an access token associated with the attacker's protected resources rather than the victim's"). The sign-in consequence stays as a general, conditional description ("If that link is used for sign-in").

Also confirmed (no change): RFC 6749 4.1.1 state wording, 4.1.2 (10-minute recommended maximum, "MUST deny the request", SHOULD revoke), 4.1.3 identical redirect_uri, 10.12 "MUST contain a non-guessable value"; RFC 9700 2.1 open redirectors and CSRF rule, 2.1.1 PKCE rules, "Currently, S256 is the only such method", 4.2.4 codes invalidated after first use, 4.11.1 "Clients MUST NOT expose open redirectors"; RFC 7636 verifier 43-128 characters, 32-octet sequence giving 43 characters (all read in the rfc-editor text versions). OWASP cheat sheet: one-time CSRF tokens in state bound to the user agent, PKCE alternative. Node docs (crypto.md source of nodejs.org/api/crypto.html): timingSafeEqual "An error is thrown if a and b have different byte lengths".
- Code: ran signState/verifyState locally (Node): valid state accepted; reuse, other session cookie, tampered signature, malformed and missing state all rejected. PKCE snippet gives a 43-character verifier. Length check before timingSafeEqual is correct.
- Wasi: ads.js signState (c, e = 15 min, n = 8 random bytes, HMAC-SHA256 with JWT_SECRET), readStateData (length check + timingSafeEqual, expiry), callback reads state before exchangeAdsCode, redirectUri from APP_URL; leadAds.js uses the same signState/readStateData. partner.js: findConnectApp `$2 = any(pa.redirect_uris)`, INVALID_LINK with no redirect (and signup.js initPartner shows "This connect link does not work"), /authorize requireRole('Admin'), 32-byte code, sha256 stored, CODE_LIFETIME_MS 10 min, state returned via withParams, /token checks secret (constant time), partner, redirect_uri, expiry, used_at; reuse revokes the issued key; apiKeysRepo.create. Settings > Developer / API: index.html line ~1702.

Changes
- Wasi section: "Two places in Wasi follow these rules today" -> "apply parts of this today, in different ways", and added that the ads state is not tied to a browser session and not limited to one use. The old wording implied Wasi's ads state meets the post's own binding and single-use advice; ads.js shows it does not.
- Attack step 1: "stops just before the provider redirects back" -> "stops their browser from following the redirect back to your app ... valid, unused callback URL" (the provider does redirect; the attacker just does not let it complete).
- Removed "sometimes called account mix-up": "mix-up attack" is a different, named attack in RFC 9700 section 4.4; replaced with CSRF against the callback plus RFC 6749's data example.
- RFC 9700 CSRF sentence: added the OpenID Connect nonce alternative (the RFC lists it) and RFC 6749's own suggestion of a session-cookie hash, which the example uses.
- PKCE: confidential clients "SHOULD" -> "recommends it" (RFC 9700 says RECOMMENDED).
- Sources: added the Node.js timingSafeEqual doc; all other sources opened today and support the post.

- Lead edit (2026-12-21): removed the paragraph describing Wasi's Meta ads / Lead Ads state handling. A public post should not describe a weakness in our own product; the hardening is raised with the owner instead. The Wasi section now covers only Connect with Wasi.
