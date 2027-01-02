# Master Plan

Pre-existing app/design work is tracked under `build-docs/design-research/`,
`design-system-discovery/`, `product-discovery/` (not retrofitted here).
This file tracks features built under the global build workflow going forward.

## Proposed 2027-01-02 - Instagram: link clicks, email, next post, shared posts (approved 2027-01-02, steps 1 to 3 built)
- Goal: three things other Instagram tools have: see who opened the link, collect an email, and start on "my next post" or a shared post.
- Out of scope: sending emails, clicks per day, WhatsApp links, a start when someone follows (Meta does not tell us).
- Respects: a count or a check never costs anyone their answer; old automations keep working without an edit; no new Meta permission.
- Build order, each tested, committed and pushed alone: 1 [link clicks](features/instagram-link-clicks.md); 2 [ask for email](features/instagram-ask-email.md); 3 [my next post](features/instagram-next-post-and-shares.md) (built); 4 shared posts, after the check of real shares.
- Migrations: 1 took 181, 2 took 182. 4 takes the next free number on master; unmerged branches with 180-184 renumber when they land. None for 3.
- D1: count WhatsApp and Instagram links too? Recommended: not until tested on a real iPhone and Android.
- D2: where is the email kept? Recommended: on the Instagram chat, with a CSV download.
- D3: shared posts, if Meta's numbers do not match the client's posts? Recommended: only the inbox label.
- Found while planning: the privacy page names Instagram only under Google Sheets, not what Wasi stores from Instagram chats. Added with step 1 as a draft; the wording needs a lawyer.

## Built 2027-01-02 - Payment failure warning and campaign stop, with the UPI step (approved, not deployed)
- Goal: when Meta cannot charge a client (131042), the client and the Wasi team know the same day, and a campaign stops instead of failing for everyone.
- Out of scope: fixing the payment (only the client can, at Meta), blocking API or flow templates, WhatsApp or email to the client. No migration.
- Build order: 1 rule and client notice; 2 admin list and alert; 3 campaign stop; 4 regression.
- Design doc, decisions D1-D3: [payment-failure-warning](features/payment-failure-warning.md).

## Built 2026-12-31 - Campaign scheduling (approved, not deployed)
- Goal: "Send later" in the campaign wizard with a date and India time; change, send now or cancel before it goes out.
- Out of scope: repeating campaigns, per-contact time zones, Hub API scheduling.
- Design doc, decisions D1-D3: [campaign-scheduling](features/campaign-scheduling.md).

## Proposed 2026-12-31 - Instagram: answer a comment by DM, with a file (approved and built 2026-12-31)
- Goal: the closed chat box shows that a comment can still be answered; a file can go with that DM through a "Send me the PDF" button.
- Out of scope: a file directly in the first DM, bulk sending by hand. No migration.
- Build order: 1 closed box; 2 file, server; 3 file, screen; 4 regression.
- Design doc, decision D1: [instagram-dm-from-comment](features/instagram-dm-from-comment.md).

## Built 2026-12-31 - Help bot inside Wasi (approved, not deployed)
- Goal: people using Wasi ask a question in the Help and support panel and get a written answer at once.
- Owner's choice: keyword matching, no AI; every logged-in client. Out of scope: public website, storing questions.
- Build order: 1 answers + matcher; 2 chat in the panel; 3 regression.
- Design doc: [help-bot](features/help-bot.md).

## Parked 2026-12-31 - AI Assistant v2 (not what the owner asked for; safety bugs S1-S10 still open)
- Goal: the LLM assistant answers every question about the business, never talks over a person, and an owner can set it up alone.
- Out of scope: general questions, bookings/payments, voice transcription, vector search.
- Respects: business scope only, consent by Owner/Admin, client's own key, legal gate before real customers.
- Build order: A safety bugs; B better answers + evaluation; C guided setup + teach an answer + file import; D per-account switch, consent, privacy.
- Design doc, decisions D1-D5: [ai-assistant-v2](features/ai-assistant-v2.md).

## Built 2026-12-30 - WhatsApp on/off per account (owner request 2026-12-30)
- `features/whatsapp-admin-switch.md`: an admin switch beside Instagram, for accounts that buy only Instagram. Migration 175.

