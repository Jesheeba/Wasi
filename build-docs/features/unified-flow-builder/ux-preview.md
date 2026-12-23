# Flow builder: message preview design (UX lens: preview only)

Author: preview UI designer subagent, 2026-12-23. Read-only research; nothing built.
Sources read: wasi-ui-map.md §3, zeedra-map.md §2, app.js `renderTemplateBubbleMarkup` (2857),
`updateTemplatePreview` (~9080, a second hand-copied template renderer), `headerMediaPreviewHtml`
(9072), `substituteTemplateParams` (8674), `escapeHtml` (8681), `campaignExampleMessage` (6607),
`renderMessageBubble` (1420); index.css `.template-preview-*` (2149-2235); design-system.css
`.wa-preview/.wa-bubble` (470-474); breakpoints.css `--wa-*` (119-127 light, 179-187 dark) and
`--chat-*` (227-239); server/src/utils/templateParams.js (dual export, `GET /templateParams.js`,
app.js:325); flowEngine.js `renderBody` (164), send branches (366-395), `executeSendTemplate`
(409); flowSteps.js limits; igFlowSteps.js (135-160); flow-editor `constants.js`, `vite.config.js`,
`index.html`; Zeedra `flow-editor.tsx` `WhatsAppPreview` (628) + `SAMPLE_VARS` (38).

---

## 0. Facts found that change the design

1. **There are already two template renderers in app.js that have drifted.** `renderTemplateBubbleMarkup`
   (read-only/send previews) and `updateTemplatePreview` (Create/Edit modal) both build header/body/
   footer/buttons; only the second shows media thumbnails, LTO and carousel media; only the first
   handles Authentication from saved `auth_options`. The new renderer replaces both.
2. **Free-text flow steps only fill `{{customer_name}}`** (`flowEngine.renderBody`, 164). Any other
   `{{x}}` in a Send Text / Buttons / List / caption / form body is sent to the customer literally.
   Today nothing tells the author. The preview must show it and warn.
3. **Template steps fill variables from `config.paramMappings`** (`{param: {source:'static'|
   'contact_field'|'contact_attribute', value, field, attributeId}}`), same shape as campaigns.
   The Visual Editor has no mapping UI, and `flowValidation` does not check coverage, so an unmapped
   param sends blank (engine comment at 409-417). The preview shows the gap on the bubble.
4. **Instagram Send Buttons appends the options as text** (`body + "\n\n" + titles.join(' / ')`,
   igFlowSteps.js:149) because desktop Instagram hides quick replies; IG media captions go as a second
   message (157). The IG preview must show exactly that, and the 1000-byte limit applies to the
   appended text.
5. **Bubble CSS is not available in the iframe.** `/breakpoints.css` (tokens) is loaded by
   flow-editor/index.html; `design-system.css` (where `.wa-bubble` lives) is not, and loading it would
   restyle the editor. Hence a separate preview stylesheet (§1.5).
6. **Inbox `renderMessageBubble` escapes only `<`** (`m.body.replace(/</g,'&lt;')`) and applies no
   WhatsApp formatting, so `*bold*` shows as asterisks in the inbox. Out of scope here, noted in §1.6.
7. Zeedra's preview (the model the owner likes) is 12 lines: beige wallpaper, white left bubble,
   sample values, fake "10:30 AM", one white pill per button. It skips header/footer/media/lists.
   We keep its simplicity and fill in what Wasi actually sends.

**Perspective decision:** business view, the same as the Wasi inbox and every existing template
preview: our messages are green on the right (`--wa-bubble-out`), the customer's are white on the
left (`--wa-bubble`). Reason: these exact messages show up in the inbox afterwards in that layout, and
the flow reads as a transcript "bot vs customer". Buttons and CTAs render as white rows under the
bubble (as WhatsApp attaches them), which also keeps link-coloured text on white for contrast (§5).

---

## 1. One shared renderer: `waPreview.js`

### 1.1 Where it lives and how it is loaded

- File: `server/src/utils/waPreview.js`. Pure string logic, no DOM, no Node APIs (uses `TextEncoder`,
  present in both). Same dual export as templateParams.js:
  `module.exports = waPreview` / `window.waPreview = waPreview`.
- Served raw: `app.get('/waPreview.js', sendFile(utils/waPreview.js))` next to the templateParams
  route (app.js:325). `server/` is already copied whole in the Dockerfile (line 48), so no COPY change
  for the JS.
