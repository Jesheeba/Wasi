# MC-6 Instagram: flows, story-mention trigger, DM default reply

## Purpose
Instagram rules send one reply. ManyChat's core Instagram value is comment -> DM ->
multi-step flow (questions, tags, fields). Story mentions and "any DM" can't trigger.

## Architecture (needs its own design pass before build - largest phase)
- The flow engine is WhatsApp-bound: `flowEngine` sends via
  `messagingService.sendChatMessage(chat)` and state lives on `chats`/`contacts`.
  Instagram uses `ig_conversations`/`ig_events` and `instagramService.send`.
- Proposal: a channel adapter (`sendStep(channel, conversation, step)`) with two
  implementations; flow state table gains `channel` + `ig_conversation_id`; IG
  contacts link to `contacts` by a new `contacts.ig_user_id` (or a link table) so tags
  and fields work across channels.
- Steps allowed on Instagram: text, quick-reply buttons (13 max), cards, file, capture
  reply, condition, tag/field actions, delay (7-day DM window instead of 24h), go to
  flow, notify team. Not: templates, forms, lists (no IG equivalent).
- IG rule action `start_flow`; new triggers `story_mention`, DM `*` (once per
  conversation per 24h, like WhatsApp's catch-all).

## Impact map
- `flowEngine.js` (send layer), flow state tables, `igAutomation.js`,
  `instagramService.js`, `contacts` (identity link), both editors (channel-aware node
  palette + validation), flow analytics, AI enqueue (IG AI must stay silent when a flow
  handles the DM - same allow-list rule as WhatsApp).

## Edge cases
- 7-day DM window / 1 private reply per comment / 1000-byte DM limit enforced per step.
- Hourly/daily caps (`ig_settings`) apply to flow sends too.
- Same person on WhatsApp and Instagram: no automatic merge (no shared identifier);
  manual link only.
- Desktop Instagram hides buttons: every button step also sends plain text (MEMORY).

## Acceptance criteria
1. Comment on a chosen post -> private reply -> flow continues on the DM reply.
2. Story mention and any-DM rules fire once as specified.
3. A WhatsApp-only step can't be added to an Instagram flow (validation).
4. All existing WhatsApp flow tests pass unchanged.
