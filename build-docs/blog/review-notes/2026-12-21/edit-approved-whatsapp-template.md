# Notes: edit-approved-whatsapp-template

## (a) Wasi claims and where verified
- Pencil icon on template card; disabled for carousel with title "Meta does not support editing a carousel template - delete and recreate instead": app.js 5757 (also product-notes Topic 4).
- "Edit Template" title, "Save & Resubmit for Review" button, name/category/language disabled: app.js openEditTemplateModal 6313-6371.
- Same live checks as create: product-notes Topic 4 ("the same dialog is used for Edit"); app.js 6364 updateTemplateSubmitGating.
- Meta edit endpoint, not delete+recreate: routes/templates.js PUT /:id (metaClient.updateMessageTemplate).
- Status back to pending: messageTemplatesRepo.updateContent sets status='pending'.
- Keeps sending while in review: messagingService.isTemplateSendable (approved_at + pending/in_appeal = sendable, migration 110); product-notes Topic 4 "previously approved version keeps sending while Meta re-reviews". Meta-side behaviour NOT confirmed (MANUAL_TESTS #68 step 3 pending) -> claims_to_check.
- Meta's reason shown on refused edit: routes/templates.js 502 'Meta rejected this edit' + describeMetaError; app.js reportError.
- Media header needs re-selecting file; quoted hint text: app.js 6349; server: routes/templates.js "Missing header media". Verified against mocked Meta only (CLAUDE.md Known Gaps 2026-11-23) -> claims_to_check.
- Manage Images swaps carousel card picture without re-approval: index.html 3081-3093, app.js 5758; feature doc build-docs/features/carousel-templates.md "Added: swap a card's image without re-approval (2026-11-16)". Live status of that add-on not recorded separately.
- Hub API PUT /api/v1/templates/{id}: routes/apiV1Templates.js 197-201; marketing/developers.html 470. Live check MANUAL_TESTS #68 pending.

## (b) Platform facts NOT in facts.md (official, read 2026-12-21 as raw .md)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management ("Edit template limitations"): "Only templates with an APPROVED, REJECTED, or PAUSED status can be edited." "You can only edit a template's category, components, or time-to-live." "the API replaces all components with the components in the edit request payload ... Any component you leave out is removed." "if you leave out the HEADER component, the header and its example values are removed." "You cannot edit the category of an approved template." "Approved templates can be edited up to 10 times in a 30-day window, or 1 time in a 24-hour window. Rejected or paused templates can be edited an unlimited number of times." "After you edit an approved or paused template, the API automatically re-approves the template unless it fails template review." Also "You can also use the Message templates panel in WhatsApp Manager to edit templates."
- Same page ("Delete template limitations"/"Delete template by name"): PENDING_DELETION with 30 days of delivery attempts; "If you delete an approved template, you cannot create a new template with the same name for 30 days."; deleting by name deletes all languages with that name.
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview : "Templates are automatically reviewed upon creation or after editing."
- Template pausing (edit puts paused template back into review) and 24h review are in facts.md.

## (c) Unsure
- Meta reference page (message-template-api) says "Only approved or rejected templates can be edited" while template-management says APPROVED/REJECTED/PAUSED; post follows template-management. Template-review page also says a disabled approved template may be edited and resubmitted; left out.
- Whether an edit resets the quality rating: not found officially; left out.
- Time-to-live described only as "Meta's delivery time-to-live setting" (TTL page not read).
- Name/language "cannot change" is inferred from "You can only edit a template's category, components, or time-to-live."
- Carousel "Meta does not support editing" is Wasi's UI wording; Meta's carousel page has no edit statement.
- Tiruppur clothing brand example is illustrative, not a client.

## Review (agent review: fact, product, SEO, 2026-12-21)
Meta pages re-read today as raw .md (all 200): templates/template-management, templates/overview, templates/template-review, templates/template-pausing, templates/components, templates/time-to-live.

Changes:
- Opening: dropped "and ID" (not stated by Meta); limit wording follows Meta's ("up to 10 times in 30 days, or once in 24 hours").
- "Why edit" section: cut unverifiable "Most businesses reach for delete-and-recreate"; no longer says Meta "lists three reasons to avoid" deleting (it does not); removed the PENDING_DELETION point (WhatsApp retrying delivery is not a cost of deleting); added that a delete by template ID removes only one language (template-management page).
- Table: TTL row now says what TTL is (time-to-live page); Category row "Not on an approved template".
- Review section: removed the unsourced claim that the previously approved version keeps sending. Now says Meta's pages do not state what happens to sends of an approved template during edit review or which wording customers get, and advises waiting for approval when the change matters.
- Paused templates: replaced with Meta's pausing-page statement (edited paused template goes In Review and cannot be sent until re-approved), attributed; template-management page is the source for "paused can be edited".
- Wasi section: "keeps sending ... because the version Meta last approved stays in use" -> Wasi does not block sends of a previously approved template during review; what Meta delivers is Meta's decision (isTemplateSendable: approved_at + pending/in_appeal, migration 110). "Meta's own reason" -> "Meta's own error message" (PUT /:id 502 'Meta rejected this edit' + describeMetaError, at submit time).
- Media header: removed the quoted UI line asserting "Meta requires a fresh upload on every edit" (unsourced Meta claim); now described as Wasi's rule (routes/templates.js PUT: "Missing header media" without a file).
- Carousel: presented as Wasi behaviour (pencil disabled, app.js 5757), not a Meta rule; Manage Images "without resubmitting the template" (index.html 3090-3093).
- Hub API PUT /api/v1/templates/{id} exists (apiV1Templates.js 201, commit a14647f, pushed); kept as one line, link to /developers removed; live check #68 pending, so no behaviour promise.
- FAQ: edit answer attributed to the template management page; delete answer "a delete by name removes every language".
- Source added: time-to-live page. claims_to_check emptied; status ready.

Platform facts used that are NOT in facts.md (add them):
- Edit limitations: only APPROVED, REJECTED or PAUSED templates can be edited; only category, components or time-to-live; edits replace all components (omitted HEADER removes header and its examples); approved template category cannot be edited; approved: up to 10 edits in 30 days or 1 in 24 hours, rejected/paused unlimited; edited approved/paused template re-approved automatically unless it fails review; editable in WhatsApp Manager too. https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management
- Delete: approved template name blocked for 30 days; delete by name removes all languages; delete by ID (with name) removes only that template; undelivered messages -> PENDING_DELETION, delivery tried for 30 days; disabled templates cannot be deleted. Same page.
- "Templates are automatically reviewed upon creation or after editing." https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- Edited and resubmitted paused template: status In Review, cannot be sent until re-approved. https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing
- TTL = how long WhatsApp retries delivery; defaults/ranges per category. https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/time-to-live
- Note for facts.md: Meta's Message Templates API reference says "Only approved or rejected templates can be edited", which disagrees with the template-management page on paused templates.
