# Professional rebuild on Astryx craft (approved 2026-12-01, in progress)

Status: phase 1 built + verified locally (2026-12-01), including the premium
direction below. Signature is the default brand. Phase 2 built + verified
locally (2026-12-01; chart placement approved the same day). Phase 3 built +
verified locally (2026-12-01). Phase 4 built + verified locally (2026-12-01).
Phase 5 built + verified locally (2026-12-04). Phase 6 built + verified
locally (2026-12-04). Phase 7 built + verified locally (2026-12-04).

## Wasi colours, not WhatsApp (owner, 2026-12-01)
"It looks exactly like WhatsApp - at least follow the colour of Wasi." Signature
had drifted to a deep teal-green sidebar and the inbox used WhatsApp's own beige
wallpaper and mint bubbles. Now: Wasi forest `#143518` anchors (sidebar,
primary buttons), the logo greens mark active things (`#2E9E3B` on light,
`#4AC959` on the dark sidebar), Wasi green-tinted neutrals, no gold. The inbox
has its own `--chat-*` colours in Wasi green; WhatsApp-faithful `--wa-*` colours
are kept only for template/form previews (they show the customer's phone).
Chart palette re-validated with Wasi green first.

## Premium direction (owner, 2026-12-01: "luxurious and premium ... the buttons must be worked on")

Researched before designing (web sources, mostly agency and design writing,
so rules of thumb rather than studies):
- Restraint: 3-4 colours - a deep anchor, one metallic accent used sparingly,
  warm neutrals, tinted near-black text; no neon or decorative gradients.
  (bonhommeparis.com "why premium design is based on restraint";
  designrockdh.com luxury palettes; hookagency.com luxury website colors)
- Type and space carry the design: refined serif display + clean sans body,
  systematic generous spacing. (hooman.com, ogblocks.dev, stillawakemedia.com)
- Premium product UI (Stripe / Linear / Vercel as described by
  mantlr.com): little colour, hairline edges at low alpha, subtle layering,
  and every button state deliberately designed (rest, hover, pressed, focus,
  disabled, loading) instead of framework defaults.
- Button craft: a close two-stop gradient, a hairline top highlight, a
  darker edge, a soft drop shadow; press sinks with an inset shadow; animate
  filter/shadow, not the gradient (it can't transition).
  (thoughtbot "How to make really nice buttons"; web.dev "Building a button
  component"; CSS Portal notes)
- Gold on ivory is weak for small text: gold only for rules, indicators and
  large type; a darker gold when it must be text.

Applied as **Signature** (key `emerald`, now the default; Classic and
Graphite stay on /design/): deep emerald #0F4D33 anchor, antique gold
#B8862F for rules and the active-page mark (#7A5C24 when it is text),
ivory #FBF9F4 canvas, tinted near-black #1B2420 text, a deep emerald
sidebar (its tokens re-scoped, no markup change), Instrument Serif for page
titles and big numbers (Inter for everything read and acted on), 28px card
padding, a whisper of card depth. Buttons in every brand: the six states
above, loading keeps width and announces `aria-busy`, focus is an offset
ring, reduced motion removes the lift. Contrast is test-enforced for every
text pair, both gradient stops of the primary button, and the sidebar.

Owner request 2026-12-01: rebuild Wasi to the level of Meta's enterprise apps:
the complete Astryx design system and its charts, professional and premium
("luxury brand"), easy to navigate, accessible for first-time users, and
with easy access to help from the Wasi team. Not just a theme change.

Owner decisions (2026-12-01):
- **Approach: port Astryx into Wasi's existing code**, not a React rewrite.
  Astryx is MIT-licensed (copying allowed, with its notice kept). Its
  components and charts are React 19 + StyleX, and the charts are only
  published as an unstable preview, so the system is re-implemented in
  Wasi's vanilla CSS/JS. Wasi keeps no build step.
- **Brand: Wasi luxury on Astryx craft.** Astryx structure, spacing, component
  and chart rules; a more premium Wasi finish.
- **Scope, in this order:** dashboard + charts, first-time guidance, support
  access, every screen on one system.

Builds on `astryx-inspired-redesign.md` (tokens, dark mode, theme switch),
which stays.

## Phases (each ships, is tested and is committed on its own)

| # | Phase | Size | Needs from owner |
|---|---|---|---|
| 1 | Brand + component system + style guide | 3-4 days | Pick 1 of 2 brand previews |
| 2 | Chart kit + per-day data API | 3 days | - |
| 3 | Home dashboard (CRM) + admin Statistics | 2-3 days | OK to make Home the landing page |
| 4 | First-time guidance | 2-3 days | Review help text |
| 5 | Support access | 1-2 days | Support WhatsApp number / hours |
| 6 | All screens on one system | 4-5 days | - |
| 7 | Marketing site + signup on the same brand (approved 2026-12-04: dark mode yes, serif headlines) | 2-3 days | - |
| 8 | Accessibility pass, WCAG 2.2 AA (chosen 2026-12-04) | 2-3 days | Built 2026-12-04 |

Total roughly 3 weeks of build time. Phases 1-3 give the biggest visible jump.

---

## Phase 1 - Brand + component system + style guide

**Purpose.** One complete, premium component set that every page uses, so
the app looks designed rather than assembled.

**Architecture.**
- Brand tokens (in `breakpoints.css`), two previews to choose from before
  rollout:
  - A "Emerald": deep emerald primary (#0F5132 range), warm ivory canvas,
    soft champagne accent used only for highlights; a refined display face
    for page titles (e.g. Instrument Sans / Manrope), Inter for UI text.
  - B "Graphite": near-black neutrals like Astryx Neutral, Wasi green only as
    the accent; same type pairing.
  Both: light and dark, all text pairs 4.5:1 or better (test-enforced).
- Components ported from Astryx's specs into `design-system.css`, one
  section each, existing class names kept (no JS or test breakage): Button
  (primary / secondary / ghost / danger / icon, sm-md-lg), Input, Select,
  Textarea, Checkbox, Radio, Switch, Field (label, hint, error), Search,
  Badge, Tag, Avatar, Tabs, Segmented control, Card, Stat tile (with trend
  delta), Description list (detail pages), Table (sortable headers, sticky
  header, row selection, density, loading / empty / error rows), Pagination,
  Breadcrumb, Dialog, Drawer, Popover / Menu, Tooltip, Toast, Banner, Progress,
  Skeleton, Empty state, Stepper.
- `/design/` style-guide page (static, no auth, no data): every component in
  every state, light and dark. It is the acceptance surface and the
  reference for later phases.
- `THIRD_PARTY_NOTICES.md` with Astryx's MIT notice.

**Impact map.** `breakpoints.css`, `design-system.css` (all pages);
new `design/index.html` (Dockerfile COPY + `app.js` static route, the
documented `/design-system.css` 500 lesson); no JS behaviour change.

**Edge cases.** Long text in every component (truncation, wrapping), RTL not
in scope, 200% zoom, keyboard focus on every control, reduced motion.

**Built (2026-12-01).** Brand previews are token overrides on
`html[data-brand]` (classic | emerald | graphite), read from localStorage
`wasi-brand` by the shared head script (now in CRM, admin and `/design/`,
test-enforced identical). Classic stays the default until the owner picks.
The guide's Brand switch writes the same key, so `/app` and `/admin/` can be
previewed in each brand. Manrope added for display text. Fixes found by the
tests: graphite accent `#4AC959` was 2.15:1 on white (graphics need 3:1),
now the logo leaf `#2E9E3B` (3.5:1); emerald gold `#8A6A2F` was 4.3:1 on its
soft fill, now `#7A5C24` (5.4:1).

**Acceptance.** Style guide renders every component and state in both themes;
contrast test passes for every documented pair; existing 151 UI tests still
pass; owner picks a brand preview.

## Phase 2 - Chart kit + per-day data API

**Purpose.** Charts at Astryx quality, fed by real numbers (Analytics has no
per-day data today, so it shows an empty state).

**Architecture.**
- `charts.js` (shared by CRM and admin, served like `templateParams.js`):
  a thin layer over Chart.js (already used by admin, version pinned) applying
  Astryx chart rules: validated categorical palette in both themes, quiet
  axes and grid, one-line tooltips, formatted numbers (Indian grouping,
  %, currency), legend only when 2+ series, line / area / bar / stacked bar /
  donut / sparkline, loading / empty / error states, and a visually hidden
  data table for screen readers. Redraws on theme change.
- `GET /api/analytics/daily?days=7|30|90`: per day sent, delivered, read,
  failed, received, new contacts, new conversations, replies; plus period
  totals and the previous period for deltas. Read-only queries on
  `messages`, `contacts`, `chats`; scoped by tenant (`req.db`).
- Migration: index `messages (client_id, sent_at)` created concurrently (the
  table is large; today only `(chat_id, sent_at)` exists). Number taken at
  build time.
- Median first-reply time per day, from `chats.last_inbound_at` /
  `last_agent_reply_at` where present (labelled "approx." where data is thin).

**Impact map.** new route, new migration, `app.js` Analytics view, admin
Statistics, Chart.js loaded in CRM (CDN, pinned). Webhook forward key set
unaffected (no `messages` column added).

**Edge cases.** New account with no data (empty state, not a flat zero line),
gaps between days (zero-filled server-side with `generate_series`),
timezone (IST day boundaries), 90 days on a busy tenant (index + timing test),
tenant isolation (test).

**Built (2026-12-01).** `GET /api/analytics/daily?days=7|30|90`
(`server/src/routes/analytics.js`, Admin/Manager like the rest of the
router). Response: `today`, `dataSince`, `series[]` of IST days
(`date` text, `known`, `partial`, sent / delivered / seen / failed /
notDelivered / received / newContacts, all null when not known),
`totals.current` and `totals.previous` (equal elapsed windows
now-N..now and now-2N..now-N; previous null unless data covers it all),
`rates` ({count, of, value, enough}, minimum sample 20). Delivered = delivered
or read; seen = read; own-phone echoes excluded. Migration
`116_messages_client_sent_at_index` (plain index; ~24k rows in production).
Admin `/api/admin/stats` days moved to IST with text dates; its message
volume now counts `messages` rows (all outbound attempts) instead of
`usage_logs`, whose UTC dates also feed plan usage and were left alone.
`charts.js` loaded in the CRM and admin (nothing placed yet - phase 3).

**Acceptance.** Endpoint numbers match a hand count on seeded data; isolation
test; chart kit renders every chart type in the style guide in both themes;
screen-reader table present.

## Phase 3 - Home dashboard (CRM) + admin Statistics

**Purpose.** A first screen that tells the owner how the business is doing
and what needs attention, instead of landing in Chat.

**Architecture.** New "Home" view, first in the nav:
- KPI tiles with change vs previous period: messages sent, delivery rate,
  read rate, replies, new contacts.
- Trends: sent vs delivered vs read (line), received per day (bar).
- Needs attention: unassigned chats, chats needing a person (AI handover),
  failed sends today, templates rejected or recategorised, messaging-limit
  usage, WhatsApp not connected.
- Recent campaigns with delivery / read bars.
- Setup checklist card for new accounts (phase 4).
Admin Statistics rebuilt on the chart kit with the same layout rules.

**Impact map.** `index.html` nav + view, `app.js` router (`VALID_VIEWS`,
default view), existing endpoints for attention items, phase 2 endpoint.
Agent role: Home shows only what the agent may see (existing role rules).

**Edge cases.** Not connected yet, zero data, Agent role, slow endpoint
(skeletons, each card loads independently so one failure does not blank the
page).

**Built (2026-12-01).** Home is the first nav item and the landing view
(`app.js` enterApp fallback). "Needs you now" (everyone): chats assigned to
you, unassigned, needing a person, messages failed today. Admin/Manager also
get the overview (period 7/30/90; KPI tiles with plain deltas; "How many
messages did you send?" line; "Did your messages reach people?" journey),
the sending-limit card and recent campaigns; Agents never request analytics.
Analytics > Message uses the same overview plus "Why did some messages not
reach people?" (`GET /api/analytics/failures`, plain-language reasons).
Campaign detail: one-line answer + outcome bar of non-empty parts. Admin
Statistics on charts.js (Chart.js CDN removed), every IST day zero-filled.
The /daily totals now cover exactly the chart's IST days, so sentence and
chart always agree.

**Acceptance.** Every number traces to an endpoint; reload keeps the view;
Agent sees no management data; cards show loading / empty / error states.

## Phase 4 - First-time guidance

**Purpose.** A new client can get from signup to first campaign without help.

**Architecture.**
- Setup checklist from real state (no new table): WhatsApp connected,
  first template approved, contacts added, first message sent, team invited,
  marketing consent attested. Dismissible; reappears from the Help menu.
- Guided empty states on every list page: what it is, why it matters, the
  one next action.
- Page help: a "?" next to each page title opens a short help drawer for that
  page (content in one `help-content.js` file, so it is edited in one place).
- Optional first-login tour, 4-5 steps, skippable, keyboard accessible,
  remembered in `localStorage`; no tour library.

**Impact map.** `app.js` views' empty states, onboarding status endpoint
(existing), new static content file (Dockerfile + route).

**Edge cases.** Agent role (checklist hidden), returning users (tour shown
once), screen readers (tour uses a dialog with focus trap).

**Built (2026-12-01).** Setup checklist card on Home (Owner/Admin/Manager):
six steps from `GET /api/analytics/setup` (WhatsApp connected, a template
approved, a contact, consent attested, a message actually sent - failed sends
do not count, a team member), the first unfinished step is the one primary
action, "Hide for now" per person, back via "Show setup checklist" in page
help. Endpoint sits in the analytics router so it inherits the Admin/Manager
gate (Agents 403). Page help: a "?" beside every nav page's title (Chats:
list header; Settings: section nav header) opens a drawer; text in
`help-content.js` (served route + Dockerfile COPY), rendered with textContent.
Tour: 5 steps (4 for Agents or when the checklist is gone), spotlight +
card, focus on Next, Escape skips; offered by a "New here?" card on Home and
from page help, never auto-opened (owner-facing reason in MEMORY). Empty
states gained a "why it matters" line; Support's empty state got a real one.

**Acceptance.** Fresh account sees the checklist with correct ticks; each
list page has a guided empty state; every page has help; tour can be skipped
and never reappears.

## Phase 5 - Support access

**Purpose.** Help from the Wasi team is one click away from anywhere.

**Architecture.** A help icon in the top corner next to the theme icon opens a
panel: search help articles (phase 4 content), "Message the Wasi team"
(creates a ticket through the existing `supportTickets` route, with the
current page attached), WhatsApp the support number, my tickets and their
status, support hours. Admin Tickets already exists and receives them.

**Impact map.** `index.html` header, `routes/supportTickets.js` (existing,
add page context field if its schema allows), admin Tickets list.

**Edge cases.** Ticket while offline (error kept in the form), no support
number configured (link hidden), Agent role can raise tickets.

**Built (2026-12-04).** Life-buoy button beside the theme icon (CRM sidebar
header) opens a "Help and support" drawer: search over `help-content.js`
(every word must match; a result opens that page's help on top), "Message the
Wasi team" (opens the existing ticket drawer; the page name goes with it), a
WhatsApp link, support hours, and My tickets (last 5, with status, then "See
all"). Page stored in a new nullable `support_tickets.page` (migration 117,
table-level grant already covers it); admin Tickets shows "From the X page"
under the subject and searches it. Support number: `GET
/api/support-tickets/contact` returns the Wasi Demo Client's connected WABA
`display_phone_number` (same resolver as billing sends), or
`SUPPORT_WHATSAPP_NUMBER` if set; hours only from `SUPPORT_HOURS`; nothing
else about the WABA is returned. Unset or not connected = link/hours hidden.
A failed ticket keeps the text and shows the reason inside the form
(`role=alert`). Search input is `data-no-dirty`, so closing the panel after
searching never asks "discard changes?".

**Acceptance.** Ticket raised from any page appears in admin Tickets with the
page name; help search finds articles; keyboard and screen reader usable.

## Phase 6 - All screens on one system

**Purpose.** Every page follows the same three patterns, so the whole app
feels like one product.

**Architecture.** List pattern (title + actions, filter bar, table, bulk bar,
pagination), detail pattern (header with status and actions, description
list, tabs, side panel), form pattern (sections, field rules, sticky footer,
drawer for 3+ fields). Applied to all 15 CRM views and 14 admin views; the
~480 inline styles in `index.html` replaced by classes; the dark-mode
`[style*=...]` safety net removed once no inline colour remains.

**Impact map.** `index.html`, `admin/index.html`, `app.js`, `admin/app.js`
render functions, every UI test (selectors kept; re-run all).

**Acceptance.** No inline colour styles left; every view passes a visual
check in both themes and at 375px; all UI tests pass.

**Built (2026-12-04).** Every non-state inline style in `index.html` is now a
class (left: 54 `display:none` that JS toggles, which is state, not styling).
`app.js`/`admin/app.js` render code likewise; the only inline colours left
are user data (a tag's chosen colours, the colour-picker swatch) and
data-driven widths. Runtime `.style.color`/`cssText` replaced by classes
(`setTone(el, tone)` for status text). A "phase 6: one system" utility block
at the end of `design-system.css` (layout, text tones, sizes, spacing, rows,
notes, pickers, flow-editor rows, skeleton sizes) replaced the
`[style*=...]` dark safety net, now deleted. Visual review (contact sheets of
every CRM and admin page, light, dark, 375px) found and fixed: Analytics
title under the phone menu button; Template Library rows squeezed into three
columns on phones; "Coming soon" title badges in the display serif; Payments
and Forms empty states without icon/action (now icon + why + one action,
Payments stacks on phones, its fields escaped); the admin Team page's stale
"roles are labels only" warning (roles are enforced since 2026-11-23), now a
note of what each role can do.

## Phase 7 - Marketing site and signup on the same brand (approved 2026-12-04)

**Purpose.** A prospect's first screens (landing, signup, password reset,
verify email, team invite, developer docs, legal pages) still wear the
pre-redesign look: Poppins, bright #4AC959 green, marketing.css's own
palette with 77 hardcoded colours, no dark mode, and a hero mock of the old
inbox. After signing up they land in a CRM that looks like another product.
One look from the first visit to the inbox.

**Architecture.**
- `marketing.css` drops its own `:root` palette and reads the shared tokens
  (`breakpoints.css`, Signature brand: deep emerald #143518 and the logo
  greens, no gold). The 77
  hardcoded colours become tokens. Body font Inter, as in the CRM.
- Buttons, inputs, badges and alerts come from `design-system.css` (the
  six-state premium buttons) instead of marketing's own copies.
- Dark mode: the same no-flash head script and `wasi-theme` key as the CRM
  (a choice made on the site carries into the app), icon toggle in the header.
- Landing hero mock redrawn as the current inbox (emerald sidebar, today's
  chat layout). Still marked "illustrative preview", no real customer data.
- Signup wizard: same steps, fields and `signup.js` logic; restyle only.
- Remove the 11 unreferenced `marketing/img/*.webp` (checked: nothing links
  them). The 2 remaining inline styles are JS-toggled `display:none` (state,
  kept, as in phase 6).

**Impact map.** `marketing/*.html` (10 pages), `marketing.css`,
`marketing.js` (toggle), `signup.js` (Google button theme only), `plans.js`
untouched; no server, API or DB change; Dockerfile unchanged (no new
files). Tests to re-run: `marketingBannersGroup5`, `googleLogin`,
`publicApiDocs`, `hubApiMediaMessages` (docs page), the signup coupon UI
test, `designSystemPhase1`.

**Edge cases.** Google's sign-in button is an iframe Google draws: use its
`filled_black` theme in dark mode, otherwise it stays white. Razorpay's
checkout window is theirs and stays light (accepted). Email links to
verify/reset/invite pages open logged-out: theme must still apply from
localStorage or the OS. Fonts failing to load fall back to system fonts.
`prefers-reduced-motion` respected. SEO tags and page URLs unchanged.

**Acceptance.** No hardcoded hex colour in `marketing.css` except token
fallbacks; every marketing page in dark has no white surface (images,
Google button and QR excepted) and fits 375px in both themes; body text
4.5:1 in both themes (test-enforced like phase 1); signup, Google login,
coupon and docs tests pass; visual check of every page, desktop and phone.

**Built (2026-12-04).** All 9 pages carry the CRM's theme script (identical
copy, before the first stylesheet, test-enforced) and a Light / Dark / System
icon in the header; Signature brand applies on the site too. Fonts: Inter +
Instrument Serif (Poppins removed). `marketing.css`: a token block maps the
old names onto the shared tokens (`--color-primary: var(--brand)`, ...);
hex colours exist only there. Headlines (hero, sections, CTA, legal/auth
titles, docs title, wizard, prices) use the display serif at weight 400;
"customers." in italic logo green. Buttons are design-system's six-state
buttons at the site's 40/48px sizes; on the emerald CTA band and footer the
primary turns bright logo green (scoped token override) so it never vanishes
into the band. Hero mock uses the inbox tokens (`--chat-*`, emerald sidebar
with the active bar). Developer docs: verb badges and the warning note use
status tokens; code blocks stay dark in both themes. Google's sign-in button
(signup and CRM login) draws `filled_black` in dark and redraws on a theme
change. Dark step badges use a muted tile (a near-white tile was the one
dark-mode white surface found in review). 11 unused `.webp` deleted.

## Phase 8 - Accessibility pass, WCAG 2.2 AA (chosen by owner 2026-12-04)

**Purpose.** People who use a keyboard, a screen reader, zoom or high
contrast must be able to run their WhatsApp business in Wasi. Until now
accessibility was checked feature by feature (dialogs, toasts, focus rings)
but never across the whole product, so gaps hid in places nobody re-tested.

**Architecture.** No new UI. Three parts:
1. Automated: axe-core (dev dependency, root `package.json`, not in the
   Docker image) runs the WCAG 2.0/2.1/2.2 A+AA rules on every CRM page,
   admin page and website page, light and dark, plus each CRM dialog and
   drawer opened. First scan (2026-12-04): ~35 distinct problems - 9 selects
   and 3 inputs with no label (template, flow, tag, opt-in, broadcast filter
   fields), 2 icon buttons with no name (show password, flow status), 6 names
   that don't contain the visible text (profile, Filters, chat rows), 10
   low-contrast texts (login link 2.6:1, tag badges 3.6:1, notes/hints in
   faint grey 3.0:1, hero mock placeholder), chart `rect`s with
   `aria-label` and no role, focusable items inside admin chart SVGs, and a
   scrolling table with no keyboard access (admin Audit Log).
2. Keyboard walk: skip link to main content on CRM/admin/site, every nav
   item works with Enter and Space, focus always visible and never lost
   behind a dialog, logical tab order through login, signup and a chat send.
3. Fixes at the shared layer where possible (one label pattern, one faint-
   text token that passes 4.5:1, the chart kit) so new screens inherit them.

**Impact map.** `index.html`, `admin/index.html`, `marketing/*.html`,
`app.js`, `admin/app.js`, `charts.js` (chart marks/roles), `breakpoints.css`
(`--text-faint` values, tag badge colours), `design-system.css`. No server,
API or DB change. Risk: `--text-faint` darkening shifts many captions; UI
tests asserting text or selectors re-run in full.

**Edge cases.** User data colours (a tag's own chosen colour in Settings >
Tags) are the client's choice and stay as chosen; the list/table tag badge
uses the brand tint, whose text token was darkened. Third-party frames
(Google button, Razorpay, Meta signup popup) are out of our control and
excluded from the scan. Decorative SVG/illustrations get `aria-hidden`.

**Acceptance.** axe reports zero WCAG A/AA violations on every CRM, admin
and website page and every CRM dialog, in light and dark (test-enforced, so
it cannot regress); every page has a working skip link; every nav item
opens with Enter and Space; focus is visible on every focusable element
checked; full UI suite passes.

**Built (2026-12-04).** First scan ~35 problems, now zero on every page and
dialog in both themes.
- Labels: 27 `<label>`s gained `for=`; the broadcast status filter and the
  contact tag picker got `aria-label`s; the flow status button has default
  text; the show-password button says "Show/Hide password" and
  `aria-pressed`.
- Names that contain the visible text: profile item (avatar letter hidden,
  ", account menu: log out" for screen readers), "Filters: ..." button, chat
  rows read their own content (unread count gets " unread").
- Contrast: `--text-faint` darkened in every brand to >= 4.5:1 on cards and
  muted surfaces (light #646D67 / #626D66 / #676767, dark #8A958F / #8B998E /
  #8E8E8E); `--color-primary-700` #27772F (tag badges 5.2:1); login link uses
  `--brand-strong` (light); WhatsApp preview placeholder mixes the bubble ink
  85% instead of WhatsApp's own grey; site mock placeholder uses muted.
- Charts (`charts.js`): chart SVGs are `role="group"` (they hold focusable
  parts); the line chart's keyboard plot is a `role="slider"` whose
  `aria-valuetext` reads the date and every value as the arrows move.
- Keyboard: skip link first on every CRM/admin/site page (CRM and admin
  focus the main area in JS, because the URL hash drives their routing);
  every site page now has a `<main>`; admin Audit Log's table scroller is
  focusable; form-template radios 18px with 32px rows (target size).
- `server/test/accessibility.test.js` keeps it: axe on every page and
  dialog, light and dark, plus skip link, Enter/Space nav, visible focus,
  password toggle state.

---

## Out of scope (say if you want them)
- Mobile app changes (it loads the live site, so it gets all of this free).
- React rewrite (rejected: weeks of risk, Astryx charts are preview-only).

## Risks
- Phase 6 touches every screen: done view by view, each with its UI tests.
- The messages index must be created concurrently; if the deploy script
  runs migrations in a transaction, it needs the no-transaction form.
- Two sessions edit some shared files; commits stage only this work.
