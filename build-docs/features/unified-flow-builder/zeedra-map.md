# Zeedra CRM — automation + flow builder map (read-only analysis, 2026-12-23)

Repo: `c:\Users\JESHEEBA\Desktop\zeedra_crm`. Paths below are relative to it. FE = `src/components/nurture/flow-editor.tsx`, NT = `src/lib/nurture/types.ts`, NE = `src/lib/nurture/engine.ts`, AT = `src/lib/automation/types.ts`, AE = `src/lib/automation/engine.ts`, AB = `src/components/automations-board.tsx`, NH = `src/components/nurture/nurture-home.tsx`.

**Headline correction to the brief:** Zeedra's flow editor is NOT a vertical list. It is a React Flow (`@xyflow/react`) canvas laid out as a left-to-right "mind map" (FE:1-10, NT:209-239 `autoLayout`). It feels simple for other reasons (section 5). Wasi's own `flow-editor/` is also React Flow, so the difference is the *design choices*, not the canvas library.

---

## 1. Concepts the user sees

Two separate things, two sidebar entries (`src/components/shell.tsx:26,33`, `src/lib/modules.ts:32,39`):

| | **Automations** (`/automations`) | **WhatsApp Nurture → Flows** (`/nurture`) |
|---|---|---|
| What it is | One-shot rule: WHEN event, IF conditions, THEN list of actions. No state, no waiting on a reply. | A journey one lead travels: messages, waits, reply branches, yes/no checks, actions. Has per-lead state (FlowRun). |
| Subtitle | "Your sales playbook on autopilot: WhatsApp replies, reminders, follow-ups and alerts." (`automations/page.tsx:25`) | "Mind-map journeys that talk to leads on WhatsApp, branch on their replies and hand hot leads to your team. Broadcasts and analytics live here too." (`nurture/page.tsx:46`) |
| Editor | A modal form (AB:163-395) | Full-screen canvas (FE `fixed inset-0`) |
| Storage | `AutomationRule` row, conditions/actions JSON | `Flow` row, whole graph JSON |

Nurture has 3 tabs: **Flows / Broadcasts / Analytics** (NH:40). Broadcasts can send a template OR start a flow for an audience (NH:132+, NE:361-416).

### Screens (total: 4)
1. `/automations` — 3 stat cards ("Active automations", "Automated WhatsApp (7d)", "Total runs") + grid of rule cards (`automations/page.tsx:26-30`, AB:80-157).
2. Rule editor modal "New automation"/"Edit automation" (AB:213-393).
3. `/nurture` — tabbed home: recipe tiles + flows table (NH:53-123).
4. `/nurture/flows/[id]` — full-screen flow editor (`nurture/flows/[id]/page.tsx`, FE).

### Creating an automation (clicks)
1. Automations → **"New automation"** (AB:76-78).
2. Modal: Name (placeholder "e.g. Send loan offer to finance objections"), Description (AB:234-239).
3. **WHEN** box (violet): one dropdown of trigger labels; for schedule triggers a "minutes" number + "The scheduler checks every few minutes." (AB:242-257).
4. **IF (all must match)** box: "+ Condition" → field / op ("is", "is not", "is any of", "≥", "≤") / value (dropdown, chip multi-select for "is any of", or number) (AB:259-331). Empty state: "No conditions, so it runs for every matching event."
5. **THEN** box (green): "+ Add action" dropdown appends an action row; each row inline-edited (AB:333-391). Default new rule already has one "Send WhatsApp template" action (AB:170).
6. **Save** (disabled until name ≥3 chars and ≥1 action) → created active (AB:180,226). Delete is in the modal footer with `confirm()`.
7. Card shows WHEN/IF/THEN badges in plain words, switch toggle, "Ran N times · last X ago", "Last error: …" (AB:103-151).

