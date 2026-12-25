# Test cases TC-0601 to TC-0800: WhatsApp / Meta platform, channels, other systems

Area: how a running flow behaves when it meets Meta's rules and errors, webhook delivery,
coexistence echoes, consent, account state, the inbox, the Hub API,
forwarding, broadcasts, sequences, Instagram, calls, time zones and multiple numbers.
Judged by reading code on 2026-12-23. Nothing was run.

Legend
- **Survives**: code shows the right (or a safe) outcome today.
- **Fails**: code clearly shows a wrong outcome for the customer or the client.
- **Unclear**: depends on Meta behaviour not confirmed, or code does not decide it.
- "Survives (stall)" = nothing crashes and nothing wrong is sent, but the run stops.

Path short names (all under `server/src/`): MW `routes/metaWebhook.js`, MS
`services/messagingService.js`, FE `services/flowEngine.js`, FR `services/flowRunner.js`,
AE `services/automationEngine.js`, CR `repositories/consentRepo.js`, CH
`repositories/chatsRepo.js`, CFS `repositories/contactFlowStateRepo.js`, MST
`utils/metaSendThrottle.js`, MRR `services/messageRetryRunner.js`, SR
`services/sequenceRunner.js`, BR `services/broadcastRunner.js`, IGS
`services/instagramService.js`, IGA `services/igAutomation.js`, IGF
`services/igFlowSteps.js`, SA `services/serviceAccess.js`, RAS
`middleware/requireActiveSubscription.js`, CHR `routes/chats.js`, WR
`repositories/wabasRepo.js`, FS `services/formSender.js`, FWR `services/forwardRunner.js`,
WE `utils/webhookEvents.js`.

Two root causes explain most Fails: (1) an active run is never ended or paused by
anything outside the flow (STOP, a person replying, resolve, suspension, delivery failure),
and has no expiry; (2) free-form steps have no fallback when the 24h window has closed.

### A. 24-hour window closing mid-flow

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0601 | Buttons -> Wait 25h -> Send text. | Template fallback, or end + flag team. | Survives (fixed B4) | MS:182-186, FE:590-599 | Per-step fallback template; else end run + set needs-person. |
| TC-0602 | Buttons step, 30h timeout branch sends text. | Same as 0601. | Survives (fixed B4) | FE:728-757, MS:182 | Same; Checks warns on timeout > 24h with free-form next. |
| TC-0603 | Wait 23h59m then Send text. | Sent. | Survives | MS:46-50 | - |
| TC-0604 | Wait 25h then approved utility template. | Sent. | Survives | MS:189-199 | - |
| TC-0605 | Wait 25h then Send form with "send anytime" template. | Template version sent. | Survives | FS:22-37 | - |
| TC-0606 | Wait 25h then Send form, no template on the form. | Clear stop, team told. | Survives (fixed B4) | FS:32-33, FE:594-599 | Flag needs-person on stall; Checks warns at Go live. |
| TC-0607 | Wait 25h then Send media. | Fallback or flag. | Survives (fixed B4) | MS:182 | As 0601. |
| TC-0608 | Wait 25h then Send list. | Fallback or flag. | Survives (fixed B4) | MS:182 | As 0601. |
| TC-0609 | Wait 25h then Ask a question (capture_reply). | Fallback or flag. | Survives (fixed B4) | FE:362-366, MS:182 | As 0601. |
| TC-0610 | Run stalled on window; customer writes next day with a keyword. | Fresh run starts. | Survives | CFS:16-22 (stalled not active) | - |
| TC-0611 | Customer replies at 23h59m55s; flow sends 10s later. | Window reopened, sent. | Survives | CH:398-400 | - |
| TC-0612 | Our check passes, Meta says window closed (131047, clock skew). | Stops, reason kept. | Survives (stall) | MS:420-432 | - |
| TC-0613 | Staff reply in inbox does not extend the window. | Window from customer only. | Survives | CH:398-400 | - |
| TC-0614 | Owner echo from phone must not reopen the window. | Unchanged last_inbound_at. | Survives | CH:450-461 | - |
| TC-0615 | Customer calls (missed); flow then sends free text. | Only if Meta counts calls as opening the window. | Survives (fixed B4) | CH:343-351 | Confirm Meta rule; else stop bumping last_inbound_at on calls. |
| TC-0616 | Only a reaction after 23h, flow sends text at 25h. | Window per Meta rule for reactions. | Survives (B4: Meta names only messages and calls) | MW:245-248 (reaction skips insert) | Confirm Meta rule. |
| TC-0617 | New-chat trigger (request_welcome) then text step. | Sent (window open). | Survives | MW:272-273, CH:398 | - |
| TC-0618 | Builder saves a path Wait 2 days -> text with no warning. | Warning before Go live. | Survives (fixed B4) | flowValidation has no window check (design doc "24h-window path check" new) | Build flowChecks 24h path advice. |
| TC-0619 | Message in retry queue while window closes (~70 min). | Fails cleanly. | Survives | MRR:31-57 | - |
| TC-0620 | Sequence step after window. | Template only, sent. | Survives | SR:72-101 | - |
| TC-0621 | Customer replies while flowRunner holds the run ('processing') on a Wait. | Recorded, not lost. | Survives | CFS:16-22, FE:175-187 | - |
| TC-0622 | Any window stall. | Visible in inbox. | Survives (fixed B3) | FE:594-599 (flow_events only) | Set ai_handover_reason on stall. |

