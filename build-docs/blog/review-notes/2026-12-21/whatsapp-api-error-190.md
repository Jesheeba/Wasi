# Notes: whatsapp-api-error-190 (topic 167)

## (a) Wasi claims and where each was verified
- Hub API users never hold a Meta token; they authenticate with a Wasi API key: marketing/developers.html line 146.
- A bad Wasi key returns 401 `invalid_api_key`: developers.html line 211 ("The key is wrong, revoked or deleted") and line 781.
- Meta refusing a send returns 502 `send_failed` with Meta's error in `metaError`: developers.html lines 233-240 and 803.
- Support page exists in the CRM nav (Business > Support): build-docs/blog/product-notes.md line 94.
- Deliberately NOT claimed: that Wasi alerts the user or shows a reconnect button on a 190. Settings > WhatsApp shows "Active" for a connected number and only offers "Connect WhatsApp" when not connected (app.js ~15445-15470), and Wasi's internal 190 alert (services/alertRunner.js lines 203-222) goes to Wasi ops and depends on alerting env vars, so neither is described.

## (b) Platform facts NOT in facts.md (official URL + sentence it supports)
- Code 190 "Your access token has expired", solution "Get a new access token"; code 10 "Permission is either not granted or has been removed"; code 200 when no access token was provided / Advanced access missing; `error_subcode` "Deprecated. Will not be returned in v16.0+ responses": https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes (read as .md 2026-12-21). Supports "What does an error 190 response look like?", checklist step 6 and FAQ 3.
- Error JSON shape (message, type, code, error_subcode, fbtrace_id); OAuthException with no subcode = "the login status or access token has expired, been revoked, or is otherwise invalid"; subcodes 458 App Not Installed, 459 User Checkpointed, 460 Password Changed, 463 Expired, 464 Unconfirmed User, 467 Invalid Access Token; include fbtrace_id when reporting a bug: https://developers.facebook.com/docs/graph-api/guides/error-handling/. Supports the subcode table.
- Example messages: "Error validating access token: Session has expired on Wednesday, 14-Feb-18 18:00:00 PST." (190/463), "The session is invalid because the user logged out." (190/460, sent "when a person logged out of your app or changed their password"), "User {user-id} has not authorized application {your-app-id}." (190/458): https://developers.facebook.com/docs/facebook-login/guides/%20access-tokens/debugging (the URL with the encoded space is the one that resolves; without it the page 404s). Supports the example JSON and the message clues.
- debug_token `error` object "any error a Graph API request would return because of the token", is_valid, expires_at, app_id: https://developers.facebook.com/docs/graph-api/reference/debug_token/.
- User tokens from API setup expire within hours; revoke "revokes every token for the system user across all apps"; system users under Users > System users: https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens.

## (c) Unsure / for review
- Whether current Cloud API 190 responses include `error_subcode` (WhatsApp page says deprecated since v16.0; Graph guide still lists subcodes). The post tells readers to handle `code` alone and treat subcode as a bonus.
- The example JSON is assembled from Meta's Facebook Login debugging example; a Cloud API 190 may be worded differently and may include `error_data`.
- 459/464 "log in at facebook.com" is from the Graph error-handling guide's recommended actions.
- Customer removing a tech provider's access invalidating the business token, and the need to redo Embedded Signup: reasonable inference, not stated on the opened pages.
- The JS snippet uses placeholder functions (`pauseSending`, `alertOnCall`); it is illustrative.
- Sibling post link /blog/whatsapp-cloud-api-access-token is in this batch.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (1,216 words, inside the 900-1,300 fix-post range), cross-post ok.

Checked and confirmed (no change needed)
- 190 "Your access token has expired" / "Get a new access token"; 10 "Permission is either not granted or has been removed"; 200 "No access token was provided"; 200-299 permission; error_subcode "Deprecated. Will not be returned in v16.0+ responses."; "build your app's error handling logic around code and details"; save fbtrace_id for Direct Support: WhatsApp error-codes page (.md, read today). Note: Meta's own example on that page still includes an error_subcode, so "may not include" is the honest wording.
- Subcode names exact: 458 App Not Installed, 459 User Checkpointed, 460 Password Changed, 463 Expired, 464 Unconfirmed User, 467 Invalid Access Token; 459/464 action "log in at https://www.facebook.com"; no-subcode sentence; include fbtrace_id when reporting a bug: Graph error-handling guide.
- Example body (190/463, "Session has expired on Wednesday, 14-Feb-18 18:00:00 PST."), 460 "logged out ... or changed their password", 458 "revokes authorization or has never authorized": Login debugging page (encoded-space URL).
- debug_token error object "Any error that a request to the graph api would return due to the access token": debug_token reference.
- Revoke "revokes every token for the system user across all apps", Users > System users: access-tokens page. Advanced access missing -> error 200: permissions page.
- Wasi: "You never handle a Meta access token" (marketing/developers.html l.146); 401 invalid_api_key (developers.html l.211, middleware/requireApiKey.js); 502 send_failed with metaError (developers.html l.233-240, 803; server/src/routes/apiV1Messages.js l.201-205). A Meta 190 is not in TRANSIENT_META_CODES (utils/metaSendThrottle.js), so it is not queued as 202 but marked failed and returned as 502 send_failed with Meta's error object in metaError (services/messagingService.js). Support page with New Ticket exists (index.html #view-support, nav "Support").

Changes
- Example JSON now labelled as Meta's general Graph API example from the access-token debugging guide, not a WhatsApp sample; added that Cloud API errors also carry error_data.details, and a bullet for details (Meta recommends handling on code + details).
- error_subcode wording per the lead: "may appear on Graph API calls, but WhatsApp Cloud API responses may not include them", quoting the deprecation note. Same caveat added above the subcode table.
- 463 row "What happened" now Meta's own description (expired, revoked or otherwise invalid), not "reached its expiry time".
- debug_token snippet: removed `Bearer <APP_ID>|<APP_SECRET>` (not shown by Meta); now a working token in the header with one sentence on the documented options (system user token in Meta's WhatsApp examples; app access token for the same app per the reference).
- Revoked system-user tokens -> 190 softened to "a likely source of 190", tied to Meta's 467 description.
- Cut checklist step 5 and the "Customer removed access" fix (redo Embedded Signup) and the FAQ mention: not stated on any Meta page opened. Meta's manage-accounts page does say clients can unshare their accounts with a partner, but not what error follows or that Embedded Signup must be redone.
- Step "Is it really 190?": added code 0 ("We were unable to authenticate the app user"), which Meta says typically means an expired or invalidated token; 200 described as Meta does (no token provided; 200-299 permissions).
- Removed "Most 190s are solved by the first two" (unsourced frequency claim).
- Wasi paragraph: "If the code in metaError is 190, Meta refused the token behind your connected number", "raise a ticket from the Support page" (matches the New Ticket button). No claim that a live 190 was observed.
- FAQ 2 and 3 aligned with the body; key takeaway "burn through thousands of sends" -> "fail thousands of sends in a row" (failed sends are not consumed).
- "reassign the app and WhatsApp account" -> "the WhatsApp and Messaging accounts" (Meta requires both for Employee system users).
- Sources: added the WhatsApp permissions page; retitled the error-codes and debugging sources.
