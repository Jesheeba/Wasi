# Instagram automation: connect, AI DM replies, comment rules, auto DM

Supersedes `instagram-dm.md`. Branch `feature/instagram-phase-1` (Page-linked)
is not landed. Ported in part from Sirah's Unified Login desk (`lib/ig-*`).

## Purpose
Answer a client's Instagram audience automatically: AI replies to DMs from the
client's own business knowledge, keyword replies to comments, and DMs to people
who comment a keyword or reply to a story. People see what was sent and take
over when the AI hands off.

## Why Unified Login
Gives `comments`, `mentions`, `messages` webhooks without a Facebook Page and a
never-expiring token, on the approved permissions `instagram_basic`,
`instagram_manage_comments`, `instagram_manage_messages`.

## Architecture
### IG1 Connect + activity page
- Dialog `facebook.com/dialog/oauth?client_id&config_id=SOCIAL_IG_CONFIG_ID`,
  signed state. Callback: `oauth/access_token` -> `me/assigned_instagram_accounts`
  -> `POST {ig_user_id}/subscribed_apps?subscribed_fields=comments,mentions,messages`.
- `ig_accounts`: client_id, ig_user_id UNIQUE, username, access_token_encrypted,
  status `active|expired|revoked`. Graph error 190 -> `expired` + reconnect banner.
- `ig_conversations` (one per IG user per account): last_inbound_at,
  ai_muted, ai_cooldown_until, ai_handover_reason/at, last_agent_reply_at
  (same meaning as the WhatsApp `chats` columns the AI gates read).
- `ig_events`: kind `comment|mention|dm|story_reply|story_mention`,
  provider_id UNIQUE per account, author id/handle, text, media_id, parent_id,
  occurred_at, raw. Own-account items stored, never acted on.
- `ig_sends`: event_id, conversation_id, channel `public|private|dm`, body,
  source `rule|ai|human`, rule_id, status `sent|failed|shadow|skipped`,
  reason, provider_id, sent_by. One row per outbound attempt; a partial
  unique index allows one sent private reply per comment.
- `send()` checks first (DM 24 h window, private reply 7 days + once,
  length limits) and records a `skipped` row with the reason; it never throws.
  A human send clears the handover. New, not-own events run `NEW_EVENT_HOOKS`
  (IG2/IG3 plug in here); a hook error is logged, the webhook still answers 200.
- Page `#view-instagram` (replaces placeholder): connect card, conversations
  list with "needs a person" filter, thread (events + sends), manual reply box
  (for handover), mute AI per conversation. Built (IG1): Reply publicly / Reply
  in DM on comments, DM box disabled when the 24 h window is closed, Mark done,
  Agents read and reply but cannot connect or disconnect.

### IG2 Comment rules + auto DM
- `ig_rules`: applies_to `comment|dm|story`, ig_media_id (optional),
  keywords[] (or `*` for comments only), action `public_reply|private_reply|both|dm_reply`,
  reply_text, dm_text, enabled, priority.
- `ig_settings` (per client): auto_paused, hourly_cap 30, daily_cap 200,
  blocklist[], ai_enabled.
- Matching reuses `automationEngine.matchesTrigger`. Runs only on newly
  ingested events. Blocklist hit -> no auto reply, flag "needs a person".
  One rule reply per event; same author at most once per 10 min; caps.
- Sending: `{comment}/replies` (public), `{ig_user}/messages` with
  `recipient.comment_id` (private reply, once, <= 7 days) or `recipient.id`
  (DM, <= 24 h after the user's last DM). Window re-checked at send time.
- Rules editor on the Instagram page (post picker via `{ig_user}/media`, test box).
  Owner/Admin/Manager.

### IG3 AI DM replies
- Runs only when no DM rule matched (same order as WhatsApp: rules first, AI after).
- Reuses `services/aiAgent/{prompt,model,knowledge}` and the client's
  `ai_agents` row (same key, knowledge, consent, monthly cap, model). New
  `services/aiAgent/igAgentService.js` mirrors `agentService.handleJob` with an
  Instagram conversation and Instagram send.
- Gates: same `gates.decide` inputs mapped from `ig_conversations`
  (window, mute, cooldown, human active, cap, rate). Pilot gate: Instagram has
  no phone, so allow only clients listed by id in a new `AI_IG_LIVE_CLIENTS` env;
  everyone else runs in shadow (logged in `ig_sends` as `shadow`, never sent).
- Refusal token -> handover message, conversation flagged "needs a person",
  cooldown 2 h. Usage counted on the same `replies_used` meter.
- Job queue: reuse `ai_jobs` if its schema allows a non-chat job, else a small
  `ig_ai_jobs` table. Decide while reading `aiAgentRunner` during IG3.

## Impact map
- `/webhooks/meta-social` dispatch (foundation).
- `services/aiAgent/*`: reuse only; `agentService.js` and WhatsApp gates unchanged.
- `automationEngine.matchesTrigger`: reuse only.
- `index.html` nav + `#view-instagram`; `comingSoonPages.test.js` drops Instagram.
- `server/src/index.js`: send runner (and AI runner hook).
- `ai_agents.replies_used` now shared by both channels (documented in UI).

## Edge cases
- Duplicate webhook -> one event, one reply.
- Reply to own comment / echo -> ignored (no loops).
- DM after 24 h / second private reply -> refused, logged with reason.
- Caps reached or paused -> nothing sent, event shows "not sent: limit".
- Account disconnected while queued -> sends fail "account disconnected".
- Comment deleted before send -> failed, logged.
- AI model error -> one retry then handover. Never sends the refusal token.
- Non-role accounts: needs Advanced Access (approved 2026-12-11); confirm live.
- Which secret signs Unified Login webhooks: confirm on first live connect.

## Acceptance criteria
1. Connect stores an encrypted token, subscribes 3 fields; another client cannot take the same account.
2. Signed comment / DM / story fixtures create one event each; replay creates none.
3. Comment keyword rule: public reply and/or private reply sent once; second private reply refused.
4. DM keyword rule replies within 24 h; outside 24 h refused.
5. Caps, pause, blocklist and 10-min author limit respected.
6. AI: answers a DM from knowledge on an allowlisted client; shadow-only for others; refusal -> handover.
7. WhatsApp AI, rules and webhook tests unchanged and green.