### B. Meta errors on send

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0623 | 130429 throughput on a webhook-driven step. | Paced + retried. | Survives | MST:18-27, 78-88 | - |
| TC-0624 | 130429 persists past inline retries. | Queued, run continues. | Survives | MS:413-416 | - |
| TC-0625 | Queued flow message finally fails after ~70 min. | Run told; team told. | Fails | MRR:50-57 (no flow link) | On final failure stall run + flag. |
| TC-0626 | Inline 1/2/4s retries push webhook past Meta's 3s; Meta redelivers. | No double flow. | Survives | CH:382, MW:354 | - |
| TC-0627 | Meta 20s timeout inside a flow send. | Not retried inline; queued. | Survives | MST:36-38 | - |
| TC-0628 | Template step accepted, then async 131049 failure; next step waits for reply. | Run ends or takes failure path. | Fails | MW:619-625, CFS (no expiry) | Failed status of a flow message ends/branches the run. |
| TC-0629 | Same with async 131026 undeliverable. | Same. | Fails | MW:619-625 | Same. |
| TC-0630 | Sync 131047 on a text step. | Stops with reason. | Survives (stall) | MS:420-432 | - |
| TC-0631 | 131051 unsupported type. | Stops. | Survives (stall) | FE:594-599 | - |
| TC-0632 | Template with `{{vars}}` from contact fields sends blank -> 132000. | Real values sent. | Survives (fixed A4) | FE:438-441 | Pass attribute values; editor variable mapping (bugs 1-2). |
| TC-0633 | 132001 template missing on Meta, row local. | Stops. | Survives (stall) | FE:594-599 | - |
| TC-0634 | Template paused (132015). | Refused before send. | Survives | MS:82-104 | - |
| TC-0635 | Template disabled (132016). | Refused before send. | Survives | MS:82-104 | - |
| TC-0636 | 132012 parameter format (newline in value). | Stops. | Survives (stall) | FE:594-599 | Strip newlines in params. |
| TC-0637 | Template deleted locally after flow built. | Clear stall reason. | Survives | FE:431-436 | - |
| TC-0638 | Approved template edited, in re-review. | Still sendable. | Survives | MS:67-80 | - |
| TC-0639 | Error 100: bad media URL on Send media. | Stops with reason. | Survives (stall) | MS:247 | - |
| TC-0640 | Token expired (190) mid-flow. | Stops; ops alerted. | Survives (stall) | alertRunner.js:25, 203 | - |
| TC-0641 | WABA row disconnected mid-flow. | Stops cleanly. | Survives (stall) | MS:38-43 | - |
| TC-0642 | Number deregistered (133010). | Stops; client sees why. | Survives (fixed B7) | FE:594-599 | Surface stall counts per flow. |
| TC-0643 | Account restricted via account_update. | Flows pause. | Survives (fixed B7) | MW:777-823 (stored only) | Pause sends while restricted. |
| TC-0644 | Quality flagged (phone_number_quality_update). | Considered. | Survives (B7: a quality warning alone sends nothing; a quality block 131048 pauses) | MW:942-943 (unmapped) | - |
| TC-0645 | Tier cap reached; template step to a new conversation. | Stops. | Survives (stall) | MS (no tier check) | - |
| TC-0646 | Plan monthly limit reached mid-flow. | Stops with reason. | Survives (stall) | MS:133-146 | - |
| TC-0647 | 131048 spam rate limit. | Stops. | Survives (stall) | MST:27 (not transient) | - |
| TC-0648 | 131056 pair rate limit. | Retried. | Survives | MST:27 | - |
| TC-0649 | Meta 5xx. | Retried/queued. | Survives | MST:33 | - |
| TC-0650 | Step 2 of a 3-message chain fails. | Step 1 not resent; stop. | Survives (stall) | FE:590-599 | "Retry from here" later. |

