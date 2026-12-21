# Notes: get-whatsapp-business-api-india

## (a) Wasi product claims and where verified
- Signup steps "Create your account", "Choose your plan", "Connect WhatsApp": marketing/signup.html (wizard-step h2s, lines 128-225).
- Payment required before use; Growth ₹2,999/month; Meta charges billed by Meta: product-notes.md Company facts; marketing/signup.js ("Payment received. Next, connect WhatsApp.").
- Button "Connect WhatsApp Business Account" and "Skip for now": marketing/signup.js initStep3 (~lines 700-720).
- Settings > WhatsApp > Connect WhatsApp and the three "Before you start" lines (quoted exactly): app.js ~15594-15606.
- "its connect button opens this same Meta window" (Embedded Signup): embeddedSignup.js, signup.html step 3 text "Meta's official Embedded Signup flow".
- After connect Wasi registers the number, subscribes it to messages, syncs templates: server/src/services/wabaConnectionService.js (registerPhoneNumber with random PIN line ~140, subscribeAppToWaba line 102, templateSyncService.syncTemplates line 164).
- Blocker "not a full admin" and "number still with another provider ... Business Settings > WhatsApp Accounts > Partners": embeddedSignup.js not_authorized onProgress text (~line 392).
- Blocker "pop-up does not appear -> private window": embeddedSignup.js cached-session rejection (~line 362).
- Wasi is a Tech Provider (so the payment-method sentence applies): CLAUDE.md Embedded Signup follow-up ("Live, Tech Provider, both permissions approved").
- No time promise made for connecting (product-notes: only "It usually takes under a minute"; not quoted).

## (b) Platform facts NOT in facts.md (official URL + sentence supported)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers
  - Eligible numbers "be owned by you", "have a country and area code (short codes are not supported)", "be able to receive voice calls or SMS" -> "A phone number that qualifies" list.
  - "Numbers already in use with WhatsApp cannot be registered unless they are deleted first." and banned numbers "must be unbanned via the appeal process first" -> personal WhatsApp / banned bullets.
  - Phone types table: Mobile "(recommended)"; Fixed line SMS OTP "Not Recommended", Voice OTP "Standard", action "disable call forwarding or IVR features", "Enable International reception of SMS/Calls" -> landline advice and verification-code blocker.
  - "You must set a two-step verification PIN when registering a business phone number." -> "Meta requires a two-step verification PIN on every registered business number."
  - "New business portfolios are initially capped at two registered business phone numbers." ... verified or 2,000 limit -> cap 20 -> "More numbers" bullet.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/display-names
  - "You must provide a display name when registering a business phone number." -> display name section.
  - Verification happens automatically "When you reach a higher messaging limit"; rejected -> edit or appeal -> display name section.
  - "You can change a display name 10 times per 30-day period. After the display name change is approved, you have 14 days to re-register" -> display name section and last blocker.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview
  - Flow "automatically generates all WhatsApp assets that the platform needs" -> answer-first "Meta creates your WhatsApp account during that same window".
  - Business customers "own all of their WhatsApp assets" and have full WhatsApp Manager access, "you cannot restrict this access" -> takeaways, table row, FAQ 5.
  - Tech Providers: "your onboarded business customers must add a payment method to their Messaging account" -> payment section and table.
  - Solution Partners "must share your line of credit with any customers" -> table column "partner shares its line of credit and bills you" (the "bills you" part is an inference: the partner pays Meta on its credit line).
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/default-flow
  - Screens: Authentication, Authorization, Phone number addition (errors 3441069 / 3441070 when the number is already in use), Phone number verification (text message or call), Business asset selection / creation, Permissions review, Success -> "What does each screen ask" list.
  - Coexistence path: business profile screen, QR code verification, business information confirmation with time zone -> coexistence paragraph.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started
  - Direct route: create app in App Dashboard with WhatsApp use case, generate access token, set up webhook endpoint -> route table and paragraph.

## (c) Unsure (also in claims_to_check)
- Screen order: default-flow page describes v4 and says the latest is v5; Wasi's window may show a different order.
- Display name guidelines Help Centre article could not be read (fetch returned only the title), so no naming rule is stated.
- Business verification documents/steps not confirmed (facts.md).
- Worked example (diagnostic lab) is illustrative; template approval "Tuesday" is within Meta's "up to 24 hours", not a promise.

## Review (agent review: fact, product, SEO), 2026-12-21