## Built 2026-12-30 - Calm theme: login, Home, app shell (approved 2026-12-30)
- Goal: a premium, quieter look; Home opens with what needs a person.
- Owner's pick: concept A "Calm" with the leaf panel from concept C. Out of scope: admin, public site, logic, API, DB.
- Doodles on the login and chat screens: built 2026-12-30, see [doodle-background](features/doodle-background.md).
- Design doc, decisions: [calm-theme](features/calm-theme.md).

## Built 2026-12-29 - GIF header templates (approved 2026-12-29)
- Goal: Marketing templates that open with a GIF, from the CRM, campaigns, flows and the Hub API.
- Limits set by Meta: Marketing Messages API only, Marketing category only, MP4 up to 3.5 MB.
- Respects: Marketing Messages stays a per-client admin switch, off by default (2026-11-26).
- Out of scope: `.gif` conversion, GIFs in chat replies, carousel cards, the n8n node's header list. No migration.
- Design doc and live test result: [gif-templates](features/gif-templates.md).

## In progress - Instagram engagement: all that our permissions allow (approved 2026-12-29)
- Goal: keep comments clean, and answer people from links, ads and live videos, with the reason shown
  whenever something did not happen. Existing permissions only.
- Out of scope: follow-to-get-it (Meta forbids), automatic deleting, publishing, insights.
- Build order: 1 hide/delete + clean-up (built 2026-12-29); 2 links, QR, ads (built 2026-12-30); 3 live comments (built 2026-12-30); 4 what happened
  + results (built 2026-12-30); 5 mentions, comments on/off, 6 AI comment suggestions, 7 likes (all built 2026-12-31 as one Comments page; 6 and 7 stay closed until legal approval and App Review).
- `feat/instagram-screens` merged 2026-12-29. Next: live checks.
- Design doc: [instagram-engagement-overview](features/instagram-engagement-overview.md), [instagram-comments-workspace](features/instagram-comments-workspace.md).

## In progress - Sales leads, demo calls and follow-ups in Admin (approved 2026-12-26; all 6 steps built 2026-12-28)
- Goal: track businesses that may buy Wasi, book demo calls, and follow up automatically. For the Wasi team.
- Out of scope: clients' own leads (Lead Ads), NUSI's leads, a refund or trial offer.
- Respects: Meta templates only outside 24 hours, STOP is final, no free-trial claim, billing messages unchanged.
- Build order: 1 Leads page; 2 Google Calendar, reminders and mail from support@ (hold lifted by the owner 2026-12-28); 3 Book a demo page; 4 stage messages and sequences; 5 webinar and survey; 6 reports.
- Design doc, message texts and owner actions: [sales-leads](features/sales-leads.md).

## Built 2026-12-25 - Public website redesign (live since 2026-12-25, 7eb7153)
- Design doc: [website-redesign](features/website-redesign.md). Homepage, signup, API reference, blog, templates, legal and account pages.
- Still open: the owner answers D1-D4 and the "Ask us" number.

## In progress - Small gaps against other WhatsApp platforms (approved 2026-12-25)
1. [excel-import](features/excel-import.md): built.
2. [campaign-follow-up](features/campaign-follow-up.md): built. Follow up with people who read, replied, tapped or were missed.
3. [quality-alerts](features/quality-alerts.md): built. Tell the client when Meta lowers their number's quality.
- All three live since 2026-12-25 (a633ca6).
- [team-logins](features/team-logins.md): plan written 2026-12-31, waiting for the owner. Admin sets email and password; one login form.
- [share-new-chats](features/share-new-chats.md): plan updated 2026-12-31, waiting for the owner. Comes after team-logins.
- [google-sheets](features/google-sheets.md): built 2026-12-26 (migration 168). New enquiries, leads and form answers become rows in a sheet Wasi creates. Waits for the Google secret and deploy.
- After these, each with its own plan and approval. Medium: share new chats out automatically, Google Sheets, HubSpot/Zoho. Large: Shopify orders, several numbers per account.

## In progress - Instagram flow builder (approved 2026-12-25)
- Step 1, safety and reliability, built 2026-12-25: [instagram-safety](features/instagram-safety.md). Next: engine, quick setup, builder, history.
- Step 2, drafts, "Go live" and the engine, built 2026-12-25: [instagram-automation-engine](features/instagram-automation-engine.md). Next: list, quick setup, preview.
- Step 3, list, quick setup, preview, Test, past comments, built 2026-12-26: [instagram-automation-screens](features/instagram-automation-screens.md). Next: the builder, then history.

