# Unified flow builder (Zeedra-style) - design doc

Status: **proposed 2026-12-23, awaiting owner approval. Nothing built.**
Research and full specs (written by 7 planning agents, read-only):
`unified-flow-builder/` - `zeedra-map.md`, `wasi-backend-map.md`, `wasi-ui-map.md`
(research), `ux-ia.md` (pages + journey), `ux-canvas.md` (canvas + steps),
`ux-preview.md` (WhatsApp bubbles). This doc is the decision layer over them.

## Purpose
Automation is split across Rules, Bot Flows (two editors), Sequences and Instagram
rules. Building "keyword price -> buttons -> tap sends template" takes about 22
clicks across 4 pop-ups, triggers live in a different screen from the flow, the two
editors each lack something, and no step shows the message the customer will get.
Zeedra (`c:\Users\JESHEEBA\Desktop\zeedra_crm`) feels simple not because of its tech
(it is React Flow too) but because of choices: 7 step types, "+" on empty branches,
sentence labels, recipes, one Checks panel, safe defaults, live bubble preview.
Goal: one builder with those choices, keeping every Wasi capability.

## Decisions (proposed)
- **One page, "Automations"**, two tabs: Automations (every flow and quick reply,
  one row each, read as a sentence) and Follow-ups (sequences, renamed). Removed:
  Rules tab, Flows tab, flow List view, editor keyword bar, duplicate
  Activate/Delete/badges/issue banners in the CRM modal header.
- **One editor**: the existing `flow-editor/` canvas, embedded as now.
- **Triggers inside the flow**: a pinned "Start this automation when..." card
  (keyword + match mode, new chat, ad click, QR code, AI meaning, anything else).
  Stored as today in `automation_rules` (flow_id) - rule ids, order, once-claims,
  QR/ad/intent rules and the Hub API stay unchanged. New triggers saved **off**
  until Go live (an enabled keyword on a non-live flow swallows `*` today).
- **7 everyday steps**: Send message (text / template / buttons / list / media /
  form / products), Ask a question, Wait, Check, Update contact, Hand to a person,
  End. "More": Split test, Go to another flow, Call a web address, Let AI decide,
  Start follow-ups. All map to existing node types - **no migration**.
- **Cards are summaries + a real WhatsApp bubble; a right side panel holds the
  form.** Template variables mapped in the panel (contact name / phone / contact
  field / fixed value). Reply buttons become branch handles automatically.
- **One preview renderer** `server/src/utils/waPreview.js` (dual export, served raw
  like `/templateParams.js`): returns a data model, rendered by JSX in the editor
  and by `toHtml(model, escapeHtml)` in the CRM. Templates/Campaigns previews move
  onto it (golden test first). Customer replies shown as grey bubbles so a flow
  reads like a chat.
- **Checks panel gates Go live**: blocking = today's `validateFlow` (unchanged,
  Hub API depends on it); advice = new `services/flowChecks.js` (no trigger,
  keyword clash + which wins, unmapped variables, 24h-window path check,
  unreachable step, paused template).
