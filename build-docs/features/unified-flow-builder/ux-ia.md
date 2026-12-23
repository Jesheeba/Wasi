# Wasi Automations: information architecture and end-to-end journey (UX lens)

Read-only design, 2026-12-23. Inputs: `zeedra-map.md`, `wasi-backend-map.md`, `wasi-ui-map.md` (same folder), plus `app.js:769-797` (role gating). Out of scope here: canvas internals and message preview (colleagues).

Guiding rule (from Zeedra): **subtraction + guidance, not new capability.** Storage stays as it is on day one (`automation_rules`, `automation_flows`, `sequences`, `ig_rules`); the UI presents them as one thing.

---

## 0. Decisions at a glance

| # | Question | Decision | Rejected (one line each) |
|---|---|---|---|
| 1 | Pages | **Automation nav → one page "Automations" with 2 tabs: Automations, Follow-ups.** Builder is a full-screen layer. | 3 tabs (Rules/Flows/Sequences): that split IS the confusion. 1 tab with drips mixed in: drips are not conversations, rows would read differently. |
| 2 | What a "row" is | **One automation = one flow + every rule/IG rule that starts it**, or a text-only rule shown as a 1-step automation. | Rows per rule: a flow with 3 keywords would show 3 times. |
| 3 | Triggers | **"Start this flow when…" card pinned at the top of the canvas**, one or more triggers, each stored as an `automation_rules` / `ig_rules` row with `flow_id`. | Trigger set in a separate drawer: today's problem. Trigger stored on the flow row: breaks Hub API rule ids, rule order, once-per-chat claims. |
| 4 | Plain "keyword → text reply" | **No separate concept.** It is an automation with a trigger and one "Send message" step. Stored as a text rule until the user adds a 2nd step, then converted server-side, rule id kept. | Keep a Rules tab: two places again. Bulk-convert all text rules on ship: changes keyword-override behaviour and Hub API `responds_with`/`reply_text` for live clients. |
| 5 | Sequences | **Keep the engine. Rename "Follow-ups". Own tab + a builder step "Start follow-ups" with an inline "New follow-ups" drawer.** | "Drip mode" on a flow: loses parallel runs, IST send windows, late-skip, pause/resume, at-most-once (backend map §4). Hide sequences entirely: Contacts bulk bar and the "keyword → drip" recipe need them. |
| 6 | Status words | **Draft · Live · Paused · Archived** for both tabs. | Enabled/Disabled/active/draft mix: 4 vocabularies today. |
| 7 | Editors | **One builder (the React Flow one). List view deleted.** Phones and keyboard/screen-reader users get an **Outline** rendering of the same graph using the same side panel (not a second editor). | Keep List view: it cannot edit a step. No outline at all: fails WCAG 2.5.7 (dragging) and 375px. |
| 8 | Header | **One top bar, owned by the builder.** CRM modal header, its badge, Activate, Delete, issues banner and "Entry node" sub-bar removed. | Two headers synced by postMessage: they already disagree today. |
| 9 | Go live | **A "Checks" panel** (blocking vs advice) gates Go live, Zeedra-style. | Disabled Activate button with "3 issues found": no guidance. |
| 10 | Migration | **Presentation-only on ship day; no data migration, no user action.** | One-off migration script: risks live runs, once-per-chat claims and Hub API ids. |

---

## 1. The Automation area after the change

### 1.1 Page map

```
Nav: Automation (Admin, Manager, Owner only; hidden for Agent, as today)
└── /#automation
    ├── Tab: Automations   (default)   ← flows + their starts + text-reply rules + IG reply rules
    │     └── Builder (full-screen layer, /#automation/<flowId> or /#automation/rule/<ruleId>)
    └── Tab: Follow-ups                ← sequences (timed template series)
          └── Follow-up drawer (existing #modal-sequence, relabelled)
```

Gone as places: Rules tab, Flows tab, Sequences tab, Create Rule drawer (as an entry point), Create Flow modal, Instagram > Rules tab (replaced by a link "Instagram automations now live in Automations →"). WooCommerce order rules stay on the Ecommerce page (they are order events, not conversations); the Automations footer says "Order messages are set up in Ecommerce →".

