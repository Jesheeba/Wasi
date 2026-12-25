# Automation fix plan: closing every hole from the 1,000 test cases

Status: **approved 2026-12-23** (owner: go with the recommendations, D1-D5 below). Release A (A1-A5) done. B3, B4, B6, B7 and B8 done (2026-12-25). B5 not needed (see its row).
Source: `unified-flow-builder/root-causes.md` (272 Fails, 82 Unclear), the five `unified-flow-builder/test-cases-*.md` files, and the 66 "Not built" rows. Automation only; AI assistant, AI step and intent rules are out of scope and must not change (`docs/ai-agent/SPEC.md` gates, `flowEngine.agentMayAnswer` allow-list).

## 1. Rules for every fix

- **Test first.** Each Fails/Unclear row becomes a real test named by its ID (`TC-0161 STOP ends the active run`) before the code changes. It must fail first. An Unclear row that passes as written is marked Survives in its test-case file, and nothing is built for it.
- **Where tests run:** embedded Postgres (`server/scripts/dev-postgres.js`) with a disposable client, and `graph.facebook.com` stubbed. Never the shared DB. No real WhatsApp send.
- **One commit per fix unit** (`fix(automation-<unit>): ...`), pushed to origin/master. Each commit carries its tests and doc updates: TESTING.md, CHANGELOG.md, the test-case files' "Today" column, and CLAUDE.md for behaviour changes.
- **Regression set before every commit:**
  - `flowEngine*`, `flowValidation`, `automation*`
  - `mc1`-`mc7*`, `mc5Sequences*`, `mc6*`
  - `metaWebhook*`, `webhookForwarding`, `consentHardening*`, `optInKeywordPhase4`
  - `aiAgent*`, `aiAgentEnqueue` (proves the AI gates are untouched)
  - `apiV1Automation`
- **Migrations:** take the next free number at build time; none are pre-assigned here. Every migration needs a `wasi_app` grant decision.
- **Ponytail:** one shared helper per root cause, not a patch at every call site.

## 2. Release A: safety (stop the harm first)

These are the failures that hurt trust: messaging after STOP, unpaid accounts sending, the bot talking over staff, wrong or unsafe text.

| Unit | Fixes | Cases closed | Change |
|---|---|---|---|
| A1 `automation-optout` (done) | R1 + own | 0161, 0162, 0168, 0340, 0345, 0368, 0369, 0412, 0503, 0720, 0721, 0723, 0736 | In the opt-out branch (`metaWebhook.js:391`): cancel the active run (`cancelled` + flow_event), call `sequencesRepo.stopForContact`, and skip flows and rules for that message. Free-form flow sends refuse opted-out contacts. `optOutKeywords` strips emoji and `\p{Cf}` before matching |
| | waits on Meta | 0137, 0732 | `user_preferences` ("Stop promotions"): capture structure only first (keys, no text), build once the shape is confirmed |
| | decision D5 | 0725 | A flow button labelled "Stop" |
| A2 `automation-blocked-account` (done) | R2 + own | 0177, 0356, 0738-0741, 0743, 0745-0748 | `sendChatMessage` and the Instagram send throw `account_blocked` when `serviceBlockReason` is set. flowRunner, sequenceRunner and broadcastRunner skip blocked clients and leave their rows due. Runs are held, not stalled, and continue when the account is paid. Flows pause on a switch to an API-only plan. Built: an API-only (partner) account never runs flows or rules, and a run already waiting there is ended (`run_ended`, reason `api_only_plan`), not held, because no automation can ever run on that plan |
| A3 `automation-human-takeover` | R3 + own | 0090, 0091, 0348-0351, 0549, 0702, 0703, 0708-0711, 0785 | One `endRunForHuman(chatId, reason)`, called from inbox send, assign, resolve, `insertEcho` and Instagram echoes (decision D1: stop or pause). The `*` rule skips assigned chats and chats with a human reply under 15 min. The Hand-off step ends the run |
| | owner action | 0704 | Subscribe `smb_message_echoes` in the App Dashboard (phone replies are invisible until then) |
| A4 `automation-variables` | R9 + own | 0075, 0393, 0403-0406, 0417, 0419-0421, 0425, 0435, 0440, 0537, 0538, 0553, 0632 | New `utils/renderVariables.js`: contact fields and attributes, case-insensitive, a replacer function (fixes `$&`), and trim/collapse for Meta. Used by text, buttons, list, caption, form, notify, set-field, rule action text, template body params and URL button params. Unknown tokens and unmapped params become a go-live check |
| A5 `automation-safe-display` | R16 XSS + business-blocked contacts | 0942, 0943, 0344, 0716, 0734 | `escapeHtml` on every List-view value (`app.js:4912, 4934`, plus a sweep of that renderer). `sendChatMessage` refuses contacts the business blocked (`whatsapp_blocked_at`) |