- CRM: `<script src="/waPreview.js">` in index.html beside `/templateParams.js` (before app.js).
- Flow editor: plain `<script src="/waPreview.js" vite-ignore></script>` in flow-editor/index.html,
  exactly like the `/breakpoints.css` link there; add `'/waPreview.js'` (and the CSS) to the Vite dev
  proxy. Not bundled: a renderer change reaches the editor without a Vite rebuild, and there is one
  copy, not a "literal duplicate" like constants.js (the drift the UI map lists as a risk).
- Server: flowValidation may `require()` the same `check()` for limit problems later (optional; the
  existing flowSteps.js checks stay authoritative for activation).

### 1.2 Public API (all pure)

```
waPreview.model(step, ctx, opts)   -> PreviewModel        // data only, no HTML
waPreview.render(step, ctx, opts)  -> string (HTML)        // model -> HTML, escaped
waPreview.check(step, ctx)         -> Warning[]            // same list the model carries
waPreview.formatText(raw, vars?)   -> string (HTML)        // escape, then *_~``` formatting
waPreview.escape(str)              -> string
waPreview.transcript(graph, ctx, choices) -> Item[]        // §3.3 "Preview as chat"
waPreview.LIMITS                                            // §4 table, one source
```

**step** = a flow node as stored: `{ type, config }` (`send_text`, `send_interactive_buttons`,
`send_template`, `send_list`, `send_media`, `send_form`, `capture_reply`, `ask_whatsapp_number`),
plus preview-only kinds so CRM screens can use the same code:
`{ type:'template_row', template }` (Templates/Campaigns/Library: no flow config),
`{ type:'customer', event }` (incoming side, §3), `{ type:'products', config }`,
`{ type:'ig_cards', config }`.

**ctx**
```
{
  channel: 'whatsapp' | 'instagram',
  templates: [message_templates rows]       // name, status, category, header_type,
                                            // header_content, body, footer_text, buttons,
                                            // cards, auth_options, body_param_examples
  attributes: [{id, name, type}],           // contact fields, for "[Field name]" labels
  forms: [{id, name}],
  sample: { name, phone, attributeValues: {attributeId: value} } | null,
  varMode: 'sample' | 'chips',              // fill with sample, or show {{x}} as chips
  windowRisk: 'none' | 'maybe' | 'likely',  // from flow-level path analysis (caller's job)
  headerMediaSrc: string | null,            // https: or blob: URL for a header thumbnail
  now: '10:30'                              // fixed fake time, never Date.now() (tests)
}
```

**opts** `{ size: 'compact'|'full', replies: 'html'|'none', frame: true|false }`
- `replies:'none'` lets the React card draw the reply chips itself with Handles (§1.4).
- `frame:false` returns bubble inner HTML only (transition for the four existing CRM containers).

**PreviewModel**
```
{
  kind: 'text'|'buttons'|'list'|'template'|'media'|'form'|'question'|'customer'|'products'|'ig_cards',
  direction: 'out'|'in',
  bubble: { media?:{type, src?, filename?}, header?, body, footer?, cta:[{icon, label}] },
  replies: [{ id, title, handle: 'button-<id>' | null, overLimit:bool }],
  sheet?: { button, sectionTitle?, rows:[{id, title, description}] },   // list only
  after?: { kind:'awaiting', label }                                    // question steps
  counters: [{ field, used, max, unit:'chars'|'bytes' }],
  warnings: [{ code, level:'block'|'warn'|'info', text, field? }]
}
```

### 1.3 Output HTML structure (one class namespace `wa-pv`)

```
<div class="wa-pv wa-pv--compact|wa-pv--full" data-kind="buttons" data-channel="whatsapp">
  <div class="wa-pv-row wa-pv-row--out">
    <div class="wa-pv-bubble">
      <div class="wa-pv-media" data-type="image">…</div>          (optional)
      <div class="wa-pv-header" dir="auto">…</div>                (optional)
      <div class="wa-pv-body" dir="auto">…formatted, escaped…</div>
      <div class="wa-pv-footer" dir="auto">…</div>                (optional)
      <div class="wa-pv-meta" aria-hidden="true">10:30 <span class="wa-pv-ticks">✓✓</span></div>
    </div>
  </div>
  <div class="wa-pv-actions">                                    (CTA + reply rows, attached)
    <div class="wa-pv-action" data-handle="button-b1">↩ Yes</div>
  </div>
  <div class="wa-pv-sheet">…</div>                               (list, full size only)
  <ul class="wa-pv-warnings">
    <li class="wa-pv-warn" data-level="block" data-code="template_not_approved">…</li>
  </ul>
