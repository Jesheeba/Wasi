# Notes: facebook-login-for-business-config-id (topic 169)

## (a) Wasi claims and where each was verified
- App ID and configuration ID kept in server environment variables and handed to the logged-in browser from a small endpoint, "neither is a secret": server/src/routes/onboarding.js lines 27-35 (`GET /config` returns `META_APP_ID`, `META_CONFIG_ID`; comment "Not secrets - safe to expose to an authenticated client").
- App secret stays on the server, code exchanged there: server/src/utils/metaClient.js `exchangeCodeForToken` lines 90-104 (uses `META_APP_SECRET`); onboarding.js line 147.
- FB.login uses `config_id`, `response_type: 'code'`, `override_default_response_type: true`, no `scope`: embeddedSignup.js lines 415-417 (options object has no `scope` key).
- Connect WhatsApp button exists: app.js line 15469.

## (b) Platform facts NOT in facts.md (official URL + the sentence it supports)
All read on 2026-12-21 as raw Markdown (`<page>.md`).
- https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business
  - "the preferred authentication and authorization solution for tech providers"; configuration = access token type, assets, permissions -> first section.
  - "You can create multiple configurations and present them to different sets of users." -> first section, worked case.
  - Requirements: business type app or supported use case; Advanced Access to serve businesses you don't own; "All permissions that your app asks for during login must be granted by your app user or your app won't be granted any permissions."; email/public_profile not on their own; FAQ: advanced access to public_profile required before going live -> "Before you start", symptom table.
  - Comparison table (access inherited vs explicitly delegated; personal account vs business portfolio; short-lived vs "Defaults to never expire"; implicit by default vs "Authorization Code grant only"; invalidation paths Business Integrations vs Business Settings > Integrations > Connected apps) -> token-type table.
  - "If you select System-user access token, your app receives a business integration system user access token and your app users are required to log in using a business portfolio." -> step 5.
  - config_id "has replaced scope (which should not be used)", response_type code "since business integration system user access tokens require the authorization code grant type", override "must be set to true. When true, any response types passed in the response_type will take precedence over the default types." -> config_id section, FAQ 2-3.
  - Troubleshooting: "Config ID is invalid"; "invoked with an incorrect response_type"; rollback: "Facebook Login does not support the config_id parameter and you need to replace the config_id parameter with the scope parameter" -> symptom section.
  - Code exchanged by a server-to-server call -> end of config_id section.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation
  - Client OAuth settings toggles (six named), Allowed domains + Valid OAuth redirect URIs, HTTPS only -> "Before you start", last table row.
  - "Create from template ... WhatsApp Embedded Signup Configuration With 60 Expiration Token ... most commonly used permissions and access levels"; custom: select the "WhatsApp Embedded Signup" login variation; Catalogs example "your customers will likely abandon the flow at the catalog selection screen" -> creation steps.
  - FB.init version: "you won't be relying on the SDK's methods to perform API calls. Set this to the latest API version: v27.0" -> version section.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-4
  - New configuration + selecting products "will automatically set you to v4"; Step 2 "Select Embedded Signup as the login variation"; "the flow automatically selects all necessary permissions and assets. You will need advanced access for all permissions"; Cloud API row: WhatsApp account (WAAC), Messaging account, whatsapp_business_management, whatsapp_business_messaging -> step 4.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions
  - Latest version v5; `extras: { version: "v5" }`; v2/v3 deprecated 15 Oct 2026, served as v4; "Check a launch config" in WhatsApp > Embedded Signup Builder -> version section.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens
  - "If you are a Tech Provider, use a Business Integration System User access token"; to generate one "you must implement Embedded Signup (configured with Facebook Login for Businesses) and exchange the code" -> paragraph after the table.