### Creating a flow (clicks)
1. WhatsApp Nurture → Flows tab → "Start from a recipe": **Blank flow** tile or one of 3 recipe tiles (NH:81-93, NT:395-474):
   - "New enquiry nurture (7 days)" — welcome → estimate → subsidy → EMI → site visit, branching on interest.
   - "WhatsApp menu bot" — keyword HI/MENU → numbered menu → answers / hand-off.
   - "Quotation follow-up" — 1 day later check-in, objection handling, nudge salesperson.
2. Tile click → POST `/api/flows {recipe}` → redirects to editor; created as **Draft** (`active` default false, schema). Empty state copy: "It opens as a draft, so nothing is sent until you press Go live." (NH:98).
3. Editor opens with Start node (blank) or full recipe graph auto-laid-out.
4. Click Start → side panel "Start this flow when" dropdown, keywords field, "Only if the lead matches" conditions (FE NodePanel 492+, panel lines 101-116 of the chunk).
5. Click the small **+** on any unconnected output → popover "Add next step" listing 6 kinds with hint text (FE:385-395) → new node is placed, linked, map re-arranged, and selected for editing (FE:249-269).
6. Edit in right side panel (360px). Save (Ctrl+S too). **Go live** runs checks (FE:308-314).

### Trigger types
Automation rules (AT:3-17): New lead created; Lead passes basic qualification; Lead fails basic qualification; Lead temperature changes (Hot/Warm/Cold); Pipeline stage changes; Appointment booked; Before an appointment (minutes before) [schedule]; Quotation sent to customer; Quotation failed GPS/time validation; No contact for a period (minutes of inactivity) [schedule]; Quotation about to expire (minutes before) [schedule]; Customer sends a WhatsApp message; Installation project stage changes. `kind: event|schedule`; schedule triggers use `delayMinutes` (min 5, API automations/route.ts:21).

Flow Start node (NT:69-79): New lead created; Lead passes qualification; Temperature changes; Pipeline stage changes; Appointment booked; Quotation sent; Installation stage changes; **Customer sends a keyword** (`keywords[]`); **Manually / from a broadcast**. Plus optional entry conditions.

### Condition fields (AT:21-39)
Temperature, Stage, Segment, Source, Monthly bill (₹), Score, Recommended kW, Payment mode, Objection, Appointment type, Project stage. Ops eq/neq/gte/lte/in; all ANDed (`evaluateConditions`, AT:63-81). Enumerated fields get dropdowns, numeric fields get number inputs — the user never types a field name or a value code.

### Actions
Rules (AT:48-61): Send WhatsApp template {templateKey, params}; Create follow-up task {title, dueInHours, priority}; Notify assigned salesperson {title}; Notify managers {title}; Set next follow-up date {inHours}.
Flow Action node (NT:7-13, 81-88): Create follow-up task; Notify salesperson; Notify managers; Set next follow-up; Set temperature (HOT/WARM/COLD); Move pipeline stage. (WhatsApp send is its own node type, not an action.)

### Flow node (step) types — only 7 (NT:15-22, 59-67)
| kind | label | hint | config | outputs |
|---|---|---|---|---|
| trigger | Start | When a lead enters the flow | trigger, keywords[], conditions[] | next |
| message | Send message | WhatsApp template or text, optional quick-reply buttons | templateKey OR body, buttons[≤3,≤20ch], params | next |
| wait | Wait | Pause before the next step | minutes | next |
| waitReply | Wait for reply | Branch on the customer's answer | options[≤10], timeoutMinutes | opt:0..n, "Any other reply", "No reply" |
| condition | Condition | Yes / No branch on lead fields | conditions[] | Yes, No |
| action | Action | Task, notification, follow-up, temperature or stage | one action | next |
| end | End | Finish the flow | — | — |

Output handles are a pure function of node data (`outputHandles`, NT:91-109). Branching exists only in two node types.

---

## 2. Editor UX (flow editor)