</div>
```
- Variable chip: `<span class="wa-pv-var" title="Filled from: Contact name">{{customer_name}}</span>`.
- Formatting: `<strong>`, `<em>`, `<s>`, `<code>` only. URLs in text are styled
  (`<span class="wa-pv-link">`) and never clickable (no `href`, so no `javascript:` vector and no
  accidental navigation inside the iframe).

### 1.4 Consumption

**CRM (app.js):** `renderTemplateBubbleMarkup(t, values, note)` becomes a 3-line wrapper:
`waPreview.render({type:'template_row', template:t}, {templates:[t], sample:null,
varMode:'sample', ...}, {size:'full', frame:false})` with `values` passed through as
`ctx.values` (explicit values win over sample). `updateTemplatePreview` builds a template-shaped
object from the form fields (incl. LTO + carousel + `headerMediaSrc` = the existing blob URL from
`filePreviewUrl`) and calls the same function; its own markup is deleted. Containers keep their ids;
`.template-preview-frame > .template-preview-bubble` are swapped for `.wa-pv` in one later pass (step
2 of the build order) so the transition is safe. `.template-preview-media-thumb` keeps its "never
crop" rule (a test asserts it: apiV1TemplateMediaAndMessagingLimit.test.js:266), so the new
`.wa-pv-media img` copies that rule and the test is pointed at the new selector.

**Flow editor (React): thin wrapper + dangerouslySetInnerHTML, chosen over a React port.**
```
function WaPreview({ step, ctx, size, onModel }) {
  const html = useMemo(() => window.waPreview?.render(step, ctx, { size, replies: 'none' }) ?? '', [step, ctx, size]);
  return <div className="wa-pv-host" dangerouslySetInnerHTML={{ __html: html }} />;
}
```
Why: (a) one implementation for CRM + editor, which is the owner's explicit ask ("combined with the
existing code"); a JSX port would be a second copy that drifts, which is what already happened twice
in app.js; (b) escaping is guaranteed inside the renderer and covered by unit tests (§6), so
`dangerouslySetInnerHTML` gets only renderer-escaped output, never raw config; (c) React Flow Handles
must be real React elements, so `replies:'none'` and the card maps `waPreview.model(...).replies` to
`<div className="wa-pv-action">{title}<Handle id={r.handle}/></div>` (React escapes `title`).
Bubble HTML and chips share class names, so they look identical to the CRM.
If `window.waPreview` failed to load, the card falls back to the plain text summary (never a blank
card) and logs once.

### 1.5 Stylesheet

`wa-preview.css` at the repo root, token-only (zero hex), loaded by index.html and
flow-editor/index.html (`vite-ignore`, like breakpoints.css). **Add it to the Dockerfile root COPY
line (49)** and to the route/served-file test: the 2026-10-03 `/design-system.css` 500 was exactly a
root file missing from that line. Existing `.wa-preview/.wa-bubble` in design-system.css stay for
canned responses/AI try panel (aiAgentUI.test.js:107 depends on `.wa-bubble.out`); migrate them later.

### 1.6 Not replaced

`renderMessageBubble` (inbox) keeps its own markup (status ticks, reactions, reply/quote, retry).
Recommended follow-up, separate change: use `waPreview.formatText(m.body)` for its body so the inbox
shows bold/italic like WhatsApp and gets full escaping (fact 6).

---

## 2. Every send kind, compact and full

Sizes:
- **Compact** (canvas card, card 240px, bubble area 216px): body clamped to 4 lines with CSS
  `line-clamp` (never JS slicing, so Tamil graphemes and formatting tags are never cut), variables as
  chips (`varMode:'chips'` so the canvas shows what is dynamic), no media image (icon strip only),
  no list sheet, buttons as chips that ARE the branch handles, warnings as one badge
  (`⚠ 2` / `⛔ 1`) with the first warning in its tooltip.
- **Full** (inspector, ~340px wide): wallpaper panel, live as the author types (preview reads local
  field state on every keystroke; the server save stays debounced 500 ms), sample values by default
  with a `Sample | Variables` toggle, list sheet open, media thumbnails, counters, full warning list
  with "Fix" links that focus the field.

Legend: `▐ … ▌` = our bubble (green, right). `( … )` = customer bubble (white, left).
`[↩ Yes]` = reply action row / chip. `●` = branch handle. `{{x}}` = variable chip.

### 2.1 Text (`send_text`)

Compact
```
┌ Send message ─────────────── ⚠1 ┐
│           ▐Hi {{customer_name}} 👋 │
│           ▐Our *fees* start at     │
│           ▐₹12,000 for the Feb     │
│           ▐batch…            10:30 │
└─────────────────────────────────●┘
```
Full
```
┌ Preview ──────────── Sample: Priya ▾  [Sample|Variables] ┐
│ ░░░░░░░░░░░░░░░░░░░ Today ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ │
│ ░░░░░░░░░ ▐Hi Priya 👋                               ▌░ │
│ ░░░░░░░░░ ▐Our **fees** start at ₹12,000 for the Feb ▌░ │
│ ░░░░░░░░░ ▐batch. Reply with your _preferred_ timing.▌░ │
│ ░░░░░░░░░ ▐See {{course_link}}          10:30 ✓✓     ▌░ │
│ ⚠ {{course_link}} will be sent as typed. Only           │
│   {{customer_name}} is filled in for messages. [Fix]    │
│ ⚠ May reach the customer after 24 h; free text then      │
│   fails. Use a template step first. [Why]                │
│                                              212 / 4096  │
└──────────────────────────────────────────────────────────┘
```
(`**fees**` = rendered bold, `_preferred_` = italic.)

### 2.2 Reply buttons (`send_interactive_buttons`, ≤3)

Compact (chips are the branch handles; WhatsApp attaches them under the bubble)
```
┌ Send buttons ───────────────────┐
│        ▐Which batch suits you? ▌ │
│        [↩ Weekday           ]● │
│        [↩ Weekend           ]● │
│        [↩ Talk to a person  ]● │
│  ○ anything else      ○ no reply │   (default / timeout handles, muted text)
└──────────────────────────────────┘
```
Full
```
│ ░░░░░░ ▐Which batch suits you, Priya?          10:30 ▌░ │
│ ░░░░░░ ┌────────────────────────────────────────────┐░ │
│ ░░░░░░ │              ↩ Weekday                      │░ │
│ ░░░░░░ ├────────────────────────────────────────────┤░ │
│ ░░░░░░ │              ↩ Weekend                      │░ │
│ ░░░░░░ ├────────────────────────────────────────────┤░ │
│ ░░░░░░ │       ↩ Talk to a person right n… 23/20 ⛔  │░ │
│ ░░░░░░ └────────────────────────────────────────────┘░ │
│ ⛔ Button 3 is 23 characters; WhatsApp allows 20. [Fix]  │
```

### 2.3 List message (`send_list`)

Compact (rows become handles; sheet not drawn)
```
┌ Send list ──────────────────────┐
│     ▐Pick a course to see fees ▌ │
│     [☰ See options           ]   │
│     · Tamil – TNPSC Group 4   ● │
│     · Bank exams              ● │
│     · SSC                     ● │
│     +2 more                   ● │   (each hidden row still has a handle in a 2nd column)
└──────────────────────────────────┘
```
Full (sheet drawn as WhatsApp's bottom sheet, below the bubble, inside the wallpaper)
```
│ ░░░░░░ ▐Pick a course to see fees         10:30 ▌░ │
│ ░░░░░░ [            ☰ See options             ]░ │
│ ░░ ┌───────────── See options ───────────── ✕ ┐ ░ │
│ ░░ │ COURSES                                  │ ░ │
│ ░░ │ Tamil – TNPSC Group 4                 ○  │ ░ │
│ ░░ │   Weekend batch, Coimbatore              │ ░ │
│ ░░ │ Bank exams                            ○  │ ░ │
│ ░░ │ SSC                                   ○  │ ░ │
│ ░░ └──────────────────────────────────────────┘ ░ │
```

### 2.4 Template (`send_template`, and `template_row` for Templates/Campaigns/Library)

Compact
```
┌ Send template · order_update ── ✓ Approved ┐
│        ▐🖼 Image                          ▌ │
│        ▐*Order {{order_id}} shipped*      ▌ │
│        ▐Hi {{customer_name}}, your order  ▌ │
│        ▐is on the way…                    ▌ │
│        ▐Wasi Store · reply STOP to opt out▌ │
│        [🔗 Track order]  [↩ Not mine]      │   (chips, no handles: template step is 'always')
└─────────────────────────────────────────●┘
```
Full
```
│ ░░░ ▐┌──────────────────────────────────────┐▌░ │
│ ░░░ ▐│    (header image thumbnail, contain) │▌░ │
│ ░░░ ▐└──────────────────────────────────────┘▌░ │
│ ░░░ ▐**Order #4821 shipped**                 ▌░ │
│ ░░░ ▐Hi Priya, your order is on the way and  ▌░ │
│ ░░░ ▐arrives by {{delivery_date}}.            ▌░ │
│ ░░░ ▐Wasi Store · reply STOP to opt out 10:30▌░ │   (footer muted)
│ ░░░ [          🔗 Track order                 ]░ │
│ ░░░ [          📞 Call us                     ]░ │
│ ░░░ [          ↩ Not mine                     ]░ │
│ ⚠ {{delivery_date}} has no value: it will be sent blank and Meta │
│   may reject it. Map it below. [Map]                              │
│ ℹ Taps on template buttons don't choose a branch in this flow.   │
```
Authentication: body "Your verification code is **{{code}}**…" (sample `123456`) + `[📋 Copy code]`.
Carousel: horizontal strip of 160px cards under the bubble (compact: "▭▭▭ 3 cards").
LTO: dashed offer box + `[📋 Copy code] [🔗 Shop now]` (as the Create modal draws it today).
Missing template: a grey placeholder bubble "Template ‘x’ was deleted" + ⛔.

### 2.5 Media with caption (`send_media`)

Compact: `▐🖼 Image · poster.jpg ▌` strip + clamped caption. No `<img>` on the canvas (dozens of
third-party image loads, and a client's link would leak the editor's IP to that host on every open).
Full
```
│ ░░░ ▐┌──────────────────────────────┐▌░ │
│ ░░░ ▐│  <img https only, lazy,       │▌░ │   referrerpolicy="no-referrer", contain
│ ░░░ ▐│   no-referrer> or ▶ Video      │▌░ │   video: poster box + ▶, never autoplay
│ ░░░ ▐└──────────────────────────────┘▌░ │
│ ░░░ ▐Here is this month's timetable    ▌░ │
│ ░░░ ▐                         10:30    ▌░ │
Document: ▐ 📄 fees-2027.pdf · PDF ▌ then caption.
Instagram: file bubble, then the caption as its own second bubble (igFlowSteps 157).
```
A non-https or unparseable link renders the placeholder strip plus ⛔ (same rule as flowSteps.js).

### 2.6 WhatsApp form (`send_form`)

Compact `▐Please fill in this short form.▌ [📋 Open form]` plus `○ no reply` timeout handle.
Full
```
│ ░░░ ▐Please fill in this short form.  10:30 ▌░ │
│ ░░░ [            📋 Open form                ]░ │
│ ℹ Outside 24 h Wasi sends the form's approved "Send anytime" template instead. │
│ ⛔ No form chosen. [Choose]                                                     │
```

### 2.7 Products (`products`, chat "Send products"; not a flow step today)

```
single:  ▐┌ 🛍 (image) ┐ Kanjivaram saree · ₹4,500 ▌ [View]
list:    ▐Our bestsellers ▌ [🛒 View items (12)]
catalog: ▐Browse our catalog ▌ [🛍 View catalog]
```

### 2.8 Instagram (`channel:'instagram'`)

Quick replies render as horizontal pills under the bubble (Instagram style, same tokens), and the
body shows the appended options line, because that is literally what is sent:
```
│ ░░ ▐Which batch suits you?                ▌░ │
│ ░░ ▐                                      ▌░ │
│ ░░ ▐Weekday / Weekend / Talk to a person  ▌░ │
│ ░░  (Weekday) (Weekend) (Talk to a person)  ░ │
│                                 642 / 1000 bytes │
```
IG cards (`ig_cards`, used by IG DM rules, up to 10): horizontal cards, each image strip / title /
subtitle / up to 3 button rows. Compact: "▭▭ 4 cards · first: <title>".

### 2.9 Question steps (`capture_reply`, `ask_whatsapp_number`)

Our question bubble, then the awaited customer reply as a dashed customer bubble (§3).

---

## 3. The customer's side (flow reads as a chat top to bottom)

### 3.1 Incoming stubs on the canvas

The renderer kind `customer` draws a white left bubble. The card that an edge enters shows a small
incoming stub at its top, derived from that edge (one function, `waPreview.incomingFor(edge,
sourceStep)`):

| Edge | Stub |
|---|---|
| trigger keyword (rule) | `(Customer: "price")` on the first card |
| ad / QR / new chat trigger | `(Customer taps your ad)` / `(Scans QR: "Hi Wasi")` / `(Starts a new chat)` |
| `button_id` | `(↩ Weekend)` tapped-button bubble (reply-arrow, as WhatsApp shows a tapped reply) |
| list row | `(☰ Bank exams)` |
| `keyword` | `(Customer types "fees")` |
| `default` | `(Anything else)` dashed |
| `timeout` | centred system chip `⏱ No reply in 24 h`, not a bubble |
| `always` after delay | centred chip `⏳ 5 minutes later` |

Example, two connected cards:
```
┌ Send buttons ────────────────┐
│  (Customer: "price")         │
│       ▐Which batch suits you?▌│
│       [↩ Weekday ]●──────┐    │
│       [↩ Weekend ]●──┐   │    │
└──────────────────────┼───┼───┘
         ┌─────────────┘   └── …