## Built 2026-12-25 - Partner API: connected Pages and past leads (approved 2026-12-25)
- Design doc: [partner-lead-pages](features/partner-lead-pages.md).

## Built 2026-12-25 - Instagram: send a rule to past comments (approved 2026-12-24)
- Design doc: [instagram-past-comments](features/instagram-past-comments.md).

## Built 2026-12-23 - Instagram plans (owner: "yes, build both plans at those prices")
- See [instagram-plans](features/instagram-plans.md).

## Proposed 2026-12-23 - One flow builder, Zeedra-style (approved 2026-12-23)
- Goal: replace Rules + Bot Flows (two editors) + Sequences screens with one
  Automations page and one builder: triggers inside the flow, 7 everyday steps,
  real WhatsApp bubbles on every step, Checks before Go live, recipes.
- Out of scope: schema changes, engine evaluation changes, new flow settings
  (quiet hours, re-entry), Hub API changes.
- Design doc: `features/unified-flow-builder.md` (+ specs in
  `features/unified-flow-builder/`). Fixes 5 live bugs found in planning.
- Fix plan for every hole (23 fix units in releases A-D, decisions D1-D5): `features/automation-fix-plan.md`
- 1,000 automation test cases (579 survive, 272 fail): fix releases A safety,
  B reliability, C rules first, then the redesign (see design doc).
- Build order (each = tests -> commit + push): 0 baseline, 1 backend + shared
  preview, 2 builder in editor, 3 single-editor cut-over, 4 Automations home +
  recipes, 5 optional step stats.

## Proposed 2026-12-21 - Zeedra on Wasi: partner plan + "Connect with Wasi" (awaiting approval)
- Goal: Zeedra (Sirah partner product) gets WhatsApp sending, templates and
  Facebook lead pull for its tenants through Wasi, instead of building its own
  WhatsApp gateway. Wasi already has every gateway piece except the partner
  onboarding handoff.
- Out of scope: Zeedra's own code (its session plans the switch from
  `graph.facebook.com` to the Hub API); full OAuth access/refresh tokens;
  auto-debit; Instagram for partner tenants.
- Build order (each = design doc -> tests -> commit + push):
  1. `features/partner-plan.md` - ₹2,500 Zeedra plan, Wasi collects, no limit,
     API-only access, Lead Ads on. About 2 days.
  2. `features/partner-connect.md` - partner registry, connect page, consent,
     single-use code, server exchange returning an API key + webhook. About 4 days.
- Zeedra can start on the Hub API with a manually created key before step 2 ships.

## Proposed 2026-12-16 - Blog program, 10 posts a day (awaiting approval)
- Goal: 1,000+ unique, reviewed blog posts on wasi.sirahagents.com, at least 10 a
  day (owner). Readers: Indian SMB owners/marketers; developers for integrations.
- Not 100 a day: Google's scaled-content-abuse policy would hit the whole domain;
  no review possible. Owner agreed to the paced plan 2026-12-16.
- Overview, pace, quality bar, owner decisions D1-D6: `features/blog-program.md`.
- Build order (each = design doc -> tests -> commit + push):
  0. Owner: verify Google Search Console; name byline + about 2 reviewers (D2).
  1. Groundwork (docs): topic map (300 rows, then 1,000+), style guide, facts sheet.
  2. `features/blog-site.md` - /blog pages, date-gated release, sitemap merge.
  3. `features/blog-drafting.md` - Claude draft script + publish checks
     (reviewer, sources, near-duplicate, links).
  4. Pilot + ramp: 2/day week 1, 5/day weeks 2-3, 10/day from week 4.
  5. `features/blog-data-pages.md` - 24 Meta error-code pages, 36 template pages.
- Gate: day 60, under half indexed -> pause and fix weak posts.

## Approved 2026-12-14 - ManyChat parity, "from tag to AI flow" (building; MC-1 to MC-6, MC-7a and MC-7b built)
- Goal: Wasi clients build the same automations ManyChat offers (tags, fields,
  conditions, full step palette, source triggers, drip sequences, Instagram flows, AI
  matching) on WhatsApp first, then Instagram. For existing Wasi clients; no new channels.
