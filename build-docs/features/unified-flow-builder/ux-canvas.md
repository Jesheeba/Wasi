# UX: canvas and step editing for the one Wasi flow builder

Lens: the canvas, steps, inspector, checks, top bar. Not covered here (colleagues): page structure, the Start/trigger card's contents, the WhatsApp bubble design.
Read-only analysis 2026-12-23. Sources: `flow-editor/src/*`, `server/src/services/{flowEngine,flowValidation}.js`, `server/src/utils/{templateParams,templateParamMapping}.js`, Zeedra `src/components/nurture/flow-editor.tsx`, and the three research maps.

**Decision in one line:** keep Wasi's React Flow editor and its 17 node types and tables unchanged. Show users 7 friendly steps (plus 4 under "More"). Cards on the canvas show a summary only, and all editing moves to a right-hand inspector. The flow grows from "+" buttons on empty branch ends, with automatic layout. All checks sit in one panel. One top bar. No database migration. There are four small route additions (section 9).

---

## 1. Step palette

### 1.1 Recommendation
Seven default steps, shown in this order. Four more sit behind "More". Each friendly step stands for one existing node type, or one `kind` of it. Storage does not change.

The main departure from Zeedra is deliberate. Zeedra has a separate "Wait for reply" step. Wasi's `send_interactive_buttons` and `send_list` nodes already wait and branch by themselves (`flowEngine.js` `resolveInboundEdge`). So **"Send message" with buttons is the branching step**, and no extra step is needed. That makes it one step simpler than Zeedra. It also removes Zeedra's "buttons with no Wait-for-reply after them" warning, because that mistake cannot happen.

### 1.2 Mapping table (friendly step → existing node type)

| # | Friendly step (menu label + hint) | Kind (chosen in the inspector) | Existing `flow_nodes.type` / `config` | WhatsApp | Instagram |
|---|---|---|---|---|---|
| 1 | **Send message**: "Text, buttons, a menu, a template, a file or a form" | Text | `send_text` {body} | ✓ | ✓ |
| | | Buttons (up to 3) | `send_interactive_buttons` {body, buttons[], timeout_minutes} | ✓ | ✓ (quick replies) |
| | | Menu list (up to 10) | `send_list` {body, button, section_title, rows} | ✓ | – |
| | | Approved template | `send_template` {templateName, paramMappings} | ✓ | – |
| | | Image / video / document | `send_media` {media_type, media_url, caption, filename} | ✓ | ✓ |
| | | Form | `send_form` {form_id, body, cta, timeout_minutes} | ✓ | – |
| | | Products | **no node type exists** (chat-only today). Leave it out; do not show a disabled kind | – | – |
| 2 | **Ask a question**: "Save their answer to a contact field" | Any answer | `capture_reply` {body, attribute_id, timeout_minutes} | ✓ | ✓ |
| | | Their WhatsApp number | `ask_whatsapp_number` {body} | – | ✓ |
| 3 | **Wait**: "Pause before the next step" | – | `delay` {duration_minutes} (IG ≤ 23 h) | ✓ | ✓ |
| 4 | **Check**: "Yes / No based on tags, fields, opt-in or time" | – | `condition` {match, rules[]} | ✓ | ✓ |
| 5 | **Update contact**: "Tag, field, opt-in or a drip sequence" | Add tag / Remove tag | `action` {kind: add_tag \| remove_tag, tag_id} (`assign_tag` shown as Add tag) | ✓ | ✓ (linked WA contact) |
| | | Set field / Clear field | `action` {kind: set_field \| clear_field, attribute_id, value} | ✓ | ✓ (linked) |
| | | Opt in / Opt out | `action` {kind: set_opt_in, opt_in_event} | ✓ | – |
| | | Start drip / Stop drip | `action` {kind: subscribe_sequence \| unsubscribe_sequence, sequence_id} | ✓ | ✓ (linked) |
| 6 | **Hand to a person**: "Flag the chat or tell a teammate" | Flag "needs a person" in the inbox | `action` {kind: human_handoff, reason} | ✓ | ✓ |
| | | Tell a teammate | `notify_team` {team_member_id, message} | ✓ | ✓ |
| 7 | **End**: "Finish the flow" | – | `end` | ✓ | ✓ |
| More | **Split test**: "Send people down paths at random" | – | `randomizer` {paths[]} | ✓ | ✓ |
| More | **Go to another flow** | – | `go_to_flow` {flow_id} (same channel, target live) | ✓ | ✓ |
| More | **Call a web address**: "Send data out, save the answer" | – | `http_request` | ✓ | ✓ |
| More | **Let AI decide**: "Sort, fill fields or answer" (only for allowlisted accounts, otherwise hidden) | Sort / Fill fields / Answer | `ai_step` {mode classify \| extract \| answer} | ✓ | – |

