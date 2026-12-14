# AI handover: pause time set by the client, and "want help meanwhile?"

Status: approved and built 2026-12-14 (migration 141), verified locally; live check pending (`build-docs/MANUAL_TESTS.md`).

## Purpose
- Today a handover pauses the AI in that chat for a fixed 2 hours
  (`agentService.flagForHuman`, `igAutomation.flagForHuman`). Owner: the time
  must be set by the client; remove the fixed 2 hours.
- While a chat waits for a person, a customer who keeps writing gets nothing.
  Owner: after N messages in a row with no reply, the AI asks the customer if
  they want its help meanwhile.

## Decisions (owner, 2026-12-14)
- The customer is asked (not the team), on WhatsApp and Instagram.
- Pause time: a setting in Settings > AI Assistant (Owner/Admin): 15 min, 30 min,
  1 h, 2 h, 4 h, 8 h, 24 h, or "Until my team replies". Default 2 h, so nothing
  changes until someone edits it.
- N ("messages in a row") is a client setting, 1 to 5, default 2; "Off" = never ask.

## Facts from the code that shape this
- Only one handover sets the pause: the AI refusing a question outside its
  knowledge (gate 8). Other handovers (window closed, no knowledge, AI error,
  send failed) set "Needs a person" without a pause.
- A person replying from the inbox, assigning or resolving clears "Needs a
  person" (`chatsRepo.markAgentReplyNonFatal`, chats assign/resolve).

## Architecture
- Migration (next free number): `ai_agents.handover_pause_minutes integer null
  default 120` (null = until my team replies), `ai_agents.handover_offer_after
  integer not null default 2 check 0..5` (0 = off); `chats.ai_offer_sent_at` and
  `ig_conversations.ai_offer_sent_at timestamptz`. Table-level grants already
  cover new columns (verify live).
- Pause: `flagForHuman(..., {cooldown:true})` sets `ai_cooldown_until` to
  now + minutes, or `'infinity'` for "until my team replies". Gate 2 treats
  infinity as paused (pg returns `Infinity`; `new Date(Infinity)` is invalid,
  so it gets an explicit check, or the AI would answer). A person replying,
  assigning or resolving clears an infinity pause; timed pauses still lapse on
  their own (SPEC section 6), and the client's mute is untouched.
- Offer, in `aiAgentRunner` when gate 2 stops on `cooldown`:
  - chat has a pending handover, `handover_offer_after > 0`, `ai_offer_sent_at`
    is null;
  - at least N inbound messages after both the handover and the last outbound
    message (any outbound, so the AI's own handover line counts as a reply);
  - every other gate passes with the pause ignored (on, consent, schedule,
    24h window, no human active, under cap);
  - then send buttons: "Our team will reply as soon as they can. Would you
    like me to help meanwhile?" [Yes, please] [I'll wait], button ids
    `wasi_ai_offer_yes` / `wasi_ai_offer_no`; set `ai_offer_sent_at`; log
    `offer_sent` in `ai_gate_log`. Counted in the AI meter only if a model call
    is made (it is not).
  - Asked once per handover: `ai_offer_sent_at` is reset only when a person
    replies, assigns or resolves, so a refuse-again cycle does not nag.
- Answer: in `metaWebhook` before the flow engine, a `button_reply` with a
  `wasi_ai_offer_` id is handled here and never reaches flows or keyword rules
  (a "Yes" keyword rule must not fire on it).
  - Yes: clear `ai_cooldown_until`, keep "Needs a person" (the team still sees
    it), enqueue the AI job for this message; the reply prompt already carries
    the last 6 turns, so it answers what the customer asked while waiting.
  - I'll wait: nothing sent; pause stays.
- Instagram: same rules in `igAutomation` with quick replies (payload ids as
  above) via the existing quick-reply send.
- UI: Settings > AI Assistant "When the assistant hands over" (pause select,
  "Ask the customer after [N] messages" select incl. Off); inbox note shows
  "AI paused until your team replies" for infinity.

## Impact map
| Touches | Risk |
|---|---|
| Gate 2 (`gates.js`) | Infinity must pause, never pass |
| `flagForHuman` (WhatsApp + Instagram) | Same setting both channels |
| `metaWebhook` inbound, before flows | Only our button ids diverted; everything else unchanged |
| `chatsRepo.markAgentReplyNonFatal`, assign, resolve | Clear infinity pause + offer flag in the same statement |
| `aiAgentRunner` | Offer only after the gates; one per handover |
| Settings route/schema (`validate.js`) | Owner/Admin only; values limited to the list |
| Inbox AI note, Settings UI (`app.js`) | Other session is editing app.js (Needs a person pop-up): commit only own hunks |

## Edge cases
- Customer types "yes" instead of tapping: counts as a message, no second offer.
- Offer tapped after the 24h window closed or after a person took over: Yes does
  nothing beyond clearing the pause; gates still decide whether the AI replies.
- "Until my team replies" on a Coexistence number: owner replies from the phone
  are not visible (echoes not subscribed), so the AI stays paused until someone
  replies in Wasi or resolves. Safe direction.
- Yes, then the AI refuses again: hands over again, no new offer until a person
  acts.
- Pilot allowlist and BYOK key rules unchanged: the offer is an AI message and
  only goes where the AI may speak.

## Acceptance criteria
1. A refusal pauses the AI for the client's chosen time; "until my team replies"
   pauses until a person replies, assigns or resolves.
2. Default (no setting change): pause 2 h as today, plus the new offer after 2
   messages.
3. After N customer messages in a row during the pause, the customer gets the
   offer once; with "Off" never.
4. "Yes, please" makes the AI answer; "I'll wait" sends nothing.
5. The offer button reply never triggers a flow or keyword rule.
6. Same on Instagram.

## Built (2026-12-14)
- `services/aiAgent/handoverOffer.js`: button ids, text, `pauseUntilSql`, `PERSON_ACTED_SQL`, `isPaused` (pg reads `infinity` as JS `Infinity`).
- WhatsApp: `agentService.maybeOffer` (gate 2 `cooldown`), `metaWebhook.applyHandoverOfferAnswer` (our button ids never reach flows/rules), `chatsRepo.personActed` on assign/resolve, `markAgentReplyNonFatal` on a human reply.
- Instagram: `igAutomation.maybeOffer` (quick replies), quick-reply payload handled before flows in `automate`, human send and "Mark done" end the pause.
- Settings: `handover_pause_minutes` (15/30/60/120/240/480/1440 or null), `handover_offer_after` (0-5); Owner/Admin only (Manager 403 on these two fields).
- Inbox: "AI paused until your team replies" (WhatsApp note, Instagram badge). The flag `ai_paused_until_person` is added only by the CRM chat routes, not `chatsRepo.list`, so the Hub API conversation rows do not gain a field.