- **Layout**: header bar + canvas + optional right side panel (FE:328-433 of main render; aside w-360). Canvas has Background, Controls, MiniMap coloured per node kind (FE ~ReactFlow block). Persistent hint pill: "Click **+** on a branch to grow the map · drag a dot to connect · click a step to edit" (FE:398).
- **Node card** (FE:85-133): 250px card, coloured header with icon + label, body = one-line plain-language `summary()` (FE:63-80) e.g. "Wait 2 days", "Up to 1 day", "Temperature = HOT and …", "📄 TemplateName: Hi Ravi…", "Flow finishes". Message buttons shown as small chips. One row per output with its label ("Yes", "No", option text, "Any other reply", "No reply").
- **Adding**: a **+** button appears only on outputs that have no link yet (`!linked`, FE:121-131). Click → "Add next step" menu → `addChild` creates node to the right, links edge, auto re-layouts, selects it (FE:249-269). Also drag from a dot to an existing node (`onConnect`, one link per output: reconnecting replaces, FE:234-238).
- **Smart default**: a Wait-for-reply added after a message with buttons inherits those buttons as its options (FE:254-255).
- **Editing**: click node → side panel `NodePanel` (FE:492-591) with a coloured title. Field labels are sentences: "Start this flow when", "Only if the lead matches", "Wait for", "Reply options (each gets its own branch)", "If no reply within", "Go down **Yes** when all of these are true", "Do this". Duration input = number + minutes/hours/days select (DurationInput).
- **Message step**: segmented toggle **Write message | Use template** (panel l.120-123). Template dropdown marks "✓ Meta approved" / "(paused)". Free text has `{{var}}` chips (name, bill, kw, savings, subsidy, netCost, emi, payback, salesperson, company — FE VAR_CHIPS) and inline guidance: "Free text reaches the customer only within 24 h of their last message…". Template custom variables get one field each via `TemplateValuesFields` ("Same value for every lead in this flow."). Buttons: "+ Add button" (≤3, maxLength 20); tip "Follow this with a **Wait for reply** step to branch on the button tapped."
- **Message preview** (`WhatsAppPreview`, FE:628-640): WhatsApp-beige background `#e5ddd5`, white bubble with tail-less corner, text rendered with **sample values** (`SAMPLE_VARS`: Ravi, ₹3,000, Anitha…, FE:38-41), fake "10:30 AM" timestamp, each quick-reply button as a separate white pill "↩ Button". Template preview shows the template body rendered with samples (header/footer not shown here).
- **Reorder**: no explicit reorder; "Arrange" button (Wand icon, "Arrange as mind map") re-runs `autoLayout` (FE:338). Nodes can be dragged freely.
- **Delete**: "Delete step" button at panel bottom (not for Start), or Delete key; edges to/from removed (FE:277-282). Removing a reply option shifts later branches (`removeReplyOption`, NT:253-260).
- **Waits**: Wait node (fixed delay) and Wait-for-reply (timeout → "No reply" branch). Quiet hours hold messages: "Messages that fall in quiet hours are held until morning."
- **Validation** — two tiers:
  - Blocking `validateFlow` (NT:171-207): exactly one Start; keyword trigger needs a keyword; Start connected; message has template or text; ≤3 buttons ≤20 chars; waits >0; **any loop must include a Wait/Wait-for-reply**. Header shows "⚠ first issue (+n)". Server re-checks on activation (api/flows/[id]/route.ts:41-44).
  - Non-blocking `flowWarnings` (NT:291-363): walks every path tracking worst-case minutes since the customer last wrote → flags messages that may go out after 24h without an approved template ("The first message is not a Meta-approved template. On live WhatsApp, new leads from forms and ads won't receive it…"), unfilled template values, paused/disabled templates, buttons with no following Wait-for-reply, button text that matches no option. Node card shows "⚠ Check" badge.
  - **Checks panel** "Checks before going live" (FE:674-745): sections "Fix before going live", "WhatsApp delivery" (each with "Show step"), "Automations that also message these leads" (explains dedupe + "Pause this automation" button), "Other live flows with the same start". Ends with "Go live" / "Go live anyway".