"Check" replaces Zeedra's word "Condition", which reads like jargon to a shop owner. "Update contact" replaces "Action", because "Action" says nothing about what happens.

### 1.3 Switching kind inside a step
The kind is a segmented control or select at the top of the inspector. Changing the kind changes `flow_nodes.type`, so:
- **Recommendation:** add a route-only change: `PATCH /nodes/:id` accepts `type` when the new type is in the same friendly group. It must run in one transaction. Carry over `body` when both types have one. Keep incoming edges. Delete outgoing edges that are illegal for the new type (`FLOW_EDGE_TYPES_BY_NODE_TYPE`). If any branch would be lost, show a confirm first: "Switching to Text removes the 3 button branches. Continue?" No migration is needed.
- If that route is not built, the fallback is a client-side replace: create the new node, re-point incoming edges, delete the old node. It is not atomic, so it is not preferred.

### 1.4 Channel-aware palette (fixes the AddNodeMenu bug)
- Replace `PALETTE_ITEMS` with one `steps.js` that exports `STEPS` (the table above) and `stepsFor(channel)`. **Every** menu reads `stepsFor(channel)`: the "+" menu, the toolbar "Add step" button, and the inspector's kind list. Today `AddNodeMenu.jsx` imports `PALETTE_ITEMS` directly, so Instagram flows are offered WhatsApp-only steps and the server then refuses them. Removing that import closes the bug.
- Kinds a channel cannot use are hidden, not greyed out (Instagram: no template, list, form, opt-in or AI). The hide list copies `flowValidation.js` `NOT_ON_INSTAGRAM`, plus `set_opt_in` as the client already does. Add a unit test asserting the two lists stay in sync.
- The left drag palette is removed. Growth happens only through "+" (section 3), so there is no second, inconsistent way to add a step. The toolbar's "Add step" covers adding an unattached step (useful when rewiring).

### 1.5 The menu itself
```
┌ Add next step ───────────────────────────┐
│ 💬 Send message                           │
│    Text, buttons, a menu, a template…     │
│ ❓ Ask a question                         │
│    Save their answer to a contact field   │
│ ⏱ Wait                                    │
│ ⑂ Check                                   │
│ 🏷 Update contact                          │
│ 🙋 Hand to a person                        │
│ ■ End                                     │
│ ───────────────────────────────────────── │
│ More ▸  Split test · Go to another flow · │
│         Call a web address · Let AI decide│
└───────────────────────────────────────────┘
```
"Send message" opens a second level of kinds right away (Text · Buttons · Menu list · Template · File · Form). This saves a click in the inspector. The menu is a `role="menu"` with arrow-key navigation, and typing filters it ("tag" jumps to Update contact ▸ Add tag).

---

## 2. Card vs inspector

### 2.1 Recommendation
The canvas card is **read-only**. Clicking a card, or pressing Enter on it, opens a 380 px right-hand **inspector** that holds the form. This replaces the current behaviour, where `FlowNodeCard` holds whole forms inline (220 px min width, very tall webhook/AI/condition cards).

### 2.2 Card anatomy (260 px wide, fixed)
```
┌───────────────────────────────────────┐
│ 💬 Send message · Buttons     ⚠1  👥 42│  ← header: icon, step, kind, issue count, reached
├───────────────────────────────────────┤
│ [ WhatsApp bubble, max 4 lines ]      │  ← colleague's bubble; non-message steps show a
│ [ Fees ] [ Batch timings ] [ Visit ]  │    one-line sentence: "Wait 2 days",
├───────────────────────────────────────┤    "Add tag 'Hot lead'", "Has tag VIP and …"
│ If they tap "Fees"              ●─  + │  ← one row per output, plain label, handle on the right,
│ If they tap "Batch timings"     ●─────│    "+" when the output has no link
│ If they tap "Visit"             ●─  + │
│ If no reply in 1 day            ●─  + │
└───────────────────────────────────────┘
```
- There is no "ENTRY" badge or ★ "set entry". The entry step is simply whatever the Start card's single output links to. Linking the Start output calls the existing set-entry endpoint. "Entry" never appears in the UI.
- There is no per-card 🗑 button. Delete lives in the inspector, on the keyboard, and in the card's context menu.
- Target names never show UUID fragments (today: "Send Text - a1b2c3d4"). Anywhere a target must be named (inspector "Then go to" selects, Checks), use "Step 4 · Send message: 'Hi, what would…'". Step numbers come from a breadth-first order from Start, recomputed when the graph changes.

