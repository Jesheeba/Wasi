# Notes: whatsapp-embedded-signup-oauth (topic 164)

## (a) Wasi claims and where each was verified
- Wasi is a Tech Provider: CLAUDE.md, Embedded Signup follow-up entries ("Live, Tech Provider, both permissions approved").
- Button at Settings > WhatsApp > Connect WhatsApp: app.js line 15469 (`settings-connect-wa-btn`); product-notes.md line 34.
- Browser gets app ID and configuration ID from the server, "not secrets": server/src/routes/onboarding.js lines 27-35 (`GET /config`, comment "Not secrets").
- FB.login with `config_id`, `response_type: 'code'`, `override_default_response_type: true`, Business app `featureType`: embeddedSignup.js lines 415-417 and 457.
- Listener accepts only origins ending in facebook.com: embeddedSignup.js line 159.
- Merges fields from every WA_EMBEDDED_SIGNUP event: embeddedSignup.js line 186 (`Object.assign(sessionData, parsed.data)`).
- Waits a few seconds for a finish event after the code, then posts the code with or without IDs: embeddedSignup.js line 270 (`FINISH_GRACE_MS = 5000`) and lines ~525-553 (CANCEL/ERROR still stop it; otherwise returns code + whatever IDs arrived).
- Account taken from the logged-in session, not the body: onboarding.js line 121 (`const clientId = req.clientId`, comment: "clientId comes from the JWT ... never the body").
- Exchanges the code with the app secret on the server: onboarding.js line 147; server/src/utils/metaClient.js `exchangeCodeForToken` lines 90-104.
- Fills missing IDs from debug_token and the phone numbers list: onboarding.js line 159; server/src/services/wabaConnectionService.js lines 35-92; metaClient.js `debugToken` (136) and `listPhoneNumbers` (163, fields include is_on_biz_app, platform_type).
- More than one account, or an ambiguous set of numbers, is held for a person to pick: wabaConnectionService.js lines 48-56 (`multiple_wabas`) and 83-89 (auto-resolve only on exactly one is_on_biz_app match, else `multiple_phone_numbers`).
- Subscribes, checks is_on_biz_app, registers with a random 6-digit PIN only when not on the Business app: wabaConnectionService.js lines 102, 133-141.
- Token stored encrypted with AES-256-GCM: wabaConnectionService.js line 151; server/src/utils/encryption.js line 14.
- Syncs existing templates after connect: wabaConnectionService.js line 164.

