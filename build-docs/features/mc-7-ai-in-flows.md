# MC-7 AI in automation: intent triggers and AI step

## Purpose
Keywords miss "fees evlo?", "price pls", "how much". ManyChat's AI matches meaning, and
an AI step inside a flow can answer, classify or extract.

Status: MC-7a (AI step) complete + verified locally 2026-12-14; live check pending
(`build-docs/MANUAL_TESTS.md` #63). MC-7b (intent triggers) next.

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
