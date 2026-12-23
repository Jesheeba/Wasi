# Root causes of the Fails and Unclear test cases (TC-0001 to TC-1000)

Source: the five `test-cases-*.md` files in this folder (272 Fails, 82 Unclear; 1,000 rows). Every Fails/Unclear row is assigned to exactly one root cause, from its Evidence and Fix needed cells. Read-only analysis of master on 2026-12-23; nothing was run. `(U)` marks an Unclear row; all other IDs are Fails. Line numbers are on master today.

## 1. Summary

| Root cause | Fails | Unclear | IDs |
|---|---|---|---|
| R1 Opt-out (STOP) does not end runs / rules reply to opted-out | 12 | 4 | 0137(U), 0161, 0162, 0168, 0340, 0345, 0368(U), 0369(U), 0412, 0503, 0720, 0721, 0723, 0725(U), 0732, 0736 |
| R2 Blocked account still sends | 9 | 2 | 0177(U), 0356(U), 0738, 0739, 0740, 0741, 0743, 0745, 0746, 0747, 0748 |
| R3 Human takeover not respected | 13 | 2 | 0090, 0091, 0348, 0349, 0350, 0351(U), 0549(U), 0702, 0703, 0704, 0708, 0709, 0710, 0711, 0785 |
| R4 Runs stuck forever | 10 | 0 | 0285, 0286, 0292, 0294, 0324, 0456, 0625, 0628, 0629, 0684 |
| R5 Concurrency / duplicate sends | 9 | 8 | 0102(U), 0310(U), 0320, 0321, 0325(U), 0333, 0334, 0336(U), 0337, 0654, 0655, 0667, 0668(U), 0670, 0676(U), 0707(U), 0718(U) |
| R6 Active run swallows new keywords / menu / campaign replies | 9 | 4 | 0101, 0111, 0140, 0141, 0284, 0457, 0460(U), 0696(U), 0758(U), 0759, 0765(U), 0771, 0772 |
| R7 Rule evaluation order | 7 | 4 | 0052, 0053, 0055(U), 0059(U), 0062, 0064, 0065, 0098(U), 0100, 0194, 0857(U) |
| R8 24h window | 11 | 3 | 0298, 0313, 0458, 0510, 0601, 0602, 0606, 0607, 0608, 0609, 0615(U), 0616(U), 0618, 0800(U) |
| R9 Variables and text substitution | 15 | 2 | 0075, 0393, 0403, 0404, 0405(U), 0406, 0417, 0419, 0420, 0421, 0425, 0435, 0440(U), 0537, 0538, 0553, 0632 |
| R10 Silent failure (stall alerts nobody) | 6 | 0 | 0069, 0410, 0481, 0554, 0622, 0767 |
| R11 Editing a live flow | 31 | 1 | 0206, 0211, 0218, 0220, 0221, 0222, 0223, 0225, 0229(U), 0231, 0232, 0234, 0235, 0239, 0242, 0246, 0247, 0248, 0250, 0253, 0254, 0264, 0370, 0470, 0530, 0588, 0821, 0822, 0823, 0958, 0959, 0960 |
| R12 Validation gaps | 37 | 7 | 0076, 0182, 0214, 0245, 0259, 0277, 0280, 0300, 0301, 0302, 0307, 0308, 0309(U), 0361, 0362, 0392, 0394, 0395, 0396, 0400, 0408, 0409, 0433, 0437, 0438, 0439(U), 0443, 0446, 0447, 0448, 0449, 0450, 0451, 0486(U), 0508, 0509, 0518(U), 0535, 0539, 0544, 0550, 0577(U), 0867(U), 0980(U) |
| R13 Keyword matching + non-text placeholders | 29 | 5 | 0009, 0010, 0012, 0013, 0016, 0023, 0024, 0031, 0034, 0035, 0047, 0048, 0049, 0088(U), 0103, 0125, 0129, 0149, 0150, 0151, 0155(U), 0156, 0159, 0452, 0469, 0499, 0500, 0681, 0682, 0686, 0687, 0688(U), 0699(U), 0700(U) |
| R14 Multiple WhatsApp numbers | 3 | 0 | 0794, 0795, 0796 |
| R15 Transient send errors in flows (ordering / no retry) | 2 | 0 | 0328, 0411 |
| R16 Builder UI | 41 | 15 | 0801(U), 0802, 0803, 0804, 0805, 0806, 0808, 0810, 0811, 0812, 0813, 0814(U), 0816, 0817, 0818(U), 0820, 0828, 0831, 0832, 0833, 0834, 0838, 0839(U), 0840, 0844, 0849(U), 0850(U), 0851, 0852, 0853, 0854, 0874, 0878, 0898(U), 0902, 0906, 0911(U), 0913, 0914, 0915(U), 0918(U), 0921(U), 0922(U), 0942, 0943, 0948(U), 0977, 0978, 0981, 0982(U), 0984(U), 0986, 0987, 0990, 0999, 1000 |
| R17 Instagram-specific | 6 | 5 | 0185(U), 0191, 0192(U), 0199, 0200, 0590, 0591, 0593, 0788(U), 0790(U), 0792(U) |
| R18 Roles and permissions / tenant scoping | 0 | 1 | 0963(U) |
| R19 Other (named sub-groups below) | 22 | 19 | 0121(U), 0271(U), 0305(U), 0315(U), 0342, 0343, 0344(U), 0357, 0363(U), 0380(U), 0384, 0427, 0436, 0467, 0476(U), 0480, 0491, 0494, 0495, 0496, 0497, 0506(U), 0523, 0524, 0543, 0545(U), 0559(U), 0570(U), 0642(U), 0643(U), 0644(U), 0665(U), 0669, 0685(U), 0716(U), 0734, 0766, 0774(U), 0776, 0899, 0907 |
| **Total** | **272** | **82** | |