┌ Send template ───────────────┐
│  (↩ Weekend)                 │
│       ▐Weekend batch: Sat…   ▌│
└──────────────────────────────┘
```

### 3.2 Questions

```
│        ▐What's your full name?           ▌ │
│  ( Customer replies…            )          │   dashed outline, muted italic
│   → saved to "Full name"                   │
│  ○ no reply in 24 h                        │
```
For `ask_whatsapp_number`, the dashed bubble reads `( +91 98765 43210 )` (sample) and
"→ links this Instagram chat to a WhatsApp contact".

### 3.3 "Preview as chat" (inspector header button, optional mode)

A phone-shaped panel (inspector width) that walks one path from the entry step as a conversation.
Built by `waPreview.transcript(graph, ctx, choices)` returning items
`{kind:'out'|'in'|'system', html}`; nothing is sent, no server call.
```
┌ Preview as chat · Sample: Priya ▾ ───── ↺ Restart ┐
│ ░ (price)                                       ░ │
│ ░            ▐Which batch suits you?           ▌░ │
│ ░            [↩ Weekday] [↩ Weekend] [↩ Person] ░ │  ← click to choose the path
│ ░ (↩ Weekend)                                   ░ │
│ ░          · 🏷 Tag "weekend" added ·            ░ │  system line, muted, centred
│ ░          · ⏳ 5 minutes later ·                ░ │
│ ░            ▐Weekend batch: Sat–Sun 9–1 …     ▌░ │
│ ░          · Condition: has tag VIP? [Yes|No] · ░ │  author picks the branch
│ ░          · ⏹ Flow ends ·                       ░ │
└───────────────────────────────────────────────────┘
```
Rules: at a waiting step it stops and offers the branch choices (buttons, list rows, "Type a
reply…" for keyword/default, "Skip: no reply" for timeout); randomizer and AI step offer their
paths; webhook offers Succeeded/Failed; loops are cut at 50 items (the engine's own cap) with
"· Loops back to <step> ·". Clicking a bubble selects that step on the canvas. Reduced motion: no
typing dots, no slide-in.

---

## 4. Warnings on the bubble

One table, `waPreview.LIMITS`, with a test asserting it equals flowSteps.js / validation constants.
Counting: characters = Unicode code points (`Array.from(s).length`), bytes = UTF-8
(`new TextEncoder().encode(s).length`). **VERIFY** Meta counts code points (not UTF-16 units or
graphemes) for Tamil.

| Code | Level | Applies to | Rule / text |
|---|---|---|---|
| `template_missing` | block | template | "Template ‘x’ no longer exists." |
| `template_not_approved` | block | template | status pending/rejected: "Meta hasn't approved this template yet (Pending)." |
| `template_paused` | block | template | paused/disabled by Meta quality: "Meta paused this template; it can't be sent." **VERIFY** the status values stored for paused |
| `template_var_unmapped` | warn | template | "{{x}} has no value: sent blank, Meta may reject it." (recommend it becomes block in flowValidation) |
| `text_var_literal` | warn | free text, caption, list, form body | "{{x}} will be sent as typed. Only {{customer_name}} is filled in." |
| `window_risk` | warn (maybe) / block-style colour but still warn (likely) | text, buttons, list, media | from `ctx.windowRisk`: "This may go out more than 24 h after the customer's last message; WhatsApp only allows templates then." |
| `form_template_fallback` | info | form | outside 24 h the form's template is used |
| `body_too_long` | block | text 4096; interactive (buttons/list) body 1024; template body 1024 after filling; caption 1024 | "812 characters over the 4096 limit" |
| `header_too_long` | block | template text header 60 | |
| `footer_too_long` | block | interactive/template footer 60 | |
| `button_title_too_long` | block | reply button 20, list button 20, row title 24, row description 72, section title 24 | per item, highlighted on that row |
| `too_many_buttons` | block | >3 reply buttons, >10 list rows | |
| `ig_bytes` | block | Instagram text incl. appended options line, 1000 bytes | "642 / 1000 bytes (Tamil uses ~3 bytes per letter)" |
| `ig_quick_reply` | block | IG quick reply title 20, max 13 | **VERIFY** against Meta IG docs |
| `media_link` | block | media not https | |
| `empty_body` | block | any send without text (except media/template) | |
| `template_button_no_branch` | info | template with quick replies | "Taps on these buttons don't choose a branch here." |

Rendering: compact = one badge on the card header (`⛔ n` if any block, else `⚠ n`), the offending
chip/row gets a red underline; full = list under the bubble, each with `[Fix]` that focuses
`warning.field`. Over-limit text is shown in full, never silently cut (the author must see what will
be refused); the overflow part gets `.wa-pv-over` (danger underline). Warnings are advisory UI; the
server's `flowValidation` stays the authority on activation.

---

## 5. Visual spec

**Tokens only, no new hex.** Bubbles and wallpaper use the WhatsApp-faithful set the codebase already
reserved for "what the customer sees" (breakpoints.css comment at 225): `--wa-wallpaper`,
`--wa-bubble` (customer + action rows), `--wa-bubble-out` (ours), `--wa-ink`, `--wa-muted`,
`--wa-link` (button labels), `--wa-tick-read` (✓✓), `--wa-variable-bg` / `--wa-variable-ink`
(chips). Editor chrome around the preview (card, inspector header, picker) uses Wasi tokens
(`--bg-raised`, `--border`, `--text`, `--wf-*`). Warnings: `--warning-bg/--warning-border/--warning`,
`--danger-bg/--danger-border/--danger-solid`, `--info-bg/--info`. All have dark values already
(breakpoints.css 179-187, 238-239), so dark mode needs no extra rules.

| Element | Compact | Full |
|---|---|---|
| Font | inherit (system stack, renders Tamil via OS fonts), `--fs-caption` | `--fs-body` |
| Line height | 1.45 | 1.5 (Tamil vowel signs need the room) |
| Bubble padding | 6px 8px | 8px 10px (matches `.wa-bubble`) |
| Bubble radius | `--r-md`, tail corner 0 (`8px 0 8px 8px` out, `0 8px 8px 8px` in) | same |
| Bubble max width | 100% of card body | 85% of panel |
| Action rows | 28px min height, chips 2px gap | 36px (touch-friendly), 1px separators `--border-light` |
| Wallpaper | none on canvas (card background), thin `--wa-wallpaper` strip behind the bubble | `--wa-wallpaper`, padding `--sp-4`, `--r-lg` |
| Time | `10:30` 11px `--wa-muted`, `aria-hidden` | same + ✓✓ `--wa-tick-read` |
| Variable chip | `--wa-variable-bg/ink`, `--r-xs`, `--font-mono` 0.92em | same |

**Contrast (checked against token values):** `--wa-link` #027EB5 on `--wa-bubble-out` #D9FDD3 is
about 4.0:1 (fails for 13px text), so links/buttons are always on `--wa-bubble` white rows (about
4.6:1 light; #53BDEB on #202C33 dark passes). `--wa-muted` on `--wa-bubble-out` is under 4.5:1 light
and about 3:1 dark, so footer and "Customer replies…" text use
`color-mix(in srgb, var(--wa-ink) 80%, transparent)` (the same technique `.wa-bubble.placeholder`
uses); only the decorative, `aria-hidden` fake time stays `--wa-muted`. Add the preview to the axe
pass in `accessibility.test.js` (light + dark).

**RTL / scripts:** `dir="auto"` on every text block (header, body, footer, row titles) so Arabic/Urdu
lines right-align inside the bubble; bubble alignment uses logical properties
(`margin-inline-start:auto` for ours). `word-break: break-word; overflow-wrap:anywhere` for long
URLs. No `text-transform`. Emoji kept as text.

**Motion:** the only motion is the Preview-as-chat bubble appear (opacity + 4px translate,
`--dur-fast`) and typing dots, both inside `@media (prefers-reduced-motion: no-preference)`. Live
typing updates never animate.

**Accessibility:** full preview is `role="group" aria-label="Message preview"`; warnings list is
`aria-live="polite"` (debounced 400 ms so screen readers aren't flooded per keystroke); chips with
handles keep a visible focus ring (`--focus-ring`) and an `aria-label="Branch: Weekend"`; the fake
time and ticks are `aria-hidden`.

---

## 6. Test plan (renderer)

File `server/test/waPreview.test.js`, `node --test`, pure: requires `utils/waPreview.js`, no DB, no
server, no browser. Fixed `ctx.now`.

**Per kind (structure asserts via regex on the HTML and deepEqual on `model()`):**
- text: body, line breaks → `<br>`; `*b*`→`<strong>`, `_i_`→`<em>`, `~s~`→`<s>`, ```` ```m``` ````
  →`<code>`; markers inside words (`snake_case_name`, `2*3*4`) untouched; unclosed markers literal.
- buttons: 3 replies with handles `button-<id>`; `replies:'none'` omits action HTML but `model()`
  still returns them; default/timeout not in replies.
- list: button label, rows with id/title/description, sheet only at `size:'full'`, compact shows 3 +
  "+n more".
- template: TEXT header filled; IMAGE/VIDEO/DOCUMENT header placeholder vs `headerMediaSrc` (https
  and blob: accepted, `javascript:`/`data:`/http rejected); footer; URL/PHONE/QUICK_REPLY/COPY_CODE
  icons; Authentication from `auth_options`; carousel; LTO; `paramMappings` static / contact_field
  name+phone / contact_attribute (sample value, else `[Field name]`), exactly matching
  `campaignExampleMessage` outputs for the same inputs.
- media: image/video/document, caption, Instagram caption as second bubble.
- form, products, ig_cards, question (dashed customer bubble + "saved to"), customer stubs for every
  edge type in §3.1.
- Instagram buttons: body includes `"\n\nA / B / C"` exactly as igFlowSteps builds it.

**Escaping (the XSS suite):** for every string field of every kind (body, header, footer, button
titles, row titles/descriptions, section title, caption, filename, template name, form name,
attribute name, sample name, sample values, param static values, button ids used in `data-handle`),
inject `<img src=x onerror=alert(1)>`, `"><script>…`, `' onmouseover='`, `&lt;` (must stay
double-escaped as `&amp;lt;`), and `{{x}}` whose value is HTML. Assert: no `<img`, `<script`,
`onerror`, `onmouseover` outside escaped form; no `href=` anywhere; `src=` only with an allowed
scheme. Formatting applied after escaping (`*<b>*` → `<strong>&lt;b&gt;</strong>`). The chip
sentinel (private-use char) is stripped from input first, so a user can't forge a chip.

