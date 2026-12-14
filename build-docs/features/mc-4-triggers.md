# MC-4 Rule triggers (WhatsApp)

Status: built 2026-12-14, migration 135 (tests in TESTING.md). Changes from the draft:
- ad and new_chat fire once per chat (new `automation_rule_runs`, PK rule+chat, written
  only by the engine on the privileged pool, no wasi_app grant); a QR rule fires every
  time its exact message arrives. A claim is released when the rule did nothing.
- Ad clicks: referral `source_type` `ad` or `post` (boosted post). A rule for that ad id
  beats the "any ad" rule. Ad picker = ads seen in `messages.referral`
  (`GET /api/automation-rules/ads`); no ad names from the Marketing API.
- match_mode applies to keyword rules only; source rules store a readable label as
  `trigger` (never matched, never reused as a keyword on edit).
- Deleting a QR code disables its rules (`whatsappTools.js`); the list shows "QR code
  deleted". One rule per source trigger: server 409 + unique index.
- `metaWebhook.js` unchanged: `flowEngine.evaluate` already had the raw message.
- Hub API rules gain `trigger_type`, `match_mode`, `ad_id`, `qr_code`.

## Purpose
Rules start only on keywords (whole word) or the `*` catch-all. ManyChat starts
automations from how the customer arrived: an ad, a QR code/link, opening the chat.

## Architecture
- `automation_rules` gains `trigger_type` (`keyword` default | `new_chat` | `ad` |
  `qr_code`), `match_mode` (`whole_word` default | `exact` | `contains`), `ad_id` (text),
  `qr_code_id` (uuid). Existing rows unchanged (defaults).
- Matching order in `automationEngine.evaluate`: source triggers first (ad, qr_code,
  new_chat - they describe the conversation start), then keyword, then `*`.
  - `ad`: `messages.referral.source_id` equals `ad_id` (or any ad if `ad_id` null).
    Fires once per chat per referral.
  - `qr_code`: the QR's `prefilled_message` equals the inbound text exactly (Meta gives
    no ref id on wa.me links; exact prefilled text is the only signal). UI warns to keep
    QR messages distinct.
  - `new_chat`: Meta `request_welcome`, or first-ever inbound message on the chat.
- Ad picker: list ads already seen in `messages.referral` (no Marketing API needed);
  optional names from the connected ad account if present.
- Rule UI: "When" select with the four types, then the type's fields.

## Impact map
- Migration on `automation_rules` (table-level wasi_app grant - verify).
- `automationEngine.js` (evaluate needs the inbound message's referral + is-first flag:
  pass from `metaWebhook.js`); `metaWebhook.js` call site; `routes/automationRules.js`
  + `validate.js` schemas; Hub API automation endpoints (`apiV1Automation.js`) return
  new fields; `app.js` rule drawer; flow validation unaffected.
- `flowEngine.agentMayAnswer` / AI enqueue logic unchanged (rule handled = silent AI).

## Edge cases
- Ad click + keyword in the same message: ad trigger wins (one rule per message).
- Same ad rule hit again later in the chat: does not refire.
- Customer with an active flow: source triggers do not interrupt it (same as keywords).
- `contains` with a 1-2 letter keyword: UI warns (would match almost everything).
- QR code deleted: rule disabled with a warning, not silently orphaned.
- Duplicate source rules (two rules for the same ad): save refused.

## Acceptance criteria
1. A CTWA referral with a matching ad id starts the configured flow; others don't.
2. A QR's exact prefilled text starts its rule; unrelated text doesn't.
3. `request_welcome` and a first message start the new_chat rule once.
4. exact / contains / whole_word match as specified (table test incl. Tamil text).
5. Old rules behave exactly as before (regression run of automation tests).