Possible migration: widen `contact_flow_state.status` and `flow_events.event_type` CHECKs (`cancelled`, `held`, `ended_by_human`). Check the current CHECKs first.

## 3. Release B: reliability (nothing stuck, nothing doubled, nothing silent)

| Unit | Fixes | Cases closed | Change |
|---|---|---|---|
| B1 `automation-stuck-runs` | R4 + own | 0285, 0286, 0292, 0294, 0324, 0456, 0625, 0628, 0629, 0684 | flowRunner sweep: `expired` (event + needs-person flag) when a run has waited longer than the maximum (decision D2: 7 days), or rests on an automatic step with `due_at` null. "End flow" in the inbox: `POST /api/chats/:id/flow/cancel`. A failed flow message (status webhook, retry runner) is linked back to its run |
| B2 `automation-no-double-send` | R5 + own | 0102, 0310, 0320, 0321, 0325, 0333, 0334, 0336, 0337, 0654, 0655, 0667, 0668, 0670, 0676, 0707, 0718 | Claim the run (`processing` CAS) before executing, in both the webhook path and `startFlow`. Record the sent step on the run so a reclaimed lease does not resend. Heartbeat for long steps. Buffer status updates that arrive before the meta id is stored |
| B3 `automation-no-silent-stall` | R10 + own | 0069, 0410, 0481, 0554, 0622, 0767 | Every stall sets the needs-person flag ("Flow stopped: reason"), so the existing alert fires. Skipped rules write an event |
| B4 `automation-24h-window` | R8 + own | 0298, 0313, 0458, 0510, 0601, 0602, 0606-0609, 0615, 0616, 0618, 0800 | Optional fallback template per free-form step, sent when the window has closed. A go-live check blocks a wait of more than 23 h followed by a free-form step with no fallback. Meta's rules for calls and reactions reopening the window are confirmed against the docs first |
| B5 `automation-right-number` | R14 | 0794-0796 | **Not needed (checked 2026-12-25).** An account has one `wabas` row: connecting another number updates it in place (`wabasRepo.upsertForClient`), and production has no account with two rows. A webhook for a number no longer stored finds no account (`findByWabaId`). The wrong-number cases cannot happen today; revisit if accounts ever get several numbers |
| B6 `automation-send-retry` | R15 | 0328, 0411 | Flow sends use `retryTransient:false`. The step is retried in the run (1, 2, 4 min), then stalls with the flag |
| B7 `automation-number-health` | R19 | 0357, 0642-0644 | Hold runs (not stall) on connection, restriction or quality errors. Resume on reconnect |
| B8 `automation-merge-and-payloads` | R19 | 0342, 0343, 0121, 0665, 0669, 0685, 0305, 0315, 0570 | `contactMerge` moves runs and enrolments. Multi-contact payloads and unknown statuses are handled. `due_at` comes from the DB clock. Runner batch size. HTTP steps run off the webhook path |

## 4. Release C: rules behave as people expect

| Unit | Fixes | Cases closed | Change |
|---|---|---|---|
| C1 `automation-rule-order` | R7 + own | 0052, 0053, 0055, 0059, 0062, 0064, 0065, 0098, 0100, 0194, 0857 | Rank matches exact > whole word > contains, then longer trigger, then oldest. Loop until one actually handles the message, so a dead flow falls through to the next rule, then intent, then `*`. Instagram uses the same order. Clearer new-chat vs keyword decision. Advice when ads clash |
| C2 `automation-keyword-matching` | R13 + own | 0009, 0010, 0012, 0013, 0016, 0023, 0024, 0031, 0034, 0035, 0047-0049, 0088, 0103, 0125, 0129, 0149-0151, 0155, 0156, 0159, 0452, 0469, 0499, 0500, 0681, 0682, 0686-0688, 0699, 0700 | One `canonicalText()` (NFKC, variation selectors, zero-width, skin tones, curly quotes, edge punctuation) for triggers and text. `textForMatching(msg)`: the caption for media, `null` for placeholders, so `[image]`, system and form answers never fire rules or get captured. A "starts with" mode for Tamil suffixes. Minimum length for "contains". Typed button titles match |
| C3 `automation-flow-switching` | R6 + own | 0101, 0111, 0140, 0141, 0284, 0457, 0460, 0696, 0758, 0759, 0765, 0771, 0772 | Decision D3: "menu" and "restart" always leave the waiting flow. A keyword rule can replace the current flow (a per-rule option; possible migration column). Replies are routed by `context.id`, so a tap on an old message or a campaign button is not eaten by the waiting step. Skipped source triggers are recorded |
| C4 `automation-instagram` | R17 | 0185, 0191, 0192, 0199, 0200, 0590, 0591, 0593, 0788, 0790, 0792 | Release the claim and flag when a matched rule sends nothing. Cooldown per rule. 1000-byte check in validation. The Unclear payload cases are tested first and built only if they fail |
| C5 `automation-sequences-conditions-capture` | R19 | 0363, 0545, 0774, 0776, 0523, 0524, 0494-0497, 0506 | Per-client timezone for sequences and an "only once ever" option. Condition time windows across midnight and 24:00. Capture normalises numbers, dates and yes/no, adds an email type and a length cap |