### Changes made
- Status set to ready; reviewed_by/reviewed_on filled; claims_to_check emptied (each item resolved below).
- Description reworded ("blockers that stop most people" -> "how to fix common blockers"): unsupported "most people" claim removed. 143 chars.
- Opening: dropped "four things" framing (a portfolio can be created inside the window); dropped "the blockers that stop most people".
- Removed "Most failed setups fail on preparation" (unsupported statistic-like claim).
- Coexistence bullet: added app version 2.24.17+ and that linked devices are unlinked and can be re-linked (facts.md section 9).
- Display name: "checked against those guidelines" -> "Meta checks the name automatically when your number reaches a higher messaging limit" (exact doc wording).
- Payment section: "before you can send" removed (not in Meta's sentence); now "Meta says its customers must add a payment method to their own WhatsApp Messaging account". Cost post link text "real monthly bills" -> "three example monthly bills" (the cost post uses illustrative bills).
- Table: row "Who pays Meta" -> "How Meta's charges are paid"; Solution Partner cell "shares its line of credit and bills you" -> "The partner shares its line of credit with you during onboarding" (Meta's wording; "bills you" was an inference). Good-fit cell adjusted to match. "webhook server to receive messages" -> "webhook endpoint to receive updates" (get-started wording).
- Embedded Signup section rewritten as an unordered list of what the window asks for, with "the order of the screens you see can vary": Meta's default-flow page documents v4 (phone number first) and says the latest is v5; Wasi's in-app guide describes login, then business and number. Order not asserted.
- Error 3441069/3441070 now attributed to the standard path for a number "already in use on WhatsApp" (doc wording), not "in a way the flow cannot take over".
- Coexistence path: removed QR code and time-zone specifics. Meta's two pages disagree (default-flow lists a QR code screen and a time-zone screen; onboarding-business-app-users describes confirming inside the app with a verification code and no QR). Post now says only that it shows the Business app profile and asks you to confirm from the Business app on the phone (both pages support this).
- "provider then registers your number ... subscribes it" -> new numbers are registered; two-step PIN is required when registering (doc wording). Wasi step 3 now uses the in-app text: "sets up messaging on the number and syncs your existing templates".
- Business verification bullet: added that the 6,000 figure also needs an approved display name (facts.md section 6).
- Quality bullet reworded to "based on how people respond to your messages, including blocks and reports" (facts.md section 5).
- Worked example: labelled "not a real customer"; coexistence step now "confirms the connection from the Business app" (no QR); REQUIRED sentence added: replies the front desk sends from the WhatsApp Business app on the phone do not show up in Wasi today, with link to /blog/whatsapp-business-app-and-api-same-number; Tuesday line no longer asserts approval ("by now both should have a decision. Once they are approved...").
- Blockers: section heading "What blocks most businesses" -> "What blocks people"; "Facebook refuses" -> "may refuse"; removed the menu path "Business Settings > WhatsApp Accounts > Partners" (it is Wasi's own guidance text in embeddedSignup.js, not on an official Meta page I could open) and described it generically; display-name blocker: "edit the name in WhatsApp Manager" -> "edit the name"; 14-day rule now says the name goes back for review if missed (doc wording).
- Sources added: send-messages (quality) and pricing pages.
- Business verification documents: none listed (unchanged; facts.md item 4 still not confirmed).
- FAQ 3: added app version 2.24.17. FAQ 4: "a landline can work through a voice call" -> "for a landline, use the voice call option".

### Product checks (code)
- Signup wizard h2s "Create your account" / "Choose your plan" / "Connect WhatsApp": marketing/signup.html 129/189/225.
- "Connect WhatsApp Business Account", "Skip for now": marketing/signup.js 669-720. Growth ₹2,999: marketing/plans.js line 13.
- Settings "Connect WhatsApp" button: app.js 15469; three "Before you start" lines quoted exactly: app.js 15603-15605; "We set up messaging and sync your templates": app.js 15597.
- Payment before use: product-notes Company facts (unpaid-signup-block).
- Coexistence phone replies not in Wasi: product-notes Topic 1(b).

### Platform facts used that are NOT in facts.md (add to the fact sheet)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers : eligible number "owned by you", "country and area code (short codes are not supported)", can receive voice calls or SMS; "Numbers already in use with WhatsApp cannot be registered unless they are deleted first."; banned numbers "must be unbanned via the appeal process first"; Mobile recommended, Fixed line SMS OTP "Not Recommended", voice "Standard", "disable call forwarding or IVR features", "Enable International reception of SMS/Calls"; "You must set a two-step verification PIN when registering a business phone number."; "New business portfolios are initially capped at two registered business phone numbers", raised to 20 when verified or at a 2,000 limit. (read 2026-12-21)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/display-names : "You must provide a display name when registering a business phone number."; "When you reach a higher messaging limit, your business phone number's display name automatically undergoes verification."; rejected -> edit or appeal via Developer Support; "You can change a display name 10 times per 30-day period."; "After the display name change is approved, you have 14 days to re-register the phone number" (else resubmit for review). Naming rules themselves are only in Help Centre 757569725593362, whose body could not be read (title loads).
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview : "It automatically generates all WhatsApp assets that the platform needs."; customers "own all of their WhatsApp assets", WhatsApp Manager access "you cannot restrict this access in any way"; Tech Providers: "your onboarded business customers must add a payment method to their Messaging account"; Solution Partners "must share your line of credit with any customers as part of the onboarding process".
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/default-flow : documents v4 ("Phone Number First"), "The latest version is v5"; screens Authentication, Authorization, Phone number addition, Phone number verification (text or call), Business asset selection/creation, Permissions review, Success; 3441069/3441070 when the number is "already in use on WhatsApp or the WhatsApp Business app"; coexistence screens include business profile, QR code verification and time zone. CONFLICT: onboarding-business-app-users page describes an in-app confirm + verification code flow and does not mention a QR code.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started : create app with WhatsApp use case, "Start using the API" to add a phone number, "Generate access token", set up a webhook endpoint.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users : "all companion apps will be unlinked from the account" (re-linkable) — partly in facts.md section 9 already.