### 1.2 Automations tab

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Automations                                              [ + New automation ]│
│ Reply to customers automatically: keywords, new chats, ads, QR codes.        │
│                                                                              │
│ [Automations] [Follow-ups]                                                   │
│                                                                              │
│ ┌ Live 6 ──────┐ ┌ Sent by automations, 7 days ┐ ┌ People inside now ┐      │
│ │      6       │ │          1,284               │ │        37         │      │
│ └──────────────┘ └──────────────────────────────┘ └───────────────────┘      │
│                                                                              │
│ 🔍 Search automations   [All][Live][Draft][Paused][Archived]  Channel: [All▾]│
│                         [ ] Only ones with problems                          │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ ● Live   Price list                                     WhatsApp  [◉ on] │ │
│ │ When someone sends "price", "rate" → Buttons "See prices / Talk to us"   │ │
│ │ → Template price_list_v2  (+2 steps)                                     │ │
│ │ Ran 412 times · 5 inside now · last run 12 min ago                       │ │
│ ├──────────────────────────────────────────────────────────────────────────┤ │
│ │ ● Live   Opening hours                                  WhatsApp  [◉ on] │ │
│ │ When someone sends "timing" → Reply "We are open 9 am to 7 pm…"          │ │
│ │ Ran 88 times · last run yesterday                                        │ │
│ ├──────────────────────────────────────────────────────────────────────────┤ │
│ │ ⚠ Live   Ad lead qualifier                              WhatsApp  [◉ on] │ │
│ │ When someone messages from any ad → Ask "Which course?" → …  (+4 steps)  │ │
│ │ Last problem 2 h ago: 3 people stopped at "Send template" – template     │ │
│ │ not approved.  [Open]                                                    │ │
│ ├──────────────────────────────────────────────────────────────────────────┤ │
│ │ ○ Draft  Welcome menu (AI copy)                         WhatsApp  [ off ]│ │
│ │ Nothing starts this yet → Buttons "Courses / Fees / Talk to us" …        │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│ Order messages are set up in Ecommerce →                                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

Row content (fixed order):
1. **Status** pill with icon + word (never colour alone): `● Live`, `○ Draft`, `❚❚ Paused`, `▣ Archived`; a `⚠` prefix when there is a problem.
2. **Name** (flow name; for a text rule, the rule title).
3. **Sentence summary**, max 2 lines: `When <trigger list> → <first 2 steps in plain words> (+N steps)`. Trigger list: up to 3 keywords in quotes, then "+2 more"; source triggers in words ("a new chat starts", "someone messages from an ad", "someone scans QR 'Front desk'", "a message means 'fees enquiry' (AI)", "any other message"). "Nothing starts this yet" when no trigger.
4. **Channel** (WhatsApp / Instagram), only when Instagram is enabled for the account.
5. **On/off switch** = Live ⇄ Paused (see 6.1). Disabled for Draft and Archived (tooltip "Open to go live").
6. **Activity line**: "Ran N times · M inside now · last run X ago" (from `flow_events` `entered` count, active `contact_flow_state`, latest event; for text rules from outbound messages sent by that rule if attributable, else "Ran —").
7. **Last problem** line, only if a `stalled` event or rule failure in the last 7 days: plain-language reason (reuse `flowValidation` / `metaMessageErrorMessages` wording) + count of people.

