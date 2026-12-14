# MC-6 Instagram: flows, story-mention trigger, DM default reply

Status: complete + verified locally (2026-12-14); live check pending
(`build-docs/MANUAL_TESTS.md` #58, #62). Owner decided 2026-12-14: option A (link via
WhatsApp number) and manual link when the number already belongs to a contact. Built in
two commits: MC-6a Instagram flows (channel, engine, steps, triggers, editors), then
MC-6b linking (Ask for WhatsApp number, inbox link, tag/field/sequence on the linked
contact). An Instagram chat with no linked contact still skips tag/field/sequence steps
(logged, the flow carries on), conditions on contact data read false, and Ask Question
stores nothing.

## MC-6b as built (2026-12-14)
- Migration 138: `flow_nodes.type` adds `ask_whatsapp_number`; `ig_conversations`
  gains `contact_id` (contacts, on delete set null), `whatsapp_phone`, `whatsapp_phone_at`.
- Step "Ask for WhatsApp number" (Instagram flows only, both editors; server refuses it
  on a WhatsApp flow): sends the question (as the private reply when a comment started
  the flow) and waits. Branches: 'always' (a number was given), optional 'timeout' (no
  reply in `timeout_minutes`, or a second answer that isn't a number). Reply parsing
  (`igFlowSteps.parseWhatsappNumber`): first number-like run; an Indian 10-digit mobile
  gets 91; with "+"/"00" typed 10-15 digits, else 11-15 (a bare 10-digit non-Indian
  number is not guessed). Not a number: asked again once (`retry_body` or a default),
  then 'timeout', or the run ends when there is no 'timeout' branch.
- Linking (`igFlowSteps.captureWhatsappNumber`): the number is always saved on the chat.
  New number -> contact created (name = Instagram handle, opt-in unknown, no consent
  event) and linked. Number already a contact (exact, or its 10-digit typed copy) -> not
  linked. Chat already linked -> link kept (the new number is only saved).
- `igFlowSteps.contactFor` returns the linked contact (read fresh), so tag / field /
  sequence / condition / Ask Question steps act on it; the steps after the question in
  the same run already use the new contact.
- Inbox: `GET /api/instagram/conversations/:id` adds `contact`, `whatsappPhone`,
  `suggestedContact` (the contact the number belongs to, when not linked) and `flow`
  (active run). `PUT /api/instagram/conversations/:id/contact {contactId|null}` links or
  unlinks (any inbox role, contact must be this client's, audit_log
  `ig_contact_linked`/`ig_contact_unlinked`). Thread header: "In bot flow: <name>",
  "WhatsApp contact: <name> (+number) [Unlink]" or "They gave ..., which belongs to your
  contact <name> [Link to <name>]".
- Instagram flows refuse a Delay over 23 hours (`instagram_delay_too_long`). Deviation:
  the design said "warned"; flow validation has no warning level (every issue blocks
  activation), and a longer wait means the next message can't be sent.
- `contactMerge` moves `ig_conversations.contact_id` to the kept contact.
- Tests: `server/test/mc6bInstagramContactLink.test.js` (10, embedded Postgres),
  `server/test/mc6bInstagramContactLinkUI.test.js` (2, browser). AC3 -> "Instagram only"
  tests (server + both editors); AC4 -> new-number, existing-number and link-refusal
  tests + inbox UI test; edge cases -> re-ask, quiet end, kept link, contact delete,
  merge, runner timeout tests.

## MC-6a as built (2026-12-14)
- Engine: no context object. `flowEngine.runSteps` hands Instagram runs to
  `services/igFlowSteps.executeNode`; everything else (conditions, randomizer, webhook,
  go to flow, delay, CAS, runner) is shared. Flow state and events carry
  `ig_conversation_id` instead of `contact_id` (`subjectOf`). Migration 137.
- A send step that went as a comment's private reply returns `pause`: the run rests on
  it and the DM back continues it (`reply_received` event).
- WhatsApp rules refuse an Instagram flow; Go to Flow refuses another channel (editor
  lists only same-channel flows, runtime stalls if it changed); AI flow builder "Change
  with AI" refuses Instagram flows.
- Rule list shows the flow and "(draft, will not run)" when it is not active.
- Not built in MC-6a: the over-23h delay check, the inbox flow badge and "Ask for
  WhatsApp number" (all built in MC-6b, above).
- Tests: `server/test/mc6InstagramFlows.test.js` (12, API + engine on embedded
  Postgres), `server/test/mc6InstagramFlowsUI.test.js` (3, browser). AC1 -> comment test;
  AC2 -> story mention and "*" tests; AC3 -> channel tests (both editors, server); AC5 ->
  cap/pause test (the window is enforced by `instagramService.refusal`, unchanged);
  AC6 -> regression run (TESTING.md). AC4 is MC-6b.

## Purpose
Instagram rules send one reply. ManyChat's core Instagram value is comment -> DM ->
multi-step flow (questions, buttons, tags). Story mentions and "any DM" can't trigger.
For Wasi the strongest version is comment -> DM -> ask for the WhatsApp number ->
WhatsApp contact (and MC-5 sequence), because WhatsApp is where Wasi's clients sell.

## Facts that shape the design (checked in code, 2026-12-14)
- `contacts.phone` is NOT NULL and unique per client (migration 003). An Instagram
  person has no phone, so there is no `contacts` row to hang flow state, tags or
  fields on.
- The flow engine is WhatsApp-bound: state in `contact_flow_state` (contact_id NOT
  NULL, one active flow per contact), events in `flow_events` (contact_id NOT NULL),
  every send through `messagingService.sendChatMessage(chat)`.
- Instagram: `ig_conversations` (one per account + IG user), `ig_events`, `ig_sends`,
  sends through `instagramService.send`, which already refuses what Meta refuses.
- DM window is **24 hours** after the person's last DM / story reply (the 7-day human
  agent tag needs App Review and is not built; the earlier draft said 7 days).