- **States**: Draft / "● Live" pill; buttons **Save**, **Go live** / **Pause** (FE:332-360). Toasts: "Flow is live — Matching leads will now get this journey on WhatsApp." / simulation note; "Flow paused — No new leads will enter. Leads already inside stay where they are…". Unsaved changes label + beforeunload guard; Ctrl+S.
- **Per-step stats** (toggle "Stats"): header badge "👥 N" reached; per-output counts; message footer "✓ sent ✓✓ delivered 👁 read ✕ failed" (FE:96-120). From `/api/flows/[id]/stats` (FlowStep groupBy + WhatsAppMessage by flowNodeId). Auto-refresh 30s (FE:203).
- **Runs panel** "Leads in this flow": tiles In flow / Replied / Completed / Handed over / Failed / Total; list of leads with status ("in flow", "waiting for reply"…), "At: <step>", "next <time>" (FE:747-778).
- **Add leads panel** (test): search leads, tick, "Start flow for N leads"; works on drafts ("handy for testing"); "Tip: add yourself as a lead to test the journey on your own WhatsApp." (FE:780-822).
- **Settings panel** "Flow settings" (FE:642-672): "Hand over to sales when the customer replies"; "Stop when the lead reaches" stage chips; "Quiet hours (IST)"; "Allow a lead to go through this flow again".

---

## 3. Data model (`prisma/schema.prisma`)

- `AutomationRule` (l.731-749): name, description, trigger (string), conditions Json, actions Json, delayMinutes, active (default true), runCount, lastRunAt. Index (orgId, trigger, active).
- `AutomationRun` (l.838-848): ruleId, refKey, status OK|ERROR|SKIPPED, detail; **unique(ruleId, refKey)** = idempotency. Purged after 90 days (AE:271).
- `Flow` (l.883-899): name, description, active (default **false**), **graph Json** (whole node+edge graph incl. positions), settings Json {stopOnReply, stopStages[], quietStart, quietEnd, reentry}. No node/edge tables.
- `FlowRun` (l.902-922): one lead in one flow: status ACTIVE|WAITING_REPLY|COMPLETED|STOPPED|FAILED, **currentNodeId**, **nextRunAt**, stopReason, startedAt. Position = currentNodeId + status + nextRunAt. Indexes (status,nextRunAt), (flowId,status), (leadId,status).
- `FlowStep` (l.925-937): audit row per node passed, outcome string ("sent", "yes", "option: X", "no reply (timeout)", "failed: …") — drives map counts.
- `Broadcast` (l.940-965): templateKey|flowId, params, audience Json, status, queue Json snapshot, totals.
- `WhatsAppMessage` has `automated`, `flowId`, `flowNodeId`, `broadcastId` tags (l.685-699) for per-step delivery stats.

---

## 4. Engine

### Rules (AE)
- `fireTrigger(trigger, ctx)` called inline from services (leads.ts:171,179,198,287; appointments.ts:154; quotations; field.ts; projects.ts; whatsapp-inbound.ts:114). First starts matching flows (AE:82), then loads active rules for that trigger (AE:83).
- Per rule: `evaluateConditions` on lead + extra (AE:104); insert `AutomationRun(ruleId, refKey)` — P2002 duplicate ⇒ skip (AE:105-111). refKey e.g. `created:<leadId>`, `wa-in:<msgId>`, `appt:<id>:<delay>`, `stale:<lead>:<lastContact>`.
- Actions run sequentially, each try/catch; errors collected into run.detail, never thrown ("automations must not break the user action", AE:76-79). Activity log line "Automation: <name>".
- **One conversation owner**: for FLOW_OWNED_TRIGGERS (new lead, qualified/disqualified, temperature, no response, WhatsApp received — NT:371) a rule's SEND_WHATSAPP is skipped if a flow messaged the lead in the last 10 min or is holding a send (`flowOwnsConversation`, NE:84-90); other actions still run (AE:97-119). Transactional ones (appointment, quotation) always send.
- Schedule triggers: `runScheduledAutomations` from `/api/cron/run` every 5-15 min (AE:202-273): appointment reminders, no-response (≤500 leads/rule), quotation expiring; plus expire quotes, housekeeping.
- SEND_WHATSAPP skips silently if `!lead.whatsappOptIn` (AE:148).

