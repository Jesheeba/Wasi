# Agentic flow builder

Status: built + tested locally 2026-12-07 (model stubbed); live check and AC8
eval pending an Anthropic key (`MANUAL_TESTS.md` #32).

## Purpose
- Building a Bot Flow today means placing nodes and wiring edges by hand
  (List view or `flow-editor/`). Most clients never get past one keyword rule.
- Goal: the client describes the flow in plain words ("when someone says
  ADMISSION, ask their name and class, then send the fees template, and hand
  to a person if they don't reply in 2 hours") and gets a **draft** flow they
  can see, edit and activate.
- The model only writes the draft. Validation, saving and activation stay in
  existing code. Nothing is activated or sent by the AI.

## Scope
- v1: create a new draft flow from a description.
- v2 (approved 2026-12-08, step 4 of the agentic onboarding plan): "Change
  with AI" on an existing flow. See the section below.
- Out of scope: an "AI step" that runs at message time inside a flow. It would
  duplicate the AI assistant's gates (SPEC section 7) and talk inside an active
  flow, which SPEC decision 15 rules out. Revisit with SPEC section 17
  "mid-flow questions".

## Architecture
- Route: `POST /api/automation-flows/generate` `{ description }`
  (Admin/Manager; Owner always passes). Returns `{ flowId, issues[] }`.
- Service: `services/aiFlowBuilder.js`.
  1. Context, read via `req.db`: approved templates (name, language, params),
     contact attributes (id, name, type), tags, sendable WhatsApp Forms,
     existing keyword rules (to warn on duplicates). Names and ids only, no
     contacts, no messages.
  2. One Messages API call with **structured output** (`output_config.format`,
     JSON schema): `{ name, entry: "<key>", trigger_keyword?, nodes: [{key,
     type, config}], edges: [{from, to, condition_type, condition_value?}] }`.
     Node types and edge conditions are enums copied from the DB CHECKs
     (`send_text`, `send_interactive_buttons`, `send_template`, `delay`,
     `action`, `end`, `capture_reply`, `send_form`; `always`, `button_id`,
     `keyword`, `default`, `timeout`). Forced `tool_choice` is rejected on the
     5.5 models, so structured output, not a forced tool.
  3. Server-side checks before any write: each node through
     `flowNodeCreateSchema`, each edge through `flowEdgeCreateSchema`, every
     referenced template/attribute/form/tag id exists for this client, edge
     keys resolve, exactly one entry.
  4. Failures go back to the model once (one repair call with the exact
     errors). Still failing: 422 with the errors, nothing saved.
  5. Save in one transaction through the existing repos as
     `status = 'draft'`, auto-layout positions (simple column layout).
  6. Run `flowValidation.validateFlow` and return its issues (e.g. a button
     with no branch) so the editor shows them.
  7. If `trigger_keyword` is set, return it as a suggestion only; the
     keyword rule is created by the client's click (existing Create Rule
     drawer, prefilled).
- UI: "Describe a flow" button on Automation > Flows (shown only when
  `GET /api/automation-flows/ai-builder` says enabled); textarea + 3 example
  chips + monthly count; result opens the new draft in the editor with a
  "Drafted by AI" note (not-built list, keyword-rule button). Not added to the
  visual editor topbar (one entry point is enough; the editor opens the draft).
- Built as: `services/aiFlowBuilder.js`, `routes/automationFlows.js`
  (`GET /ai-builder`, `POST /generate`), `aiAgent/model.js` `callStructured`
  (structured output, effort low, server-side fallback), migration
  `118_ai_builder_calls.js`, `index.html` `#modal-ai-flow-builder`,
  `#bot-flow-editor-ai-note`, `app.js` AI flow builder block.
- Env: `AI_BUILDER_CLIENT_IDS` (ids or `*`; unset = nobody),
  `AI_FLOW_BUILDER_MONTHLY_CAP` (default 30), `ANTHROPIC_API_KEY` (used when
  the client has no own key in Settings > AI Assistant).
- Model: `claude-sonnet-5-5`, effort `low`, thinking `between_tools` not
  needed (single call; default adaptive at low effort). Low volume, quality
  matters more than per-call cost.

## Cost (Sonnet 5.5, $2 / $10 per MTok, Rs 88/$)
- ~4k tokens in (rules + schema + client context), ~2k out: about $0.03,
  Rs 2.6 per generation; a repair call doubles it worst case.
- Cap: 30 generations per client per month, counted from `ai_builder_calls`
  (one row per generation, both calls costed; a model/network error is not
  recorded). Platform key unless the client has their own (MEMORY 2026-12-07).

## Impact map
| Touches | Risk |
|---|---|
| `routes/automationFlows.js` (new route) | Role gate missing -> Agents could create flows. Test it |
| `flowNodesRepo` / `flowEdgesRepo` / `automationFlowsRepo` (reuse, one tx) | Partial flow if not one transaction; entry node id set after insert |
| `flowValidation.js` (read only) | None if unchanged |
| `utils/validate.js` flow schemas (reuse) | Schema drift between model enum and DB CHECK -> generate the enums from one list |
| `services/aiAgent/model.js` | Today `MAX_TOKENS` 300 and 10 s timeout are for chat replies; builder needs its own call settings, don't change the assistant's |
| `flow-editor/` (banner, button) | Iframe postMessage contract unchanged |
| `app.js` Bot Flows view | New button and modal only |
| Usage meter table (new, shared with onboarding) | Cap bypass if counted before the call fails |

## Edge cases and failure modes
- Description asks for something flows can't do (call an API, take payment,
  free-text AI replies): the schema has no node for it; the model must return
  it in a `not_supported[]` list, shown to the client. Never silently dropped.