- A comment gets exactly **one private reply, text only, within 7 days**. Nothing more
  can be sent until the person DMs back.
- Quick-reply buttons: max 13, 20 characters each; a tap arrives as a DM whose text is
  the label (and `message.quick_reply.payload`). Desktop Instagram hides buttons.
- DM text: 1000 bytes (about 330 Tamil characters).
- Caps: `ig_settings.hourly_cap` / `daily_cap` count `ig_sends` with source rule/ai.
- Instagram is still behind `SOCIAL_CLIENTS` and Meta review; nothing here widens that.

## Decision (owner, 2026-12-14): who is the "contact" on Instagram
Chosen (A): an Instagram conversation can be **linked** to a WhatsApp contact
(`ig_conversations.contact_id`, nullable). A new flow step "Ask for WhatsApp number"
captures a number and:
- new number -> creates the contact (opt-in left `unknown`, no consent recorded) and
  links it;
- number already belongs to a contact -> **not linked automatically** (anyone can type
  someone else's number); the number is saved on the conversation and the inbox offers
  "Link to <name>" for a person to confirm.
Tag / field / sequence steps on Instagram act on the linked contact; with no link they
are skipped and logged (the flow continues). Conditions on tags/fields read the linked
contact; no link = the check is false.

Alternatives considered:
- (B) Make `contacts.phone` nullable and create a contact per Instagram person. Tags and
  fields work everywhere at once, but every phone-assuming path (broadcasts, segments,
  CSV, Hub API, consent, sequences, contact UI, AI) must handle phoneless contacts. Too
  wide for one phase; easy to get a send to a null number.
- (C) No tags/fields on Instagram in v1: messaging-only flows. Smallest, but drops the
  capture-and-convert value that is the point of the phase.

## Architecture (assuming A)
- `automation_flows.channel` ('whatsapp' default | 'instagram'), chosen at creation,
  never changed. Rules start only flows of their channel; Go to Flow only same channel.
- Flow state: `contact_flow_state.contact_id` becomes nullable, new
  `ig_conversation_id` (FK ig_conversations, cascade), check exactly one is set, second
  partial unique index "one active flow per IG conversation". Same table, same
  flowRunner, same CAS `advance`. `flow_events` gets the same pair.
- Engine: a small **channel context** passed instead of `(contact, chat)`:
  `{ channel, subject, contact|null, chat|conversation, send(step) }`. The WhatsApp
  context wraps today's calls unchanged; the Instagram context maps steps to
  `instagramService.send` (source `flow`). `runSteps` / `executeNode` keep their logic;
  only the send and "who" lookups go through the context.
- Instagram steps: Send Text, Buttons (-> quick replies; body also lists the options as
  text for desktop), Ask Question (capture -> Instagram answer stored on the conversation,
  or a contact field when linked), Ask for WhatsApp number (new), Send Media (image /
  video / file by https link), Condition, Delay (warned over 23h: window), Randomizer,
  Go to Flow, Notify Team (email + "needs a person"), Hand off, Add/Remove Tag,
  Set/Clear Field, Add to / Remove from Sequence, Webhook, End.
  Not on Instagram: Send Template, Send Form, Send List (no equivalent).
- Button matching on Instagram: quick-reply payload = button id; a typed reply equal to a
  button label (case-insensitive) also matches (desktop users).
- Triggers (`ig_rules`): action `start_flow` (flow_id, Instagram flow, active); new
  applies_to `story_mention`; DM / story reply keyword `*` = catch-all, once per
  conversation per 24h, never inside an active flow.
- Comment start: the first sending step goes as the **private reply** (validation: a
  flow used by a comment rule must start with Send Text or Ask Question, text only); the
  flow then waits for the person's DM, which continues it.
- `ig_sends.source` gains `flow`; flow sends count toward the hourly/daily caps but not
  the 10-minute per-person rule limit. Over a cap -> the step is skipped and logged, the
  conversation flagged "needs a person".
- AI on Instagram: runs only when no flow is active and no rule matched (same
  allow-list rule as WhatsApp: an active flow that recognised nothing keeps the AI silent).
- Editors: the flow's channel picks the palette in both editors; validation refuses
  WhatsApp-only steps in an Instagram flow and vice versa ("Ask for WhatsApp number" is
  Instagram-only).

## Impact map
- `flowEngine.js` (context refactor: biggest risk; every WhatsApp flow test must pass
  unchanged), `flowRunner.js`, `contactFlowStateRepo.js`, `flowEventsRepo.js`.
- `flowValidation.js` (channel rules), `routes/automationFlows.js` (channel on create,
  flow list filter), `aiFlowBuilder.js` (WhatsApp only; refuse instagram flows).
- `igAutomation.js` (flow evaluation before rules, start_flow, story_mention, `*`),
  `instagramService.js` (source flow, quick-reply payload id), `routes/instagram.js`
  (rule schema, link-contact endpoint), `validate.js` (ig rule schema).
- `automationEngine.js` / WhatsApp rules: refuse an Instagram flow.
- Migration: flows.channel, flow state + events columns, ig_conversations.contact_id +
  captured phone, ig_rules (action/applies_to checks, flow_id), ig_sends.source check.
- UI: new-flow channel choice, both editors' palettes, IG rule drawer (Start a flow,
  Story mention), IG inbox (linked contact, "Link to" button, flow badge).
- Sequences (MC-5): enrol from an IG flow uses the linked contact.

## Edge cases
- Window closed mid-flow (delay or slow reply): the send is refused by
  `instagramService.refusal`, recorded as skipped, flow stalls with the reason.
- Private reply already used for that comment (second rule / retry): skipped, no flow.
- Same person comments twice: one active flow per conversation; the second comment
  does not restart it.
- Account disconnected: sends skipped, flow stalls, no retries.
- Deleting a linked contact: link set null; the conversation stays.
- Typed number invalid: Ask for WhatsApp number re-asks once, then follows its timeout /
  "no" branch.
- Concurrency: the same CAS + partial unique index as WhatsApp.

## Acceptance criteria
1. Comment on a chosen post -> private reply -> flow continues on the DM reply.
2. Story mention and any-DM rules fire once as specified.
3. A WhatsApp-only step can't be added to an Instagram flow (validation), and the
   reverse.
4. A new WhatsApp number from an IG flow creates and links a contact; an existing one is
   only offered for manual linking; tag steps act on the linked contact only.
5. Flow sends respect the 24h window and the hourly/daily caps.
6. All existing WhatsApp flow tests pass unchanged.