- Out of scope: Messenger/TikTok/SMS/Telegram, template marketplace, e-mail channel.
- Gap map and cross-cutting rules: `features/automation-parity-overview.md`.
- Build order (by dependency; each phase = design doc -> tests -> commit + push):
  1. `features/mc-1-flow-tags-fields.md` - add/remove tag, set/clear field; fixes the
     flow "assign tag" that overwrites the primary tag and skips `contact_tags`.
  2. `features/mc-2-flow-condition.md` - if/else on tag, field, opt-in, office hours.
  3. `features/mc-3-flow-steps.md` - media, list, randomizer, go to flow, notify team,
     webhook request; human handoff shows in the inbox.
  4. `features/mc-4-triggers.md` - new chat, from ad, from QR code; exact/contains match.
  5. `features/mc-5-sequences.md` - drip sequences (needs MC-1 actions).
  6. `features/mc-6-instagram-flows.md` - flows on Instagram (own design pass first).
  7. `features/mc-7-ai-in-flows.md` - AI intent triggers + AI step (needs decisions).
- Owner decisions needed before the phase that uses them:
  - MC-7 reverses the recorded 2026-12-07 decision "no AI step in live flows", and must
    sit behind the AI legal gate (SPEC decision 24, `AI_LIVE_ALLOWLIST`).
  - MC-6 changes the flow engine's send layer (WhatsApp-only today): biggest risk.
  - Each phase's migration runs on the shared production DB only after confirmation.
- Estimate: MC-1 to MC-4 about 1-2 days each; MC-5 2-3 days; MC-6 4-6 days; MC-7 3-4 days.

## Approved 2026-12-11 - Meta Lead Ads + Instagram automation (moved from Sirah CRM, building)
- Goal: Wasi clients get Facebook/Instagram lead-form leads and Instagram
  automation (AI DM replies, comment replies, auto DM) next to WhatsApp.
- Scope (owner, 2026-12-11): ad lead pull; Instagram DM auto-reply with AI;
  comment automation; auto DM (comment -> private reply, DM keyword reply,
  story reply/mention -> DM). Branch `feature/meta-social`; merge to master
  only after owner confirmation.
- Defaults taken (owner did not pick; changeable): Instagram AI follows the
  WhatsApp AI legal gate (live only on allowlisted accounts, shadow
  otherwise); no approval workflow (rule replies auto-send within caps);
  Leads shown as a tab in the Ads page.
- Key decision: runs on the approved "Sirah CRM Leads" Meta app (second
  credentials `SOCIAL_*`) on its own webhook URL. `/webhooks/meta` (WhatsApp)
  and its tests stay byte-identical.
- Out of scope: approval workflow, Page-linked DM bot, reports, Sirah's RD
  relay and lead-feed keys (Hub API keys replace them), Sirah historical data.
- Build order (each a tested local commit):
  1. `features/meta-social-foundation.md`: config, social webhook, callbacks.
  2. `features/lead-ads.md`: Pages connect, leadgen ingest, contacts, import,
     Leads tab, Hub API pull, `lead.received` forwarding.
  3. `features/instagram-automation.md`: IG connect + activity page ->
     comment/DM keyword rules + auto DM -> AI DM replies.
  4. `features/meta-social-cutover.md`: re-onboard clients, repoint Meta
     webhooks, verify, backfill, switch off in Sirah after 7 clean days.
- Permissions: all approved 2026-12-11 (Instagram trio + `pages_manage_ads`).
  Moving clients already have Wasi accounts. Outside code: `SOCIAL_*` env on
  the VPS; Meta App Domains and redirect URIs.

## Approved 2026-12-08 - WhatsApp calling phase 2 (built)
- Goal: the business calls the customer from the chat: permission request,
  Call, Call back. Doc: `features/whatsapp-calling-phase2.md`.
- Decisions: Owner/Admin/Manager call, a switch lets Agents; callback
  permission switch default off.
- Live check MANUAL_TESTS #40 (charged by Meta, owner approval at the time).

## Approved 2026-12-08 - WhatsApp calling (phase 1 building)
- Goal: customer calls to the business number ring in the Wasi inbox and are
  answered in the browser (phase 1, inbound only, free). Business-initiated
  calls are phase 2, with separate approval.
