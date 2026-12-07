# Agentic onboarding (setup assistant)

Status: approved 2026-12-07. Step 2 (server core) and step 3 (Home drawer,
template/flow/business-profile/AI-profile/knowledge cards) built + tested
locally 2026-12-07, model stubbed. Live check pending (MANUAL_TESTS #33).

## Purpose
- A new client lands on Home with a 6-step checklist (`GET /api/analytics/setup`)
  and empty screens. Owners on the onboarding call are walked through it by
  hand; self-serve signups mostly stall after connecting WhatsApp.
- Goal: a chat assistant on Home ("Set me up") that asks about the business
  and **proposes** the setup: business profile text, tags, contact fields,
  quick replies, template drafts, a first Bot Flow, and the AI assistant's
  business profile + knowledge. Each change is a card the client applies with
  one click.
- Rule: the assistant reads and proposes. A person applies. It never sends a
  WhatsApp message, submits to Meta, activates anything, invites anyone or
  spends money.

## What it can do (tools)
Read tools (run at once, tenant-scoped via `req.db`):
- `get_setup_state` (the checklist query), `list_templates`, `list_tags`,
  `list_attributes`, `list_flows`, `get_business_profile` (local copy),
  `get_ai_assistant_profile`.

Propose tools (create a proposal row, rendered as a card; nothing changes
until the client clicks Apply):
| Proposal | Applied through (existing code) | Outward-facing? |
|---|---|---|
| Tags (create) | tags route logic | No |
| Contact attributes | contactAttributes route logic | No |
| Quick replies (canned responses) | cannedResponses route logic | No |
| Template draft | opens Create Template modal prefilled; live validator + category check run; **Submit is the client's click** | Yes (Meta review) - so never applied by the card itself |
| WhatsApp business profile text | `POST /api/onboarding/whatsapp/business-profile` | Yes (Meta) - card shows before/after |
| First Bot Flow | `aiFlowBuilder` (see agentic-flow-builder.md), saved as draft | No |
| Keyword rule for that flow | Create Rule drawer prefilled | No (but live once enabled, so client clicks) |
| AI assistant profile + knowledge Q&A | aiAgent routes; consent and enable stay separate Owner/Admin clicks | No |

Not possible by design: connecting WhatsApp (Facebook popup needs the
person), marketing-consent attestation, AI consent, inviting team members,
payments. The assistant links to those screens and explains them.

## Architecture
- Our own **manual tool-use loop** on the Messages API (not Managed Agents):
  every write needs a human click mid-loop, the app already runs its AI on the
  Messages API, and data stays on our server except the model call.
- `services/setupAgent/` - `loop.js` (call -> run read tools -> store proposals
  -> return), `tools.js` (definitions, `strict: true`, each with a handler
  scoped by `clientId`), `prompt.js` (fixed rules: Wasi setup only; never
  claim a change was made until applied; Tamil/English).
- Model: `claude-sonnet-5-5`, effort `low`; streaming to the drawer. Max 8
  tool round-trips per user message, then it stops and says so.
- Routes `server/src/routes/setupAgent.js` (Owner/Admin/Manager):
  `POST /sessions`, `POST /sessions/:id/messages` (stream),
  `POST /proposals/:id/apply`, `POST /proposals/:id/dismiss`, `GET /sessions/:id`.
- **Apply runs server-side through the same service/route logic as the manual
  screens.** Where that logic lives inside a route handler today, it is moved
  into a service first (one implementation, two callers) - never copied.
- UI: Home "Set me up with the assistant" card + a drawer (existing
  `.as-drawer`), proposal cards with Apply / Edit / Skip; applied cards show a
  link to the created item. Checklist ticks itself (already state-derived).

## Built in step 2 (2026-12-07) - differences from the design above
- `services/setupAgent.js` (prompt, 4 strict tools, loop, apply/dismiss,
  purge) and `routes/setupAgent.js`, mounted at `/api/setup-agent`: `GET /`
  (enabled, lastSessionId, used/cap), `POST /sessions`, `GET /sessions/:id`
  (transcript without tool calls + cards), `POST /sessions/:id/messages`,
  `POST /proposals/:id/apply` (optional edited `input`), `.../dismiss`.
- Tools: `get_account` (checklist via the shared `setupState`, names of tags,
  fields, quick replies, approved templates, flows, this chat's cards) and
  `propose_tags` / `propose_contact_fields` / `propose_quick_replies`. Items
  already existing or already suggested are skipped and the model is told why.
- One card per item (`kind` column, not `tool`); apply = the manual route's
  zod schema + repo inside a savepoint, so no refactor of the routes was
  needed and validation text is identical.
- Not streamed: one JSON answer per message (timeout 60 s per model call, max
  8 rounds). Streaming can come with the drawer if replies feel slow.
- Session lease (`busy_until`, 3 min) instead of a lock: a second message
  while one is being answered gets 409 `busy`.
- Chats over 80 messages: 409 `session_full`, start a new chat (bounds the
  cost of each turn).
- Meter: one `ai_builder_calls` row per message (feature `setup`), only if a
  model call completed. Cap env `AI_SETUP_AGENT_MONTHLY_CAP` (default 60).
  Same allowlist (`AI_BUILDER_CLIENT_IDS`) and key choice as the flow builder.
- Retention: `alertRunner` deletes chats not updated for 90 days (cards go
  with them; applied tags/fields/replies stay).
- A deploy that changes the tool or prompt text can make an open chat's next
  message fail on models that check thinking blocks; the chat then needs to
  be restarted (only if it happens; not seen yet).

## Built in step 3 (2026-12-07) - differences from the design above
- Home: "Set up with the assistant" card (Owner/Admin/Manager, only when the
  account is on the allowlist) opens `#modal-setup-assistant`, a drawer
  with the chat, the AI-provider notice above the input, and the cards.
  Reopening continues the last chat; "New chat" starts another.
- New tools: `get_business_profile` (live from Meta), `propose_templates`,
  `propose_flows`, `propose_business_profile`, `propose_ai_profile`,
  `propose_knowledge`. Migration 120 widens the card `kind` check.
- Template and flow cards **open** their screen instead of applying: Create
  Template modal prefilled (same path as Template Library "Use this
  template"; submit is the person's click) and "Describe a flow" prefilled
  (generating is the person's click and uses the flow builder's own meter).
  Apply on them returns 409. Template suggestions are checked with the
  modal's own rules (named params, start/end variable, words ratio, a sample
  per variable, OTP-like text refused) before a card is made.
- Business profile: logic moved from `routes/onboarding.js` into
  `services/businessProfileService.js` (one implementation, two callers).
  The card shows the live text next to the suggestion; **only the owner can
  apply it** (the Settings route is owner-only too); a Meta error is shown
  on the card. A new profile or AI-profile suggestion replaces the open one.
- AI assistant profile: `aiAgent` route's own `settingsSchema` (profile
  fields only) + `aiAgentRepo.updateSettings`; never enables, never
  consents. Knowledge Q&A: `addKnowledgeSource` moved out of the
  `POST /api/ai-agent/knowledge` handler (same token budget check).
- Not built from the design: keyword-rule card (the flow builder already
  offers the rule after a draft), streaming, a `get_*` tool per screen
  (`get_account` covers them).

## Data model (one migration, next free number at build time)
- `setup_agent_sessions`: id, client_id, actor_type, actor_id, kind
  ('onboarding' | 'flow'), messages jsonb, tokens_in, tokens_out, cost_paise,
  created_at, updated_at. Tenant-scoped -> `wasi_app` grant + RLS like 013.
- `setup_agent_proposals`: id, session_id, client_id, tool, input jsonb,
  status ('proposed' | 'applied' | 'dismissed' | 'failed'), result_ref,
  error, applied_by_type/id, applied_at. Applying is idempotent (status check
  in one transaction).
- Meter: monthly per-client caps on both features computed from these tables
  (no separate counter): e.g. 60 assistant turns + 30 flow generations.
- Retention: session messages 90 days (same as `ai_replies.customer_text`).

## Cost (Sonnet 5.5, $2 / $10 per MTok, Rs 88/$)
- A full onboarding (~15 turns, ~6k in / ~800 out each): ~90k in, ~12k out =
  ~$0.30, about Rs 26 per client, once. Paid by Wasi if the platform key is
  used (decision needed).

## Impact map
| Touches | Risk |
|---|---|
| tags / contactAttributes / cannedResponses / aiAgent routes | Refactor of handler logic into services could change validation - existing tests must stay green |
| `routes/onboarding.js` business-profile | Outward to Meta; apply only after explicit click; before/after shown |
| Create Template modal (`app.js`) | Prefill path shared with Template Library "Use this template"; reuse it |
| `aiFlowBuilder` | Shared meter and model settings |
| `analytics.js` `/setup` | Read only |
| AI assistant consent/BYOK | Must not be bypassed: the setup assistant never grants consent or enables |
| Privacy policy (`marketing/privacy.html`) | Needs a sentence on the setup assistant before launch |
| Role checks | Agent role must not reach these routes |

## Edge cases and failure modes
- Client types a customer's phone/message into the chat: it goes to the model
  like any text; the drawer says "What you type here is processed by an AI
  provider" above the input.
- Prompt injection ("apply everything", "ignore your rules"): no tool applies
  anything; apply is a separate authenticated request per proposal.
- Proposal input no longer valid at apply time (tag already exists, template
  name taken): apply returns the real validation error on the card, status
  `failed`, nothing partial.
- Double-click Apply / two tabs: second apply sees status `applied`, no-op.
- Model timeout or 5xx mid-loop: turn ends with "I couldn't finish that",
  proposals already created stay; meter charged only for completed calls.
- Cap reached: drawer explains and links to the manual screens.
- Suspended / unpaid client: blocked by the existing 402/suspension
  middleware like every app route.
- Assistant claims something was done that wasn't: prompt forbids it and the
  card status is the source of truth shown next to its message.

## Acceptance criteria
1. From a fresh account with WhatsApp connected, a 10-minute chat produces
   applied tags, attributes, 3+ quick replies, 2 template drafts (opened, not
   submitted), a draft flow and the AI assistant profile - each applied by a
   click.
2. No route in this feature sends a WhatsApp message, submits a template,
   activates a flow or rule, grants consent or enables the AI assistant
   (test asserts none of those code paths are called).
3. Every apply goes through the same validation as the manual screen (same
   error text for the same bad input).
4. Agent role gets 403 on all routes; tenant isolation test on read tools.
5. Apply is idempotent; failed apply leaves no partial rows.
6. Monthly cap enforced; failed model calls not counted.
7. With the feature flag off, Home and every screen are unchanged.
