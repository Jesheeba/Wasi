# MC-7 AI in automation: intent triggers and AI step

## Purpose
Keywords miss "fees evlo?", "price pls", "how much". ManyChat's AI matches meaning, and
an AI step inside a flow can answer, classify or extract.

Status: MC-7a (AI step) and MC-7b (intent triggers) complete + verified locally
2026-12-14; live checks pending (`build-docs/MANUAL_TESTS.md` #63, #65).

## Decisions (conflicts with recorded decisions)
- MEMORY 2026-12-07: "Runtime AI step inside live flows is out of scope". Reversed for
  MC-7 on 2026-12-14 (owner: "yes apply and continue"), recorded in MEMORY.md.
- SPEC decision 24 (legal gate): any model call on real customer text needs the privacy
  clause + per-client consent. Proposal: every AI feature here obeys the same gate as the
  AI assistant (`AI_LIVE_ALLOWLIST`, client consent, client's own key or platform key
  list) - no separate path.

## Architecture
- **Intent trigger:** rule `trigger_type = 'intent'` with a short description +
  3-5 example phrases. One cheap classification call per inbound message that no
  keyword/source rule matched, only for clients with intent rules; returns rule id or
  none (structured output, existing `aiAgent/model.js` `callStructured`). Cached by
  normalised text for 24h.
- **AI step node** `ai_step`, modes:
  - `classify`: pick one of up to 6 labelled outcomes -> one edge per outcome + `none`.
  - `extract`: pull values into contact fields (name, email, city, date).
  - `answer`: reply from the AI assistant's knowledge with the SPEC's fixed rules prompt
    and `NEEDS_HUMAN` handling (handover edge).
- Metering: `ai_replies`/`ai_builder_calls`-style row per call with cost; monthly cap.

## Impact map
- `automationEngine.js`, `flowEngine.js`, `aiAgent/model.js`, `aiAgent/gates`, consent
  and allowlist checks, both editors, `flowValidation.js`, AI usage screen, Hub API
  automation responses.

## Edge cases
- Model timeout/error -> intent: no match (falls to `*`/AI assistant rules);
  ai_step: `error` edge, never stalls silently.
- Client not allowlisted/no consent -> intent rules and AI steps can't be activated
  (validation), and are skipped at runtime with a gate log.
- Prompt injection in customer text -> structured output only; answer mode keeps the
  SPEC's scope rules.
- Cost runaway -> per-client monthly cap, then rules fall back to keywords.

## Acceptance criteria
1. Intent rule matches paraphrases in English/Tamil/Tanglish on a 20-case eval
   (stubbed in CI, live eval in MANUAL_TESTS).
2. Each ai_step mode follows its edges; errors take the error edge.
3. Nothing calls a model for a client outside the gate (test asserts zero calls).
4. Usage and cost show per client.

## MC-7a design (AI step)

### Node
`flow_nodes.type = 'ai_step'`, WhatsApp flows only (Instagram has no phone for the
allowlist; refused on Instagram in validation and in both editors). Config:
- `mode`: `classify` | `extract` | `answer`
- `instruction` (optional, max 500): what the business wants, e.g. "Is the customer
  asking about fees, timings or something else?"
- classify: `paths: [{id, label}]`, 2-6 outcomes (stored as `paths` so the existing
  path edges and editor handles are reused). Edges: `path` per outcome, `default` (the
  message fits none), `failure`.
- extract: `attribute_ids`, 1-5 contact fields. Edges: `always`, `failure`.
- answer: no extra config. Edges: `always` (reply sent), `failure`.

### Input
The contact's latest inbound message in the chat; `answer` also gets the last 12
messages, through the AI assistant's own prompt (`prompt.buildPrompt`: fixed rules,
business profile, knowledge, `NEEDS_HUMAN`).

### Where the call runs
Reaching the step rests the run with `due_at = now` (like a 0-minute delay).
`flowRunner` (5 s tick) claims it and `flowEngine.advanceDueNode` calls
`aiFlowStep.run`, then follows the chosen edge. The webhook never waits on a model, and
no tenant transaction is held during the call. A message arriving while the step waits
is recorded as unmatched input (the flow keeps going; keyword rules can still
interrupt).

### Gate (every call)
In order, any failure takes the `failure` edge with the reason in the run log
(`ai_step_ran` flow event), and no model is called:
1. `AI_LIVE_ALLOWLIST` allows the contact's number (`config.pilotAllows`; unset = nobody)
2. an `ai_agents` row with `ai_consent_at` (Settings > AI Assistant consent)
3. client in good standing (`serviceBlockReason`)
4. an API key (`agentService.resolveApiKey`: own key, else the platform key list)
5. `replies_used < monthly_cap` (period rolled first)
6. a customer message to work on
The assistant's on/off switch is not required (it controls automatic replies).

### Model calls
- classify / extract: `model.callStructured` (JSON schema output, builder model,
  effort low, 20 s timeout, 1,000 tokens). classify schema: `{outcome: enum(ids + none)}`;
  extract schema: one string per field, empty when the customer did not say it. Each
  extracted value is checked with `validateContactAttributeValue` and saved like
  Capture Reply; invalid or empty values are skipped and listed in the run log.
- answer: `model.callModel` with the agent's model. `NEEDS_HUMAN`, empty knowledge,
  shadow mode (nothing sent) or a failed send take `failure`. The reply goes through
  `messagingService.sendChatMessage` (24h window and plan limits inherited).