### 2.3 Inspector shell (shared by every step)
```
┌ Inspector ──────────────────────────── ✕ ┐
│ 💬 Send message                           │
│ Kind  [Text|Buttons|Menu|Template|File|Form]
│ ⚠ "Fees" button has no next step.  Fix ▸ │  ← this step's own issues, each with a fix action
├───────────────────────────────────────────┤
│  (step-specific fields, section 2.4)     │
├───────────────────────────────────────────┤
│ Then go to                                │  ← one row per output, non-drag wiring (WCAG 2.5.7)
│  If they tap "Fees"   [Step 5 · Send…  ▾] │
│  If no reply in 1 day [+ New step      ▾] │
├───────────────────────────────────────────┤
│ Saved ✓                [Duplicate] [Delete]│
└───────────────────────────────────────────┘
```
- Fields autosave, debounced 500 ms (the existing `useDebouncedCommit`). A small live status reads "Saving… / Saved ✓ / Couldn't save. Retry". If a save fails, the typed value stays in the field.
- **Stop reloading the whole graph after every config PATCH.** Today `handleConfigChange` calls `load()`, which re-renders every card and risks losing focus. Update local state optimistically, PATCH, and refetch only `issues` (or the graph) after structural changes: add, delete or link a node, or switch kind.
- The "Then go to" select lists: "Nothing (flow stops here)", "+ New step…" (opens the step menu), and every other step by number and name. Picking one creates or replaces the edge (one edge per output, like Zeedra `onConnect`).

### 2.4 Inspector per friendly step

**Send message · Text**: Message (textarea, 1024-char counter, `{{customer_name}}` chip; only `customer_name` is rendered by `flowEngine.js:164`, so offer just that chip). The bubble preview sits under the field (colleague). An inline note appears only when relevant: "This is free text. It only reaches the customer within 24 hours of their last message." (see Checks W1).

**Send message · Buttons**: Message, then the buttons editor:
```
Buttons (each one becomes its own branch)
 [ Fees            ] 4/20  ⋮  ✕
 [ Batch timings   ] 13/20 ⋮  ✕
 [+ Add button]  (max 3)
☐ If they type something else, go down its own branch     → creates/deletes `default` edge handle
☑ If no reply within [1] [days ▾]                          → sets config.timeout_minutes; shows `timeout` handle
```
- **Button wiring is automatic.** Each button row is the card's output handle (`button-<id>`, already implemented in `ButtonsField`). The user never types a button title twice: the List view's "type the exact button title" branch modal goes away with the List view. Button ids are generated (`b_<6 chars>`) and stay stable when the title is renamed, so branches survive renames.
- Removing a button that has a branch asks "Remove 'Fees' and its branch?" and deletes the edge with it.
- Reordering buttons (⋮ drag handle, plus Alt+↑/↓) changes the order on the card only.
- `keyword` edges: no longer offered for new branches. Typed text that matches a button title already counts as a tap on Instagram (`igButtonEvent`), and WhatsApp buttons are tapped. Existing keyword edges still render, labelled "If they type 'price'", and can be deleted. **Verify** with production data whether any keyword edges exist before deciding whether a migration hint is needed.
- `timeout`: the toggle replaces `AddBranchControl`'s dropdown. Turning it off asks for confirmation if the branch is linked.

**Send message · Menu list**: Message, menu button text ("See options", ≤20), section title, rows (title ≤24, description ≤72, ≤10). Each row is an output handle, labelled "If they pick 'X'". The same "something else" and "no reply" toggles as Buttons.