## 2. Root causes

### R1 Opt-out (STOP) does not end runs, rules reply to opted-out contacts
The opt-out is recorded (`routes/metaWebhook.js:391-401`, `consentRepo.recordOptOutDurable` at `repositories/consentRepo.js:239`) but nothing else reacts: the same message then goes on to `flowEngine.evaluateSafely` (`metaWebhook.js:439`), so an active run routes "STOP" down a default edge or stores it as a captured answer, delay steps fire later, sequences keep their schedule (`sequencesRepo.stopForContact` is never called), the `*` rule answers it, and free-form flow sends are never consent-checked (`services/messagingService.js:186-189` checks consent for templates only).
**Single fix:** in the opt-out branch at `metaWebhook.js:391`, in the same step that records the opt-out, cancel the contact's active `contact_flow_state` row (status `cancelled`, a `flow_events` row), call `stopForContact`, and skip `flowEngine.evaluateSafely`/rules for that message. Clears 0161, 0162, 0340, 0345, 0368, 0369, 0412, 0503, 0720, 0721, 0723, 0736.
**Still own fix:** 0168 (strip emoji/`\p{Cf}` in `utils/optOutKeywords.js`), 0137 and 0732 (Meta `user_preferences` / "Stop promotions" handler, payload unconfirmed), 0725 (a flow that uses "stop" as a button: product decision).

### R2 Blocked account (suspended, unpaid, trial expired) still sends
`serviceBlockReason` (`services/serviceAccess.js:14`) is read only by HTTP middleware (`requireActiveSubscription`, `requireApiKey`). Background and webhook senders (flow runner, sequence runner, broadcast runner, retry queue, keyword rules, Instagram) all reach `sendChatMessage` (`services/messagingService.js:174`), which never checks client status.
**Single fix:** in `sendChatMessage`, before `getSendableWaba` (`messagingService.js:195`), load the client status and throw `MessagingError('account_blocked')` when `serviceBlockReason` is set; the same in `instagramService` send. Clears 0738-0741, 0743, 0745, 0748, 0177, 0356.
**Still own fix:** 0746 (Instagram send path, `services/instagramService.js`), 0747 (API-only plan: pause flows on plan switch or open the toggle). 0356 also wants runs held, not stalled, while blocked.

