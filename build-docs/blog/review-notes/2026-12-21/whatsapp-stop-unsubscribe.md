# Notes: whatsapp-stop-unsubscribe (topic 135)

## (a) Wasi claims and where each was verified
- Keyword lists (opt-out: stop, unsubscribe, cancel, optout, opt out, stop all, remove me, quit, நிறுத்து, நிறுத்துங்கள், வேண்டாம், nirthu, nirthungal, venda, vendaam, vendam, thevaiyillai; opt-in: start, subscribe, optin, opt in, yes, resume, தொடங்கு, ஆம், thodangu, aam): server/src/utils/optOutKeywords.js. Code comment: Tamil/Tanglish best-effort, not native-speaker verified (stated in post as "best-effort starting list").
- Whole-message match, lowercase, trailing punctuation stripped: optOutKeywords.js normalize().
- Template quick-reply tap counted like typed text: server/src/routes/metaWebhook.js `templateButtonText = msg.button?.text` included in `body`, which is what isOptOutMessage/isOptInMessage check (also interactive button_reply/list_reply titles).
- Opt-out recorded before automation rules run: metaWebhook.js comment "recorded before automation runs" (opt-out block precedes flowEngine/automation evaluation).
- Sticky opt-out, only contact's START lifts it: server/src/repositories/consentRepo.js (ConsentBlockedError; allowOverrideOptOut only in recordOptInDurable). CSV opt-in blocked: same guard (CLAUDE.md consent Phase 3). API: POST /api/v1/contacts/consent opt-in for opted-out -> contact_opted_out (developers.html; apiV1Messages.js optIn path).
- Panel text "Opted-out contacts can only opt back in themselves (e.g. replying START) - this can't be overridden here.": app.js renderContactOptInInto.
- "Opt-In Status" and "Activity" section labels: index.html contact drawer; Activity shows "Consent changed" with event via source: app.js TIMELINE_EVENT_LABELS, contactTimelineRepo.consentChangedEvents.
- Consent record with evidence (message id, body): metaWebhook.js recordOptOutDurable evidence; consent_events insert in consentRepo.
- Sequences stop on opt-out: consentRepo.recordEvent (MC-5 update of sequence_enrolments).
- Marketing refused; Utility/replies unaffected: messagingService.assertConsentForTemplate (only category Marketing) + its error text "Utility/authentication templates are unaffected".
- Campaigns skip opted-out: services/broadcastRunner.js (contact_opted_out -> markSkipped). Review step flag "Opted out of marketing messages - will be skipped.": product-notes Topic 6 (live check pending #41).
- Hub API contact_opted_out 409: developers.html error list.
- Mark opted out by hand, any role: app.js (Mark opted out button), routes/contacts.js.
- Settings > Marketing consent tile "Opted out" / "Never sent Marketing": app.js paintMarketingConsent.
- 131050 plain text "This contact has opted out of marketing messages.": product-notes Topic 6 / utils/metaMessageErrorMessages.js.
- user_preferences webhook NOT handled: CLAUDE.md Known Gaps consent Phase 4 ("Meta user_preferences opt-out ... still not built"); grep finds no `user_preferences` in server/src. Post says so and tells readers to mark them by hand.
- No automatic confirmation reply on STOP: metaWebhook.js opt-out block only records consent. Keyword rule suggestion: Automation > Rules > New Rule, keyword + match mode exact (product-notes Topic 8; exact mode is MC-4, deployed, live check pending #52-57). One keyword per rule (validate.js trigger is a single string).
- GET /api/v1/contacts opt_in_status, POST /api/v1/contacts/consent opted_out, message.received carries text: developers.html.
- Signup link /marketing/signup.html (no free-trial promise).

## (b) Platform facts NOT in facts.md (official source + supported sentence)
- Full policy sentence incl. "including removing that person from your contacts list"; best-practice lines "Provide clear instructions for how people can opt out of receiving specific categories of messages or calls, and honor these requests." and "Ensure your opt-in and opt-out flows are clear and intuitive": https://whatsappbusiness.com/policy/ (fetched 2026-12-21, "Last updated: September 23, 2026").
- "Offers and announcements" setting; Interested/Not interested feedback can affect per-user limits and does not trigger the webhook; stop/resume do; sending marketing to a stopped user: API processes but does not send, status failed, code 131050: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates (section "User preferences for marketing messages").
- user_preferences webhook: triggers on stop/resume only; `value` is `stop` or `resume`; category `marketing_messages`: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/user_preferences
- 131050 resolution "Do not retry sending messages to this user as they will not be received.": https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
- Quick reply buttons "immediately message you with the specified text string when tapped"; "A common use case is a button that allows your customer to easily opt-out of any marketing messages"; Meta example label "Unsubscribe from Promos": https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
- In facts.md already: footer 60 chars; user controls / rate limiting (getting-opt-in); DPDP s.6(4), 6(6).

## (c) Unsure / for review (also in claims_to_check)
- Publishing that "yes"/"aam" lifts an opt-out and "cancel" opts out: true in code; product concern for the owner (a one-word Yes to any question re-opts an opted-out contact in; a "Cancel" button on a utility template opts the contact out of marketing).
- Policy says "including removing that person from your contacts list"; Wasi keeps opted-out contacts and refuses to delete them (contactsRepo "Never deletes an opted-out contact"). Post quotes the full sentence but does not discuss the deletion clause in detail. Needs legal/owner view.
- DPDP summary kept to two sentences with a not-legal-advice note.
- Block-risk sentence paraphrases the policy and getting-opt-in best practice ("mitigates the risk that users will block your business because they receive unsolicited messages").
- Chennai saree brand example is illustrative, not a customer.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (0 issues), cross-post ok.

Checked and confirmed
- Policy (whatsappbusiness.com/policy, fetched 2026-12-21, "Last updated: September 23, 2026"): opt-out sentence; "Best Practices for Opt-In" contains "Provide clear instructions for how people can opt out of receiving specific categories of messages or calls, and honor these requests" and "Ensure your opt-in and opt-out flows are clear and intuitive for users."
- Offers and announcements, Interested/Not interested, stop/resume, 131050 status `failed`: marketing-templates page. user_preferences values `stop`/`resume`, not triggered by Interested/Not interested: user_preferences reference. 131050 "Do not retry...": error-codes page. Quick reply opt-out "a common use case": components page.
- DPDP s.6(4) and s.6(6): gazette PDF on meity.gov.in, text extracted and quoted.
- Wasi: whole-message match with trimmed trailing punctuation (optOutKeywords.js); template button text is matched (metaWebhook.js body = msg.button.text); opt-out recorded before rules run; sticky opt-out and START-only override (consentRepo.recordEvent / recordOptInDurable); sequences stopped in the same transaction; contact_opted_out from inbox/Hub API/campaigns (messagingService.assertConsentForTemplate, broadcast runner); Utility not blocked; API consent 409 (apiV1Contacts.js); UI strings "Opt-In Status", "Consent changed", panel text (app.js/index.html); no user_preferences handler anywhere; 131050 plain text in metaMessageErrorMessages.js, shown in campaign detail; keyword-rule option "The message is exactly this keyword" (index.html).

Changes (per the site owner's lead's public-post judgement)
- Removed the full opt-out and opt-in keyword lists (Tamil/Tanglish unverified by a native speaker). Now: Wasi recognises common opt-out words such as STOP and UNSUBSCRIBE when they are the whole message; START lets a contact opt back in.
- Removed every mention that "yes"/"aam" re-opt-in and that "cancel" opts out.
- Removed the "full sentence reads ... including removing that person from your contacts list" quote; the opt-out rule is quoted up to "via WhatsApp" only, not tied to any Wasi behaviour. Added a neutral statement of what Wasi does: it keeps the opt-out record so the contact is not sent Marketing again (contacts-delete.md: opted-out contacts are not deleted). No compliance claim.
- Policy section: removed "Three things follow from it" (the second and third points come from the best-practices section and the opt-in page, not the quoted sentence); sources now attributed correctly ("Under its best practices for opt-in"). Dropped "The same pages warn..." sentence.
- DPDP: replaced paraphrase with quotes from 6(4) ("comparable to the ease", not "as easy as") and 6(6); removed the interpretation "fits that idea well".
- Worked example: "vendaam" auto opt-out replaced by "Unsubscribe"; the "vendaam" -> START customer is now "one customer who opted out".
- Removed "Settings > Marketing consent counts opted-out contacts as Never sent Marketing" (not needed).
- Description: "Meta's policy requires" -> "WhatsApp's policy asks for".
- FAQ answers 3 and 4 adjusted to match the body (no "START-type"; "can still be sent").

Platform facts used that are not yet in facts.md
- Offers and announcements setting; Interested/Not interested can affect per-user marketing limits and does not trigger the webhook; stop/resume; 131050 delivered as status `failed` — https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates
- user_preferences webhook values `stop`/`resume` — https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/user_preferences
- 131050 resolution text "Do not retry sending messages to this user as they will not be received." — https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
- Quick reply opt-out button "a common use case"; quick reply label 40 characters max — https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
- Policy best practices for opt-in (clear opt-out instructions; clear and intuitive flows); opt-out applies "either on or off WhatsApp" — https://whatsappbusiness.com/policy/
- DPDP s.6(4) exact wording "with the ease of doing so being comparable to the ease with which such consent was given" and s.6(6) "within a reasonable time ... unless ... required or authorised" — https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf (facts.md has a paraphrase only)
