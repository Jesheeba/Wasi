# Wasi automation backend map (Rules / Flows / Sequences) — read-only analysis, 2026-12-23

Paths relative to `server/src/`. Line numbers from the working tree at analysis time.

## 0. One-paragraph picture
Three separate subsystems + a fourth for Instagram:
- **Rules** (`automation_rules`, `automationEngine.js`) = triggers. Each rule does ONE thing: send a free-text reply (`action`) XOR start a flow (`flow_id`).
- **Flows** (`automation_flows` + `flow_nodes` + `flow_edges`, runs in `contact_flow_state`, log in `flow_events`; `flowEngine.js` + `flowRunner.js`) = the graph. Has no trigger of its own — only a rule (or IG rule, or another flow's `go_to_flow`) starts it.
- **Sequences** (`sequences`, `sequence_steps`, `sequence_enrolments`, `sequence_sends`; `sequenceRunner.js`) = linear template-only drips over days, per contact. No trigger of its own: joined from a flow action step, the CRM bulk bar, or `/api/sequences/:id/enrol`.
- **Instagram rules** (`ig_rules`, `igAutomation.js`) = a SECOND, separate rule table for IG comments / DMs / story replies / story mentions; action can be a reply or `start_flow` (an Instagram-channel flow).

So "a rule that starts a flow which subscribes to a sequence" is the only way to get trigger → drip. That three-hop chain is the core confusion.

## 1. Entities and key columns

### automation_rules (mig 003 `003_tenant_tables.js:63`; 023 adds flow_id; 025 action nullable; 135 triggers; 140 intent)
- `id, client_id, title, trigger (text: keyword or '*'), action (text reply, nullable), flow_id (→automation_flows, ON DELETE SET NULL), status ('Enabled'|'Disabled' — capitalised strings, not boolean), created_at`
- XOR CHECK `(action is not null) != (flow_id is not null)` (023) — so `automationFlowsRepo.remove` deletes rules pointing at a flow first (`repositories/automationFlowsRepo.js:43-44`), otherwise SET NULL would violate the check.
- 135: `trigger_type` ('keyword'|'new_chat'|'ad'|'qr_code'), `match_mode` ('whole_word'|'exact'|'contains'), `ad_id` (text; null on ad rule = any ad), `qr_code_id` (→whatsapp_qr_codes SET NULL). CHECK trigger_fields. Unique index `automation_rules_one_source_rule` (one rule per source trigger) — re-created in 140 (`140_rule_intent_trigger.js:11-13`) to exclude keyword/intent.
- 140: `intent_examples text[]`, trigger_type adds 'intent'.
- Repo joins QR prefilled message: `repositories/automationRulesRepo.js:3-5` (`qr_message`, `qr_code`).
- No priority column: rule order = `automationRulesRepo.list` order; first match wins.

### automation_rule_runs (mig 135) — `rule_id, chat_id, client_id`; "already fired in this chat" for once-per-chat triggers (ad, new_chat). Platform-internal (no wasi_app grant). `automationRulesRepo.claimRun/releaseRun` (:63, :73).

### chats.auto_reply_at (mig 094) — the `*` catch-all's once-per-24h claim (`chatsRepo.claimAutoReply/releaseAutoReply`).

### automation_flows (mig 023 `023_automation_flows.js:41-46`)
- `id, client_id, name, status ('draft'|'active'|'archived'), entry_node_id (→flow_nodes SET NULL), created_at, updated_at`
- 137: `channel` ('whatsapp'|'instagram', default whatsapp, fixed after creation — `utils/validate.js` automationFlowCreateSchema).

### flow_nodes (023)
- `id, flow_id, client_id, type (CHECK, widened by 067/107/133/134/138/139), config jsonb (loosely typed — validate.js flowNodeCreateSchema accepts any object), position jsonb, created_at`
- Current type list = `utils/validate.js` flowNodeCreateSchema: send_text, send_interactive_buttons, send_template, delay, action, end, capture_reply, send_form, condition, send_media, send_list, randomizer, go_to_flow, notify_team, http_request, ask_whatsapp_number, ai_step.

### flow_edges (023)
- `id, flow_id, client_id, from_node_id, to_node_id, condition_type, condition_value, priority (int; 029 backfilled; repo auto-assigns next), created_at`
- condition_type: always, button_id, keyword, default, timeout (023) + true/false (133) + path/success/failure (134).

### contact_flow_state = the "run" (023, extended 137)
- `id, client_id, contact_id (nullable since 137), ig_conversation_id (137), flow_id, current_node_id, status ('active'|'processing'|'completed'|'cancelled'|'stalled'), context jsonb, version int (CAS), waiting_since, due_at, created_at, updated_at`
- CHECK `num_nonnulls(contact_id, ig_conversation_id) = 1`.
- Partial unique indexes: ONE active run per contact (`contact_flow_state_one_active_per_contact`) and per IG conversation. A second start returns 23505 → `already_active` (`flowEngine.js:671-690`).
- Repo: `repositories/contactFlowStateRepo.js` findActive(:16), create(:31), advance(:53 CAS on node+version), claimDueBatch(:76), finalizeProcessing(:101).

### flow_events = run log (023, widened 024/067/107/133/134/137/139)
- `client_id, contact_id, (ig_conversation_id), flow_id, node_id (SET NULL), event_type, detail jsonb, created_at`
- event types: entered, message_sent, button_clicked, timed_out, unmatched_input, superseded, stalled, completed, reply_captured, form_submitted, condition_evaluated, path_chosen, flow_jumped, http_requested, reply_received, ai_step_ran.
- Read by `repositories/contactTimelineRepo.js:70-78` (contact timeline) and admin `routes/admin.js:887-900` (stalled flows).

### sequences (mig 136 `136_sequences.js:20-25`) — `id, client_id, name, status ('draft'|'active'|'paused'|'archived')`
### sequence_steps (136:30-45) — `sequence_id, position (unique with sequence_id), delay_minutes (0..525600), template_name, param_mappings jsonb (broadcast mapping shape), window_start_hour, window_end_hour (IST hour range)`. Max 20 steps (`validate.js` sequenceStepsSchema).
### sequence_enrolments (136:48-63) — `sequence_id, contact_id, status ('active'|'paused'|'completed'|'stopped'), next_position, next_due_at, attempts, reason, source ('manual'|'flow'|...), enrolled_at, updated_at`. Unique live `(sequence_id, contact_id) where status in ('active','paused')`.
### sequence_sends (136:67-75) — `enrolment_id, step_id (unique pair), status ('sending'|'sent'|'failed'|'skipped'), message_id, error` — at-most-once per step.
All four tenant-scoped with RLS + policy.

### ig_rules (mig 126, +128 file_id, +130 quick_replies/cards, +137 start_flow/flow_id/story_mention)
- `name, applies_to ('comment'|'dm'|'story'|'story_mention'), media_id (one post), keywords text[] ('*' = any), action ('public_reply'|'private_reply'|'both'|'dm_reply'|'start_flow'), reply_text, dm_text, enabled boolean, priority int, file_id, quick_replies, cards, flow_id (→automation_flows CASCADE; CHECK start_flow ⇔ flow_id)`
- Note: a DIFFERENT schema from automation_rules (boolean `enabled` vs 'Enabled' text, keyword array vs single trigger, has priority).
### ig_settings (126) — hourly/daily caps, blocklist, ai_enabled. ig_conversations.auto_reply_at (137), contact_id (138).

### Other tables that reference these
- `ai_replies.flow_node_id` (139, SET NULL) + outcomes step_done/step_failed/intent_matched/intent_none/intent_failed (139/140).
- `chats.ai_handover_reason/ai_handover_at` written by the flow `human_handoff` action (`flowEngine.js:266-275`).
- `whatsapp_flows` (Forms) referenced by `send_form` node config.form_id (mig 107 widened node/event checks + 'onboarding' kind).

## 2. Triggers — where defined and where evaluated

Entry point: `routes/metaWebhook.js:436-439` → `flowEngine.evaluateSafely` (`flowEngine.js:980`) → `evaluate` (:938): (1) active run? `continueActiveFlow` (:876); (2) else/unmatched → `automationEngine.evaluate(..., {allowWildcard: !flowState, msg})` (:948; `automationEngine.js:200`).

Order inside `automationEngine.evaluate` (`automationEngine.js:200-226`):
1. **Source triggers** (only when no active flow, `allowSource` = allowWildcard): `sourceCandidates` (:74-90)
   - **ad**: `messages.referral.source_type in (ad, post)` + source_id; exact `ad_id` beats "any ad" (:67-82). Once per chat (`claimRun`).
   - **qr_code**: inbound text == QR's prefilled message (normalised) (:83-84). Fires every time.
   - **new_chat**: `msg.type === 'request_welcome'` or `chatsRepo.isFirstInbound` (:85-88). Once per chat.
2. **keyword** (always — even inside an active flow, "global override"): first enabled keyword rule where `matchesRule` (:56-62): `exact` / `contains` / `whole_word` (Unicode word-boundary regex `matchesTrigger` :46-51).
3. **intent (AI)** (no active flow, text only): `intentStep` (:182-198) → `intentMatch.gate` (AI_LIVE_ALLOWLIST/consent/key/cap) → cache hit acts now, miss returns `{handled:true, how:'intent_pending'}` and `checkLater` (:160-176) classifies in background, then runs rule, or `*`, or enqueues the AI agent.
4. **`*` wildcard** (no active flow): `wildcardStep` (:134-141), once per chat per 24h via `chats.auto_reply_at`.
- Route validation: `routes/automationRules.js:12-38` (TRIGGER_KEYS, labels, duplicate-source messages), :72 QR ownership check, :86 unique-index → 409.
- QR delete disables its rule: `routes/whatsappTools.js:93-97`.

**Instagram triggers** (`services/igAutomation.js`, hook on `instagramService.NEW_EVENT_HOOKS`, `automate` :288): blocklist → active IG flow (`flowEngine.evaluateInstagram`, :307) → `matchRule` (:42-51): comment (keywords or `*`, optional media_id), dm / story_reply (keywords, then `*` once per conversation per 24h — `claimCatchAll` :58), story_mention (any rule) → AI DM reply. `start_flow` action → `startFlowFromRule` (:105-115); comment start = private reply then rest until DM (`igFlowSteps.js` header, `flowEngine.js:609-614`). Rule CRUD: `routes/instagram.js:465-505`, flow check `:409-415`.

**Sequence join** (no trigger concept): flow action `subscribe_sequence`/`unsubscribe_sequence` (`flowEngine.js:279-291`), CRM `POST /api/sequences/:id/enrol|unenrol` (`routes/sequences.js:101-114`, also used by the Contacts bulk bar). There is NO Hub API v1 endpoint for sequences (CLAUDE.md's "or the API" = the CRM's own `/api/sequences`). Leave: `consentRepo.recordEvent` opted_out stops all enrolments in-transaction (`repositories/consentRepo.js:97-100`); `sequencesRepo.stopForContact` (:109) exists but has no callers.

**API**: Hub API can only switch on/off — `routes/apiV1Automation.js` GET `/rules` (:73), PATCH `/rules/:id` {Enabled|Disabled} (:78), GET `/flows` (:92), PATCH `/flows/:id` {draft|active|archived} (:97). Gated by env `AUTOMATION_API_CLIENT_IDS` (:~28-31). Response shape `shapeRule` (:41-60) exposes trigger_type, match_mode, ad_id, qr_code, responds_with 'flow'|'text', reply_text, will_run. Public docs: `marketing/developers.html:623-627`, `crm-integration-guide.md:260`. (`flowEngine.startFlow` has no API trigger.)

**Other flow entries**: `go_to_flow` node (`flowEngine.js:558-588`, same channel, target must be active); AI flow builder / template gallery create DRAFTS only, never rules (`aiFlowBuilder.js`, mc-8 doc).

## 3. Node/step types, config, edges
Legal edges per node: `flowEngine.js:80-111` (LEGAL_EDGE_TYPES_BY_NODE_TYPE). Execution: `executeNode` :361-405, control nodes in `runSteps` :500-658. AUTO_ADVANCE (send then follow `always`): send_text, send_template, action, send_media, notify_team (:67). Missing `always` = implicit end (:653-656). Max 50 non-waiting steps per pass (:116).

| type | config | edges out | behaviour |
|---|---|---|---|
| send_text | body ({{customer_name}} render :164) | always | send, advance |
| send_interactive_buttons | body, buttons[≤3 {id,title}], timeout_minutes | button_id (value=button id), keyword (exact normalised word), default, timeout | waits; `resolveInboundEdge` :175-188; IG: typed label = tap (`igButtonEvent` :823) |
| send_list | body, button, section_title, rows (flowSteps.js) | button_id, keyword, default, timeout | waits like buttons (list_reply normalised to click) |
| send_template | templateName, paramMappings ({source, field, value}) | always | `executeSendTemplate` :417 — only way to send outside 24h in a flow |
| send_media | media_type image/video/document, media_url (https), caption, filename | always | |
| send_form | form_id, body, cta, timeout_minutes | always (submitted), timeout | waits for THIS form's nfm_reply; no edges = send & finish (:643) |
| capture_reply | body, attribute_id, timeout_minutes | always, timeout | stores reply in contact field; type mismatch skipped (:198) |
| ask_whatsapp_number (IG only) | body | always, timeout | `askWhatsappNumberReply` :835 links/creates WA contact |
| delay | duration_minutes (IG ≤ 23h, `flowValidation.js:82`) | always | rests with due_at; flowRunner advances |
| condition | match all/any, rules[1-10] tag/field/opt_in/time (`utils/flowCondition.js:4-10`) | true, false | instant; `condition_evaluated` |
| randomizer | paths[{id,label,weight}] | path (value=path id) | instant; `path_chosen` |
| http_request | method GET/POST, url (https), headers (encrypted), body, save (JSON→fields) | success, failure | SSRF guard, 10s/64KB (`utils/flowHttp.js:1-12`) |
| go_to_flow | flow_id | none | jumps; `flow_jumped`; state.flowId switches |
| notify_team | team_member_id (opt), message | always | chat note with @mention + email (:334-360) |
| action | kind: add_tag/assign_tag(alias)/remove_tag (tag_id); set_field (attribute_id, value)/clear_field; set_opt_in (opt_in_event; sticky opt-out blocks → stalled); human_handoff (reason → chats.ai_handover_reason); subscribe_sequence/unsubscribe_sequence (sequence_id) | always | `executeAction` :246-296 |
| ai_step | mode classify (paths + instruction) / extract (attribute_ids) / answer | path + default (classify), always (extract/answer), failure (all) | rests due_at=now; flowRunner makes model call (`aiFlowStep.js`), behind AI gate; `ai_step_ran`; metered in ai_replies.flow_node_id |
| end | — | none | completed |

Instagram: `NOT_ON_INSTAGRAM` = send_template, send_form, send_list, ai_step (`flowValidation.js:79`); tag/field/sequence steps act on the linked WA contact or are skipped (`igFlowSteps.js:21`).
Validation codes (block activation only — drafts unrestricted, `routes/automationFlows.js:178-205`): `flowValidation.js:174` validateFlow; codes include dangling_edge, unrouted_button, delay_dead_end, capture_reply_dead_end, condition_branch_missing, template_not_approved, send_form_not_sendable, go_to_flow_*, ai_step_*, action_*, step_not_on_channel, instagram_delay_too_long. NOTE: validation does not check that the flow has any trigger.
Note: the AI builder's draft schema uses `config.action` and maps to `kind` on save (`aiFlowBuilder.js:346-350`); its NODE_TYPES (:31) is a subset (no media/list/randomizer/http/go_to_flow/notify_team/ai_step).

### Runner
`flowRunner.js`: 5s tick, `claimDueBatch(25)`, concurrency 5, advances delay / timeout / ai_step via `flowEngine.advanceDueNode` (`flowEngine.js:728`); IG runs via `advanceInstagram`. Started from `index.js`.

## 4. Sequence vs flow
| | Sequence | Flow delay chain |
|---|---|---|
| Sends | approved **templates only** (`sequenceRunner.js:sendStep`) | any node; free text only inside 24h window (messagingService refuses otherwise → run stalls) |
| Timing | `delay_minutes` from the PREVIOUS step being sent; optional IST send window hour range (`nextWindowStart`) | `duration_minutes` from reaching the node; no send window (condition-time check is the workaround) |
| Late | >24h overdue → step skipped, never a backlog burst (`OVERDUE_MS`) | runs whenever flowRunner reaches it |
| Errors | opted_out → stopped; template_not_approved / consent_required → paused (resumable, `POST /enrolments/:id/resume`); others retry 1h ×3 then skip | stalled, run ends (no resume) |
| Concurrency | many sequences per contact in parallel, plus a flow at the same time | ONE active run per contact; starting another fails silently (`already_active`) |
| Interaction | no branching, no reading replies, no triggers | branching, waits for replies |
| Delivery guarantee | `sequence_sends` unique claim — each step at most once | CAS on state version |
| Runner | `sequenceRunner.js` 30s tick | `flowRunner.js` 5s tick |
| Status | draft/active/paused/archived; paused holds enrolments; archive stops them | draft/active/archived |
Key structural reason sequences exist separately: a flow occupies the single active-run slot for days and would block every keyword-started flow meanwhile; and free-text steps after day 1 would fail the 24h window.

## 5. External dependencies (what breaks if rules/sequences are folded into flows)
1. **AI agent gate 5** (`flowEngine.js:774-811` outcome table; `agentMayAnswer` :808; `aiAgentRunner.js:157-164`; SPEC §7 decision 28): every `how` value (`flow_continued`, `flow_capture_reply`, `flow_form_submitted`, `rule_started_flow`, `rule_text_reply`, `rule_*_failed`, `intent_pending`, `unmatched_input`, `flow_error`) is part of a tested contract (`test/aiAgentEnqueue.test.js`). A merged engine must still return `{handled:false, how:null}` ONLY when nothing engaged. Renaming `how` values is safe only if every consumer + test is updated; adding new ones defaults to silent (fail-closed).
2. **Webhook isolation**: `metaWebhook.js:420-456` — evaluateSafely never throws so `enqueueForwards` (webhook forwarding to client CRMs/Zapier) always runs. Any new trigger evaluation must stay inside this never-throw wrapper. Also the handover-offer buttons bypass flows/rules entirely (:433-439).
3. **Hub API v1 `/api/v1/automation/*`** (`apiV1Automation.js`) — public, documented contract; Sirah Digital's own CRM ("Riyazlivechat") uses it for NUSI rules. Response fields (`trigger`, `trigger_type`, `responds_with`, `reply_text`, `will_run`, rule `status` Enabled/Disabled, flow status) and rule ids must keep working (or be versioned with the 90-day deprecation policy, `middleware/apiDeprecation.js`). Drift test: `test/publicApiDocs.test.js`.
4. **Instagram**: `ig_rules.flow_id` (CASCADE on flow delete), `igAutomation.startFlowFromRule`, `flowEngine.evaluateInstagram`, `igFlowSteps`, IG run rows (`contact_flow_state.ig_conversation_id`), `routes/instagram.js:183` (inbox shows active flow), `:409-415` (rule→flow checks), `:448` (rules list joins flows). IG rules are a separate rule store — a "single builder" must decide whether IG rules become flow triggers too.
5. **AI**: `ai_step` (gate in `aiFlowStep.js:25-35`, AI_LIVE_ALLOWLIST/consent/cap), intent triggers (`intentMatch.js`, cache per process, background `checkLater`), `ai_replies.flow_node_id` FK, ai_replies outcome CHECKs (139/140 down() refuses if intent rows exist).
6. **Inbox "needs a person"**: flow `human_handoff` writes `chats.ai_handover_reason` → `/api/chats/needs-person` poll (`routes/chats.js:47-50`).
7. **QR codes**: `automation_rules.qr_code_id` + `whatsappTools.js:93-97` disable-on-delete; rules UI shows QR codes.
8. **Ads / CTWA**: `ad` trigger reads `messages.referral`; `GET /api/automation-rules/ads` (`automationRules.js:97`) lists ads for the picker.
9. **Consent**: `set_opt_in` action (sticky opt-out → stalled), opt-out stops sequence enrolments (`consentRepo.js:97-100`), sequence runner re-checks.
10. **Forms**: send_form ↔ whatsapp_flows (`formSender.js`, `nfm_reply` submission id).
11. **Contact timeline & admin**: `contactTimelineRepo.js:70-78`, `admin.js:887-900` read flow_events/contact_flow_state.
12. **Setup assistant / AI flow builder / template gallery (mc-8, proposed)**: `setupAgent.js:184` lists flows; `aiFlowBuilder.js` writes flow_nodes/edges directly with its own NODE_TYPES and returns a `trigger_keyword` suggestion only (never a rule).
13. **Two editors**: CRM List view (`app.js` `#modal-bot-flow-editor`) and embedded React editor (`flow-editor/src/*`) both read/write the same REST endpoints (`routes/automationFlows.js:214-330`). Rules UI: `app.js` renderAutomation/openRuleDrawer; Sequences tab in Automation page.
14. **Lead Ads**: no automation hook found (no trigger on lead.received) — nothing breaks, but it's an obvious missing trigger.
15. **Roles**: rules/flows/sequences routes all `requireRole('Admin','Manager')` (`automationRules.js:91…`, `automationFlows.js:25`, `sequences.js:14`).
16. **Seeds**: `db/seed.js:81` deletes demo automation_rules; `seedLandingDemo.js:332-533` creates a demo flow (draft, no rule).

**If rules were folded into flows** (e.g. trigger stored on the flow): must preserve rule evaluation ORDER (source → keyword → intent → `*`), once-per-chat (automation_rule_runs keyed by rule_id) and once-per-24h (`chats.auto_reply_at`) semantics, the unique-source index, the "keyword overrides an active flow" behaviour, text-only rules (would become a 1-node flow), the Hub API rule ids/shape, QR-delete disable, and `automation_rules.flow_id` cascades. Safest: keep `automation_rules` as the trigger table, present it inside the flow builder as the flow's "trigger(s)"; migrate text-action rules lazily or render them as "trigger → send text" without changing storage.
**If sequences were folded into flows**: would lose parallel enrolment (one active run per contact), IST send windows, 24h-overdue skip, paused/resume, template-only guarantee and at-most-once `sequence_sends`. A flow "delay" is not a drop-in replacement. Safer: keep the sequence engine, expose it in the builder as a node ("Start drip sequence") plus an inline sequence editor.

## 6. Overlaps / ways to do the same thing
1. **Reply to a keyword**: rule with text `action` vs rule → flow with one send_text node. Two storage shapes, two UIs.
2. **Keyword matching in 3 places with 3 semantics**: rule keyword (whole_word/exact/contains, Unicode boundary), flow `keyword` edge (exact normalised match only, inside a waiting node), IG rule keywords[] (whole word via `matchesTrigger`, list).
3. **Catch-all `*` in 2 places**: `automation_rules.trigger='*'` (chats.auto_reply_at, 24h) and `ig_rules.keywords` contains '*' (ig_conversations.auto_reply_at, 24h; comments: every time).
4. **Two rule tables**: `automation_rules` (WA) vs `ig_rules` (IG) — different columns, status encodings, priority handling, separate UIs (Automation page vs Instagram settings).
5. **Drip**: sequence vs flow with delay + send_template chain (differences in §4). Users can build both; neither tells them which.
6. **Tag on keyword**: impossible directly from a rule (rules only text/flow) — must make a flow with an action node. Sequences can only be joined via a flow, so trigger→drip = rule→flow→subscribe step (three screens).
7. **Branch on time of day**: condition node `time` vs sequence step send window vs AI agent staff_hours.
8. **Hand-off**: flow `human_handoff` action vs `notify_team` node vs AI agent handover — first two both exist, overlapping (one sets inbox flag, other writes note/email).
9. **Starting a flow**: WA rule, IG rule (`start_flow`), `go_to_flow` node, intent rule. No "start flow" from the inbox/contact/API.
10. **Status vocabularies**: rule 'Enabled'/'Disabled'; flow draft/active/archived; sequence draft/active/paused/archived; ig_rules boolean enabled. "Enabled rule + archived flow = does nothing" (`apiV1Automation.js:87` warning; NUSI's real case).
11. **AI classification**: intent rule (trigger) vs ai_step classify (inside flow) — same capability, two configs.
12. **Welcome**: new_chat rule vs `*` rule vs QR prefilled text keyword.
13. **Silent failure trap**: keyword rule that starts a flow while the contact is in another flow → `startFlow` returns `already_active`, reported `handled:true, how:'rule_started_flow'` but nothing new runs (`automationEngine.js:107-110`, `flowEngine.js:680-683`). The documented "keyword is a global override (e.g. 'agent')" only works for text-reply rules.
14. **Validation gap**: an active flow with no rule pointing at it never runs; nothing warns at activation (AI builder only "suggests" a keyword).

## 7. Production data we must not break (inferred from code/docs only; DB not queried)
- **automation_rules**: real rows. Sirah Digital: "NUSI - Ad enquiry" (Disabled → flow "NUSI ad reply", archived) and "NUSI - New contact auto-reply" (Disabled, `*` text) — `build-docs/features/hub-api-automation-toggle.md:16-18`, `MEMORY.md:228-231`; ids exposed to and stored by Sirah Digital's external CRM via Hub API. Demo account rules (`*` verified live 2026-11-23). Other clients likely have keyword rules since the feature predates the Flow builder (migration 003; Kwick-parity text rules).
- **automation_flows / flow_nodes / flow_edges**: real rows (NUSI flow; demo flows incl. seedLandingDemo draft; clients since 2026-09). **contact_flow_state** may hold live `active` runs mid-delay/wait — a migration must not orphan current_node_id (FK, no cascade from node) or break the one-active-run indexes. **flow_events** history is shown in contact timelines.
- **automation_rule_runs**, **chats.auto_reply_at**: live once-per-chat / 24h claims — dropping them would re-fire welcome/ad/`*` replies to existing chats.
- **sequences + enrolments + sequence_sends**: deployed 2026-12-14 (dfbc873, migrations 133-140); live check still pending (`MANUAL_TESTS.md` #57) — probably few or zero real rows, but schema is live in prod.
- **ig_rules / ig_settings / IG runs**: Instagram is Coming soon / gated by SOCIAL_CLIENTS; IG phases A-E live; probably a handful of rows (demo/allowlisted).
- **ai_replies** rows with `flow_node_id` / intent outcomes: gated by AI_LIVE_ALLOWLIST (demo + 9092766740) — few rows; but 139/140 down() refuse if present.
- **whatsapp_qr_codes** linked by qr rules; **whatsapp_flows** (Forms) referenced by send_form nodes.
- Any CHECK-constraint change on flow_nodes.type / flow_edges.condition_type / flow_events.event_type must be a widening (existing rows hold every current value). Migration numbering: take next free number (latest on disk is 149).