### R3 Human takeover not respected
Flows and the `*` rule never read the human-activity signals the AI agent uses (`chats.assigned_team_member_id`, `last_agent_reply_at`, set in `chatsRepo.insertEcho` at `repositories/chatsRepo.js:461` and the inbox send). Resolve (`routes/chats.js:139-141`), assign (`chats.js:104`) and inbox replies (`chats.js:215`) leave the run untouched, so a delay sends over staff and the customer's answer to staff is eaten by the flow; `wildcardStep` (`services/automationEngine.js:136`) answers chats a person is working.
**Single fix:** one helper `endRunForHuman(db, clientId, chatId, reason)` that cancels the active run, called from the inbox send, assign, resolve and `insertEcho`; and in `wildcardStep` skip when the chat is assigned or `last_agent_reply_at` is under 15 minutes. Clears 0090, 0091, 0348, 0349, 0350, 0702, 0703, 0708-0711.
**Still own fix:** 0704 (subscribe `smb_message_echoes`, owner action in App Dashboard), 0785 (Instagram echoes dropped at `instagramService.js:87`), 0351/0549 (hand-off step should end the run: decision).

### R4 Runs stuck forever
A waiting step with no timeout gets `due_at = null` (`services/flowEngine.js:646-650`) and is never picked up by `contactFlowStateRepo.claimDueBatch` (`repositories/contactFlowStateRepo.js:76`); a crash after `create` (`flowEngine.js:676`) leaves an `active` row resting on an automatic step; an async delivery failure (`metaWebhook.js:619-625`, `messageRetryRunner`) never touches the run. There is no expiry and no way to end a run from the inbox.
**Single fix:** a sweep in `flowRunner` that ends (`expired`, with event + needs-person flag) any `active` row whose `updated_at` is older than a maximum wait (e.g. 7 days) or whose `due_at` is null on an automatic step, plus `POST /api/chats/:id/flow/cancel`. Clears 0285, 0286, 0292, 0294, 0324, 0456, 0684.
**Still own fix:** 0625, 0628, 0629 (link a failed flow message back to its run in the status webhook and retry runner).

### R5 Concurrency / duplicate sends
Webhook continuation (`flowEngine.js:876` `continueActiveFlow`) sends before its compare-and-set; only the runner claims rows as `processing`. Reclaimed leases replay a step whose message already went out; no idempotency key per inbound message; status updates can arrive before the send's meta id is stored.
**Single fix:** claim the run first (set `status='processing'` via the existing `advance` CAS at `contactFlowStateRepo.js:53`) before executing in `continueActiveFlow`, `startFlow` creating the row as `processing` (`flowEngine.js:676`) and skipping rows already `processing`. Clears 0333, 0334, 0336, 0337, 0670, 0102, 0310.
**Still own fix:** 0320, 0321, 0325 (record sent step on the run / heartbeat lease), 0654, 0655 (orphan-status buffer in `chatsRepo` status update), 0667 (guard post-insert steps in `metaWebhook.js:354`), 0668, 0676, 0707, 0718 (Unclear ordering/redelivery cases).

### R6 Active run swallows new keywords, menu, restart and campaign replies
`startFlow` returns `already_active` on the one-run-per-contact unique index (`flowEngine.js:680`), and `automationEngine.runRule` reports that as handled (`automationEngine.js:112-114`), so nothing is sent. Source triggers are skipped while a run exists (`allowSource` false), and a waiting step with a default edge consumes any reply, including campaign quick-replies and taps on older messages.
**Single fix:** in `runRule` (`automationEngine.js:108`), when a keyword rule's flow is blocked by `already_active`, end the old run (event `superseded`) and start the new one (per-rule "replace the current flow", default on for keyword rules). Clears 0140, 0141, 0284, 0457, 0759, 0772, 0758.
**Still own fix:** 0771, 0696, 0765, 0460 (route replies by `context.id`: ignore button/template replies that do not belong to the waiting step), 0101, 0111 (record skipped source triggers).

