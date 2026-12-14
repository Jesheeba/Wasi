# ManyChat parity - overview (approved 2026-12-14; MC-1 to MC-7 built and verified locally the same day, live checks in MANUAL_TESTS)

Owner asked: plan the rules and everything else ManyChat has, then build "from tag to AI
flow". This file is the gap map; each phase has its own doc (`mc-<n>-*.md`).

## Gap map (checked in code 2026-12-14)

| ManyChat | Wasi today | Phase |
|---|---|---|
| Tags on contacts | Yes (multi-tag, bulk) | - |
| Flow "Add tag" | Writes the PRIMARY `contacts.tag_id` only (replaces it, never touches `contact_tags`) | 1 (bug fix) |
| Flow "Remove tag", "Set field", "Clear field" | No | 1 |
| Condition (if/else on tag, field, opt-in, time) | No (edges only branch on button/keyword/timeout) | 2 |
| Randomizer (A/B split) | No | 3 |
| Start another flow | No | 3 |
| Send image/video/document, list message | No (text, buttons, template, form only) | 3 |
| Notify team member | No (`human_handoff` is a no-op) | 3 |
| External request (webhook, map response to fields) | No | 3 |
| Keyword match modes (exact / contains / whole word) | Whole word only | 4 |
| Trigger: new chat opened (welcome) | Only via text "Opened the chat" | 4 |
| Trigger: from a specific ad | No (`messages.referral` saved, never read) | 4 |
| Trigger: from a QR code / link | Only via prefilled-text keyword | 4 |
| Sequences (drip over days) | No | 5 |
| Instagram rule starts a flow; story-mention trigger; DM default reply | No (IG rules send one reply) | 6 |
| AI intent matching on triggers | No | 7 |
| AI step inside a flow (answer / classify / extract) | No; MEMORY 2026-12-07 says out of scope | 7 |

Not planned (no value for Wasi's market or no API): Messenger, TikTok, SMS, Telegram
channels; template marketplace; ManyChat's own e-mail channel.

## Cross-cutting rules
- Two editors must both support every new node: List view (`app.js`/`index.html`
  `#modal-bot-flow-editor`) and the embedded React editor (`flow-editor/src/*.jsx`).
  One shared validator (`server/src/services/flowValidation.js`).
- Every new `flow_nodes.type` / action kind / `flow_events.event_type` widens the CHECK in
  a migration (migration 067 precedent). Next free number at build time (CLAUDE.md).
- Migrations run on the shared production DB only after owner confirmation.
- No WhatsApp send in tests or verification without asking (memory rule); Meta is
  stubbed; live checks go to `build-docs/MANUAL_TESTS.md`, demo account to 9092766740.
- Every outbound send keeps going through `messagingService.sendChatMessage`
  (24h window, consent, template approval guards stay in force).