## (b) Platform facts NOT in facts.md (official URL + the sentence it supports)
All read on 2026-12-21 as raw Markdown (`<page>.md`).
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation
  - FB.login options `config_id`, `response_type: 'code'`, `override_default_response_type: true`, `extras: { setup: {} }`; listener filters `event.origin.endsWith('facebook.com')` and `type === 'WA_EMBEDDED_SIGNUP'` -> browser code section.
  - IDs and code are returned "only if the domain of the page that spawned the flow is listed in the Allowed domains and Valid OAuth redirect URIs fields"; only HTTPS domains -> sentence after the code.
  - Finish payload fields (phone_number_id, waba_id, business_id, optional page_ids/catalog_ids etc.), event values FINISH / FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING, CANCEL with current_step (example PHONE_NUMBER_SETUP), ERROR with error_message, error_code, session_id, timestamp ("Include this ID if you contact support") -> events table and the support tip.
  - "both clicking Finish and closing the popup ... are considered successful onboarding ... The exchangeable token code is returned to your response callback only when the customer clicks Finish." -> first bullet under the table.
  - "The exchangeable token code has a time-to-live of 5 minutes" -> takeaways, exchange section, FAQ 2.
  - "You must be subscribed to the account_update webhook, as this webhook is triggered whenever a customer successfully completes the Embedded Signup flow" -> end of sequence section.
  - FB.init version: "Set this to the latest API version: v27.0" -> v27.0 in snippets.
  - Banner: "Embedded Signup v2 and v3 were deprecated on October 15, 2026 ... Sessions that request them now run as v4."
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider
  - "Perform all of the requests described below using server-to-server requests. Do not use client-side requests." -> exchange section.
  - GET /oauth/access_token with client_id, client_secret, code returns `{access_token, token_type: "bearer"}`, a "business integration system user access token" -> exchange snippet and response sentence.
  - POST /<WABA_ID>/subscribed_apps returns `{success: true}` -> subscribe step.
  - Register: `messaging_product`, `pin`; "Set this value to a 6-digit number. This will be the business phone number's two-step verification PIN." -> register step.
  - Step 6, customer adds a payment method in WhatsApp Manager, then "they are fully onboarded" -> sequence step 11.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
  - featureType `whatsapp_business_app_onboarding` in extras; "On v5, WhatsApp Business app onboarding is on by default, so featureType is not needed" -> Coexistence bullet.
  - FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING example `data: { waba_id }` only; waba_id "is the same numeric ID that identified the client's WhatsApp Business account before the conversion. Continue using this ID" -> Coexistence bullet, FAQ 3.
  - "skip the phone number registration step, as the number is already registered" -> register step, FAQ 4.
  - "If is_on_biz_app is true and platform_type is CLOUD_API, the business phone number is able to use Cloud API and the WhatsApp Business app" -> register step.
  - Subscribe to account_update, history, smb_app_state_sync, smb_message_echoes; "you have 24 hours to synchronize their messaging history, otherwise they must be offboarded and they must complete the flow again"; "advise them to keep the WhatsApp Business app open" -> Coexistence extras, worked example.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-accounts
  - debug_token with `input_token`, `granular_scopes` entries with `scope` and `target_ids`; "IDs for the most recently onboarded Messaging accounts appear first"; example authenticates with a System User token -> discovery section.
- https://developers.facebook.com/docs/graph-api/reference/debug_token
  - An app access token or an app developer's user access token "for the app associated with the input_token being inspected is required" -> "also accepts an app access token for the app the token belongs to".
- https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-phone-numbers
  - GET /<CUSTOMER_WABA_ID>/phone_numbers with the business token -> phone number step.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions
  - Latest Embedded Signup version v5; v2/v3 deprecated 15 Oct 2026 and served as v4 -> Coexistence bullet (v5 remark).

## (c) Unsure / for review
- "The code and the event travel separately ... gives no order": Meta documents two returns but never states an order; written as advice.
- Meta's docs now call the WABA a "Messaging account" (waba_id "now denotes their Messaging account ID"); the post keeps "WhatsApp account"/WABA wording for readers. Check the reader is not confused.
- debug_token curl uses `Authorization: Bearer <APP_ID>|<APP_SECRET>`; Wasi passes the app token as the `access_token` query parameter instead. Both are app access tokens; the header form was not tested.
- Worked example (Coimbatore clinic-software team) is illustrative, not a customer.
- For the lead, not in the post: Wasi's embeddedSignup.js pins FB.init to v25.0 while Meta now says v27.0 is latest; and onboarding.js additionally calls `fb_exchange_token` after the code exchange, which Meta's Tech Provider guide does not mention for business tokens (business tokens default to never expire per the Facebook Login for Business page). Neither is described in the post.
- Internal links to sibling posts /blog/facebook-login-for-business-config-id, /blog/whatsapp-cloud-api-access-token, /blog/cross-origin-opener-policy-oauth-popup resolve only once those posts are `ready`.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (1,968 words, 0 issues), cross-post ok. While the config_id sibling was still a draft the checker flagged /blog/facebook-login-for-business-config-id as broken; it resolves now that both are ready.