### Flows (NE)
- Start: `startFlowsForTrigger` (NE:57-71) matches Start node trigger + conditions; `startFlow` (NE:32-54): opt-out leads never enter; dedupe = existing run for this flow+lead (any status if reentry off; only active ones if reentry on or `force`); creates FlowRun, logs "entered", moves past Start, `advanceRun`.
- `advanceRun` (NE:136-219): stops if lead in a stop stage or opted out; loop ≤25 steps/tick: message (respects quiet hours unless `interactive`; sends via `sendWhatsApp`; failure logged as outcome, send exception ⇒ run FAILED), wait (set nextRunAt, return), waitReply (status WAITING_REPLY, nextRunAt = timeout, return), condition (fresh lead, yes/no), action (failure logged, continues), end ⇒ COMPLETED; missing node ⇒ FAILED "Step was deleted from the flow".
- Cron `runNurture` (NE:326-344): advances due ACTIVE runs (≤300), fires timeouts for WAITING_REPLY (takes "timeout" edge), then broadcasts (150/tick).
- Inbound `handleInboundForFlows` (NE:235-313), order: STOP/START keywords (sets optIn, stops all runs, sends confirmation) → waiting runs: `matchReply` (exact text, number "1/2", partial — NT:128-138); re-typing the bot keyword restarts the menu; no matching branch and no "any" ⇒ **hand over** (stop + notify salesperson or managers) → other ACTIVE runs with stopOnReply ⇒ hand over → if nothing consumed, start KEYWORD flows (force, interactive). Returns `consumed`, passed into the WHATSAPP_RECEIVED rule as `flowHandled` so rules don't double-reply (whatsapp-inbound.ts:112-114). `receivedAt` guard prevents a flow that this very message started from treating it as a reply.
- Editing a live flow: PATCH sanitizes graph (drops dangling edges, NT:263-276) and stops runs sitting on deleted nodes, telling the user "N leads were on a step you deleted, so they left the flow." (api/flows/[id]/route.ts:59-61, FE save toast).
- Exits/goals: End node, stopStages (default WON/LOST/DISQUALIFIED), stopOnReply (default on), opt-out. No separate "goal" concept.

---

## 5. Design choices that make it feel simple (concrete)

1. **Two products, each with one job.** Rules = "WHEN / IF / THEN" form with three coloured boxes and badges reading as a sentence on the card. Journeys = Flows. Neither tries to be the other. The rule card itself is the documentation.
2. **Only 7 step types, and only two branch.** Start, Send message, Wait, Wait for reply, Condition, Action, End. Everything that changes CRM data is folded into one "Action" step with a "Do this" dropdown. Outputs derive from data, so there is no edge-condition editing.
3. **Grow the map with "+" on an empty branch.** The + only appears where something is missing; adding places, links, auto-arranges and opens the step. Users rarely drag wires. "Arrange" fixes any mess. Hint pill states the three gestures.
4. **Plain-sentence labels and summaries everywhere.** "Start this flow when", "Only if the lead matches", "If no reply within", "Go down Yes when all of these are true", node summaries like "Wait 2 days", outputs "Any other reply" / "No reply". Enum values humanized ("site visit scheduled").
5. **Recipes first, blank second.** The Flows tab opens with "Start from a recipe": 3 complete, realistic journeys + Blank. Everything opens as Draft.
6. **WhatsApp reality is checked for you.** 24h-window path analysis, Meta-approved markers, button/option mismatches, paused templates, double-message rules, competing flows — all in one "Checks (n)" panel with "Show step" and one-click "Pause this automation". Blocking vs advice is clearly separated ("Go live anyway").
7. **Safe-by-default settings in one small panel.** Hand over on reply ON, stop at Won/Lost/Disqualified, quiet hours 21:00–09:00 IST, no re-entry. Customer-initiated replies ignore quiet hours. Users rarely open Settings.
8. **Human hand-off is the fallback for everything unknown.** Unmatched reply with no "Any other reply" branch, a deleted step, or a reply while not waiting ⇒ stop + notify salesperson ("💬 Name replied, over to you"). Panel text says so.
9. **Live preview + sample data.** WhatsApp bubble with real-looking values and button pills next to the fields; `{{var}}` chips instead of typing names.
10. **Stats on the map itself + test on yourself.** Counts per step/branch and ✓/✓✓/👁 per message; Runs panel shows where each lead is; "Add leads" works on drafts.
11. **Smart inheritance.** Wait-for-reply after a buttoned message copies the buttons as options; reply matching accepts tap, text, number or partial text.
12. **Graph stored as one JSON blob** with positions; no node/edge tables, so save = one PATCH; server sanitizes.