### C. Status webhooks

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0651 | Duplicate 'delivered'. | One forward. | Survives | MW:647-652 | - |
| TC-0652 | 'read' arrives before 'delivered'. | Stays read; delivered_at stamped. | Survives | CH:572-595 | - |
| TC-0653 | 'failed' after 'delivered'. | Ignored. | Survives | CH:578-583 | - |
| TC-0654 | Status arrives before the send's meta id is saved. | Applied later. | Fails | CH:565-570 (no row -> null) | Short orphan-status buffer. |
| TC-0655 | Early 'failed' lost by that race. | Message shows failed. | Fails | CH:570 | Same. |
| TC-0656 | No status ever arrives. | Stays sent; nothing breaks. | Survives | CH:565-600 | - |
| TC-0657 | Status id from another client. | No-op. | Survives | CH:566-570 | - |
| TC-0658 | Call status in statuses[]. | Skipped. | Survives | MW:622 | - |
| TC-0659 | Status for a billing message. | Separate table. | Survives | MW:633-637 | - |
| TC-0660 | 50 statuses in one payload. | All applied. | Survives | MW:620 | - |
| TC-0661 | Flow message status forwarded. | With wasi_message_id. | Survives | MW:654-660 | - |
| TC-0662 | Pricing marketing_lite on a flow template. | send_route set. | Survives | MW:627-631 | - |
| TC-0663 | Status redelivered after a 500. | No double forward. | Survives | MW:647-652 | - |
| TC-0664 | Failed status on a flow message. | Inbox shows failed + reason. | Survives | CH:565-600 | - |
| TC-0665 | Unknown status string from Meta. | Ignored safely. | Survives (fixed B8) | CH:572 | - |

### D. Inbound webhook delivery

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0666 | Meta redelivers an inbound message. | Flow not run twice. | Survives | CH:382, MW:354 | - |
| TC-0667 | Throw after insert (e.g. usage counter) -> 500 -> redelivery. | Flow + forward still happen. | Fails | MW:355 (unguarded), MW:354 skip | Guard post-insert steps or forward first. |
| TC-0668 | 3 messages from one contact in one payload. | Each matched in order sensibly. | Unclear | MW:228 | - |
| TC-0669 | Payload with 2 contacts. | Each gets own name. | Survives (fixed B8) | MW:227, 230 (contacts[0]) | Match contacts by wa_id. |
| TC-0670 | Double tap: two webhooks same contact at once. | One next step. | Fails | FE:693-716 (send before CAS) | Claim run before sending. |
| TC-0671 | Unknown WABA id. | Skipped, 200. | Survives | MW:977-983 | - |
| TC-0672 | Bad signature. | 401. | Survives | MW:957 | - |
| TC-0673 | messages + statuses in one change. | Both handled. | Survives | MW:1009-1018 | - |
| TC-0674 | Echo field with a messages array. | Not inbound. | Survives | MW:1009 | - |
| TC-0675 | Inbound delivered hours late. | Window from real time. | Survives | CH:400 | - |
| TC-0676 | Inbound B processed before A. | Sensible order. | Unclear | MW:228 | - |
| TC-0677 | 100 messages, flow sends inline. | No loss. | Survives | MW:947, CH:382 | Move flow sends off the request later. |
| TC-0678 | DB error in flow evaluate. | flow_error logged, forward ok. | Survives | FE:980-989, MW:439-446 | - |
| TC-0679 | Flow step "Call a web address" points at a private/internal IP. | Refused, Failed branch. | Survives | utils/flowHttp.js:5-8, 27 | - |
| TC-0680 | Opt-out write fails. | Durable row + alert. | Survives | CR recordOptOutDurable | - |
| TC-0681 | 'system' message (number changed). | No flow/rule reply. | Fails | MW:283 (becomes "[system]") | Skip flows/rules for system types. |
| TC-0682 | 'unsupported' message type. | No flow/rule reply. | Fails | MW:283 | Same. |
| TC-0683 | CTWA referral arrives mid-flow. | Ad rule does not hijack. | Survives | AE:204-211 (allowSource false) | - |
| TC-0684 | Old run (no timeout) from last week eats a new first message. | Old run expired; triggers work. | Fails | CFS:16-22, AE:112 | Expire waiting runs after N days. |
| TC-0685 | Message from the business's own number. | Ignored. | Survives (fixed B8) | MW:228-240 | - |

