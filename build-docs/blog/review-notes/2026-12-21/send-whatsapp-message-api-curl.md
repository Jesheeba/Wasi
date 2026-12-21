# Notes: send-whatsapp-message-api-curl (topic 124)

## (a) Wasi claims and where each was verified
- Endpoint, Bearer header `wasi_YOUR_API_KEY`, body fields `to`/`type`/`template`/`params`/`body`: marketing/developers.html (Send a message), server/src/routes/apiV1Messages.js.
- Template language looked up from the approved template, no language field: apiV1Messages.js (`templateLanguage = template.language`).
- 201 response fields (id, chat_id, direction, status, meta_message_id, sent_at): developers.html Response section.
- 202 + `"queued": true`, retried about 70 minutes, do not resend: developers.html.
- `type` defaults to `text`: developers.html request-body table.
- session_window_closed 409 and exact message "This chat is outside the 24-hour customer service window - send a template message instead.": services/messagingService.js line ~183; status 409 from apiV1Messages.js catch block.
- Status endpoint fields (incl. next_retry_at, retry_count) and status progression, read receipts caveat: apiV1Messages.js GET /:id/status; developers.html Message status.
- Error shape `{ error: { code, message } }`: utils/apiError.js.
- params_mismatch message format "Template "x" needs params "a", "b". Missing: "b".": utils/templateParams.js checkSendParams.
- invalid_phone rules (10-15 digits after cleanup; "undefined" hint): developers.html Conventions + error list; utils/csvContacts.js invalidPhoneMessage.
- template_not_found = not synced, open Templates: developers.html error list; apiV1Messages.js.
- template_not_approved covers pending/rejected/paused/disabled: developers.html Checks before sending.
- contact_opted_out / consent_required meanings: developers.html; messagingService.assertConsentForTemplate.
- rate_limited: 300 requests/minute per API key: developers.html Rate limits (and commit ae0e605 "Hub API rate limit counted per API key"). The older n8n post says "per source IP" — now out of date; flag for that post's owner.
- plan_limit_reached, send_failed 502 with metaError: developers.html; apiV1Messages.js (send_failed -> 502).
- Refusals other than send_failed/rate_limited happen before Meta, nothing sent/stored: messagingService order (window, consent, plan, approval before message row); apiV1Messages validation before send. Note contact/chat rows ARE created before the checks (upsertByPhone/findOrCreateByContact), so the post says "no message is stored", not "nothing is created".
- Contact and chat created on first send: developers.html ("The contact and conversation are created in Wasi if they do not exist yet").
- message.status webhook, x-wasi-signature-256, at-least-once, dedupe on data.message_id + event: developers.html Webhooks.
- One key per integration, key shown once, server only: developers.html Authentication/Quick start.
- Library template text (lab_results_ready body): server/src/db/templateLibraryContent.js, Utility; page /whatsapp-templates/healthcare/lab-results-ready exists (checker path list).
- Ten-digit number without 91 not corrected: CLAUDE.md "Hub API inputs not normalised" (phone duplicates row) + isValidPhone 10-15 digits.

## (b) Platform facts NOT in facts.md (official source + supported sentence)
- Cloud API text request shape (`graph.facebook.com/<API_VERSION>/<PHONE_NUMBER_ID>/messages`, messaging_product, recipient_type, to, type, Bearer token; example uses v27.0; response with contacts[input,wa_id] and messages[id]): https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages (read as .md, 2026-12-21).
- Named-parameter send payload (`components` -> body -> parameters with `type`, `parameter_name`, `text`; `language.code`): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview ("Example template send payload of template that uses named parameters").
- Credential is a system user token or business token: text-messages page, `<ACCESS_TOKEN>` row.
- "This response only indicates that the API successfully accepted your request — it does not indicate successful delivery of your message. You receive delivery status via messages webhooks instead.": https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages (quoted part only).
- 131047 text: in facts.md already.

## (c) Unsure / for review
- Meta's API version in the curl (v27.0) is what Meta's own example uses today; re-check before publish.
- PowerShell `curl` alias tip and `-d @body.json`: general tooling knowledge, not a platform fact.
- Hyderabad lab example is illustrative, not a customer.
- "keeps the wording free of test names and results" is advice, not a Meta rule.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; claims_to_check emptied; checker: ok (0 issues), cross-post ok.

Checked and confirmed (no change needed)
- Meta request shape, v27.0 in Meta's own example, `recipient_type`, response `contacts`/`messages` shape: text-messages page (.md read 2026-12-21).
- Named-parameter send payload (`parameter_name`): templates/overview page.
- "only indicates that the API successfully accepted your request": send-messages page, "Responses".
- 131047 wording: error-codes page.
- Hub API: endpoint, body fields, `type` defaults to text, 201 body fields, 202 `queued` + ~70 min retry, status endpoint fields, error shape, every error code/status used, `params_mismatch` message format (templateParams.checkSendParams), `invalid_phone` rule and "undefined" hint (csvContacts), `session_window_closed` text (messagingService), consent/plan/approval checks happen before any message row or send: apiV1Messages.js, messagingService.js, developers.html.
- lab_results_ready body matches templateLibraryContent.js; Utility; no health claim beyond "results ... are now ready".
- All 5 internal links resolve (3 ready posts, template page, /developers).

Changes
- Rate limit: production /developers (fetched 2026-12-21) says 300/min "counted per source IP address"; current code (rateLimit.js, commit ae0e605, not yet deployed) and repo developers.html say per API key. Removed "for this API key"; kept only "300 a minute at the time of writing, December 2026".
- Phone numbers: removed the claim that a 10-digit number without 91 "is treated as an international number with a different country code" and "will not reach the intended phone". Meta's send-messages page says that without the plus sign Meta prepends the business number's country code, which "can result in undelivered or misdelivered messages" (for an Indian business number a bare 10-digit Indian mobile may well be delivered correctly). FAQ, key takeaway and worked-example step 5 rewritten to that wording; Wasi part kept: Wasi does not add 91.
- Meta curl example now sends `"to": "+9198XXXXXXXX"` (Meta recommends the plus sign) and response `input` matches; added "use the language code the template was approved in; en_US is only an example".
- Credential row: "system token or business token" (Meta's words); Wasi key "ideally one per system".
- `template_not_found`: added "the name is wrong"; reworded the sync instruction.
- "Apart from send_failed and rate_limited ... before the request reaches Meta" reworded: template_not_approved does a live status check with Meta, so now "before any message goes to Meta, so nothing is sent and no message is stored".
- 202 paragraph reworded (was near-identical to the n8n post's sentence).
- 24h window: "each new message or call".
- "Meta's policy allows" -> "Meta allows messages only to WhatsApp users who have opted in" (the sentence is from the developer docs, not the policy).
- Source title for send-messages updated (page is titled "Service messages" and holds the phone-format section).

Platform facts used that are not yet in facts.md
- Graph API version in Meta's current examples: v27.0 — https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages
- Text message request/response shape (messaging_product, recipient_type, to, contacts[].input/wa_id, messages[].id) — same page
- Named-parameter template send payload (components[].parameters[].parameter_name) — https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- Send response "only indicates that the API successfully accepted your request" — https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- Phone number formats: plus sign and country code recommended; without "+", the business number's country calling code is prepended, "This can result in undelivered or misdelivered messages" — same page, "WhatsApp user phone number formats"
- Credential types for the Messages API: system token or business token — text-messages page