- **Statuses**: Draft / Live / Paused = existing draft / active / archived.
  Paused: no new starts, people inside finish (already the engine's behaviour).
- **6 recipes**: price list, welcome menu, ad lead qualifier, appointment, QR
  check-in, follow up after an enquiry. Installed as drafts, triggers off, never send.
- **Sequences engine unchanged** (parallel runs, India send window, late-skip,
  pause, send-once); reached via "Start follow-ups" step and the Follow-ups tab.

## Bugs found during planning (live today, fixed in phase 1-2)
1. Flow template step sends contact-field variables blank: `flowEngine` never
   passes attribute values to `resolveParamValues`.
2. Visual editor has no variable mapping; a template with `{{vars}}` passes
   validation and sends empty parameters.
3. Text/buttons/list/caption/form steps fill only `{{customer_name}}`; other
   `{{x}}` reach the customer as typed.
4. Node PATCH/DELETE not scoped to the flow in the URL (`flowNodesRepo` filters
   by client only).
5. `AddNodeMenu.jsx` offers WhatsApp-only steps on Instagram flows.

## Architecture
- No schema change in phases 1-4. Highest migration on disk: 149.
- New: `services/flowChecks.js`, `services/ruleTriggers.js` (pure move of
  `normaliseTrigger`/`checkRule` out of `routes/automationRules.js`),
  `utils/waPreview.js`, `db/flowRecipes.js`.
- New routes in `routes/automationFlows.js` (above `/:id`): `GET /overview`,
  `GET /:id/checks`, `POST /:id/go-live` (one transaction: validate, activate,
  enable triggers via `checkRule`, report skipped), `GET /:id/stats`,
  `GET/POST /recipes`; `GET /:id` gains `triggers` + `warnings`.
- Editor (`flow-editor/src`): `TriggersPanel`, `Inspector`, `MessagePreview`,
  `TemplateParamsField`, `ChecksPanel`, `paletteFor(channel)`; loads
  `/waPreview.js` + `/templateParams.js` by runtime script tag (like
  `/breakpoints.css`); postMessage `wasi-flow-changed`, `wasi-open-ai-change`,
  `wasi-open-sequence`, existing `wasi-flow-deleted`. No Dockerfile change
  (files live under `server/`).

## Impact map
| Area | Risk | Guard |
|---|---|---|
| AI agent `agentMayAnswer` / `{handled, how}` | AI replying over flows | No change to `flowEngine.evaluate`, `automationEngine.evaluate`; engine fix only in `executeSendTemplate` |
| Meta webhook never-throw, forwarding | Lost forwards | `metaWebhook.js` untouched |
| Hub API `/api/v1/automation` (Sirah stores rule ids) | Contract break | Routes + `validateFlow` blocking set unchanged; quick replies keep `reply_text` |
| Instagram rule -> flow | IG flows break | IG triggers read-only in builder, edited in IG rules (v1) |
| QR / ad / intent / new chat triggers | Clashes, once-claims | All writes via shared `ruleTriggers.js` |
| Sequences, flowRunner | Drips stop | Untouched |
| AI flow builder / Change with AI | Button moves | Opened from iframe via postMessage |
| Templates & Campaigns previews | Markup drift | Golden test before switching to waPreview |
| 13 automation UI tests | Break on removed ids | Updated in the same commit as the removal |

## Edge cases
Flow with zero triggers (advice, can still go live); trigger clash 409 shown
inline; intent trigger when AI gate closed (flow live, trigger skipped and said
why); loops in the 24h check (visit once per minute value); deleted template
("Template missing" bubble); stats with no events; recipe installed twice
("(2)"); keyword start while the contact is in another flow (explained, engine
not changed); Go live while saves pending (button disabled); 375px (panel is a
full-screen sheet, Outline view); dark mode; Tamil text; Agent role (read-only).

## Acceptance criteria
1. "price -> buttons -> tap sends template with {{name}}" built in the editor,
   trigger included, in under 12 clicks from blank and under 8 from a recipe.
2. Every send step shows a WhatsApp bubble with sample values; limits and unmapped
   variables warned on the bubble.
3. Go live refused with a blocking issue, "Show step" focuses it; on success the
   flow's triggers are on and the list row updates.
4. Hub API `GET /api/v1/automation/rules` lists editor-made triggers.
5. No duplicate controls; List view code and ids gone (grep clean).
6. Existing flows, rules and sequences appear on day one, no data rewritten.
7. All tests in the impact map green; axe zero A/AA violations on the new screens.

## 1,000-case survival plan (added 2026-12-23)
1,000 automation-only cases (AI out of scope, owner), judged from code:
579 Survives, 272 Fails, 82 Unclear, 66 Not built. Files:
`unified-flow-builder/test-cases-*.md`; every Fail/Unclear tagged to one root
cause in `unified-flow-builder/root-causes.md`. Each release turns its rows
into real `node --test` / Playwright tests named `TC-xxxx ...`; a release is
done when all its rows pass. Unclear rows are settled by writing the test.

| Release | Root causes (Fails) | Why first |
|---|---|---|
| A Safety | R1 STOP ends runs (12), R2 blocked account sends nothing (9), R3 human takeover (13), R9 one variable filler (15), XSS rows of R16 | Legal / money / trust harm to real customers today |
| B Reliability | R4 run expiry (10), R5 no double sends (9), R10 stalled -> needs a person (6), R8 24h fallback (11), R14 right number (3), R15 ordering/retry (2) | Contacts stuck or silently dropped |
| C Rules | R7 order and fall-through (7), R13 matching + non-text input (29), R6 escape a waiting run (9), R17 Instagram (6) | Customers' messages ignored |
| D Builder | R11 live edits (31), R12 checks (37), R16 editor (41), R18, 66 Not built | Merged into builder phases 1-3 |
| R19 other (22) | Assigned per sub-group in `root-causes.md` | Scheduled with the closest release |

## Build phases (each: tests -> commit -> push)
Releases A-C run first, as small `fix(automation-...)` commits, before the
redesign below.
0. Baseline: run the automation test set on embedded Postgres, record results.
1. Backend + shared preview, no visible change (checks, go-live, overview, stats,
   waPreview, node-scope fix).
2. Builder inside the editor: triggers card, side panel, bubbles, variable mapping,
   Checks, Go live; engine fixes for bugs 1 and 3. List view still reachable.
3. Cut-over: one editor, List view and duplicates removed, UI tests migrated.
4. Automations home: sentence rows, quick replies, Follow-ups tab, recipes.
5. Optional: step counts on the map, delete a step with people on it.

## Team per phase
- Developers (4): A backend (checks, triggers, routes, recipes, engine fix);
  B preview (`waPreview.js`, CRM wrapper, `MessagePreview`); C flow editor
  (panels, inspector, palette); D CRM shell + test migration. A/B/C in parallel;
  B lands first where B and D both touch `app.js` (separate regions).
- QA analysts (2): review each phase's diff against this doc (contracts in the
  impact map, leak discipline, escaping).
- Testers (3): unit (`flowChecks`, `waPreview`, recipes), API (go-live atomicity,
  stats, scoping), Playwright UI (triggers, preview, go live, variable mapping,
  home) - embedded Postgres, disposable client, unique port, Meta stubbed.

## Owner decisions needed
- Q1 Quick replies (keyword -> one text): keep as their own rule type, shown as
  one-step rows in the same list (recommended, Hub API unchanged), or convert to
  flows?
- Q2 Pause: leave triggers' own on/off untouched (recommended, Hub API clients see
  rule status), or switch them off too?
- Q3 Recipes: approve the 6 recipes, and that recipes create their trigger (off)?
  (MC-8 said "never creates a rule".)
- Q4 Zeedra-style flow settings (quiet hours, stop on reply, run once per
  contact): later as its own feature (recommended) or in this project?
- Q5 Instagram triggers: read-only in the builder with a link (recommended) or
  fully editable?
