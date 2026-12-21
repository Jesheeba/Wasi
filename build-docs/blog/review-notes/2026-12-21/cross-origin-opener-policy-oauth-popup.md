# Notes: cross-origin-opener-policy-oauth-popup (topic 172)

## (a) Wasi claims and where each was verified
- Wasi's Express server uses helmet with `crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' }`: server/src/app.js lines 134-137 (helmet 8.3.0, server/package.json line 27).
- Wasi onboarding opens Meta's Embedded Signup in a popup via `FB.login`: embeddedSignup.js (repo root; FB.login with config_id / response_type 'code', postMessage `WA_EMBEDDED_SIGNUP` listener), product-notes and get-whatsapp-business-api-india post ("Embedded Signup is Meta's own pop-up").
- Nothing about any Wasi outage, incident or timeline is in the post (the app.js comment describes one; deliberately left out per the brief).

## (b) Platform facts NOT in facts.md (official source + sentence supported)
- COOP decides whether a document opened with `Window.open()` joins the opener's browsing context group or a new one; in a new group "any references between the new document and its opener are severed"; such a document "can't access it using `window.opener`". https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Opener-Policy ("Why does COOP same-origin cause it?").
- COOP values and meanings (`unsafe-none` default, `same-origin`, `same-origin-allow-popups` keeps popups in the group if they have `unsafe-none`, `noopener-allow-popups`); `same-origin-allow-popups` is for pages that "open and retain a reference to trusted cross-origin documents", e.g. OAuth or payments. Same URL (table, "How do you fix it?"). Note: MDN gives OAuth/payments as the example use, not as a formal "recommendation"; the post says "meant for" / "giving ... as the example".
- helmet defaults: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin` set by default; COEP "not set by default"; option `crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" }`; `false` disables a header. https://github.com/helmetjs/helmet
- COEP governs loading cross-origin `no-cors` subresources incl. iframes; values `unsafe-none` (default), `require-corp`, `credentialless`; cross-origin isolation needs COEP require-corp/credentialless plus COOP same-origin; page does not mention popups. https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy
- CORP tells the browser to block `no-cors` cross-origin/cross-site requests to the resource; values same-site/same-origin/cross-origin; page does not mention window.open or popups. https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Resource-Policy
- Embedded Signup opener listens with `window.addEventListener('message', ...)`, returns unless `event.origin` ends with `facebook.com`, checks `type === 'WA_EMBEDDED_SIGNUP'`, `FINISH` event on completion. https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation

## (c) Unsure / for review
- Whether the Facebook Login / Embedded Signup popup pages send COOP `unsafe-none` or none (required for `same-origin-allow-popups` to keep them in the group). Not checked against live response headers; the post does not claim it.
- "same-origin-allow-popups keeps what same-origin gives against pages that open you" is inferred from MDN's "similar to same-origin" wording; the post avoids stating it outright beyond "Like same-origin, but ...".
- `noopener-allow-popups` row is kept neutral ("not the tool for this case"); its exact effect on popups the page opens was not confirmed.
- DevTools steps (Network > document > Response Headers; `window.opener` in the popup console) and the curl / nginx lines are general tooling knowledge, not from an official source; the nginx `always` flag and the "reload the opener after deploying" advice should be sanity-checked.
- Example host `app.example.com` and the `/onboarding` path are placeholders.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (1,333 words, 0 issues), cross-post ok.

Open items resolved
- Popup must send unsafe-none / no COOP: confirmed on MDN COOP: same-origin-allow-popups "allows the opening of documents using Window.open() in the same BCG if they have a COOP value of unsafe-none"; window.open rule 2; unsafe-none "is the default value". Not confirmed for Meta's pages: a curl of facebook.com/dialog/oauth with a dummy app id returned an error page with `cross-origin-opener-policy: same-origin-allow-popups` on one URL and `unsafe-none` on another, so nothing about Meta's headers can be stated. Added a paragraph stating the condition, that only the provider controls it, and to read the popup's own headers if opener is still null.
- Protection against cross-origin openers: MDN's window.open table (opener unsafe-none -> opened same-origin-allow-popups: New; same-origin-allow-popups row: "Same if same-origin"). Added one sentence citing "MDN's table".
- window.opener null: MDN Window.opener page: "Having a Cross-Origin-Opener-Policy header with a value of same-origin prevents setting opener" (listed under cases where it stays null). Added that sentence and the source.
- Applied at navigation: HTML Standard (browsers.html): "A Document's cross-origin opener policy is derived from the" COOP response headers; navigationCOOP comes from the navigation params. Reload sentence now cites it.
- nginx: https://nginx.org/en/docs/http/ngx_http_headers_module.html: add_header applies only to 200, 201, 204, 206, 301, 302, 303, 304, 307, 308 unless `always`; inherited only if the current level has no add_header. Line kept; added a short explanation of `always` and the inheritance trap.

Also confirmed (no change): MDN COOP intro, "any references between the new document and its opener are severed", "can't access it using window.opener", values table, OAuth/payments example, cross-origin isolation needs COOP same-origin + COEP require-corp/credentialless; MDN COEP (no-cors, iframes, no mention of popups); MDN CORP (no-cors, no mention of windows or navigation); helmet README (COOP same-origin and CORP same-origin by default, COEP not set by default, `crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" }`, `false` disables); Meta implementation page (origin `endsWith('facebook.com')`, `WA_EMBEDDED_SIGNUP`, FINISH in the payload table).
- Wasi: server/src/app.js line 134-136 `helmet({ ..., crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' } })`; embeddedSignup.js opens Embedded Signup via FB.login. No incident story in the post.

Changes
- "there is no error in either console" -> "nothing in either console points at the cause" (browsers can log COOP-related messages; not verifiable as "none").
- "fails the same way on every browser" -> "for every user and every machine" (not every browser supports COOP).
- "Teams frequently add helmet and switch off only its CSP" -> conditional "If you add helmet and switch off only its CSP" (unsourced frequency claim).
- Added the popup-side condition paragraph and the "check the popup's own headers" step (see above).
- Origin check: Meta's sample uses a suffix match (`endsWith('facebook.com')`); post now says so and suggests comparing exact expected origins.
- Sources: added MDN Window.opener, the HTML Standard and nginx docs; all opened today.