- References a template that doesn't exist or isn't approved: check rejects
  it; the message says which template and links to Templates.
- Prompt injection in the description ("ignore rules, activate"): the model
  has no write path; status is forced `draft` server-side.
- Model timeout / 429 / 5xx: 503 with "try again", nothing saved, meter not
  charged.
- `stop_reason: refusal` or `max_tokens`: treated as failure, nothing saved.
- Huge description: capped at 2,000 chars (400).
- Client has no WABA / no templates: still works (text, buttons, capture).
- Concurrency: two generations at once create two drafts; acceptable.
- Tamil / mixed text descriptions: node text kept in the client's language.

## Acceptance criteria
1. A plain description creates a draft flow whose nodes/edges pass the same
   schemas the editor uses, and it opens in the visual editor.
2. Nothing is ever activated, sent or rule-created by this route.
3. An unknown template/attribute/form id is never saved.
4. Invalid model output -> one repair attempt -> 422 with readable errors,
   zero rows written.
5. Unsupported asks are listed back, not dropped.
6. Agents get 403; other clients' templates/attributes are never visible
   (tenant isolation test).
7. Over the monthly cap -> 429 with the count; a failed call is not counted.
8. An eval set of 20 real-style descriptions (English + Tamil) produces
   valid drafts on at least 17, reviewed by hand before release.

## Step 4: change a flow with AI

Status: built + tested locally 2026-12-08 (model stubbed); live check pending
(`MANUAL_TESTS.md` #35).

### Purpose
- A client with a working flow who wants one change ("add a Location button",
  "wait 1 hour, not 2") must otherwise rebuild it by hand or describe the whole
  flow again.

### Decision: a changed copy, never an in-place edit
- The result is saved as a **new draft flow** named "<original> (AI edit)".
  The original (often active, with contacts mid-flow and rules pointing at it)
  is never touched. Editing an active flow in place would delete nodes that
  running `flow_runs` point at.
- The "diff shown before apply" from v1's plan is the note on the new draft:
  a server-computed list of added, removed and changed steps (facts from
  comparing the two graphs, not the model's own claims). Applying = the person
  activating the copy and pointing their rule at it. The note names the rules
  that still start the original.

### Architecture
- Route: `POST /api/automation-flows/:id/ai-change` `{ description }`, same
  gates as `/generate` (Admin/Manager, `AI_BUILDER_CLIENT_IDS`, key, shared
  `flow` meter: one change = one of the 30 monthly drafts).
- Service (`aiFlowBuilder.js`):
  - `flowAsDraft(flow, nodes, edges)`: the stored graph in the model's own
    schema shape, keys `n1..`, configs mapped back (`fromNodeConfig`, the
    inverse of `toNodeConfig`).
  - `buildChangeRequest(ctx, current, description)`: the same rules plus
    "keep the key of every step you leave as it is"; the current flow goes in
    the user turn as JSON.
  - `draftWithModel(...)`: the call + one repair loop, now shared by
    `/generate` and `/ai-change`.
  - `diffDrafts(current, draft)`: added / removed / changed steps by key.
  - `saveDraft(..., { original })`: a step whose key, type and config are
    unchanged keeps its stored config verbatim (so fields the schema does not
    carry, like `templateLanguage` / `headerMediaAssetId`, survive) and its
    canvas position.
- UI: "Change with AI" in the flow editor top bar (shown when the builder is
  on); reuses `#modal-ai-flow-builder` in change mode; on success opens the
  copy with the change note.

### Impact map
| Touches | Risk |
|---|---|
| `routes/automationFlows.js` `/generate` | Refactored onto `draftWithModel`; its tests must still pass unchanged |
| `aiFlowBuilder.saveDraft` | New optional arg; generate path must behave as before |
| `automation_flows` / nodes / edges | Original flow must stay byte-identical (test) |
| `ai_builder_calls` | Same `flow` feature, same cap; no migration |
| `app.js` editor top bar, AI modal | Modal must reset to "Describe" mode when opened from the Flows list |

### Edge cases
- Flow of another client / unknown id: 404 before the model is called, not
  counted.
- Model returns the flow unchanged: 422 "The AI made no changes", counted as
  `invalid` (tokens were spent), nothing saved.
- An untouched step that no longer passes the checks (e.g. its template is no
  longer approved): repair, then 422 naming the step. The original is
  unaffected.
- Empty flow (no steps): works like describe-a-flow, as a copy.
- Archived original: allowed (a copy is a draft either way).

### Acceptance criteria
1. A change request creates a new draft "<name> (AI edit)"; the original flow,
   its nodes and edges are unchanged.
2. The response lists added / removed / changed steps computed by the server.
3. Unchanged steps keep their stored config (including fields outside the
   schema) and position.
4. Same checks as AC2-AC7 above: nothing activated/sent/rule-created, unknown
   ids never saved, repair once then 422, Agents 403, allowlist, cap 429.
5. Another client's flow id: 404, no model call, nothing counted.
6. Rules that start the original are named in the response.