- Doc: `features/whatsapp-calling.md`.
- Build order: migration + webhook `calls` handler -> call routes (atomic
  answer claim, Meta pre_accept/accept/reject/terminate) -> browser call bar +
  WebRTC + global ringing poll -> timeline + settings switch.
- Blockers outside code: owner subscribes `calls` in the App Dashboard; a
  non-Coexistence number with a limit of 2,000 or more for the live test.
  Whether Coexistence numbers can use calling is unconfirmed.

## Approved 2026-12-07 - agentic onboarding + agentic flow builder (step 1 built)
- Goal: a client describes what they want; Wasi drafts it. The AI proposes,
  a person applies. It never sends, submits to Meta, activates or consents.
- Docs: `features/agentic-flow-builder.md`, `features/agentic-onboarding.md`.
- Build order: 1 flow builder (one structured-output call, reuses flow
  schemas + `flowValidation`, saves drafts) -> 2 setup-agent core (manual
  tool-use loop, proposals table, shared monthly meter) -> 3 onboarding
  assistant on Home (uses 1 as a tool) -> 4 "change this flow with AI"
  (approved 2026-12-08).
- Not in scope: an AI step that runs inside live flows (SPEC decision 15).
- Decisions (2026-12-07, recommended answers, see MEMORY.md): platform key
  unless the client has their own, Sonnet 5.5, 30 drafts / 60 turns a month,
  demo account first (`AI_BUILDER_CLIENT_IDS`), privacy line drafted.
- Step 1 built 2026-12-07 (`features/agentic-flow-builder.md`). Step 2 built
  2026-12-07 (setup-assistant server core, migration 119). Step 3 built
  2026-12-07 (Home drawer + template/flow/profile/knowledge cards, migration
  120). Step 4 built 2026-12-08 ("Change with AI" in the flow editor, saved as
  a new draft copy; no migration). All four steps built.
- Respects MEMORY/SPEC: no "first agentic" wording; AI consent and the
  AI assistant's BYOK/allowlist untouched; migration number taken at build time.

## Approved 2026-12-01 - professional rebuild on Astryx craft (phase 1 built)
Chart placement approved 2026-12-01 (`features/chart-placement.md`).
Phase 2 built (daily analytics API, IST admin stats, index migration 116).
Phase 3 built (Home landing page, Analytics/campaign/admin charts, Wasi colours).
Phase 4 built (setup checklist, page help, optional tour, guided empty states).
Phase 5 built (help and support panel: help search, ticket with page, WhatsApp, my tickets).
Phase 6 built (all screens on one system: inline styles to classes, dark safety net removed).
Phase 7 built (marketing site + signup on the Signature brand, dark mode, serif headlines).
Phase 8 built (accessibility pass: zero WCAG 2.2 AA axe findings on every page and dialog, skip links, test-enforced).
Full design: `features/pro-redesign-program.md`. Owner chose: port Astryx
into the existing code (no React rewrite), Wasi luxury brand on Astryx craft,
all four areas. Build order: 1 brand + components + style guide, 2 chart kit +
per-day data API, 3 Home dashboard + admin Statistics, 4 first-time guidance,
5 support access, 6 every screen on one system. About 3 weeks.

## Done

- [client-suspension-paywall](features/client-suspension-paywall.md) — built, tested, committed 2026-11-16.
  Triggered by: GV Mart investigation (2026-11-14/16) found `clients.status`
  does not actually gate client access anywhere today, despite admin's
  "Service Off" toggle claiming it does.
- [limited-time-offer-templates](features/limited-time-offer-templates.md) — built, tested (5/5 new, 74/74 regression, 753/767 full suite), 2026-11-16.
  Triggered by: messaging/template competitor audit (2026-11-16). Also
  stood up a local Postgres 17 test DB, closing the previously-documented
  "no TEST_DATABASE_URL" gap (see TESTING.md).
- [carousel-templates](features/carousel-templates.md) — built, tested (7/7 new, 111/111 regression), 2026-11-16.
  Triggered by: the user asking where the carousel from their original
  screenshot was, after realizing only limited-time-offer had been built.
  Scope question (edit UX) resolved: Edit button shown but disabled with
  a tooltip, not hidden.