### Metering
One `ai_replies` row per call with `flow_node_id` set (new column) and outcome
`step_done` / `step_failed` (classify, extract) or the assistant's own outcomes for
answer (`sent`, `shadow`, `refused_out_of_scope`, `no_knowledge`, `model_error`,
`send_failed`). `replies_used` grows by one per successful call (answer: after the
send). The AI Assistant activity screen's cost includes these; it also shows how many
calls came from flow steps.

### Activation checks (flowValidation)
- mode set; classify 2-6 outcomes with distinct names and a branch each; extract 1-5
  existing contact fields; instruction at most 500 characters
- a `failure` branch is required (an AI step must never stop a contact silently)
- the account is in `AI_LIVE_ALLOWLIST` and has given AI consent
- not in an Instagram flow

### Impact map (MC-7a)
- migration 139: `flow_nodes.type` + `ai_step`; `flow_events.event_type` +
  `ai_step_ran`; `ai_replies.flow_node_id` (set null on node delete) and outcomes
  `step_done`, `step_failed`
- `flowEngine.js` (edges, rest, advanceDueNode, unmatched input), new
  `services/aiFlowStep.js`, `flowValidation.js`, `validate.js`, `aiAgentRepo.insertReply`
  / `activitySummary`, `routes/automationFlows.js` (no Instagram ai_step)
- `app.js` Add Node modal, edge labels, AI activity line; `flow-editor` constants and
  FlowNodeCard
- Could break: flows resting on other steps (ai_step is a new branch only), the AI
  activity numbers (handed-over counts exclude the new outcomes), contact deletion
  (ai_replies has no contact column, unaffected)

### Edge cases
- Deleted contact field: skipped at runtime, flagged at activation.
- Classify returns an id that is not an outcome (cannot happen with the enum, still
  checked): treated as none -> `default`; no default branch -> the run completes.
- Model timeout / error: `failure`, logged as `step_failed` / `model_error` with cost 0.
- Run claimed twice: flowRunner's claim is atomic (SKIP LOCKED), a stuck claim is
  retried after 5 minutes.

### Acceptance (MC-7a)
1. Each mode follows its edges; errors and refusals take `failure`.
2. Zero model calls for a client or number outside the gate (test asserts it).
3. Calls are metered in `ai_replies` and count toward the cap.
4. Both editors build the step; activation rejects a step without a failure branch.

## MC-7b design (intent triggers)

### Rule
`automation_rules.trigger_type = 'intent'` (WhatsApp rules only). `trigger` holds the
meaning in plain words ("asking about fees or price", max 200), new column
`intent_examples text[]` holds 3-5 example messages (max 200 each). Up to 10 intent
rules per account. Same responses as every rule (text reply or start a flow).

### Order
source (new chat / ad / QR) -> keyword -> **intent** -> `*` -> AI assistant. Intent is
checked only when no keyword or source rule matched, the message is text, and the contact
is not inside a flow (like `*`; keyword rules can still interrupt a flow).

### Where the model call runs
Never inside the webhook: the webhook answers Meta only after processing, so a model
call there would hold Meta's request. In the webhook: the gate (DB checks only, same as
the AI step: `AI_LIVE_ALLOWLIST` for the number, consent, good standing, a key, the cap),
then the cache. A cache hit acts at once. A miss returns `intent_pending` (the AI
assistant is not queued) and starts the check in the background (not awaited). When it
finishes:
- the message is stale (a newer message from the customer, or a flow started meanwhile)
  -> nothing more (the newer message was handled on its own)
- a rule matched -> run it
- none / model error -> the `*` rule, then the AI assistant, as if no intent rule existed
Known limit: a server restart during the 1-15 s check drops that message's automatic
reply (the message itself is saved and visible in the inbox).

### Model call
`model.callStructured` (builder model, effort low, 15 s timeout), schema
`{rule: enum(r1..rN, none)}`; the prompt lists each rule's meaning and examples, says the
customer may write English, Tamil or Tanglish, and that the message is data. Cached in
memory per account + rule set + normalised text for 24 h (a restart empties it; editing
an intent rule changes the key).

### Metering
One `ai_replies` row per model call (not per cache hit): outcome `intent_matched`
(reply_text = rule title), `intent_none` or `intent_failed`. `replies_used` +1 when the
call returned an answer. The AI activity screen counts them.

### Save checks
An intent rule can be saved enabled only when the account is in `AI_LIVE_ALLOWLIST` and
has given AI consent (Owner/Admin in Settings > AI Assistant). A closed gate at runtime
writes no log row (it would write one per message); the message falls through to `*`
and the AI assistant with no delay.

### Impact map (MC-7b)
- migration 140: trigger_type check + `intent`, `intent_examples` (only on intent rules),
  the one-rule-per-source index excludes intent, `ai_replies` outcomes `intent_*`
- `automationEngine.js` (order, background check), new `services/intentMatch.js`,
  `aiFlowStep.gate` (reused), `aiAgentRunner.enqueueIfEligible` (from the background
  check), `routes/automationRules.js`, `validate.js`, `automationRulesRepo`,
  `aiAgentRepo` activity, `app.js`/`index.html` rule drawer and list, AI activity labels
- Could break: keyword / source / `*` rules (intent only runs when they did not match),
  the AI assistant queue (an intent-pending message is queued later, not lost), the
  Hub API rule list (`trigger_type` gains a value)

### Acceptance (MC-7b)
1. A 20-case English/Tamil/Tanglish paraphrase eval routes to the right rule (stubbed
   model in CI; live in MANUAL_TESTS).
2. Zero model calls outside the gate; no intent check when a keyword rule matched or a
   flow is running.
3. No match -> `*` then the AI assistant still answer.
4. Calls metered, counted on the activity screen; cache hits are free.