### R7 Rule evaluation order
`evaluate` (`automationEngine.js:204-229`) runs source rules first and returns on the first one even if it did nothing useful, then takes the first keyword match by created date (`automationEngine.js:218`, `automationRulesRepo` order) with no ranking by mode/length, and a matched rule whose flow is draft returns without trying the next rule or `*`.
**Single fix:** at `automationEngine.js:218` build all matching keyword rules ranked exact > whole word > contains, then longer trigger, then `created_at, id`, and loop until one returns `handled:true` (falling through to intent and `*`). Clears 0052, 0053, 0055, 0064, 0065.
**Still own fix:** 0062, 0100, 0098 (new-chat detection and welcome-vs-keyword decision), 0194 (Instagram uses the opposite order, `igAutomation.js:42`), 0059 (confirm CHECK on status), 0857 (ad clash advice).

### R8 24-hour window
A free-form step reached more than 24 h after the customer's last message throws `session_window_closed` (`messagingService.js:182-187`) and the run stalls; validation never looks at the path (only Instagram's 23 h wait check in `flowValidation.js:88`).
**Single fix:** a `flowChecks` path rule in `validateFlow` (`services/flowValidation.js:174`): any delay/timeout over 23 h followed by a free-form step is a blocking issue unless the step has a fallback template. Clears 0298, 0313, 0458, 0510, 0601, 0602, 0606-0609, 0618.
**Still own fix:** runtime fallback template per step (0601 family); 0615, 0616, 0800 (Meta rules for calls/reactions reopening the window: confirm).

### R9 Variables and text substitution
`renderBody` (`services/flowEngine.js:164`) replaces only `{{customer_name}}`, case-sensitively, with a string replacement that interprets `$&`; rule text (`automationEngine.js:124`) is never rendered; template steps call `resolveParamValues(node.config.paramMappings, contact)` (`flowEngine.js:440`) without attribute values, and `utils/templateParamMapping.js` drops unmapped params or sends `''`.
**Single fix:** one shared renderer (`utils/renderVariables.js`) that loads contact fields + attributes, resolves tokens case-insensitively with a replacer function, and is used by text, notify, set-field, rule actions and template params; plus a Checks issue for unknown tokens and unmapped template params. Clears 0075, 0393, 0403, 0404, 0406, 0417, 0419, 0420, 0421, 0425, 0537, 0538, 0553, 0632.
**Still own fix:** 0435 (URL button params), 0405 (fallback text), 0440 (trim/collapse values Meta refuses).

### R10 Silent failure
Every stall only writes a `flow_events` row (`flowEngine.js:509, 519, 564, 583, 597`); nobody is told and the customer gets no reply. A rule pointing at an archived flow is skipped with no trace.
**Single fix:** in `runToRest`'s catch (`flowEngine.js:594-599`) and the other stall sites, set `chats.ai_handover_reason` / `ai_handover_at` ("Flow stopped: <reason>") so the existing needs-person alert fires. Clears 0410, 0481, 0554, 0622.
**Still own fix:** 0069 (record a skipped-rule event), 0767 (flow event for partner webhooks).

### R11 Editing a live flow
Node and edge PATCH/DELETE (`routes/automationFlows.js:239, 254, 313, 322`) write the live graph directly: no re-validation for active flows (validation only runs on status change, `automationFlows.js:193`), no flow-id scoping (only `client_id`), no ownership check on `entry_node_id`, no warning about waiting contacts, FK errors on delete, and flow delete cascades runs and history.
**Single fix:** in those four routes, (a) add `flow_id = :id` to the repo filters, and (b) when the flow is `active`, run `validateFlow` on the would-be graph and refuse blocking issues with the count of contacts waiting on affected steps. Clears 0221, 0222, 0223, 0232, 0234, 0235, 0264, 0470, 0530, 0588, 0821, 0822, 0958, 0959, 0960, 0248.
**Still own fix:** 0225, 0823 (entry node ownership on `PATCH /:id`), 0246, 0247 (current_node_id FK: SET NULL / move runs), 0250, 0253, 0254 (flow delete: counts, references, keep events), 0218, 0220, 0231, 0239, 0242 (draft revision of a live flow), 0206, 0211 (pause and stop runs, run counts), 0229, 0370 (sequence step ids).