Confirmed (Meta pages read as raw .md on 2026-12-21; no change needed)
- v27.0 as the latest version for FB.init (placeholder table), 5-minute code TTL, Finish vs closing on the final screen ("The exchangeable token code is returned ... only when the customer clicks Finish"), account_update "triggered whenever a customer successfully completes", Allowed domains + Valid OAuth redirect URIs + HTTPS only, ERROR fields and "Include this ID if you contact support", CANCEL current_step: embedded-signup/implementation.
- v2/v3 deprecated 15 Oct 2026 and served as v4 (also requests with no or invalid version); v5 latest: embedded-signup/versions.
- Server-to-server only; GET /oauth/access_token response {access_token, token_type: bearer} = business integration system user token; subscribed_apps {success: true}; register 6-digit PIN = two-step verification PIN; step 6 payment method then "fully onboarded": onboarding-customers-as-a-tech-provider.
- FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING example with waba_id only; same numeric ID; skip registration; is_on_biz_app true + CLOUD_API meaning; the four webhook fields in App Dashboard > WhatsApp > Configuration; 24-hour sync window; "keep the WhatsApp Business app open": onboarding-business-app-users.
- granular_scopes "IDs for the most recently onboarded Messaging accounts appear first"; Meta's example uses a System User token in the header: solution-providers/manage-accounts.
- debug_token needs "an app access token or an app developer's user access token for the app associated with the input_token": graph-api/reference/debug_token (WebFetch).
- GET /<WABA_ID>/phone_numbers with the business token: solution-providers/manage-phone-numbers (page title "Client phone numbers").
- Code-vs-event order: Meta documents two returns and no order; the post words it as advice ("Store whatever arrives"). Kept.
- Wasi: GET /api/onboarding/config returns META_APP_ID/META_CONFIG_ID ("Not secrets") (onboarding.js 27-35); FB.login config_id, response_type code, override true, extras featureType whatsapp_business_app_onboarding (embeddedSignup.js 415-457); origin endsWith facebook.com (159); Object.assign merge (186); FINISH_GRACE_MS 5000 then returns code with or without IDs, CANCEL/ERROR stop (528-552); clientId from JWT not body (onboarding.js 121); exchangeCodeForToken; discoverWabaAndPhoneNumber with multiple_wabas / multiple_phone_numbers held for manual resolution (wabaConnectionService.js 48-89); subscribeAppToWaba, is_on_biz_app check, crypto.randomInt 6-digit PIN only when not on the Business app (102-141); encrypt() AES-256-GCM (encryption.js 13-14); syncTemplates (164); Settings > WhatsApp Connect WhatsApp button (app.js renderWhatsAppSettings, #sec-view-whatsapp). Post does not mention Wasi's FB.init version or its fb_exchange_token step.

Changes
- Sequence step 3: v4 is "Phone Number First" (version-4 page), so the number is entered and verified before assets are picked. Reordered.
- Events table: now stated as v4 (implementation page), and the FINISH row says asset arrays appear "when the customer selected them" (dataset_ids is always present, so "only if selected" was too broad).
- Added a fourth bullet on v5: Business app onboarding on by default and the finish event carries messaging_account_ids in place of waba_id, plus phone_number_id and is_on_biz_app (version-5 page). Readers copying the v4 listener onto v5 would otherwise read an undefined waba_id. FAQ 3 now says "on v4". Added the version-5 page to sources.
- Messaging account naming: Meta's v5 model gives "WhatsApp account (WAAC)" a different meaning (holds the phone number) from the Messaging account (waba_id). The draft called the WABA "the WhatsApp account" and said target_ids hold "WhatsApp account IDs", which is now wrong. The discovery section now says WABA, explains Meta's Messaging account name once, and says target_ids hold WABA IDs.
- debug_token curl: header changed from `Bearer <APP_ID>|<APP_SECRET>` (untested form, puts the raw secret in a shell history line) to `Bearer <APP_ACCESS_TOKEN>`, with "keep that credential out of the URL".
- Exchange snippet: added a check that `code` is a non-empty string and a comment that the URL carries the app secret (server-side only, never logged). Added "Graph API v27.0, the latest version on Meta's pages at the time of writing (December 2026)" since the snippets hardcode it.
- Browser snippet: the no-code message said "Signup was not completed", which contradicts Meta's rule that closing on the final screen is a completed signup without a code. Now tells the person to run it again and click Finish.
- Worked example labelled "An illustrative case, not a real customer".
- Source titles corrected to the pages' real titles (Manage Messaging accounts; Client phone numbers).