**Send message · Template**: the missing piece today.
```
Template [ order_update (English) ✓ Approved ▾ ]   ← approved first; pending/rejected listed
                                                      disabled with status, "Create template ↗"
Header file  [ Using default: brochure.pdf ] [Change]   (media-header templates; TemplateMediaField)
Fill in the template
 {{name}}       [ Contact name        ▾ ]
 {{order_id}}   [ Fixed value ▾ ] [ ________ ]
   ⚠ Every contact will get the same {{order_id}}.     ← paramMappingWarning, advisory
 {{city}}       [ Contact field ▸ City ▾ ]
```
- Placeholders come from the template body and header via `window.templateParams` (`extractPlaceholders` on the template's text). Defaults come from `guessParamSource(param, attributes)`. Warnings come from `paramMappingWarning(param, mapping)`. Saved as `config.paramMappings = { [param]: {source, field?, attributeId?, value?} }`, which is the exact shape `resolveParamValues` reads.
- To make `window.templateParams` available in the iframe, add `<script src="/templateParams.js">` to `flow-editor/index.html`. It is the same served file the CRM already uses, so there is no copy.
- **Engine gap found:** `flowEngine.js`'s `send_template` call to `resolveParamValues` does not pass `attributeValuesByAttributeId` (`templateParamMapping.js:20-27`). A "Contact field" mapping in a flow therefore sends `''` today. Either (a) make the small engine change (fetch the contact's attribute values when any mapping uses `contact_attribute`, as `broadcastRunner` does), or (b) hide "Contact field" for flow templates. **Recommendation: (a).** Without it, the variable mapper offers an option that silently sends a blank.
- The bubble (colleague) renders the template with sample values. Reuse the logic of `campaignExampleMessage`.

**Send message · File**: type (Image / Video / Document), https link (validated as you type), caption, filename (documents). Upload is out of scope here because the node stores a URL.

**Send message · Form**: form select (published forms; drafts listed as "not sendable"), message, button text, and a "no reply within" toggle → `timeout`. Output "After they submit".

**Ask a question · Any answer**: Question text, then "Save the answer to [Contact field ▾]" with "+ New field" opening the CRM attribute create. The field type appears as a hint: "Number field: answers that aren't a number are skipped, and the flow still continues." A "no reply within" toggle → `timeout`. Output "After they answer".
**Ask a question · WhatsApp number** (Instagram only): question text (prefilled), "no reply" toggle.

**Wait**: number + unit (minutes / hours / days), like Zeedra's `DurationInput`. On Instagram, the max is 23 hours, enforced in the input.

**Check**: "Go down **Yes** when [all ▾] of these are true", then rule rows (subject / test / value) using the existing `CONDITION_SUBJECTS`/`CONDITION_OPS`. Values are always pickers (tag select, field select, opt-in select, weekday chips + time range). Outputs: "Yes", "No". Max 10 rules.

**Update contact**: "Do this [Add tag ▾]", then the one picker that kind needs (tag, field + value, opt-in, sequence). For Start drip, show the sequence's status: "Drip 'Welcome' is paused. Nobody can join it." This surfaces the engine's runtime error early.

**Hand to a person**: kind Flag / Tell a teammate. Flag: reason text ("Shown in the inbox"). Tell a teammate: member select ("Anyone" if blank) and message. Below both: "The flow continues after this step. Add **End** after it if the person should take over completely."

**End**: no fields. One sentence: "The flow finishes here for this contact."

**More** steps keep their current field sets (`PathsField`, `WebhookFields`, `AiStepFields`, `go_to_flow` select) moved into the inspector unchanged. Labels become sentences ("Send people down: Path A 50% / Path B 50%", "Call this web address", "If the call fails").

---

## 3. Growing the flow

**Recommendation: Zeedra's model, ported.**
- **"+" on every unlinked output**, and only there (Zeedra `!linked`). Clicking it opens the step menu (1.5). Picking a step does four things:
  1. create the node (`POST /nodes`),
  2. create the edge for that output (`POST /edges`, via `edgeFromHandle`),
  3. run auto-layout,
  4. select the new node, open the inspector and focus its first field.