## 5. Release D: builder (merged into the redesign phases 0-5 in `unified-flow-builder.md`)

| Unit | Fixes | Cases closed | Change |
|---|---|---|---|
| D1 `automation-live-edit` | R11 + own (32) | all R11 rows | Node and edge routes scoped by `flow_id`. Live flows are re-validated on every edit, and blocking edits are refused, with the count of contacts waiting on that step. Entry-node ownership check. `current_node_id` is moved or nulled on step delete. Flow delete shows counts and references and keeps the events. Later: a draft revision of a live flow and publish (redesign phase 3) |
| D2 `automation-validation` | R12 + own (44) | all R12 rows, plus 0963 (R18) | One table of config checks per step type, run on save and at go-live (decision D4: also enforced in the Hub API). Entry, reachability and cycle checks. A missing tag, field, sequence or team member skips that step with an event and the flow continues. `.max(4096)` on rule text. `go_to_flow` target scoped to the client |
| D3 `automation-editor` | R16 (56) | all R16 rows | Editor stays mounted and patches local state. `updated_at` precondition, so a stale tab is refused, not overwriting. 401 handling and retry. Confirm on delete, and Backspace removes the step. Correct per-type limits. Deep links. Accessibility. Much of this is replaced by the new builder; each case is re-tested against it |
| D4 `automation-step-gaps` | R19 | 0436, 0467, 0480, 0491, 0543, 0427, 0907, 0380, 0384, 0766, 0899, 0476, 0559, 0271 | Template button branches, multi-section lists, audio, products, an assign step. The template step stores id + language. Hub API `active_runs`, a `message.sent` event, audit for CRM toggles. SSRF: connect-time lookup in `mediaHeaderService` and the NAT64 prefix. `flow_jumped` in the run list |
| D5 66 "Not built" | redesign | the 66 rows | Built by redesign phases 0-5: one Automations page, triggers inside the flow, Checks panel, recipes, stats per step, bubble preview |

## 6. Order and size (one developer; parallel developers shorten this)

| Release | Units | Estimate | Gate to the next release |
|---|---|---|---|
| A | A1-A5 | 4-5 days | All A tests and the regression set pass. Deployed on owner request. One live check on the demo account → 9092766740, only with the owner's yes |
| B | B1-B8 | 5-6 days | Same |
| C | C1-C5 | 4-5 days | Same |
| D | D1-D5 | 3-4 weeks (with redesign) | Phases 1-2 tried with 2-3 real clients before the cut-over |

Units within a release are independent and can go to separate developers: A1 + A3 (webhook and flowEngine), A2 (messagingService and runners), A4 (renderer), A5 (UI).

## 7. Risks

- **AI agent:** A1, A3 and C1 change what `flowEngine`/`automationEngine` return. `{handled, how}` and `agentMayAnswer` stay as they are; `aiAgentEnqueue.test.js` must pass unchanged. Verify that the AI assistant also stays silent for opted-out and blocked accounts (it has its own gates; confirm rather than assume).
- **Sirah Digital's CRM** switches NUSI rules through the Hub API. D2 (decision D4) can refuse an activation that works today. Tell them before deploying.
- **Behaviour changes clients will notice:**
  - the bot goes quiet after a staff reply
  - "menu" leaves a flow
  - stale waits end after 7 days
  - stricter go-live checks

  Each one needs a line in CHANGELOG and a short note to clients.
- **Not fully fixable by code:** 0704 (echo subscription, an owner action) and 0137/0732 (Meta `user_preferences` payload unconfirmed).

## 8. Decisions (answered 2026-12-23: all as recommended)

- **D1:** a person replies, assigns or resolves. Does the flow **stop** (recommended) or pause?
- **D2:** a waiting run ends after **7 days** (recommended)?
- **D3:** **"menu"/"restart"** always leave a waiting flow (recommended), or does any new keyword?
- **D4:** stricter go-live checks also **block in the Hub API** (recommended), or only warn?
- **D5:** a flow with a button labelled "Stop". Treat the tap as an opt-out (recommended, since Meta's rules expect STOP to work), or as the button?
- **Owner action:** subscribe `smb_message_echoes` in the Meta App Dashboard.