- Template type picker (no separate feature doc - a UI fix to the
  cross-cutting decision below, not a new Meta capability) — built
  2026-11-16. Triggered by: the user flagging the LTO/Carousel checkboxes
  stacked inside one form as "too congested" once they saw it live.
  Replaces both checkboxes with a 4-card "choose type first" picker
  (Marketing/Utility, Carousel, Limited-Time-Offer, Authentication) -
  `app.js`'s `setTemplateType`/`openCreateTemplateModal`, new
  `#modal-template-type-picker` in `index.html`. The checkboxes still
  exist in the DOM (hidden) so the existing, already-tested mutual-
  exclusion/validation logic reading their state is untouched.

## Approved 2026-11-23 - "build them all" (no new Meta permission needed)

Owner: "okay build them all and for testing give me steps after building".
From build-docs/product-discovery/capability-audit-2026-11.md, in order. One
commit per feature, each with automated tests (Meta faked) and live test
steps added to build-docs/MANUAL_TESTS.md.

1. **Built 2026-11-23** (1-4 and 7 together): Typing indicator + read ticks when staff reply - [whatsapp-quick-wins](features/whatsapp-quick-wins.md)
2. Block a contact - same doc
3. QR codes and short links - same doc
4. Ice breakers, commands, welcome message - same doc
5. **Built 2026-11-23**: Real Meta cost + template analytics - [meta-analytics](features/meta-analytics.md)
6. **Built 2026-11-23**: Ad lead feedback to Meta (Conversions API) - [ctwa-conversions](features/ctwa-conversions.md)
7. Green-tick application - same doc as 1-4
8. **Built 2026-11-23**: Product messages from the Meta catalog - [catalog-product-messages](features/catalog-product-messages.md)
9. **Built 2026-11-23**: Forms with a live data endpoint - [whatsapp-flows](features/whatsapp-flows.md), phase 2

## Proposed (awaiting approval) - placeholder pages, 2026-11-23

Owner asked to "develop" the 5 hidden placeholder pages (Ecommerce,
WhatsApp Flows, Instagram, CTWA, Integrations). They are very different in
size and two are blocked outside engineering, so they are planned
separately, in build order:

1. [ctwa-ads-page](features/ctwa-ads-page.md) - **done 2026-11-23**. small. Server data already
   captured (`messages.referral`, `/api/analytics/ctwa`); UI only + 2
   additive fields. Shows leads per ad, never invented clicks/spend/CPL
   (no Marketing API access).
2. [integrations-page](features/integrations-page.md) - **done 2026-11-23**. small. Real status
   of integrations that already work (webhooks, Zapier, API/MCP, Razorpay
   links). Shopify card marked "Coming soon".
3. **Ecommerce = [woocommerce-integration](features/woocommerce-integration.md), built 2026-11-23** (owner: "Add woocommerce for now"). [catalog-product-messages](features/catalog-product-messages.md) stays listed as Coming soon on the page -
   medium. Becomes the **Ecommerce** page: send product / product-list
   messages from the client's own Meta Commerce catalog. Abandoned-cart
   recovery needs a store integration (Shopify) and is NOT in scope; that
   section is marked "Coming soon". VERIFY: needs `catalog_management`
   permission on the Meta app.
4. [whatsapp-flows](features/whatsapp-flows.md) - **built 2026-11-23, live Meta check pending.** large. Fixed set of
   authored Flow templates (lead form, booking, survey), send + store
   `nfm_reply`. Open question in the doc still needs an answer.
5. [instagram-dm](features/instagram-dm.md) - **on hold (owner, 2026-11-23): stays "Coming soon" until Meta approves the submitted Instagram review.** Medium engineering, blocked
   on Meta App Review + rebasing a 2-month-old branch and renumbering its
   migrations. Engineering can start; going live cannot until Meta approves.

Until each one ships, its page is shown in the nav with a "Coming soon"
badge (no fake data), so the owner's original request is met on day one.

## Built - 2026-12-14 - "Needs a person" alert in Wasi

- [needs-person-alert](features/needs-person-alert.md) - pop-up, sound, desktop
  notification and menu counts when a chat is handed to a person (owner: "if the
  system need a person tag is raised it must give an internal notification", chose
  "In Wasi"). No migration. Live check: `MANUAL_TESTS.md` #66.

## Built - 2026-12-08 - OpenAI as a second AI provider