Row click anywhere opens the builder. No per-row Delete or Activate buttons (cut: duplicates; both live in the builder's ⋯ menu). Keyboard: rows are links; the switch is a separate tab stop with label "Price list: Live. Turn off".

Filters: search (name, keyword, template name), status chips (Archived hidden from "All"), channel select (only if Instagram on), "Only ones with problems". Sort: problems first, then last updated. No pagination below 100 rows (codebase convention: client-side filter).

Backend need (flag for devs): a list endpoint that returns flows with their rules, IG rules, run counts and last problem in one call; today the UI joins `rules` client-side (`renderFlowsList`).

### 1.3 Empty state

```
┌────────────────────────────────────────────────────────────────┐
│  No automations yet                                            │
│  Pick a starting point. It opens as a draft: nothing is sent   │
│  until you press Go live.                                      │
│                                                                │
│  [Price list on a keyword] [Welcome menu for new chats]        │
│  [Qualify ad leads]        [Book an appointment]               │
│  [QR code check-in]        [Follow up after an enquiry]        │
│  [ Blank automation ]      [ Describe it (AI) ]  ← allowlisted │
└────────────────────────────────────────────────────────────────┘
```

### 1.4 Follow-ups tab

```
┌──────────────────────────────────────────────────────────────────┐
│ [Automations] [Follow-ups]                    [ + New follow-ups ]│
│ Timed WhatsApp templates sent over days. A person can be in       │
│ several follow-ups at once, and in an automation at the same time.│
│ ┌──────────────────────────────────────────────────────────────┐ │
│ │ ● Live  Admission follow-up · 3 messages over 7 days          │ │
│ │ Day 0 course_info → Day 2 fee_reminder → Day 7 last_call      │ │
│ │ Sends 9 am–7 pm · 42 people in it · 3 paused (template)       │ │
│ │ Started by: "Follow up after an enquiry", Contacts            │ │
│ └──────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────┘
```
"Started by" lists automations whose "Start follow-ups" step points here, plus "Contacts" if any `source = 'manual'` enrolment exists. Editor = the existing `#modal-sequence` drawer, relabelled (6.2), with the same send-window, late-skip and pause/resume behaviour. Empty state: "Follow-ups send approved templates on a timetable, for example day 1, day 3, day 7. Add people from an automation step or from Contacts."

---

## 2. Creation journey

### 2.1 "+ New automation" sheet

```
┌ New automation ───────────────────────────────────────── ✕ ┐
│ Start from a recipe                                         │
│ ┌──────────────────────┐ ┌──────────────────────┐           │
│ │ 💬 Price list on a    │ │ 👋 Welcome menu for  │           │
│ │ keyword               │ │ new chats            │           │
│ │ "price" → buttons →   │ │ First message → menu │           │
│ │ your price template   │ │ Courses/Fees/Talk    │           │
│ └──────────────────────┘ └──────────────────────┘           │
│ ┌──────────────────────┐ ┌──────────────────────┐           │
│ │ 📣 Qualify ad leads   │ │ 📅 Book an           │           │
│ │ Ad click → 2 questions│ │ appointment          │           │
│ │ → tag → tell my team  │ │ "appointment" → form │           │
│ └──────────────────────┘ └──────────────────────┘           │
│ ┌──────────────────────┐ ┌──────────────────────┐           │
│ │ 🔳 QR code check-in   │ │ 🔁 Follow up after an│           │
│ │ Scan → welcome → tag  │ │ enquiry: tag → 3     │           │
│ │ "walk-in"             │ │ templates over 7 days│           │
│ └──────────────────────┘ └──────────────────────┘           │
│ Or  [ Start blank ]   [ ✨ Describe it (AI) ]                │
│ Channel: (•) WhatsApp ( ) Instagram   ← only if IG enabled  │
└─────────────────────────────────────────────────────────────┘
```

Click a tile → server creates a **Draft** flow (+ trigger rows created **Disabled**, see 3.4) → builder opens with the graph laid out and the first unfinished step selected. Name is prefilled from the recipe, editable in the top bar.

### 2.2 Recipes (fit Wasi's real clients: coaching institutes, retailers, clinics)

| Recipe | Trigger | Steps (existing node types only) | Blanks the user must fill (highlighted in Checks) |
|---|---|---|---|
| **Price list on a keyword** (retail) | keyword "price", "rate", "cost" (whole word) | Buttons "Here's how we can help" [See price list][Talk to us] → tap 1: Template (pick) → tap 2: Hand to my team | Template |
| **Welcome menu for new chats** (coaching) | new chat | Buttons [Courses][Fees][Talk to us] → Courses: Message → Fees: Message → Talk to us: Hand to my team; No reply in 1 day: End | 2 message texts |
| **Qualify ad leads** (all) | ad click, any ad | Ask a question "Which course/product?" → save to field → Ask "Best time to call?" → Tag "ad lead" → Notify a team member | field, team member |
| **Book an appointment** (clinic) | keyword "appointment", "booking" + QR (optional) | Send form (booking form) → on submit: Message "Thanks, we'll confirm" + Notify team; no submit in 1 day: Hand to my team | form |
| **QR code check-in** (institute front desk, shop counter) | QR code | Message "Welcome! You're checked in" → Tag "walk-in" → Start follow-ups (optional) | QR code, tag |
| **Follow up after an enquiry** | keyword "details" / new chat | Message → Tag "enquiry" → Start follow-ups "Enquiry follow-up" (recipe also creates a Draft follow-up series with 3 template slots, Day 0/2/7, 9 am-7 pm) | 3 templates |

Recipes are server-side JSON graphs, same approach as Zeedra `NT:395-474` and the proposed mc-8 gallery; the AI builder stays as a separate tile, allowlisted.

### 2.3 Click count: "keyword price → buttons → tap sends template"

**With the recipe (target met):**

| # | Click | Screen |
|---|---|---|
| 1 | Automation (nav) | list |
| 2 | + New automation | sheet |
| 3 | "Price list on a keyword" | builder opens, Template step selected, side panel open |
| 4 | Template dropdown | panel |
| 5 | pick `price_list` (variables auto-filled with `guessParamSource`; preview shows the real message) | panel |
| 6 | Go live | Checks panel opens (0 blocking) |
| 7 | Go live (confirm) | Live; toast "Price list is live. Messages with "price", "rate" or "cost" now get this." |

**7 clicks, 0 typed fields** (keywords editable but prefilled).

**From blank:** 1 nav · 2 New · 3 Start blank · 4 Trigger card "Add a start" · 5 "A keyword" · type `price` · 6 Done · 7 `+` under the trigger · 8 "Send buttons" · type text + 2 titles · 9 `+` on button 1's output · 10 "Send template" · 11-12 pick template · 13 Go live · 14 confirm. **14 clicks, 3 typed fields, 1 screen** (today: ≈22 clicks + 5-7 fields, 4 modals, 2 pages). The button output already exists on the card, so there is no "type the exact button title".

---

## 3. Triggers inside the builder

### 3.1 The trigger card

Pinned top-left of the canvas as the Start node; its single output feeds the first step (`entry_node_id`). It replaces the "Entry node" concept and the `.wf-trigger-bar`.

```
┌ ▶ Start this automation when… ───────────────────────────┐
│ ● Someone sends a keyword                       [on] ⋯   │
│     "price"  "rate"  "cost"   + add word                 │
│     Match: (•) the word appears  ( ) exact message       │
│            ( ) anywhere, even inside other words         │
│ ● Someone scans QR code "Front desk"            [on] ⋯   │
│ + Add another start                                      │
│──────────────────────────────────────────────────────────│
│ Also started by: "Welcome menu" (Go to automation step)  │
└──────────────────────────────────────────────┬───────────┘
                                               ○ ──+  (output)
```
Clicking the card opens the side panel with the same fields at full width. Each start row has its own on/off and a ⋯ (Remove). "Also started by" is read-only, from `go_to_flow` nodes in other flows.

### 3.2 Trigger menu and storage mapping

| UI label (what the user picks) | Stored as | Notes shown in panel |
|---|---|---|
| Someone sends a keyword | 1 `automation_rules` row per word, `trigger_type='keyword'`, shared `match_mode` | Match labels: "the word appears" = `whole_word` (default), "exact message" = `exact`, "anywhere, even inside other words" = `contains` |
| Someone messages you for the first time | `trigger_type='new_chat'` | "Once per chat." |
| Someone messages from an ad | `trigger_type='ad'`, `ad_id` or null = any ad | Ad picker from `/api/automation-rules/ads`; "Once per chat." |
| Someone scans a QR code | `trigger_type='qr_code'`, `qr_code_id` | Picker + "Make a new QR code" link |
| A message means something (AI) | `trigger_type='intent'`, `trigger`=meaning, `intent_examples` | Only shown when the AI gate allows; 3-5 examples |
| Any other message | `trigger='*'` | "Only when nothing else answered. Once a day per chat." |
| Instagram: comment on a post | `ig_rules` `applies_to='comment'`, `action='start_flow'`, keywords, media_id | Instagram channel only |
| Instagram: direct message with a keyword | `ig_rules` `applies_to='dm'` | |
| Instagram: reply to my story | `applies_to='story'` | |
| Instagram: someone mentions me in a story | `applies_to='story_mention'` | |
| Instagram: any other message | `ig_rules` keywords `['*']` | |

The menu shows only the channel's triggers. Rule `title` (hidden, still required, still exposed by the Hub API) is generated: `<automation name> – <trigger summary>`; renaming the automation does not rename old rule titles (Hub API consumers may key on them; ids are the real key, but keep it predictable).

Constraints surfaced in the card, never as a late 409:
- **One automation per source trigger** (unique index): if "new chat" is already used by another automation, the row reads `Already starts "Welcome menu".  [Move it here]` (PATCH that rule's `flow_id`).
- **Duplicate keyword** in another Live automation: warning on the chip ("'price' also starts 'Old prices'; the first one wins").
- **Keyword won't interrupt**: help line under keyword starts: "If the customer is already inside another automation, this one won't start until that one ends." (true today: `already_active`, backend map §6.13). Quick-reply automations (text only) do interrupt; the panel says so for them.

### 3.3 Recommendation on the old standalone Rules table

**A plain "keyword → one text reply" stays a thing in storage but not as a concept.** In the UI it is an automation whose canvas is the trigger card + one "Send message" step. Reasons:
- Users think "when X, send Y" for both; one place to look.
- Storage as a text rule keeps today's behaviour that matters: it answers even when the customer is mid-flow (global override, e.g. "agent"), it is a single cheap send, and the Hub API `responds_with: 'text'`/`reply_text` stays true for Sirah Digital's NUSI integration.
- Conversion is invisible: when the user adds a second step, or adds buttons/template/media to that one step, Save creates a flow with that step, sets the rule's `flow_id`, nulls `action`, same rule id, one transaction. The builder shows a one-time note: "This now runs as a multi-step automation. It will no longer interrupt a customer who is inside another automation." (the semantic change is told, not hidden). Builder URL for unconverted ones: `/#automation/rule/<ruleId>`.
- Several text rules with the same reply are NOT merged automatically (would change ids); they show as separate rows.

### 3.4 Triggers and status

A trigger row's own switch is per start. The automation status (6.1) is derived: Draft flows never fire, so recipe/blank triggers are created `Disabled` and Go live enables them. This removes today's trap "Enabled rule + draft/archived flow = does nothing".

---

## 4. Follow-ups (sequences)

- **Engine and tables unchanged** (parallel enrolment, IST send window, 24h-late skip, pause on template/consent, at-most-once `sequence_sends`, template-only).
- **Where they appear**
  1. Tab "Follow-ups" (list + existing drawer).
  2. Builder step **"Start follow-ups"** (`action` `subscribe_sequence`) with a picker listing Live/Draft series, plus "+ New follow-ups" which opens the follow-up drawer over the builder and returns with it selected. Companion step **"Stop follow-ups"** (`unsubscribe_sequence`) under Advanced.
  3. Contacts selection bar "Add to follow-ups" (existing enrol).
- **Trigger → drip in one place**: the recipe "Follow up after an enquiry" (trigger → tag → Start follow-ups). This replaces the three-screen rule → flow → sequence chain with one canvas plus one drawer.
- Checks panel advice when a Live automation starts a Draft or Paused series: "‘Enquiry follow-up’ is a draft, so nobody will get it. [Open]" (blocking? No: advice, the series can be finished later; but shown first).
- Rejected: modelling follow-ups as Wait + Template chains in the flow (one active run per contact would block every keyword flow for days, backend map §4).

---

## 5. CUT LIST

### 5.1 Screens and places
| Item (today) | Action | Replacement |
|---|---|---|
| Rules tab + rules table | Remove | Rows in Automations; triggers in the builder |
| Flows tab | Remove | Automations tab |
| Sequences tab | Rename | "Follow-ups" tab |
| `#modal-create-rule` as an entry point | Remove from Automation page | Trigger card panel. (Keep the DOM id until tests move; hidden.) |
| `#modal-create-bot-flow` (name + channel modal) | Remove | "+ New automation" sheet; name edited inline in the builder |
| **List view** (`.flow-view-btn[data-flow-view=list]`, `#bot-flow-editor-nodes`, Add Node modal, Add Branch modal, reorder arrows, "Set as Entry") | Remove | Builder canvas; Outline rendering for phone/keyboard (same panel, same actions) |
| "List" / "Visual Editor" tabs | Remove | Single builder |
| Instagram > Rules tab (`#ig-tab-rules`) | Remove, leave a link | Automations, channel Instagram |
| CRM modal header in Visual mode: `#bot-flow-editor-title`, `#bot-flow-editor-status-badge`, `#bot-flow-editor-toggle-status-btn`, `#bot-flow-editor-delete-btn`, `#bot-flow-editor-issues-banner`, `.flow-editor-subbar` "Entry node: …" | Remove | Builder's own top bar (one badge, one Go live/Pause, Delete in ⋯) |
| `.wf-trigger-bar` "Trigger keyword" + "Set Trigger" | Remove | Trigger card |
| Issues count banner "3 issues found" | Replace | "Checks (3)" button + panel |
| Per-row Delete trash icon on flow cards | Remove | Builder ⋯ > Delete |
| Header primary button that changes per tab (New Rule / New Flow / New Sequence) | Replace | Fixed "+ New automation" / "+ New follow-ups" per tab |
| "Change with AI" in header | Move | ⋯ > "Change with AI" (allowlisted); result still a new draft, labelled "(AI copy)" |

### 5.2 Builder top bar (final)
```
[← Automations]  Price list ✎   ● Live   Saved ✓   [Test] [Checks (1)] [Pause] [⋯]
                                                         ⋯ = Settings, Duplicate,
                                                             Change with AI, Archive, Delete
```
Go live replaces Pause when Draft/Paused. "Saved ✓" because every edit already persists (no Save button; aria-live polite).

### 5.3 Labels and jargon (rename)
| Today | New label |
|---|---|
| Rule / Rules | (gone) "start" / "Start this automation when…" |
| Flow / Bot Flow | Automation |
| Sequence | Follow-ups (a "follow-up series" in sentences) |
| Node / step card | Step |
| Entry node, Set as Entry ★, ENTRY badge | (gone; the trigger card connects to the first step) |
| Add Branch | (gone; outputs exist on the card) |
| Default (fallback) branch | "Any other reply" |
| Timeout branch | "No reply within …" |
| Button tapped "x" | "Tapped "x"" (output label on the card) |
| Send Text | Send message |
| Send Buttons / Send List | Send buttons / Send a menu list |
| Send Template | Send template (approved message) |
| Send Media | Send photo, video or file |
| Capture Reply | Ask a question and save the answer |
| Delay | Wait |
| Condition (true/false) | Check (Yes / No) |
| Randomizer | Split test (A / B) — Advanced |
| Go to Flow | Go to another automation — Advanced |
| Notify Team | Tell a team member |
| Action > human_handoff | Hand to my team (marks the chat "needs a person") |
| Action > add_tag / remove_tag / set_field / clear_field / set_opt_in | Add tag · Remove tag · Save to contact field · Clear contact field · Mark opted in/out — grouped as "Update contact" |
| Action > subscribe/unsubscribe_sequence | Start follow-ups / Stop follow-ups |
| Webhook / HTTP request | Send to another system (webhook) — Advanced |
| AI step | Let AI decide / Let AI answer — shown only when the AI gate allows |
| Send Form | Send a form |
| Ask for WhatsApp number | Ask for their WhatsApp number (Instagram only) |
| End | End (only in Advanced; an output with nothing attached already ends) |
| Activate / Archive (as main button) | Go live / Pause; Archive in ⋯ |
| Enabled / Disabled; active / draft / archived | Live / Paused / Draft / Archived |
| Target label "Send Text - a1b2c3d4" | Step's own summary, e.g. "Send message: “We are open 9-7…”" |
| Match mode whole_word / exact / contains | the word appears / exact message / anywhere, even inside other words |
| `*` | Any other message |
| Header subtitle "Build powerful automations with keyword rules and multi-step flows" | "Reply to customers automatically: keywords, new chats, ads, QR codes." |

### 5.4 Palette (shape for the canvas colleagues; IA only)
Default visible groups, 10 items: **Send** (message, buttons, menu list, template, photo/video/file, form) · **Ask** (ask and save) · **Wait** · **Check (Yes/No)** · **Do** (update contact, hand to my team, tell a team member, start follow-ups). **"More steps"** reveals: split test, go to another automation, webhook, stop follow-ups, AI steps, end. Instagram palette filters by channel everywhere, including the "+" menu (fixes `AddNodeMenu` using `PALETTE_ITEMS`).

---

## 6. States, language, roles, mobile, accessibility

### 6.1 One status vocabulary (derived, no new column)

| UI status | Automation (flow) | Its starts (rules / IG rules) | Meaning shown to user |
|---|---|---|---|
| **Draft** | `draft` | any (created Disabled) | "Nothing is sent until you press Go live." |
| **Live** | `active` | ≥1 Enabled | New people enter. |
| **Paused** | `active` | 0 Enabled | "No new people enter. People already inside finish." (Zeedra semantics; `active` keeps flowRunner advancing them) |
| **Archived** | `archived` | all Disabled | Hidden from "All". Restore = back to Draft. |
| Text quick reply | — | rule Enabled / Disabled | Live / Paused |
| Follow-ups | `sequences.status` active/draft/paused/archived | — | Live / Draft / Paused / Archived (1:1) |

- **Pause** = disable every start of this automation. **Go live from Paused** = run Checks, enable every start. Per-start switches inside the trigger card allow partial (still "Live").
- **Archive** = flow `archived` + disable starts (⋯ menu, confirm: "People inside this automation stop where they are." — devs to confirm engine behaviour for runs on an archived flow and word it exactly).
- **Delete** = ⋯ menu, typed-name not needed; confirm text names the starts that will also be deleted ("Also removes 3 starts: "price", "rate", "cost"") because `automationFlowsRepo.remove` deletes pointing rules.
- Hub API `/api/v1/automation/*` unchanged; flipping a rule via API simply changes the derived status. A row whose state is odd (Enabled start on archived flow, NUSI case) shows `⚠ Archived · 1 start still on, does nothing  [Turn it off]`.

### 6.2 Follow-up drawer relabel
"Sequence name" → "Name"; steps read "Day 0 · Template ▾ · Send between 9 am and 7 pm"; delay input "Wait [2] [days▾] after the previous message"; enrolments section "People in this series" with statuses In progress / Paused (template not approved) [Resume] / Finished / Stopped (opted out). Footer: Go live / Pause, ⋯ Archive / Delete.

### 6.3 Go-live "Checks" panel

```
┌ Checks before going live ──────────────────────────── ✕ ┐
│ FIX BEFORE GOING LIVE (2)                               │
│ • Nothing starts this automation. [Add a start]         │
│ • "Send template": choose a template. [Show step]       │
│ WHATSAPP DELIVERY (1)                                   │
│ • "Send message" after "Wait 2 days" may be more than   │
│   24 h after the customer last wrote. Plain messages     │
│   won't be delivered then; use a template. [Show step]  │
│ OVERLAPS (1)                                            │
│ • "price" also starts "Old prices" (Live). The first    │
│   one wins. [Open "Old prices"] [Pause it]              │
│ GOOD TO KNOW                                            │
│ • While this automation waits for a reply, the AI       │
│   assistant stays quiet in that chat.                   │
│ • 5 people are inside now. Changes apply to them        │
│   straight away.                                        │
│                               [Go live]  /  [Go live anyway] │
└─────────────────────────────────────────────────────────┘
```

Blocking (Go live disabled until fixed): every existing `flowValidation` code reworded in plain words with Show step; **no start** (new; today validation ignores triggers); **template variables not filled** (new; closes the Visual-editor gap); start conflicts on unique source triggers; channel-invalid steps; a step pointing at a deleted/archived automation, form or tag.
Advice ("Go live anyway"): 24-hour-window path analysis (Zeedra `flowWarnings`); template pending/paused; button with nothing attached ("Tapped "Talk to us" does nothing"); duplicate keywords; keyword start may not interrupt another automation; starts a Draft/Paused follow-up series; Coexistence accounts: "Replies you send from your own phone don't stop this automation" (only if relevant to the AI-agent work, otherwise omit).
Info: people inside now; AI-assistant interaction (gate 5: waiting flow silences the agent).
The same panel opens from the "Checks (n)" button any time; the count badge = blocking + advice.

### 6.4 Who sees what
| Role | Automations page / builder | Inbox |
|---|---|---|
| Owner, Admin | Everything | Chat header chip "In automation: Price list · waiting for a reply" |
| Manager | Everything (routes allow Admin+Manager today). Webhook headers stay write-only for all. | Same |
| Agent | Nav hidden (unchanged, `applyRoleGating`). | Same chip, read-only, plus "needs a person" flag from Hand to my team. (A "Stop automation for this chat" button would need a new endpoint; not in this pass.) |

### 6.5 Mobile (375 px)
- List: rows stack; summary clamps to 2 lines; switch stays at row end (44 px target); stat tiles become a horizontal scroll of 3; filter chips scroll horizontally with edge fade (existing Settings pattern).
- "+ New automation" sheet becomes full-screen; recipe tiles 1 per row.
- Builder below 900 px opens in **Outline**: a vertical, read-only rendering of the graph in sentence form, branches indented under their output label; tap a step → side panel as a full-screen sheet (edit fields, preview, delete); "+" rows under empty outputs still add steps. Dragging/positioning is desktop only; banner: "Arrange the map on a computer. You can edit, pause and go live here." Top bar collapses to `← · name · status · ⋯` with Go live/Pause in a sticky bottom bar.
- Mind the fixed hamburger (CLAUDE.md Known Gap): builder is a full-screen layer with its own back button, so no overlap.

### 6.6 Accessibility (WCAG 2.2 AA; axe enforced)
- **2.5.7 Dragging**: every drag (connect, move) has a single-pointer alternative: "+" on outputs, "Connect to an existing step" in the output's menu, Arrange button.
- **2.1.1 Keyboard**: Outline is reachable on desktop via "View as outline" (same data, same panel) for keyboard/screen-reader users; canvas nodes focusable in DOM order = graph order; Delete key confirm.
- Status never by colour alone (icon + word); ⚠ has text.
- Switches: `role="switch"`, label "<name>: Live", state change announced via the existing aria-live toast.
- Checks panel and New automation sheet use the existing modal shell (dialog role, focus trap, Escape, focus returns to trigger).
- Targets ≥ 24 px (2.5.8), 44 px on touch; chips with remove buttons labelled "Remove keyword price".
- **The builder iframe is not covered by `server/test/accessibility.test.js` today** (it scans CRM/admin/site pages): add the builder and the Outline view to that test.
- Contrast: reuse tokens (`--text-faint` already fixed to 4.5:1); output labels inside cards must use body text tokens, not muted.

---

## 7. Day-one migration in the UI (zero manual work)

All presentation; nothing rewritten in the database.

| Existing data | Shows up as |
|---|---|
| Flow + N rules with `flow_id` | One automation row; N starts on its trigger card |
| Flow + IG rules `start_flow` | Same, channel Instagram |
| Text rule (`action` set) | Automation row named by the rule title; canvas = start + one "Send message" |
| IG reply rule (public/private/DM reply, quick replies, cards) | Instagram row; canvas = start + one "Reply" step whose panel is today's IG rule form fields. (Converted to a flow only if the user adds a step.) |
| Flow with no rule, `draft` | Draft, "Nothing starts this yet" |
| Flow with no rule, `active` | `⚠ Live · nothing starts this` (or "Started by <X>" if a go_to_flow targets it, then no warning) |
| Rule Enabled → flow `draft` | Draft; note "1 start is switched on but this is a draft". Go live keeps it on. |
| Rule Enabled → flow `archived` (NUSI) | Archived with `⚠ 1 start still on, does nothing [Turn it off]` (no automatic change: the client's own CRM toggles it via API) |
| All rules Disabled → flow `active` | Paused |
| "(AI edit)" drafts | Draft, name kept, subtitle "AI copy of <original>" |
| Sequences | Follow-ups tab, statuses mapped 1:1, enrolments untouched |
| Live runs mid-wait, once-per-chat claims, `auto_reply_at` | Untouched (storage unchanged), so nothing re-fires |
| Rule order (first match wins) | Unchanged; a duplicate keyword shows the warning in 3.2 |

First visit after ship: a dismissible one-line banner on the Automations page: "Rules, flows and sequences are now in one place. Each automation shows what starts it." No tour.

Tests to move (devs): every Playwright UI test in `wasi-ui-map.md` §5 that uses `.automation-tab`, `#modal-create-rule`, `#bot-flow-editor-*` or the List view.

---

## 8. Open points for the owner / devs
1. Engine behaviour for people inside an automation that is Archived (wording in 6.1 depends on it).
2. New list endpoint (flows + starts + run counts + last problem) — needed for the row design.
3. "Stop automation for this chat" in the inbox and "Start for selected contacts" from Contacts do not exist; recommended as follow-ups, not in this pass.
4. Keyword starts not interrupting an active automation (`already_active`, reported as handled) is a real silent trap; the UI only explains it. Fixing it is an engine decision.