What it deliberately lacks (also part of the simplicity): no sub-flows/go-to-flow, no randomizer, no webhook/HTTP step, no field capture (no "save reply to field"), no OR logic, no per-edge conditions, no versioning (leads run the last saved graph; drafts may be live-edited — "Changes apply to leads straight away").

---

## 6. Dependence on Wasi Hub API

- All sends: `sendWhatsApp` (`src/lib/whatsapp.ts:99-197`) → `sendViaWasi` → `POST /api/v1/messages` with the tenant's key (whatsapp.ts:59-74, `src/lib/wasi.ts:177 wasiRequest`). Payload types used: `template` {template name, named params} only when the local template has `metaTemplateName` and `wasiStatus === "approved"`; `interactive` with up to 3 reply buttons (ids b0..b2, titles ≤20 chars, deduped); else `text`. Stores `wasiMessageId`/`meta_message_id`. HTTP 401/402 flips org to reconnect_needed/payment_needed. If org not connected ⇒ "SIMULATED" (logged only) — flows work in simulation mode.
- Template approval state `wasiStatus` (approved/paused/disabled) comes from Wasi template sync (`src/lib/wasi-templates.ts`, `templateBlockedReason`) and drives editor markers + warnings + broadcast cancel.
- Inbound replies come from Wasi's `message.received` webhook (`src/lib/whatsapp-inbound.ts`, `wasiReceived` schema; button taps read from `interactive.button_reply.title` / `button.text`, l.~61) → `reactToInbound` runs flows then WHATSAPP_RECEIVED rules in `after()` (MEMORY 2026-12-22). Delivery/read ticks per step come from `message.status` events updating WhatsAppMessage.
- Not dependent on Wasi: all flow logic, scheduling, state (runs in Zeedra's DB + Zeedra's cron `/api/cron/run`). Wasi's own flowEngine/automation rules are not used by Zeedra — a Zeedra tenant running its own flow AND a Wasi-side automation rule on the same number could double-reply (Wasi side doesn't know about Zeedra flows).

## Relevance notes for adopting into Wasi
- Wasi already has: React Flow editor (`flow-editor/`), flow_nodes/flow_edges tables, ~20+ step types (MC-1..MC-7), rules with keyword/ad/QR/AI triggers, sequences. Zeedra's lesson is subtraction + guidance, not new capability: a curated small default step palette (advanced types behind "More"), "+ on empty branch" growth with auto-layout, sentence labels/summaries, recipes, a single Checks panel (24h-window path analysis especially), on-map stats, test-on-yourself, safe defaults panel, hand-over fallback.
- Zeedra lead fields (temperature, stage, kW, bill) are solar-CRM specific; Wasi's equivalents are tags, contact fields, opt-in.