## (c) Unsure / for review
- The template name contains "60 Expiration Token"; the post quotes the name only and does not state a lifetime for it.
- The implementation page says "WhatsApp Embedded Signup" login variation, the version-4 page says "Embedded Signup"; the post gives both.
- Symptom table rows 2, 3, 5 and 6 are inferences from Meta's requirements (not Meta-published error texts); rows 1 and 4 follow Meta's troubleshooting list and the all-permissions rule.
- "Without it you cannot count on getting a code" is a reading of Meta's precedence sentence, not a quoted rule.
- Pune agency case is illustrative, not a customer.
- Link /blog/whatsapp-embedded-signup-oauth and /blog/whatsapp-cloud-api-access-token resolve only once those posts are `ready`.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (1,678 words, 0 issues), cross-post ok (all internal links resolve).

Confirmed (Meta pages read as raw .md on 2026-12-21; no change needed)
- Template name "WhatsApp Embedded Signup Configuration With 60 Expiration Token" and "most commonly used permissions and access levels"; custom configuration uses the "WhatsApp Embedded Signup" login variation; Catalogs abandonment quote; the six Client OAuth toggles; Allowed domains / Valid OAuth redirect URIs, HTTPS only; FB.init "you won't be relying on the SDK's methods ... Set this to the latest API version: v27.0": embedded-signup/implementation.
- "Select Embedded Signup as the login variation"; selecting products "will automatically set you to v4"; "the flow automatically selects all necessary permissions and assets. You will need advanced access for all permissions"; Cloud API row WAAC + Messaging account + the two WhatsApp permissions: embedded-signup/version-4.
- v5 latest; v2/v3 deprecated 15 Oct 2026, served as v4; WhatsApp > Embedded Signup Builder > Check a launch config shows "the version, products and session info version": embedded-signup/versions.
- "preferred authentication and authorization solution for tech providers"; configuration = token type, assets, permissions; multiple configurations for different sets of users; requirements (business type app or use case, all-or-nothing grant, email/public_profile not alone, Advanced Access for businesses you don't own); comparison table (delegated vs inherited, business portfolio vs personal account, "Defaults to never expire" vs short-lived, authorization code only vs implicit by default, both revocation paths); system-user type requires logging in with a business portfolio; config_id "has replaced scope (which should not be used)", response_type code reason, override "must be set to true"; troubleshooting "Config ID is invalid" and "incorrect response_type"; rollback "Facebook Login does not support the config_id parameter"; FAQ "advanced access to the public_profile permission is required ... before they go live": facebook-login/facebook-login-for-business.
- Tech Provider should use a Business Integration System User token, generated by implementing Embedded Signup with Facebook Login for Business and exchanging the code: whatsapp/access-tokens.
- Symptom table: header column is "Likely cause"; only the two rows above are Meta's troubleshooting causes, and the lead-in says the rest follow from Meta's requirements. Kept.
- Wasi: GET /api/onboarding/config returns META_APP_ID and META_CONFIG_ID from env, comment "Not secrets" (onboarding.js 27-35); app secret only in metaClient.exchangeCodeForToken; FB.login options config_id, response_type 'code', override true, no scope (embeddedSignup.js 415-457). The post does not mention Wasi's FB.init version.

Changes
- "the only way to get one is to run Embedded Signup" -> Meta's own wording: to generate one "you must implement Embedded Signup (configured with Facebook Login for Business) and exchange the code".
- Step 4: Meta's v5 account model makes "WhatsApp account (WAAC)" and "Messaging account" two different assets; added one clause each saying what they hold (version-5 page, added to sources) so readers do not read "WhatsApp account" as the WABA. Assets bullet says "WhatsApp accounts" generically.
- Pune agency case labelled "An illustrative case, not a real customer"; the click-to-WhatsApp second configuration now selects that product (Pages, ad accounts, ads permissions) and notes Meta lists CTWA as limited availability at the time of writing (versions page product column).
- "Without it you cannot count on getting a code" was an inference; replaced with Meta's "must be set to true" plus "Treat it as required".
- Embedded Signup version bullet: "set in extras ... and by the products in your configuration" was loose. Now: set with `version` in extras; v2/v3 and requests with no or an invalid version are served as v4 (versions page).