### E. Inbound message types

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0686 | Location sent to Ask a question (text field). | Not stored as text. | Fails | FE:198-220, MW:283 | Skip non-text answers or re-ask. |
| TC-0687 | Image sent to Ask a question. | Not stored as "[image]". | Fails | MW:283 | Same. |
| TC-0688 | Voice note to buttons step with default edge. | Re-prompt. | Unclear | FE:183-186 | - |
| TC-0689 | Sticker to number field. | Skipped, run advances. | Survives | FE:198-222 | - |
| TC-0690 | 👍 reaction to a buttons question. | No advance. | Survives | MW:245-248 | - |
| TC-0691 | Quote-reply "yes" to old buttons message. | Matched by text. | Survives | MW:344 | - |
| TC-0692 | Cart order mid-flow. | Stored as readable text. | Survives | MW:276 | - |
| TC-0693 | Submits the step's own form. | Continues. | Survives | FE:912-919 | - |
| TC-0694 | Submits another form. | Run waits; response stored. | Survives | MW:362-376 | - |
| TC-0695 | List row tap. | Treated as button. | Survives | FE:146-149 | - |
| TC-0696 | Template quick-reply tap while flow waits on button ids. | Matches by payload. | Unclear | FE:145-151, MW:269 | Map msg.button.payload to buttonId. |
| TC-0697 | Tap on a button from a finished run. | Ignored. | Survives | FE:175-187 | - |
| TC-0698 | Call permission reply mid-flow. | Never reaches flow. | Survives | MW:355 | - |
| TC-0699 | request_welcome while in a flow. | Ignored by flow. | Unclear | MW:272 | - |
| TC-0700 | Contact card shared. | Sensible. | Unclear | MW:283 | - |
| TC-0701 | Button title edited after send; old tap. | Matched by id. | Survives | FE:142-144 | - |

### F. Coexistence echoes and people in the inbox

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0702 | Owner replies from phone mid-flow (echo on). | Run pauses. | Survives (fixed A3) | CH:450-461, FE:938-955 | Pause/end run on human echo. |
| TC-0703 | Customer answers owner; flow's Ask step stores it. | Not captured. | Survives (fixed A3) | FE:882-891 | Same. |
| TC-0704 | Echo field not subscribed (prod today). | Flows see phone replies. | Fails | SPEC decision 14 | Subscribe smb_message_echoes. |
| TC-0705 | Echo of a button reply. | Stored. | Survives | MW:594-607 | - |
| TC-0706 | Echo with no `to`. | Skipped, logged. | Survives | MW:589-592 | - |
| TC-0707 | Echo redelivered. | Stored once. | Unclear | CH:insertEcho | - |
| TC-0708 | Agent sends text in inbox while flow is on a Wait. | Bot stays quiet. | Survives (fixed A3) | FR:55-64 | Pause run on human send. |
| TC-0709 | Agent assigns chat mid-flow. | Run pauses. | Survives (fixed A3) | CHR:104-121 | Same. |
| TC-0710 | Agent resolves chat mid-flow. | Run ends. | Survives (fixed A3) | CHR:139-141 | End run on resolve. |
| TC-0711 | Customer writes after resolve; old run eats it. | Fresh start. | Survives (fixed A3) | CH:348, FE:938 | Same. |
| TC-0712 | Hand to a person step. | Needs-person shown. | Survives | FE:269-276 | - |
| TC-0713 | Notify team step can't email. | Run continues. | Survives | FE:334-356 | - |
| TC-0714 | Agent retries a failed flow text. | Allowed in window. | Survives | MS:461-530 | - |
| TC-0715 | Flow deleted while contacts are mid-run. | Runs removed, no crash. | Survives | db/migrations/023_automation_flows.js:97 (cascade) | - |
| TC-0716 | Agent blocks contact mid-flow. | Run ends. | Survives (fixed A5) | CHR:350-360 | End run on block. |
| TC-0717 | Contact deleted mid-flow. | Run cancelled. | Survives | FR:55-61 | - |
| TC-0718 | Contact deleted during webhook processing. | No crash. | Unclear | MW:228-354 | - |
| TC-0719 | Keyword rule's text reply fails (WABA disconnected). | Ingestion and forwarding continue. | Survives | AE:126-131 | - |