### R12 Validation gaps
`validateFlow` (`services/flowValidation.js:174-322`) has no per-type config checks (empty body, lengths, 1-3 buttons, duplicate titles, delay range/type, timeout pairs), no entry/reachability/cycle checks, treats only archived targets as broken, and internal action steps throw at runtime when a tag/field/team member/sequence is gone (`flowEngine.js:223` `executeTagOrFieldAction`, `:288`, `:337`). `validate.js` accepts any `config`.
**Single fix:** a per-type config schema in `flowValidation.js` (one table of checks per node type), run both at activation and on node save, plus "skip the internal step, log it, continue" in `executeTagOrFieldAction` and the sequence/notify steps. Clears 0214, 0245, 0259, 0277, 0300-0302, 0307-0309, 0361, 0362, 0392, 0394-0396, 0400, 0408, 0409, 0433, 0437, 0438, 0443, 0446-0451, 0486, 0508, 0509, 0535, 0539, 0544, 0550, 0577.
**Still own fix:** 0076 (`.max(4096)` on rule action), 0182 (QR rule readiness), 0280 (http-step cap), 0439, 0518, 0867, 0980 (Unclear: confirm).

### R13 Keyword matching and non-text placeholders
`matchesTrigger` (`automationEngine.js:48-53`) skips NFC/NFKC, keeps variation selectors, zero-width chars, curly quotes and trigger punctuation; `norm` (`:57`) does not strip them either; Tamil suffixes break whole-word. Separately, every non-text inbound becomes a placeholder body (`metaWebhook.js:283`, `[image]`, `[system]`, "Opened the chat", form answers) that is matched against keywords and stored as a captured answer; captions are ignored.
**Single fix:** one `canonicalText()` (NFKC, drop U+FE0E/FE0F, `\p{Cf}`, skin-tone modifiers, fold curly quotes, strip edge punctuation) applied to trigger and text in both `matchesTrigger` and `norm`, plus a `textForMatching(msg)` that returns the caption for media and `null` for system/request_welcome/nfm_reply/location/media, so rules and capture steps skip non-text. Clears 0009, 0010, 0013, 0016, 0023, 0024, 0031, 0034, 0035, 0047, 0048, 0125, 0149-0151, 0155, 0156, 0159, 0088, 0103, 0499, 0500, 0681, 0682, 0686-0688, 0699, 0700.
**Still own fix:** 0012 (Tamil prefix/starts-with mode), 0049 (contains min length), 0129 (trim ad_id), 0452, 0469 (typed button/row titles on WhatsApp).

### R14 Multiple WhatsApp numbers
`wabasRepo.js:15` picks the newest WABA per client (`order by created_at desc limit 1`), and `getSendableWaba` (`messagingService.js:38`) uses it for every send, regardless of which number the chat came in on.
**Single fix:** store `waba_id` on `chats` at inbound time and make `getSendableWaba(clientId, chat)` prefer it. Clears all three (0794-0796).

### R15 Transient send errors in flows
Flow sends use `retryTransient = true` by default (`messagingService.js:174`, queued at `:413`), so a 5xx returns "queued" and the run moves on; the replayed message arrives after the next step. Elsewhere a transient error stalls the run with no retry.
**Single fix:** pass `retryTransient:false` from `executeNode` and retry the step in the run (due_at +1/2/4 min, then stall). Clears both (0328, 0411).