- **Smart default:** when the new step is placed after a Buttons/Menu step's button output, nothing is inherited. Zeedra's "inherit options" exists only because its wait-for-reply is a separate step, which Wasi does not need.
- **Auto-layout:** a dependency-free left-to-right tree layout ported from Zeedra `autoLayout` (`src/lib/nurture/types.ts:209-239`). Column = depth from Start. Rows follow output order. Back-edges (loops) are ignored. It runs after every add, and on the **Arrange** button (toolbar, "Arrange steps"). Layout persists positions. Today that would take one PATCH per node. **Add `PATCH /api/automation-flows/:id/layout {positions:{nodeId:{x,y}}}`**, one transaction, route only.
- **Drag still works** for moving cards (position PATCH on drag stop, as today) and for connecting a handle to a card (`onConnect`). Dropping a dragged connection on empty canvas opens the same channel-aware step menu (the existing `onConnectEnd` → `AddNodeMenu`, now fixed).
- **Delete** a step from the inspector, with Delete/Backspace on a focused card, or from the card's context menu. Edges go with it (server FK). If people are standing on the step (FK refusal), the message says: "3 people are waiting at this step right now. Pause the flow and wait for them to move on, or…". **Recommendation:** only the plain sentence for now. A "move them to the next step" action is a separate engine change and out of scope.
- **Duplicate step** (inspector, context menu, Ctrl+D): copies type and config, places the copy 40 px offset, no edges, then selects it. `http_request` headers are encrypted. Copy them through the server (`sealHeaders` already re-seals from an existing node), or blank them with a note "Re-enter the headers". **Recommendation:** blank them, because that is safer.
- **Undo (only where it is cheap):** an 8-second toast after **Delete step** ("Step deleted · Undo") rebuilds the node and its edges from a local snapshot. **Arrange** gets the same toast ("Steps arranged · Undo") from a positions snapshot. There is no general undo stack: every change is already saved to the server per action, and an inverse-operation stack is not cheap. Ctrl+Z triggers whichever toast is showing.

---

## 4. Branch labels and per-step counts

