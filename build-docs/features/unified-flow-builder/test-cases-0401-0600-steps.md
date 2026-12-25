# Test cases TC-0401 to TC-0600: every step type and the message it sends

Area: flow steps (send text, template, buttons, list, media, form, products, ask a question, wait, check, split test, update contact, hand over, notify team, web address, go to flow, end). AI steps are out of scope (owner: automation only) and their Instagram versions.
Method: read-only code review on 2026-12-23 (no server, tests or database run). Each verdict is what the code shows today.

Legend: **Survives** = the code handles it correctly (or stops safely with a logged reason). **Fails** = the code clearly mishandles it (wrong message, lost data, blocked customer, or a broken step that passes go-live checks). **Unclear** = depends on Meta behaviour or code not traced here. "Stall" = the run stops at that step with a `stalled` flow event (flowEngine.js:594-599). Line numbers are paths under `server/src/` unless named.

### Send text (send_text)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0401 | Text "Hi {{customer_name}}" for a contact named Priya. | "Hi Priya" sent. | Survives | flowEngine.js:164-166, 366 | - |
| TC-0402 | Text "Hi {{ customer_name }}" with spaces inside the braces. | Name substituted. | Survives | flowEngine.js:165 (`\s*`) | - |
| TC-0403 | Text "Hi {{Customer_Name}}" (capitals). | Name substituted or flagged before go live. | Survives (fixed A4) | flowEngine.js:165 (case-sensitive) | Case-insensitive token or Checks warning |
| TC-0404 | Text "Your order {{order_id}} is ready" (any token other than customer_name). | Filled from a contact field, or blocked before go live. | Survives (fixed A4) | flowEngine.js:164-166 (bug 3) | Shared renderer for fields + flowChecks warning |
| TC-0405 | Contact saved by Meta with no profile name (name = phone): "Hi {{customer_name}}". | Sensible fallback, not "Hi 9198...". | Survives (fixed A4) | flowEngine.js:161-165 | Fallback text option on the token |
| TC-0406 | Contact name contains "$&" or "$`" (e.g. "A$`B"). | Name printed literally. | Survives (fixed A4) | flowEngine.js:165 (string replacement interprets `$` patterns; flowHttp.js:34 uses a function) | Use a replacer function |
| TC-0407 | Text with WhatsApp formatting *bold* _italic_ ~strike~ and Tamil. | Sent as typed, formatting rendered by WhatsApp. | Survives | metaClient.js:439-452 | - |
| TC-0408 | Text step saved with an empty body. | Blocked before go live. | Fails | flowValidation.js:194-317 (no send_text check); Meta rejects, flowEngine.js:594-599 stalls | Add empty-body check |
| TC-0409 | Text body of 4,500 characters (Meta max 4096). | Blocked before go live. | Fails | flowValidation.js (no length check); stalls at send | Length check 4096 in validation + editor |
| TC-0410 | Text step reached 25 h after the customer's last message (after a delay). | Not sent, team told. | Survives (fixed B3) | messagingService.js:182-187 throws; flowEngine.js:594-599 stalls with no handover flag | Set ai_handover_reason on stall / 24h path check |
| TC-0411 | Meta returns a transient 5xx on the text send. | Retry, and later steps wait for it. | Survives (fixed B6) | messagingService.js:413-415 queues and returns; flowEngine.js:366 continues to next step, so messages arrive out of order | Pass retryTransient:false from flows, or stall/retry the run |
| TC-0412 | Text sent to a contact who replied STOP earlier in the same flow. | Flow stops messaging. | Survives (fixed A1) | metaWebhook.js:391-402 records opt-out only; messagingService.js:182 has no consent check for text | End active run on STOP |
| TC-0413 | Text sent when the account is past its plan limit. | Not sent, reason logged. | Survives | messagingService.js:133-145, flowEngine.js:594-599 | - |
| TC-0414 | Text step with no outgoing edge. | Message sent, run completes. | Survives | flowEngine.js:652-656 | - |
### Send template (send_template)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0415 | Template {{name}} mapped to contact name (List view). | Real name sent. | Survives | app.js:5467, templateParamMapping.js:31-32 | - |
| TC-0416 | Template {{phone}} mapped to contact phone. | Phone sent. | Survives | templateParamMapping.js:31-32 | - |
| TC-0417 | Template {{city}} mapped to a custom contact field (contact_attribute). | Contact's city sent. | Survives (fixed A4) | flowEngine.js:440 never passes attribute values; templateParamMapping.js:24-34 (bug 1) | Load values and pass to resolveParamValues |
| TC-0418 | Template {{offer}} mapped to a fixed value "20% off". | Fixed text sent. | Survives | templateParamMapping.js:35-36 | - |
| TC-0419 | Template with {{name}} built in the visual editor (no mapping UI). | Blocked or mapped. | Survives (fixed A4) | FlowNodeCard.jsx:320 (template select only); flowValidation.js:224-239 no mapping check (bug 2) | TemplateParamsField + unmapped check |
| TC-0420 | Template with 2 vars, only 1 mapped. | Blocked before go live. | Survives (fixed A4) | templateParamMapping.js:46-63 drops the missing param; Meta 131008, stall | Coverage check via requiredParamNames |
| TC-0421 | contact_field mapping to "email" that the contact row lacks. | Blocked or fallback. | Survives (fixed A4) | templateParamMapping.js:32 sends '' | Restrict field list + fallback value |
| TC-0422 | Template paused by Meta after the flow went live. | Not sent, team told. | Survives | messagingService.js:82-102 refuses; flowEngine.js:594-599 stalls | Flag chat on stall |
| TC-0423 | Template deleted after go live. | Clear stop reason. | Survives | flowEngine.js:430-439 | - |
| TC-0424 | Approved template edited; Meta re-reviewing. | Old approved version still sends. | Survives | messagingService.js:65-71 | - |
| TC-0425 | Template edited to add a new {{var}} while the node's mapping is old. | Warned, mapping prompted. | Survives (fixed A4) | no re-check on edit; flowValidation.js only at activation (automationFlows.js:188-193) | flowChecks: unmapped var on live flows |
| TC-0426 | Rejected template chosen, then flow activated. | Blocked. | Survives | flowValidation.js:232-237 | - |
| TC-0427 | Same template name approved in en_US and ta. | Author picks the language. | Fails | messageTemplatesRepo.js:25-32 picks newest approved; flowEngine.js:444 ignores config.templateLanguage | Store and use language |
| TC-0428 | Marketing template to an "unknown" consent contact, no attestation. | Not sent, reason logged. | Survives | messagingService.js:112-129 | - |
| TC-0429 | Marketing template to an opted-out contact. | Not sent. | Survives | messagingService.js:118-123 | - |
| TC-0430 | Utility template to an opted-out contact. | Sent (policy). | Survives | messagingService.js:113-114 | - |
| TC-0431 | Template sent 3 days after last inbound (outside 24h). | Sent. | Survives | messagingService.js:182 excludes template | - |
| TC-0432 | Template with IMAGE header and a default asset uploaded. | Sent with image. | Survives | messagingService.js:239-253 | - |
| TC-0433 | Template with IMAGE header and no default asset. | Blocked before go live. | Fails | flowValidation.js:224-239 no header check; media_resolution_failed stall | Check header asset in validation |
| TC-0434 | Template with TEXT header {{title}} mapped. | Header param sent. | Survives | templateParamMapping.js:48-50 | - |
| TC-0435 | Template with a dynamic URL button (https://x/{{1}}). | Button param sent. | Survives (fixed A4) | templateParamMapping.js:59-62 builds only header/body | Map button params |
| TC-0436 | Customer taps a template QUICK_REPLY button. | Flow branches on it. | Fails | flowEngine.js:55-67 (template auto-advances, no button routing) | Template button branches |
| TC-0437 | Authentication (OTP) template in a flow. | Blocked (no code source). | Fails | flowValidation.js:224-239 allows it; messagingService.js:219-227 auth_code_required stall | Refuse Authentication in flows |
| TC-0438 | Limited-time-offer template with expiry in a flow. | Blocked or expiry asked. | Fails | messagingService.js:288-294 throws; flows never pass expiry | Validation check or expiry field |
| TC-0439 | Carousel template in a flow. | Sent with card media. | Unclear | messagingService.js:261-279 | Test with cached card media |
| TC-0440 | Mapping value contains a newline or 5 spaces (Meta refuses). | Cleaned or blocked. | Survives (fixed A4) | templateParamMapping.js:35 no cleaning | Trim/collapse in resolveParamValues |
| TC-0441 | WhatsApp number disconnected mid-run. | Stop with reason. | Survives | messagingService.js:38-44 | - |
| TC-0442 | Template has no variables. | Sent with no components. | Survives | metaClient.js:587-589 | - |
### Send buttons (send_interactive_buttons)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0443 | Buttons step added from the palette and left with 0 buttons. | Blocked before go live. | Fails | constants.js:114 default `buttons: []`; flowValidation.js:197-213 only checks unrouted | Require 1-3 buttons |
| TC-0444 | 1 button, routed. | Sent, tap routes. | Survives | flowEngine.js:368-372, 175-186 | - |
| TC-0445 | 3 buttons, all routed. | Sent. | Survives | FlowNodeCard.jsx:552 (max 3) | - |
| TC-0446 | 4 buttons saved via API PATCH. | Refused on save. | Fails | validate.js:424-427 (config any); Meta rejects, stall | Per-type config schema |
| TC-0447 | Button title of 21 chars saved via API. | Refused on save. | Fails | metaClient.js:491-499 not re-validated; editor maxLength only (FlowNodeCard.jsx:567) | Server check |
| TC-0448 | Two buttons both titled "Yes". | Blocked (Meta needs unique titles). | Fails | flowValidation.js:197-213 no duplicate check | Duplicate-title check |
| TC-0449 | A button with an empty title. | Blocked. | Fails | FlowNodeCard.jsx:562-571 allows ''; no server check | Non-empty check |
| TC-0450 | Buttons step with empty body text. | Blocked (Meta needs body). | Fails | flowEngine.js:370; no validation | Body required check |
| TC-0451 | Body of 1,100 chars on a buttons message. | Blocked (1024 max). | Fails | no check in flowValidation.js | Length check |
| TC-0452 | Customer types "Yes" instead of tapping the "Yes" button (WhatsApp). | Routed as that button. | Fails | flowEngine.js:823-828 maps typed titles for Instagram only | Apply igButtonEvent logic to WhatsApp |
| TC-0453 | Customer taps a button that was deleted from the node after the message was sent. | Default branch or wait. | Survives | flowEngine.js:175-186, 927-935 | - |
| TC-0454 | Button renamed after send; customer taps the old one. | Routes by id. | Survives | flowEngine.js:142-148 (id match) | - |
| TC-0455 | Button unrouted, no default branch. | Warned. | Survives | flowValidation.js:208-210 (advice, still activates) | Make blocking or Checks |
| TC-0456 | Timeout edge drawn, timeout_minutes blank. | Blocked. | Fails | flowEngine.js:644-648 treats as no timeout; contact parked; flowValidation.js no pairing check | Require both |
| TC-0457 | No reply and no timeout: contact later types a keyword for another flow. | New flow starts or is explained. | Fails | flowEngine.js:680 already_active; contact stays parked on buttons forever | Cap waits / let keyword replace a waiting run |
| TC-0458 | Timeout of 30 h then a text step. | Warned (window closed). | Survives (fixed B4) | flowEngine.js:646-647; messagingService.js:182-187 stall | 24h path check |
| TC-0459 | Keyword edge "yes" and customer sends " YES ". | Routed. | Survives | flowEngine.js:153-155, 180 | - |
| TC-0460 | Tap of a button from an older, different buttons message while at this node with a default edge. | Not misrouted. | Unclear | flowEngine.js:181-182 (default takes any input) | Ignore foreign button ids |
### Send list (send_list)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0461 | List with 10 rows. | Sent. | Survives | flowSteps.js:30 | - |
| TC-0462 | List with 11 rows. | Blocked. | Survives | flowSteps.js:30 | - |
| TC-0463 | Row title 24 chars / 25 chars. | 24 ok, 25 blocked. | Survives | flowSteps.js:33 | - |
| TC-0464 | Row description 72 / 73 chars. | 72 ok, 73 blocked. | Survives | flowSteps.js:34 | - |
| TC-0465 | List button text 21 chars. | Blocked. | Survives | flowSteps.js:27 | - |
| TC-0466 | Two rows with same id. | Blocked. | Survives | flowSteps.js:35 | - |
| TC-0467 | List needing two sections (e.g. "Chennai" and "Madurai"). | Two sections sent. | Fails | flowSteps.js:43-49 always one section | Multi-section config |
| TC-0468 | Row tap (list_reply) routes to its branch. | Routed. | Survives | flowEngine.js:146 | - |
| TC-0469 | Customer types the row title instead of tapping. | Routed. | Fails | flowEngine.js:823-828 (Instagram only) | Typed-title match |
| TC-0470 | Live flow's list edited to 12 rows. | Refused while live. | Fails | automationFlows.js:239-252 PATCH node not re-validated | Re-validate on edit of active flow |
### Send media (send_media)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0471 | http:// link. | Blocked. | Survives | flowSteps.js:17 | - |
| TC-0472 | https link returning 404. | Stop with reason. | Survives | messagingService.js:321-331 | Flag chat on stall |
| TC-0473 | Link to a PDF set as "image". | Refused with reason. | Survives | mediaHeaderService.js:39-41 | - |
| TC-0474 | Image over 5 MB. | Refused with reason. | Survives | mediaHeaderService.js:99-120 | Warn at save (HEAD) |
| TC-0475 | Link resolving to 169.254.169.254. | Refused. | Survives | mediaHeaderService.js:249-268 | - |
| TC-0476 | DNS rebinding between check and fetch. | Refused. | Unclear | mediaHeaderService.js:259-266 checks before fetch, not in fetch lookup | Use flowHttp-style safeLookup |
| TC-0477 | Caption "Hi {{customer_name}}". | Name filled. | Survives | flowEngine.js:389 | - |
| TC-0478 | Caption 1,025 chars. | Blocked. | Survives | flowSteps.js:18 | - |
| TC-0479 | Same brochure to 500 contacts. | Uploaded once. | Survives | messagingService.js:324 (uploadOnce cache) | - |
| TC-0480 | Voice note / audio file. | Supported or clearly refused. | Fails | flowSteps.js:8 image/video/document only | Add audio |
| TC-0481 | Media step outside 24h. | Not sent, team told. | Survives (fixed B3) | messagingService.js:182; stall without handover flag | Flag on stall |
### Send form (send_form)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0482 | Published form inside 24h. | Form message sent, run waits. | Survives | formSender.js:22-30 | - |
| TC-0483 | Outside 24h with approved "send anytime" template. | Template with form button. | Survives | formSender.js:32-43 | - |
| TC-0484 | Outside 24h, no template. | Stop with reason. | Survives | formSender.js:32-34 | - |
| TC-0485 | Form retired after go live. | Stop with reason. | Survives | formSender.js:14-16 | - |
| TC-0486 | Draft form in a live flow reaches real customers. | Blocked or warned. | Unclear | formSender.js:28 sends mode 'draft'; flowValidation.js:259 allows draft | Warn on draft |
| TC-0487 | Customer submits a different form. | Run keeps waiting. | Survives | flowEngine.js:912-919 | - |
| TC-0488 | Customer types text instead of submitting. | Run keeps waiting. | Survives | flowEngine.js:912-919, 931-935 | - |
| TC-0489 | Form step with no edges. | Send and finish. | Survives | flowEngine.js:643 | - |
| TC-0490 | Form body left empty. | Default text. | Survives | flowEngine.js:378 | - |
### Send products
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0491 | Author wants a flow step that sends catalog products. | Step exists. | Fails | validate.js:413 no product node type; flowEngine.js:361-406 | Add send_products step reusing productMessages |
| TC-0492 | Customer sends a cart (order) while in a flow. | Readable, no misroute. | Survives | metaWebhook.js:283 cartText; flowEngine.js:931 unmatched | - |
### Ask a question (capture_reply)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0493 | Number field, reply "25". | Saved, continue. | Survives | flowEngine.js:198-216 | - |
| TC-0494 | Number field, reply "1,200" or "Rs 500". | Saved as number or re-asked. | Fails | validate.js:750 rejects; flowEngine.js:207-209 skips and moves on | Normalise digits / re-ask once |
| TC-0495 | Date field, reply "25/12/2026". | Saved as 2026-12-25 or re-asked. | Fails | validate.js:752-756 YYYY-MM-DD only | Parse Indian dates / re-ask |
| TC-0496 | Yes/No field, reply "Yes". | Saved true. | Fails | validate.js:751 only 'true'/'false' | Map yes/no/aam |
| TC-0497 | Asking for an email; reply "abc". | Validated. | Fails | validate.js:748-757 no email type | Email field type |
| TC-0498 | Reply is only spaces. | Not saved, continue. | Survives | flowEngine.js:205-206 | - |
| TC-0499 | Reply is a photo. | Not saved as text "[image]". | Fails | metaWebhook.js:283 body "[image]"; flowEngine.js:889 saves it to a text field | Skip non-text types |
| TC-0500 | Reply is a location pin. | Not saved as "[location]". | Fails | same as above | Same |
| TC-0501 | Field deleted after go live. | Not saved, continue. | Survives | flowEngine.js:202-203 | - |
| TC-0502 | Reply is a button tap from an earlier message. | Title saved. | Survives | flowEngine.js:148 | - |
| TC-0503 | Reply "STOP". | Opt-out, run ends. | Survives (fixed A1) | flowEngine.js:886-892 saves "STOP" and continues | End run on opt-out |
| TC-0504 | No reply, timeout edge + minutes set. | Follows timeout. | Survives | flowEngine.js:728-754 | - |
| TC-0505 | Question body empty. | Blocked. | Survives | flowValidation.js:313-315 | - |
| TC-0506 | Reply of 6,000 characters to a text field. | Saved or trimmed. | Unclear | flowEngine.js:205 no cap | Cap length |
### Wait (delay)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0507 | Wait 10 minutes. | Next step after 10 min (+5 s tick). | Survives | flowEngine.js:625-632 | - |
| TC-0508 | Wait with blank duration. | Blocked. | Fails | flowEngine.js:629-630 → 0, fires at once; no validation | Require duration > 0 |
| TC-0509 | Wait of -5 minutes via API. | Refused. | Fails | flowEngine.js:630 accepts | Validate range |
| TC-0510 | Wait 2 days, then text. | Warned (24h). | Survives (fixed B4) | flowValidation.js:88 IG only; WA stall | 24h path check |
| TC-0511 | Wait 2 days, then template. | Sent. | Survives | messagingService.js:182 | - |
| TC-0512 | Customer messages during the wait. | Run keeps waiting; rules may run. | Survives | flowEngine.js:921-935, 948 | - |
| TC-0513 | Contact deleted during the wait. | Run cancelled. | Survives | flowRunner.js:55-61 | - |
| TC-0514 | Wait with no outgoing edge. | Blocked. | Survives | flowValidation.js:215-222 | - |
### Check (condition)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0515 | "Has tag VIP" where tag is in contact_tags only. | Yes. | Survives | flowEngine.js:481-484 | - |
| TC-0516 | Tag deleted after go live. | No branch, no crash. | Survives | flowCondition.js:169-171 | Checks warning |
| TC-0517 | Field "is" check on a contact with no value. | No. | Survives | flowCondition.js:152 | - |
| TC-0518 | Field deleted after go live, op "is empty". | Treated as unknown. | Unclear | flowCondition.js:151 returns true | Fail closed on deleted field |
| TC-0519 | Number field "05" is "5". | Yes. | Survives | flowCondition.js:153-156 | - |
| TC-0520 | Date field gt "2026-12-01". | Text compare correct. | Survives | flowCondition.js:158 | - |
| TC-0521 | Opt-in is opted_in. | Correct. | Survives | flowCondition.js:175-177 | - |
| TC-0522 | Time 09:00-18:00 IST checked at 08:59 / 18:00. | No / No. | Survives | gates.js:35-36 | - |
| TC-0523 | Night window 21:00-06:00 (crosses midnight). | Allowed. | Fails | flowCondition.js:142 refuses start>=end | Allow wrap |
| TC-0524 | "All day" 00:00-23:59 at 23:59:30. | Inside. | Fails | gates.js:36 end exclusive; 24:00 not allowed (flowCondition.js:111) | Accept 24:00 |
| TC-0525 | Match "any" with one passing check. | Yes. | Survives | flowCondition.js:184 | - |
| TC-0526 | Condition loops back to itself. | Stops after 50 steps. | Survives | flowEngine.js:116, 506-513 | - |
### Split test (randomizer)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0527 | Path weights 0 / 100. | Always path 2. | Survives | flowSteps.js:70-78 | - |
| TC-0528 | Weights 50/30/20. | Distribution holds. | Survives | flowSteps.js:70-78 (crypto.randomInt) | - |
| TC-0529 | Weights sum 90. | Blocked. | Survives | flowSteps.js:64 | - |
| TC-0530 | Live flow's weights edited to sum 50. | Refused. | Fails | automationFlows.js:239-252; pickPath returns last path (flowSteps.js:77) even weight 0 | Re-validate on edit |
| TC-0531 | 6 paths. | Blocked. | Survives | flowSteps.js:53 | - |
| TC-0532 | Path with weight > 0 but no branch. | Blocked. | Survives | flowValidation.js:112-113 | - |
### Update contact and other actions (action)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0533 | Add tag already on the contact. | No error. | Survives | contactTagsRepo.js:30-36 | - |
| TC-0534 | Remove tag the contact doesn't have. | No error. | Survives | flowEngine.js:228 | - |
| TC-0535 | Tag deleted after go live. | Skip and continue. | Fails | flowEngine.js:227 throws; customer's run stops | Skip + log |
| TC-0536 | Set field "City" to "Chennai". | Saved. | Survives | flowEngine.js:238-243 | - |
| TC-0537 | Set number field to "{{customer_name}}". | Blocked before go live. | Survives (fixed A4) | flowValidation.js:54 skips `{{` values; flowEngine.js:240-242 stalls | Type-aware token check |
| TC-0538 | Set field to "{{city_from_form}}". | Filled or blocked. | Survives (fixed A4) | flowEngine.js:238 renderBody customer_name only; literal saved | Shared renderer |
| TC-0539 | Field deleted after go live. | Skip and continue. | Fails | flowEngine.js:233 throws | Skip + log |
| TC-0540 | Clear field. | Value removed. | Survives | flowEngine.js:234-237 | - |
| TC-0541 | Set opted_in on an opted-out contact. | Refused, reason logged. | Survives | flowEngine.js:257-268 | - |
| TC-0542 | Set opt-in with no event chosen. | Blocked. | Survives | flowValidation.js:68-70 | - |
| TC-0543 | Assign the chat to a team member. | Step exists. | Fails | flowValidation.js:37 no assign kind | Add assign action |
| TC-0544 | Start follow-up on a draft sequence. | Skip and continue, or blocked. | Fails | flowValidation.js:63-66 allows draft; flowEngine.js:288 throws, run stops | Skip + log, or Checks advice |
| TC-0545 | Subscribe a contact already in the sequence. | Stays where they are. | Unclear | flowEngine.js:289; sequencesRepo.enrol not read | Confirm idempotent |
| TC-0546 | Unknown action kind via API. | Blocked. | Survives | flowValidation.js:41 | - |
### Hand to a person / notify team
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0547 | Hand over with reason "Refund". | Inbox shows needs a person. | Survives | flowEngine.js:269-278 | - |
| TC-0548 | Hand over with blank reason. | Default reason. | Survives | flowEngine.js:275 | - |
| TC-0549 | Hand over followed by more bot steps. | Bot stops or author warned. | Survives (fixed A3) | flowEngine.js:67 (action auto-advances) | Checks advice |
| TC-0550 | Notify a team member who was later deleted. | Fall back to owner, run continues. | Fails | flowEngine.js:337 throws, run stops | Fall back to owner |
| TC-0551 | Notify where email sending fails. | Note kept, run continues. | Survives | flowEngine.js:346-353 | - |
| TC-0552 | Notify message with "<script>" in it. | Escaped in email. | Survives | flowEngine.js:328, 349 | - |
| TC-0553 | Notify text "{{customer_phone}} wants a call". | Phone filled. | Survives (fixed A4) | flowEngine.js:338 renderBody name only | Shared renderer |
| TC-0554 | Any send step stalls (window closed, template paused). | Chat flagged for a person. | Survives (fixed B3) | flowEngine.js:594-599 records event only | Set ai_handover_reason on stall |
### Call a web address (http_request)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0555 | https://127.0.0.1/hook. | Blocked at save and run. | Survives | flowHttp.js:55, 119 | - |
| TC-0556 | Host resolving to 10.0.0.5. | Blocked at connect. | Survives | flowHttp.js:102-111 | - |
| TC-0557 | https://2130706433/ (decimal IP). | Blocked. | Survives | WHATWG URL normalises; flowHttp.js:119 | - |
| TC-0558 | https://[::ffff:192.168.1.1]/. | Blocked. | Survives | publicUrl.js:20 | - |
| TC-0559 | NAT64 address 64:ff9b::a00:1. | Blocked. | Unclear | publicUrl.js:17-23 no 64:ff9b check | Add prefix |
| TC-0560 | Target answers 302 to an internal URL. | Failure branch. | Survives | flowHttp.js:142-145 | - |
| TC-0561 | Target takes 15 s. | Failure after 10 s. | Survives | flowHttp.js:163 | - |
| TC-0562 | Answer is 70 KB. | Failure. | Survives | flowHttp.js:150 | - |
| TC-0563 | Answer is HTML, saves configured. | Failure branch. | Survives | flowEngine.js:308 | - |
| TC-0564 | Answer 204 empty, no saves. | Success branch. | Survives | flowHttp.js:153-156 | - |
| TC-0565 | Save "items.0.name" to a text field. | Saved. | Survives | flowHttp.js:40-42 | - |
| TC-0566 | Save an object value. | Skipped. | Survives | flowEngine.js:315 | - |
| TC-0567 | Customer name with quotes in JSON body. | Escaped JSON. | Survives | flowHttp.js:37, 129 | - |
| TC-0568 | Header value never returned to browser. | Masked. | Survives | flowHttp.js:95-99 | - |
| TC-0569 | Saved header can't be decrypted (secret rotated). | Failure with "enter it again". | Survives | flowHttp.js:125 | - |
| TC-0570 | Webhook step runs inside Meta's webhook request (10 s each, several steps). | Off the webhook path. | Survives (fixed B8) | metaWebhook.js:439 awaits evaluateSafely before 200 (line 1114) | Run http steps from flowRunner, not the webhook |
### Go to another flow (go_to_flow)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0571 | Go to an active flow. | Continues there. | Survives | flowEngine.js:558-579 | - |
| TC-0572 | Target is a draft. | Stop with reason. | Survives | flowEngine.js:562-569 | Checks advice |
| TC-0573 | Target goes to itself. | Blocked. | Survives | flowValidation.js:121 | - |
| TC-0574 | A → B → A loop of sends. | Stops at 50 steps. | Survives | flowEngine.js:506-513 | - |
| TC-0575 | Target is an Instagram flow. | Blocked. | Survives | flowValidation.js:125 | - |
### More step checks (edges, conditions, questions, web address)
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0576 | Keyword branch "ஆம்" (Tamil yes) and customer sends "ஆம்". | Routed. | Survives | flowEngine.js:153-155, 180 | - |
| TC-0577 | Two keyword branches both "yes" on one buttons step. | Warned before go live. | Unclear | flowEdgesRepo.js:10 (first by priority wins); flowValidation.js no duplicate check | Duplicate-keyword advice |
| TC-0578 | Default branch added with priority 0 before a button branch. | Button branch still matched first. | Survives | flowEdgesRepo.js:1-10 (default sorts last) | - |
| TC-0579 | Keyword branch drawn from a Wait step via API. | Refused at save. | Survives | automationFlows.js:282; flowEngine.js:80-111 | - |
| TC-0580 | Check step with 11 rules. | Blocked. | Survives | flowCondition.js:121 | - |
| TC-0581 | "Greater than" check on a text field. | Blocked. | Survives | flowCondition.js:133 | - |
| TC-0582 | Ask a question into a number field; reply "-3.5". | Saved. | Survives | validate.js:750 | - |
| TC-0583 | Web address step, POST body that is not valid JSON. | Blocked at save. | Survives | flowHttp.js:65-69 | - |
| TC-0584 | Web address step with a "Host" header or 11 headers. | Blocked. | Survives | flowHttp.js:58, 62 | - |
| TC-0585 | Web address "https://user:pass@api.example.com". | Blocked, told to use a header. | Survives | flowHttp.js:54, 118 | - |
### End and run-wide
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0586 | End step reached. | Run completed. | Survives | flowEngine.js:617-619 | - |
| TC-0587 | Next step deleted while contact mid-run. | Stop at last real step. | Survives | flowEngine.js:580-587 | - |
| TC-0588 | Live flow node edited to an invalid config (any type). | Refused or flow paused. | Fails | automationFlows.js:239-252 no validateFlow on node edit | Re-validate when flow is active |
| TC-0589 | Unknown node type in DB. | Stall, no crash. | Survives | flowEngine.js:403-405 | - |
### Instagram equivalents
| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0590 | Tamil DM text of 400 chars (~1,200 bytes). | Blocked before go live. | Fails | instagramService.js:16, 275 refuse at send; flowValidation.js no byte check | Byte check in validation/preview |
| TC-0591 | Buttons body + titles together over 1000 bytes. | Blocked. | Fails | igFlowSteps.js:150 appends titles; no pre-check | Same |
| TC-0592 | Typed button label "Yes" on desktop Instagram. | Routed. | Survives | flowEngine.js:823-828 | - |
| TC-0593 | Comment-started flow whose first step is Buttons. | Blocked before go live. | Fails | igFlowSteps.js:131, 147 stall at run | Checks: comment trigger needs text first |
| TC-0594 | Send Media with caption. | File then caption DM. | Survives | igFlowSteps.js:154-160 | - |
| TC-0595 | Set field with no linked WhatsApp contact. | Skipped, run continues. | Survives | igFlowSteps.js:172-173 | - |
| TC-0596 | Send Template / List / Form added via API to an IG flow. | Refused. | Survives | automationFlows.js:219-221 | Fix palette (bug 5) |
| TC-0597 | Ask for WhatsApp number, reply "98765 43210". | 919876543210 saved/linked. | Survives | igFlowSteps.js:46-51, 63-83 | - |
| TC-0598 | Number reply that belongs to another contact. | Not auto-linked. | Survives | igFlowSteps.js:71 | - |
| TC-0599 | Hourly IG cap hit mid-run. | Stop, chat flagged. | Survives | igFlowSteps.js:113-118 | - |
| TC-0600 | Wait of 24 h in an IG flow. | Blocked. | Survives | flowValidation.js:88-90 | - |

## Summary

- Total 200: **Survives 125, Fails 62, Unclear 13.** Automation only: AI steps were removed on owner instruction and replaced by 10 automation cases (TC-0576 to TC-0585).
- Pattern: most Fails are not crashes. The engine stops safely, but (a) go-live validation misses the problem, (b) the stop is silent to the customer and the team, or (c) the message goes out wrong.

### Top 10 Fails, ranked by customer harm

| # | Case | Harm | One-line fix |
|---|---|---|---|
| 1 | TC-0412, TC-0503 (STOP mid-flow) | Flow keeps messaging a customer who said STOP | End the active run when an opt-out is recorded (metaWebhook.js:391) |
| 2 | TC-0554, TC-0410 (stall flags nobody) | Customer left with no reply, team never told | Set `ai_handover_reason` on every stall in runSteps' catch |
| 3 | TC-0417, TC-0419, TC-0420 (template variables, bugs 1-2) | Blank or refused template, flow dies | Pass attribute values; block unmapped variables at go live |
| 4 | TC-0588, TC-0470, TC-0530 (live edits not re-validated) | A save on a live flow breaks it for everyone instantly | Run validateFlow on node PATCH when the flow is active |
| 5 | TC-0457, TC-0456 (parked forever) | Customer can never start another flow | Default timeout, or let a new keyword replace a waiting run |
| 6 | TC-0404, TC-0538, TC-0553 (bug 3) | Literal "{{order_id}}" reaches the customer | One shared renderer + Checks warning for unknown tokens |
| 7 | TC-0411 (out-of-order after retry queue) | Messages arrive out of order (buttons before the template they refer to) | `retryTransient: false` for flow sends |
| 8 | TC-0510, TC-0458 (wait over 24 h) | Run stalls silently after the wait | 24h-window path check in flowChecks |
| 9 | TC-0535, TC-0539, TC-0544, TC-0550 (internal step stops the run) | A deleted tag, field, team member or a draft sequence stops the customer's whole flow | Skip the internal step, log it, continue |
| 10 | TC-0443, TC-0448, TC-0450 (bad buttons pass go live) | Every customer reaching it gets nothing | Per-type config checks for buttons in flowValidation |

Also worth fixing early: Instagram 1000-byte limit not checked before go live; typed button titles not matched on WhatsApp; capture of "1,200", "25/12/2026", "Yes" or a photo; template language variant not selectable; contact name with `$&` corrupting text (flowEngine.js:165).
