# MC-7 AI in automation: intent triggers and AI step

## Purpose
Keywords miss "fees evlo?", "price pls", "how much". ManyChat's AI matches meaning, and
an AI step inside a flow can answer, classify or extract.

## Decisions needed (conflicts with recorded decisions)
- MEMORY 2026-12-07: "Runtime AI step inside live flows is out of scope". This phase
  reverses it - owner must say yes, and it is recorded in MEMORY.md.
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