### G. Consent: STOP, START, blocked

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0720 | STOP while buttons step has a default edge. | Run ends, nothing more sent. | Survives (fixed A1) | MW:391-439, FE:183-186 | End active run on opt-out. |
| TC-0721 | STOP while flow is on a Wait. | Run ends. | Survives (fixed A1) | CR:97-104 (sequences only) | Same, in CR transaction. |
| TC-0722 | After STOP flow reaches a marketing template. | Refused. | Survives | MS:118-122 | - |
| TC-0723 | After STOP flow sends a utility template. | Not sent. | Survives (fixed A1) | MS:112-114 | Same as 0720. |
| TC-0724 | STOP inside a sequence. | Stopped. | Survives | CR:97-104 | - |
| TC-0725 | "stop" is also a flow button/keyword. | Opt-out wins. | Survives (fixed A1) | MW:391, FE:938 | - |
| TC-0726 | START mid-flow. | Opt-in recorded. | Survives | MW:411-417 | - |
| TC-0727 | START after STOP. | Opt-out lifted. | Survives | CR allowOverrideOptOut | - |
| TC-0728 | Flow Set opt-in on opted-out contact. | Blocked. | Survives (stall) | FE:258-262 | - |
| TC-0729 | Marketing template, unknown consent, no attestation. | Refused. | Survives (stall) | MS:124-128 | - |
| TC-0730 | Same with attestation. | Sent. | Survives | MS:123 | - |
| TC-0731 | STOP write fails twice. | Durable + alert. | Survives | CR recordOptOutDurable | - |
| TC-0732 | Opt-out via Meta user_preferences mid-flow. | Recorded. | Fails | MW (no handler) | Build user_preferences handler. |
| TC-0733 | Campaign hits opted-out contact in a flow. | Skipped. | Survives | BR:191 | - |
| TC-0734 | Business-blocked contact reached by flow/sequence/campaign. | Skipped. | Survives (fixed A5) | only CHR:356 reads whatsapp_blocked_at | Check block in send path. |
| TC-0735 | "yes"/"cancel" typed mid-flow. | No consent change. | Survives | utils/optOutKeywords.js | - |
| TC-0736 | Tamil STOP word mid-flow. | Run ends. | Survives (fixed A1) | as 0720 | As 0720. |
| TC-0737 | Hub API send with optIn during a flow. | Recorded. | Survives | services/hubApiConsent.js | - |

### H. Account state mid-run

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0738 | Client suspended; customer messages a flow keyword. | No automated sends. | Survives (fixed A2) | MW:354-439, MS:174-200 (no status check) | serviceBlockReason in sendChatMessage. |
| TC-0739 | Suspended client's Wait steps fire. | Paused. | Survives (fixed A2) | FR:79-90 | Same. |
| TC-0740 | Suspended client's sequences. | Paused. | Survives (fixed A2) | SR:113 | Same. |
| TC-0741 | Suspended client's running campaign. | Paused. | Survives (fixed A2) | BR:201-260 | Same. |
| TC-0742 | Unpaid signup tries to build a flow. | 402. | Survives | RAS:25-27 | - |
| TC-0743 | Partner trial ends mid-flow (-> pending_setup). | Sends stop. | Survives (fixed A2) | SA:9-12 (read by routes only, not senders) | Same as 0738. |
| TC-0744 | Suspended client Hub API send. | 402. | Survives | middleware/requireApiKey.js:19 | - |
| TC-0745 | Suspended client's keyword text-reply rule fires. | Not sent. | Survives (fixed A2) | AE:124, MS:174-200 (no status check) | As 0738. |
| TC-0746 | Suspended client Instagram rules/flows. | Off. | Survives (fixed A2) | IGA:288-320, IGS:345 | Check status in IG send. |
| TC-0747 | API-only partner tenant has old flows. | Can pause them. | Survives (fixed A2) | RAS:28-34, apiV1Automation.js:29 | Open automation toggle, or pause on plan switch. |
| TC-0748 | Retry queue replays for a suspended client. | Not sent. | Survives (fixed A2) | MRR:31-45 | Same as 0738. |
| TC-0749 | Client pays, reactivated. | Flows resume. | Survives | services/subscriptionPayment.js | - |