### R16 Builder UI
`flow-editor/src/App.jsx` reloads the whole graph and unmounts the editor on every edit (`load()` at APP:57-61, :284), has no optimistic concurrency (FREPO:27-33), no 401/retry handling, no confirms on delete, an unwired `onNodesDelete`, stale parent/iframe status sync, wrong per-type limits, unescaped values in the CRM List view (CRM:4912, 4934), no deep link, and a11y gaps.
**Single fix:** keep the editor mounted and patch local state from the PATCH response (refetch only the graph, static lists once); this alone clears 0802, 0803, 0804, 0808, 0812, 0828, 0981, 0982.
**Still own fix:** 0805, 0806 (`updated_at` precondition), 0810, 0811 (401 postMessage), 0813, 0814, 0816-0818, 0820, 0831-0834, 0838-0840, 0844, 0849-0854, 0874, 0878, 0898, 0902, 0906, 0911, 0913-0915, 0918, 0921, 0922, 0942, 0943 (escapeHtml in `app.js`), 0948, 0977, 0978, 0984, 0986, 0987, 0990, 0999, 1000, 0801.

### R17 Instagram-specific
Instagram rules and flows have their own path (`services/igAutomation.js`, `igFlowSteps.js`) with a per-person cooldown instead of per rule (`igAutomation.js:74` `limitReason`), a catch-all claim not released when the cap skips a send, no flag when a rule is skipped, and no byte-length check before Meta's 1000-byte refusal.
**Single fix:** in `igAutomation.runRule` (`:124`), release the claim and call `flagForHuman` (`:93`) whenever a matched rule sends nothing, and make the cooldown per rule. Clears 0191, 0199, 0200.
**Still own fix:** 0590, 0591, 0593 (byte check / comment-start rule in validation), 0185, 0192, 0788, 0790, 0792 (Unclear: scope decisions and unconfirmed payloads).

### R18 Roles and permissions / tenant scoping
0963: `go_to_flow` config is `any` (`utils/validate.js:420`); confirm `validateFlow` (`flowValidation.js:96` `moreStepIssues`) looks the target up scoped to the client, and add the check if not.

### R19 Other (named sub-groups)
No shared defect; each group needs its own fix.
- **Contact merge:** 0342, 0343. `services/contactMerge.js` does not move `contact_flow_state` or sequence enrolments.
- **Business-blocked contacts:** 0344(U), 0716(U), 0734. Only `routes/chats.js` reads `whatsapp_blocked_at`; check it in `sendChatMessage`.
- **Number / account health:** 0357, 0642(U), 0643(U), 0644(U). Hold runs on connection/restriction errors instead of stalling.
- **Sequences:** 0363(U), 0545(U), 0774(U), 0776. Per-client timezone in `sequenceRunner.js`; "only once ever" option.
- **Partner API and audit:** 0380(U), 0384, 0766, 0899. `active_runs` in `apiV1Automation` shapeFlow, `message.sent` event, audit CRM toggles.
- **Missing step capabilities:** 0436, 0467, 0480, 0491, 0543. Template button branches, multi-section lists, audio, products, assign step.
- **Capture parsing:** 0494, 0495, 0496, 0497, 0506(U). Normalise numbers/dates/yes-no, email type, length cap (`utils/validate.js:748-757`).
- **Condition time windows:** 0523, 0524. Allow windows across midnight and 24:00 (`utils/flowCondition.js:142`).
- **SSRF hardening:** 0476(U), 0559(U). Connect-time lookup in `mediaHeaderService`; NAT64 prefix in `utils/publicUrl.js`.
- **Throughput and timing:** 0305(U), 0315(U), 0570(U). due_at from DB clock, runner batch size, http steps off the webhook path.
- **Template identity by name only:** 0427, 0907. Store template id + language on the step.
- **Inbound payload edge cases:** 0121(U), 0665(U), 0669, 0685(U). QR text resync, unknown statuses, multi-contact payloads (`metaWebhook.js:227`).
- **Run visibility:** 0271(U). Show `flow_jumped` in the run list.

## 3. Check

- Fails assigned: 12+9+13+10+9+9+7+11+15+6+31+37+29+3+2+41+6+0+22 = **272** (files: 272).
- Unclear assigned: 4+2+2+0+8+4+4+3+2+0+1+7+5+0+0+15+5+1+19 = **82** (files: 82). The task brief estimated 83; a column count over all 1,000 `| TC-` rows finds 82 Unclear (the only row with an extra column, TC-0138, is Survives with an escaped `\|`).
- Every Fails/Unclear ID appears exactly once (no duplicates, none missing).
