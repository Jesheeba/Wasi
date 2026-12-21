# Notes: whatsapp-flows-lead-form

## (a) Wasi claims and where verified
- Nine question types and labels (Short answer, Long answer, Email, Phone number, Number, Date, Dropdown, Single choice, Multiple choice), components, label maxima, choice counts: server/src/utils/whatsappFlowTemplates.js FIELD_TYPES; 20-question cap MAX_FIELDS; option 30 chars LIMITS.option + app.js renderWaQuestions hint "Up to N choices, 30 characters each".
- "Blank form", "Lead form" (Full name, Email, Interested in, Anything else?), "Booking with live slots": whatsappFlowTemplates.js KINDS.
- UI labels: Forms, New form, Start from, "Name (only you see this)", "Form title (customers see this)", "Submit button text", Add question, Required, Create draft, Preview: index.html #view-whatsapp-flows (l.1156) and #modal-wa-form (l.3151); app.js renderWaQuestions.
- Row actions Edit/Publish (draft), Duplicate (non-draft), Retire (published), Delete, "Contact fields", "Send anytime"; "WhatsApp reported:" error line: app.js waFormRow.
- Draft sent with draft banner, "(draft: test only)": app.js chat-send-form handler; formSender.js mode draft.
- Published forms not edited in Wasi, Duplicate instead: build-docs/features/whatsapp-flows.md + custom-forms.md ("Published forms still can't be edited on WhatsApp: Duplicate") and waFormRow (Edit only for drafts). NOTE: Meta's lifecycle page says a published Flow CAN be modified (returns to Draft); the post presents Duplicate as Wasi's choice, not a Meta rule.
- Send anytime dialog: "Send this form anytime", "Marketing (offers, surveys, lead forms)", "Utility (about an existing order or booking)", "Send for approval": index.html #modal-wa-form-template. Outside 24h the chat's Send form goes as the approved template, refused if not approved: services/formSender.js.
- More actions > Send form, button default "Open form": index.html l.560, #modal-send-form.
- Chat message "Form submitted: <name>" + one line per answer: routes/metaWebhook.js l.182-185.
- Responses drawer newest first, "Download CSV", one row per response with labelled columns: index.html #modal-wa-form-responses; whatsapp-flows.md Phase 3.
- Contact field mapping, Settings > Attributes, mismatched type skipped: app.js openWaFormMapping (hint text), metaWebhook.js applyFormAnswersToContact.
- Bot flow Send Form step, branches "The form is submitted" / "Not submitted in time", timeout in minutes: app.js l.4672, 4786, 5354; whatsapp-flows.md "Send form step".
- Rule "A customer arrives from an ad" starts a flow: index.html #new-rule-trigger-type; automationEngine sourceCandidates.
- Notify Team = internal chat note mentioning a member + email: build-docs/features/mc-3-flow-steps.md l.19.
- Segment by attribute: CLAUDE.md segment builder note (contact_segments, segmentFilter).
- Status: Forms faked-Meta only / live check pending (product-notes Topic 8/9) - stated in the post. Ad trigger, Notify Team, Action steps deployed 2026-12-14, live check pending; no results claims made.

## (b) Platform facts NOT in facts.md (official source, read 2026-12-21 via summarising fetch)
- Flows quote "a way to build structured interactions for business messaging": https://developers.facebook.com/documentation/business-messaging/whatsapp/flows (facts.md has the lead forms/quotes/bookings example list).
- Component limits: TextInput/TextArea/Dropdown label 20 chars; DatePicker label 40; RadioButtonsGroup/CheckboxGroup label 30, 1-20 options; Dropdown 1-200 options (100 if images); Footer label 35; "The maximum number of components per screen is 50": https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/components
- Draft "is only able to be sent for testing"; published can reach real users; "You can modify a published Flow ... After that, the Flow returns to the "Draft" state"; Deprecated "can no longer be sent to real users": https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/lifecycle
- Flow can be sent "as a template message" with a button of type FLOW: https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/flows-templates
- Flow message in a user-initiated conversation; mode=draft sends the draft version: https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/sendingaflow
- Not used (could not confirm officially): any Meta requirement for publishing (business verification / quality). Wasi's UI says "Publishing needs a Meta-verified business"; Meta's lifecycle page states no requirement, so it is left out of the post.

## (c) Unsure / for reviewer
- Dropdown option 30-char limit: Meta's components fetch did not state a per-option length; the post labels it "in Wasi".
- "a lead form for someone who has not bought from you is usually Marketing" is our reading of the categorisation rules (facts.md section 6), not a Meta quote.
- Option labels with "₹" in the example budget dropdown: not live-tested that Meta renders the rupee sign in Dropdown titles (no reason to expect otherwise).
- Pune studio example is illustrative, not a real client.

## Review (agent review: fact, product, SEO; 2026-12-21)

Status set to ready; checker: 0 issues (1,866 words).