### 4.1 Labels (card rows, edge labels, "Then go to" rows, Checks)
| Edge `condition_type` | Plain label |
|---|---|
| always | (no label; row reads "Next") · capture_reply: "After they answer" · send_form: "After they submit" · ask_whatsapp_number: "After they give a number" · ai_step extract/answer: "When AI is done" |
| button_id (buttons) | If they tap "Fees" |
| button_id (list row) | If they pick "Fees" |
| keyword (legacy) | If they type "price" |
| default | If they reply anything else |
| timeout | If no reply in 1 day (from the node's `timeout_minutes`; if unset: "If no reply in time") |
| true / false | Yes / No |
| path (randomizer) | Path A · 50% |
| path / default (ai_step classify) | If AI decides "Wants a demo" / If AI can't match an outcome |
| success / failure (http) | If the call works / If the call fails |
| failure (ai_step) | If the AI step fails |
Durations are humanized: 90 → "1 hour 30 min", 1440 → "1 day". Edge colours keep the existing `CONDITION_COLORS`, but the label text carries the meaning, never colour alone (WCAG 1.4.1).

### 4.2 Per-step counts
**Recommendation:** a "Stats" toggle in the toolbar, default off on draft flows and on for live flows. Window: last 30 days. Auto-refresh 30 s while visible (Zeedra).
- Header chip `👥 42` = **reached**: distinct contacts with any `flow_events` row at that `node_id` in the window.
- Card footer when non-zero: `⏳ 5 waiting` = `contact_flow_state` with `current_node_id` = node and status `active|processing`. `⚠ 2 stopped here` = `flow_events` `stalled` at that node, plus `unmatched_input` with no default branch.
- Per-output counts: `button_clicked` (detail button id), `condition_evaluated` (true/false), `path_chosen`, `timed_out`, `http_requested` (outcome), `ai_step_ran` (outcome). Shown at the right of each output row, e.g. "If they tap 'Fees' · 18".
- Needs a new read route `GET /api/automation-flows/:id/stats?days=30` (grouped counts, tenant-scoped). **Verify** an index on `flow_events (flow_id, node_id, created_at)` exists. If it does not, the index is the one migration this would justify, so flag it before building.
- Sent/delivered/read ticks per message step (Zeedra has them) are **not possible** without a `messages.flow_node_id` link, which does not exist. Leave them out; do not estimate them.

---

## 5. Checks panel

**Recommendation:** one "Checks (n)" toolbar button opens a right-side panel, which replaces the iframe's count-only `IssuesBanner` and the CRM's `#bot-flow-editor-issues-banner`. The panel has two tiers, like Zeedra:
- **Fix before going live** (blocking: the existing server `graph.issues`; Go live stays disabled).
- **Worth a look** (advice: never blocks; Go live → "Go live anyway").

Each item: a sentence, the step it is about ("Step 4 · Send message"), and **Show step** (select it, `fitView` to the node, open the inspector). Cards with issues show `⚠n` in the header. The inspector lists that step's own issues at the top.

| Check | Tier | Status |
|---|---|---|
| Branch points at a deleted step (`dangling_edge`) | Fix | Exists |
| Button/list item has no branch (`unrouted_button`; message says whether it falls to default or is dropped) | Fix | Exists |
| Wait / Ask a question / Ask WhatsApp number / Check / AI step with no next step (`delay_dead_end`, `capture_reply_dead_end`, `ask_number_dead_end`, `condition_branch_missing`, `ai_step_dead_end`, `ai_step_outcome_unrouted`, `ai_step_failure_missing`) | Fix | Exists |
| Template missing / deleted / not approved (`template_missing`, `template_not_found`, `template_not_approved`) | Fix | Exists |
| Form missing / deleted / not sendable (`send_form_*`) | Fix | Exists |
| Tag, field, sequence, team member, flow target missing or deleted (`action_*`, `notify_team_*`, `go_to_flow_*`) | Fix | Exists |
| Invalid Check / Split test / File / Menu / Web call (`condition_invalid`, `randomizer_*`, `send_media_invalid`, `send_list_invalid`, `http_request_invalid`) | Fix | Exists |
| AI step not enabled / no consent / config (`ai_step_*`) | Fix | Exists |
| Step not available on Instagram, or IG wait over 23 h (`step_not_on_channel`, `instagram_delay_too_long`) | Fix | Exists (the palette fix in 1.4 makes it rare) |
| **Template variables not filled in** (a `{{param}}` in the template with no `paramMappings` entry, or a fixed value left empty) | Fix | **New.** Server: in `flowValidation.js`, compare `extractPlaceholders(template body + header)` with `config.paramMappings`. Today an unmapped param sends blank and Meta likely rejects it |
| **Contact-field variable in a flow template** (until the engine gap in 2.4 is fixed) | Fix | **New**, temporary |
| **Nothing starts this flow** (no enabled rule / IG rule / go_to_flow points at it) | Advice | **New** (the backend map confirms validation never checks this). Becomes "Fix" only if the trigger colleague moves triggers into the flow |
| **Free text may arrive after the 24-hour window**: walk every path from Start, adding worst-case wait (delay minutes + any timeout) since the contact last wrote; a Text/Buttons/Menu/File/Ask step reached with more than 24 h possible, and no template step in between. Wording: "Step 6 may send more than 24 hours after the customer last wrote. WhatsApp will refuse it. Use an approved template here." | Advice | **New** (Zeedra `flowWarnings` traces this). Client-side is enough; it is advice |
| **The first message is free text but the flow starts from an ad or QR code** (customer-initiated, so it is fine) vs **started from Go to flow / Sequence** | – | Not needed: every Wasi trigger is customer-initiated, so the first step is always inside the window. Say so in the W1 logic so it does not false-flag the first step |
| **Template variable mapping looks wrong** (`paramMappingWarning`) | Advice | **New** (reuses existing function) |
| **Unreachable step** (no path from Start) | Advice | **New** |
| **Loop with no wait** (cycle containing no Wait/Ask/Buttons/Menu/Form). The engine stops at 50 steps per pass | Fix | **New** (Zeedra blocks this) |
| **Same keyword as another live flow's rule**, or an overlapping match mode | Advice | **New** (rules list is already fetched) |
| **This flow's keyword restarts while people are in another flow.** Keyword rules starting a flow return `already_active` silently. Wording: "People already in another flow won't start this one when they type 'price'." | Advice | **New** (documents the trap in the backend map §6.13) |
| Start drip step points at a paused or draft sequence | Advice | **New** (today it fails only at runtime) |
| Button title over 20 characters / duplicate titles | Fix | Prevented in the input (maxLength, uniqueness); not a check |

---

## 6. Top bar

**Recommendation:** the iframe owns the whole editor chrome. The CRM modal `#modal-bot-flow-editor` becomes an empty full-screen overlay holding only the iframe. Its title, status badge, List/Visual tabs, Activate, Delete, Change with AI, entry label and issues banner are removed (the List view is gone).
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Flows │ [Fees enquiry bot ✎]  ● Live  │ Saved ✓ │ ⚠ Checks (2) │ 📊 Stats │ ⋯ │ [ Pause ] │
└──────────────────────────────────────────────────────────────────────────────┘
  toolbar on canvas (bottom-left): [+ Add step] [Arrange] [Fit] [−][+]
```
- **Name**: inline-editable, Enter or blur saves (PATCH flow name). One field.
- **Status pill**: "Draft" (grey) / "● Live" (green). "Archived" shows only on archived flows, with an "Archived. Restore to edit" banner and a read-only canvas.
- **Go live / Pause**: one primary button. Go live opens Checks if there is anything in "Fix" (button disabled with the reason as a tooltip and in Checks), or in "Worth a look" (then "Go live anyway"). **Pause** sets status `draft`. **Verify** what the engine does to runs of a non-active flow mid-delay (`flowEngine.js:662` says the caller checks status; `flowRunner` cancels in some paths). The Pause confirm must state the truth: either "People already in it stop where they are" or "…carry on to the end". Do not ship the wording before checking.
- **⋯ menu**: Duplicate flow (new draft "<name> (copy)", opens it; needs `POST /:id/duplicate`, route only, copies nodes and edges with an id remap and no rules) · Change with AI (allowlisted only; existing `openAiFlowModal(changeFlowId)`, so post `{type:'wasi-flow-ai-change', flowId}` to the parent) · Delete flow (existing confirm and endpoint).
- **← Flows** posts `{type:'wasi-flow-close'}`. The parent closes the overlay and refreshes the list.
- **Parent sync** (fixes the stale header found in the UI map): the iframe posts `wasi-flow-status-changed`, `wasi-flow-renamed`, `wasi-flow-deleted` (exists), `wasi-flow-close` and `wasi-flow-open {flowId}` (after duplicate). `app.js` listens with an origin check, as today.
- **Live-edit banner** under the bar on live flows: "This flow is live. Changes apply to people already in it."
- The trigger bar (`.wf-trigger-bar`) is replaced by the Start card. The trigger colleague owns its contents.

---

## 7. Keyboard, accessibility (WCAG 2.2 AA), phone, states

### 7.1 Keyboard
| Key | Action |
|---|---|
| Tab / Shift+Tab | Move between top bar, toolbar, cards (React Flow `nodesFocusable`), in step order (sorted by step number, not DOM order) |
| Enter / Space on a card | Open the inspector, focus its heading |
| Esc | Close menu → close inspector (focus returns to the card) → close Checks |
| Delete / Backspace on a focused card | Delete, with the Undo toast |
| Ctrl+D | Duplicate step |
| Ctrl+Z | Undo the last delete or arrange (while its toast shows) |
| Arrow keys on a focused card | Move the card 10 px (React Flow built-in); Shift = 50 px |
| A (on a focused card) | Open "Add next step" for its first unlinked output |
| Ctrl+S | No-op with "Saved automatically" toast (habit-friendly; Zeedra users press it) |

### 7.2 Accessibility
- **2.5.7 Dragging movements:** every drag has a click alternative: the "+" grows the flow, the inspector's "Then go to" connects, Arrange positions, and the arrow keys move cards.
- **2.5.8 Target size:** "+" buttons and handles get at least 24×24 px hit areas (the visual dot can stay 10 px inside a 24 px transparent hit box).
- **Card names:** `aria-label="Step 3 of 9, Send message, Buttons. 'Hi, what would you like…'. 3 branches, 1 unlinked. 1 problem."`. Output rows are buttons named "Add next step after 'If they tap Fees'".
- **Inspector:** `role="complementary"` with a heading. On phones it is a modal dialog (focus trap). Field labels are real `<label>`s. Errors use `aria-describedby`. Save status uses an `aria-live="polite"` region.
- **Outline view (screen-reader alternative to the canvas):** a toolbar toggle "Outline" shows the same graph as a nested list (`role="tree"`): Start → Step 1 → "If they tap 'Fees'" → Step 2… Each item opens the inspector. This is also the fastest way to review a big flow on a phone. It is not a second editor: it has no editing of its own, it only opens the same inspector. That is the difference from the old List view.
- Colour: issue and status use icon + text. Theme tokens come from `/breakpoints.css` (light/dark contrast is already enforced). Check new `--wf-*` tokens with the axe test (`accessibility.test.js` covers the CRM; extend it to `/flow-editor/`).
- Reduced motion: `fitView` and the layout animate only if `prefers-reduced-motion: no-preference`.

### 7.3 Phone (375 px)
```
┌ 375 ─────────────────────┐        ┌ Inspector (full-screen sheet) ┐
│ ←  Fees enquiry…  ●Live ⋯ │        │ ←  Send message · Buttons      │
│ [⚠ 2] [📊]     [ Pause ] │        │ Kind [Text|Buttons|Menu|…  ▸]  │
├──────────────────────────┤        │ Message                        │
│                          │  tap → │ [______________________]       │
│   canvas, pinch / pan    │  card  │ Buttons …                      │
│   minimap hidden         │        │ Then go to …                   │
│                          │        │ ────────────────────────────── │
├──────────────────────────┤        │ Saved ✓      [Duplicate][Delete]│
│ [+ Add step][Arrange][≡] │        └────────────────────────────────┘
└──────────────────────────┘          ≡ = Outline (best phone view)
```
- ≤640 px: the inspector, Checks and the step menu become full-screen sheets with a Back button. The top bar collapses to back, name (truncated), pill, ⋯ and the primary button. Stats and Checks move to a second row. The minimap and the zoom ± controls are hidden (pinch zoom instead).
- The bottom toolbar stays in the thumb zone. The Outline view is offered as the default view on phones for flows with more than 6 steps.
- Fix the existing collision: the CRM's fixed hamburger (`.mobile-sidebar-toggle`) must not overlay the iframe's back button. The overlay is above the sidebar, so **verify** `z-index` on a real 375 px run.

### 7.4 States
| State | What shows |
|---|---|
| Loading | Skeleton: top bar with a grey name bar, 3 grey cards in a row. `aria-busy` |
| Load error | "Couldn't open this flow." + the server's sentence + [Try again] + [Back to flows]. No raw JSON |
| Flow not found / deleted | "This flow was deleted." + [Back to flows] |
| Empty flow (new) | Start card + one big "+" with "Add your first step: usually a **Send message**." Recipes are the colleague's |
| Mutation error | The inline field error ("Couldn't save. Retry") for config. For structural errors, a toast with the server's sentence; the canvas reverts to server state |
| Contact on a step being deleted | The sentence in section 3 |
| No templates approved (Template kind) | "No approved templates yet. Create one ↗ (opens Templates in a new tab). It must be approved by WhatsApp before it can send." |
| Read-only (Agent role, or Archived) | Cards are clickable. The inspector is read-only with a reason. "+" and Delete are hidden |

---

## 8. What goes away
- The List view (`#bot-flow-editor-nodes`, Add Node/Add Branch modals, `renderFlowEditor`, `nodeConfigSummary`), the List/Visual tabs, and the CRM modal's duplicate header chrome.
- The left drag palette, inline card forms, the ★ set-entry, the per-card 🗑, `AddBranchControl`, the "type the exact button title" branch creation, keyword-branch creation, and UUID target labels.
- `constants.js` label maps duplicated by hand in `app.js`: once the List view is gone, `app.js` no longer needs `FLOW_NODE_TYPE_LABELS`/`FLOW_EDGE_TYPES_BY_NODE_TYPE`, so the drift risk disappears.

## 9. Server changes this design needs (no migrations)
1. `PATCH /nodes/:id` accepts `type` within a friendly group (kind switch, 1.3).
2. `PATCH /:id/layout` batch positions (3).
3. `POST /:id/duplicate` (6).
4. `GET /:id/stats?days=30` (4.2). This is a possible index, which would be the only migration. Verify first.
5. `flowValidation.js`: unmapped template variables, loop without wait (Fix tier). The advice-tier checks can live client-side.
6. `flowEngine.js` send_template: pass contact attribute values to `resolveParamValues` (2.4 engine gap).

## 10. Tests that will move
Playwright UI tests that drive the List view or the old card forms must be rewritten against the inspector: `mc1FlowTagsFieldsUI`, `mc2FlowConditionUI`, `mc3FlowStepsUI`, `mc3bFlowWebhookUI`, `mc6InstagramFlowsUI`, `mc7aFlowAiStepUI`, `flowSendFormUI`, `aiFlowChangeUI`. Keep `#modal-bot-flow-editor` and `#bot-flow-editor-iframe` ids so the open/close tests and `flowEditorSharedTokens` stay valid. New tests per acceptance item: channel palette parity (1.4), "+" add-link-layout-select (3), button rename keeps its branch (2.4), template variable mapping saved and shown (2.4), each new check (5), keyboard path with no drag at all (7.2), 375 px sheet (7.3).

## 11. Open questions for the owner / verification
- What does Pause do to people mid-flow? (6) Verify the engine before wording it.
- Are there live `keyword` edges in production? (2.4) Read-only count.
- Does an index on `flow_events(flow_id, node_id)` exist? (4.2)
- "Hand to a person" continues the flow. Should Flag automatically end it (Zeedra stops the run on hand-over)? Recommendation: no automatic end. Show the sentence in 2.4 and let the user add End. This keeps the current engine semantics.