### I. Rules and flow lifecycle

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0750 | Keyword rule points at a Draft flow. | Nothing sent, falls through. | Survives | AE:107, 116-118 | - |
| TC-0751 | Go-to-flow target archived while a contact is mid-run. | Stall with clear reason. | Survives (stall) | FE:558-569 | - |
| TC-0752 | Next step deleted while a contact waits on the current one. | Stall, run kept at real step. | Survives (stall) | FE:577-586 | - |
| TC-0753 | Ad-click rule (once per chat) clicked twice. | Fires once. | Survives | AE:211 | - |
| TC-0754 | QR-code rule scanned twice. | Fires each time. | Survives | AE:86 | - |
| TC-0755 | Web-address step takes 10s inside the inbound webhook; Meta retries. | No second run. | Survives | utils/flowHttp.js:22, CH:382 | - |
| TC-0756 | Marketing template step for a client with MM API on. | Sent via marketing_messages. | Survives | MS:386 | - |
| TC-0757 | `*` catch-all mid-flow. | Suppressed. | Survives | FE:950 | - |
| TC-0758 | Text keyword rule mid-flow. | One coherent thread. | Unclear | AE:124 | - |
| TC-0759 | Keyword for another flow while in a flow. | Customer gets an answer. | Fails | AE:107-118 (already_active = handled) | Supersede, or Checks warns. |
| TC-0760 | Authentication template used as a flow step. | Refused clearly. | Survives (stall) | MS:225 | Hide auth templates in step picker. |
| TC-0761 | Instagram comment-started flow begins with Buttons. | Refused with reason. | Survives (stall) | IGF:131, 147 | Checks warning. |
| TC-0762 | Instagram send limit reached mid-flow. | Step skipped with reason. | Survives (stall) | IGF:113 | - |
| TC-0763 | Instagram `*` DM rule while a flow is active. | Not fired. | Survives | IGA:42-50, 315 | - |

### J. Hub API and webhook forwarding

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0764 | Hub API text send while flow waits. | Sent. | Survives | MS:174 | - |
| TC-0765 | Hub API template quick reply tapped mid-flow. | Routed to sender. | Unclear | FE:145-151 | Route by context id. |
| TC-0766 | Partner CRM needs flow's outbound text. | Forwarded. | Fails | WE:1 (no message.sent) | Add message.sent event. |
| TC-0767 | Partner needs to know a run stalled. | Event or API. | Survives (fixed B3) | WE:1 | Add flow event. |
| TC-0768 | Forward target down. | Backoff; flow fine. | Survives | FWR:60-75 | - |
| TC-0769 | Customer reply to flow forwarded with ids. | Yes. | Survives | MW:552-560 | - |
| TC-0770 | Hub API archives flow mid-run. | People finish. | Survives | design doc "Paused" | - |

### K. Broadcasts and sequences

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0771 | Campaign quick-reply tap eaten by old flow's default edge. | Goes to campaign path. | Fails | FE:183-186 | Route template replies by context id. |
| TC-0772 | Campaign reply keyword starts a flow; contact mid-flow. | Customer gets campaign flow. | Fails | AE:112 | As 0759. |
| TC-0773 | Campaign and flow send same minute. | Both paced. | Survives | MST:78 | - |
| TC-0774 | Sequence and flow both message same minute. | Coordinated. | Unclear | SR, FE | - |
| TC-0775 | Sequence template paused by Meta. | Enrolment paused. | Survives | SR:72-101 | - |
| TC-0776 | Sequence for a non-India client. | Their send window. | Fails | SR:21-35 (IST fixed) | Per-client timezone. |
| TC-0777 | Sequence step 24h late. | Skipped. | Survives | SR:72-101 | - |
| TC-0778 | Campaign recipient with recent 131049. | Flagged in review. | Survives | utils/recipientRisk.js | - |