**Limits (boundary pairs, each kind):** 20/21 button title, 24/25 row title, 72/73 description,
60/61 header/footer, 1024/1025 interactive body + template body after filling + caption, 4096/4097
text, 3/4 buttons, 10/11 rows, Instagram 1000/1001 bytes with Tamil (`'த'.repeat(333)` = 999 bytes
ok, 334 = 1002 over) and with the appended options line pushing it over. Counter values in
`model().counters`.

**Warnings:** each code fires on its fixture and not on a clean one; `text_var_literal` ignores
`{{customer_name}}` (with spaces too, matching `renderBody`'s regex); template status matrix.

**Drift guards:** `LIMITS` equal the constants in `flowSteps.js` / validation; every type in
`flow-editor/src/constants.js` `NODE_TYPE_LABELS` that sends a message has a renderer kind;
app.js `renderTemplateBubbleMarkup` calls `waPreview.render` and contains no `template-preview-button`
markup of its own; `updateTemplatePreview` likewise (source-level asserts, the pattern
`adminRoleEnforcement.test.js` uses).

**Served-file + UI (Playwright, existing port-4000 conventions):** `/waPreview.js` and
`/wa-preview.css` return 200 with the right type and the Dockerfile COPY line lists `wa-preview.css`;
flow editor: drag Send Buttons, type a body, the canvas bubble updates; a reply chip's handle
connects to another card and that card shows the `(↩ title)` stub; Templates view preview still shows
a header thumbnail uncropped; axe zero violations on the inspector preview in light and dark.

---

## 7. Build order (preview slice only)

1. `waPreview.js` + `wa-preview.css` + routes + Dockerfile line + unit tests (§6). No UI change.
2. app.js: both template renderers delegate; four CRM containers switch to `.wa-pv`; template tests.
3. Flow editor: `<WaPreview>` on cards (compact) with chip handles; inspector full preview with
   sample picker. Depends on the inspector from the layout design.
4. Incoming stubs (§3.1), then "Preview as chat" (§3.3).
5. Optional: inbox body uses `formatText` (fact 6), separate change and test.

Open (VERIFY before step 1 ships): Meta's character counting for Tamil; IG quick reply limits; the
stored status value for Meta-paused templates; the contacts endpoint + attribute values used by the
Sample picker (`/api/contacts` list and per-contact attribute values).