Changes:
- Section 1: "with lead forms, quotes and bookings among the uses it names" removed. The Flows overview page (raw .md, 2026-12-21) has no such list; it says Flows can "generate leads, recommend products, get new sales leads". Now: "names generating leads among its uses". "Meta renders natively" -> "WhatsApp shows to the customer inside the chat".
- Table: dropdown/radio/checkbox option limit "30 characters each in Wasi" -> "30 characters each". Meta's components page states option title 30 characters for Dropdown, RadioButtonsGroup and CheckboxGroup (so it is Meta's limit, also enforced by Wasi LIMITS.option = 30). Dropdown 1-200 is "200 if no images ... 100 otherwise"; Wasi sends no images.
- "enforces those limits as you type" -> labels stop at the limit as you type (input maxlength = maxLabel in renderWaQuestions), choices checked on save (server validation).
- Lifecycle: removed "the customer view carries a 'draft' banner" (not verified on a Meta page or live). Corrected the Duplicate rationale: Meta says a published Flow can be changed (returns to Draft) and already-sent messages don't reflect the change, so "a form already in customers' chats does not change under them" was wrong as a reason; post now just says Wasi doesn't edit published forms and how to Duplicate/publish/retire. "Retired" heading renamed to Meta's "Deprecated" with Wasi's Retire button.
- Category sentence: "a lead form for someone who has not bought from you is usually Marketing" replaced by attributed reasoning from facts.md section 6 (Utility = non-promotional and about the user's own order/account/transaction or essential; Utility judged Marketing is approved as Marketing) -> "by that definition ... reads as Marketing, so expect that category". Added template-categorization page to sources.
- FEP paragraph rewritten closer to facts.md wording (reply within the window from an ad click on Android/iOS is free and opens a window that "may remain open for up to 7 days").
- FAQ 1 and 5: removed "Meta sends the completed form back to the business's webhook" (the Sending a Flow page does not cover responses); FAQ 5 now describes only where Wasi shows answers.
- Segment sentence: removed "in Kothrud" (would need a second mapped field; kept to one attribute condition, which segmentFilter supports).
- Removed duplicate "A draft to real customers" bullet (covered in lifecycle and build steps). Simulated-Meta caveat now says "tested only against a simulated Meta connection, and a check against live WhatsApp is still pending". Minor trims.

Product checks (confirmed): FIELD_TYPES/MAX_FIELDS=20 (whatsappFlowTemplates.js); KINDS Blank form / Lead form (Full name, Email, Interested in, Anything else?) / Booking with live slots; Forms view labels (index.html #view-whatsapp-flows, #modal-wa-form: Start from, Name (only you see this), Form title (customers see this), Submit button text, Create draft); Add question / Required / move/delete (app.js renderWaQuestions); row actions Edit+Publish (draft), Duplicate (non-draft), Retire (published), Contact fields, Send anytime, "WhatsApp reported:" (waFormRow); "(draft: test only)" (app.js l.14075); Send anytime dialog labels; formSender: draft mode, outside 24h only the approved template; "Form submitted: <name>" (metaWebhook.js l.184); mapping skips type mismatches (applyFormAnswersToContact + UI hint); Send Form branches "The form is submitted" / "Not submitted in time" (app.js l.4786); Notify Team = internal note @mention + email (mc-3-flow-steps.md). Form title "Tell us about your home" 23 chars (Wasi limit 30), submit 20 chars (35), all example labels/options within limits. Forms nav has no "Soon" badge. Not mentioned: Wasi's UI note "Publishing needs a Meta-verified business" (not on Meta's lifecycle page, which states no publish prerequisite).

Platform facts not in facts.md (with URL, read as raw .md 2026-12-21):
- "WhatsApp Flows is a way to build structured interactions for business messaging"; uses include "generate leads, recommend products, get new sales leads". https://developers.facebook.com/documentation/business-messaging/whatsapp/flows (facts.md 11's "lead forms, quotes, bookings" list was NOT found on the page today; facts.md may need correcting).
- Component limits: "The maximum number of components per screen is 50"; TextInput label 20; TextArea label 20; DatePicker label 40 (Flow JSON 5.0+); Dropdown label 20, option title 30, 1 to "200 if no images are present in the data-source, 100 otherwise"; RadioButtonsGroup and CheckboxGroup label 30, option title 30, 1-20 options; Footer label 35; TextInput input-type values text, number, email, password, passcode, phone. https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/components
- Lifecycle: Draft "is only able to be sent for testing"; a published Flow can be changed and returns to "Draft", and "Flow messages that you already sent to WhatsApp users won't reflect the updates"; Deprecated "can no longer be sent to real users"; no publish prerequisite stated. https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/lifecycle
- A Flow can be sent "as a template" with a button of type FLOW (example uses category MARKETING; allowed categories not listed). https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/flows-templates
- Flow message can be sent "in a user-initiated conversation"; mode draft/published (published default). https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/sendingaflow
- All source URLs returned HTTP 200 on 2026-12-21.