### L. Instagram

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0779 | IG DM step > 24h after last message. | Refused, stall. | Survives (stall) | IGS:281 | - |
| TC-0780 | Comment start, private reply, DM continues. | Works. | Survives | FE:606-613 | - |
| TC-0781 | Private reply after 7 days. | Refused. | Survives | IGS:13 | - |
| TC-0782 | IG wait > 23h. | Refused at save. | Survives | mc-6b validation | - |
| TC-0783 | IG token expired mid-flow. | Account marked, steps stop. | Survives (stall) | IGS:172-178 | - |
| TC-0784 | IG account disconnected. | Events ignored. | Survives | IGS:224 | - |
| TC-0785 | Owner replies from Instagram app mid-flow. | Run pauses. | Survives (fixed A3) | IGS:87 (echoes dropped) | Treat echo not from Wasi as human. |
| TC-0786 | IG event redelivered. | Once. | Survives | IGS:236-246 | - |
| TC-0787 | IG reaction. | Shown, no flow. | Survives | IGS:229-232 | - |
| TC-0788 | Story mention while a run is active. | Not into run. | Unclear | IGA:303 | - |
| TC-0789 | IG Add tag with no linked contact. | Skipped. | Survives | IGF:173 | - |
| TC-0790 | Same person in IG run and WhatsApp run. | Coordinated. | Unclear | CFS:31-36 | - |
| TC-0791 | IG blocked word mid-flow. | Flag person. | Survives | IGA:290-291 | - |
| TC-0792 | "STOP" in an IG DM mid-flow. | Run ends. | Unclear | IGA (no consent handling) | - |

### M. Calls, time zones, several numbers

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0793 | Call rings while flow waits. | Logged, flow untouched. | Survives | MW:875-925 | - |
| TC-0794 | Client with two WABAs; chat via A, flow replies. | From A. | Cannot happen (one number per account, B5) | WR:14-16, MS:38-43 | Send from chat's WABA. |
| TC-0795 | Template approved only on A, flow sends. | Uses A. | Cannot happen (one number per account, B5) | WR:14-16 | Same. |
| TC-0796 | Webhook from older WABA A. | Replies from A. | Cannot happen (one number per account, B5) | WR:14-16 | Same. |
| TC-0797 | Check step on time of day. | Client time zone. | Survives | utils/flowCondition.js:11 | - |
| TC-0798 | Wait crossing midnight. | Exact minutes. | Survives | FE:640-643 | - |
| TC-0799 | Server restart during a Wait. | Resumes. | Survives | CFS:67-80 | - |
| TC-0800 | Customer calls back after a window stall. | Sensible restart. | Survives (fixed B4) | CH:343-351 | - |

## Summary

Counts: **Survives 122 (101 + 21 "Survives (stall)"), Fails 54, Unclear 24** (total 200, unique IDs TC-0601..TC-0800). Automation only; no AI-assistant cases.

Top 10 Fails, ranked by customer harm:
1. **TC-0720/0721/0723/0736**: after STOP the flow keeps messaging. Fix: end the active run in the same opt-out transaction (CR:97).
2. **TC-0738-0741, 0743, 0745, 0746, 0748**: suspended or expired accounts keep sending by flows, keyword replies, sequences, campaigns and IG. Fix: `serviceBlockReason` check in `sendChatMessage`, IG send and the runners.
3. **TC-0702/0703/0708-0711/0785**: a person replies (inbox, phone, Instagram app), assigns or resolves, and the bot talks over them. Fix: pause the run on a human send, assign or resolve.
4. **TC-0601-0609, 0622**: free-form step after 24h stalls silently. Fix: fallback template per step, otherwise end + needs-person.
5. **TC-0794-0796**: a client with several numbers replies from the wrong number. Fix: send from the chat's WABA.
6. **TC-0628/0629/0625**: a failed delivery leaves the run waiting forever. Fix: a failed status ends or branches the run.
7. **TC-0684**: runs never expire, so old runs swallow new chats. Fix: expire waiting runs.
8. **TC-0759/0772/0771**: keywords and campaign replies are swallowed by an active run. Fix: supersede or route by context id.
9. **TC-0670**: a double tap sends two next steps. Fix: claim the run before sending.
10. **TC-0632**: template variables go out blank. Fix: pass contact-field values, plus editor mapping.