- [openai-provider](features/openai-provider.md) - built + tested with a
  faked OpenAI (owner: "why only anthropic key? i want to add open AI key",
  "yes build"). Every AI feature (assistant replies, Describe a flow,
  Change with AI, setup assistant) runs on whichever key the account saved:
  `sk-ant-` = Anthropic, other `sk-` keys = OpenAI. No migration. Live check:
  `MANUAL_TESTS.md` #39.

## Proposed (awaiting approval) - earlier

Scope for this batch: messaging/template gaps only (user's explicit choice,
2026-11-16, after a full-CRM audit review — AI Agent/Instagram/Dashboard/
etc. from `product-discovery/missing-feature-candidates.md` stay out of
scope for now).

**Cross-cutting UI decision (applies to all four below)**: the user
explicitly asked that creating/sending a template NOT be one dropdown
inside a single form. Each message type (plain Marketing/Utility,
Carousel, Limited-Time-Offer, Flow, Catalog/Product) gets its own entry
point — a gallery of type cards to pick from first, each opening its own
purpose-built, minimal form (only the fields that type actually needs),
rather than one giant form with conditional fields toggling in and out.
Applies symmetrically on the send side too (composer picks a message kind
first, then gets that kind's own minimal send UI).

- [whatsapp-flows](features/whatsapp-flows.md) — not started. Native
  interactive forms (lead forms, booking, surveys) inside a WhatsApp
  message — competitor-confirmed gap (AiSensy/WATI/Interakt all support
  it), zero support here. One open scope question (fixed template set vs
  full visual Flow-JSON designer) needs an answer before implementation.
- [catalog-product-messages](features/catalog-product-messages.md) — not
  started. Single/multi-product messages referencing a client's own Meta
  Commerce Catalog — competitor-confirmed gap. Deliberately scoped
  narrower than the already-flagged Shopify/e-commerce integration gap
  (no catalog browsing/sync built here, just send-time references to a
  catalog the client manages in Meta Commerce Manager directly). One open
  scope confirmation in the doc.
- [settings-forms-admin-redesign](features/settings-forms-admin-redesign.md) -
  complete 2026-11-21 (approved same day). Owner: Settings, pop-ups and
  admin feel "very basic, all forms". Audited all 35 screens locally plus
  competitor/SaaS research. Layout + visuals only, zero server changes:
  summary-first sections, inline add for 1-2 field lists, right-side drawers
  for 3+ field forms, live WhatsApp previews, admin summary tiles. 6 commits.
- [recently-engaged-segment](features/recently-engaged-segment.md) - complete
  2026-12-08 (approved same day). One-click "Replied in last 7/30/90 days"
  audience in Campaigns + a "last reply within N days" segment condition, to
  cut Meta 131049 held-back marketing sends. `last_inbound_at` backfill
  applied on production the same day (1,640 chats).

- [campaign-variable-check](features/campaign-variable-check.md) - complete
  2026-12-08 (owner: "fix the logic", after campaign test1.4 sent a phone
  number as the appointment time). Smart default per variable, live
  warning, example message on Review, confirm before launching with a
  warning. Flow editor send-template step not changed (follow-up).

- [display-name-change](features/display-name-change.md) - complete
  2026-12-08 (owner: "fix this and we can change them from here"). Real
  name read live from Meta; Owner/Admin request a change for Cloud API
  numbers; approval auto-finishes (PIN reset + re-register). Migration 122.
  Live check pending (MANUAL_TESTS #38).

- [campaign-recipient-review](features/campaign-recipient-review.md) -
  complete 2026-12-08 (owner: "yes build", 30-day cutoff, red unticked).
  Recipient list with colours and tick boxes on the campaign Review step;
  unticked contacts left out on the server.

- [undelivered-login-codes](features/undelivered-login-codes.md) -
  built 2026-12-23 (owner approved): flag, webhook event and Home notice for
  login codes that never arrived. Migration 153. Live check pending (MANUAL_TESTS #82).

- [payment-followup-settings](features/payment-followup-settings.md) +
  [admin-coupons](features/admin-coupons.md) - live 2026-12-31 (contract: admin-billing-spec.md), tests by
  the owner. Order planned: (1) move or skip a reminder date for one month,
  edit schedules, who gets it; (2) coupons in admin; (3) free extras and Rs 0
  coupons; (4) follow-up steps and the "This month" list. Each is its own commit.
