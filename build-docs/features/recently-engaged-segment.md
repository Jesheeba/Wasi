# Recently engaged audience (Campaigns)

Status: complete + verified locally 2026-12-08 (approved same day); live check
pending (`build-docs/MANUAL_TESTS.md` #34). Backfill applied to production
2026-12-08: 1,640 chats filled, 0 left fillable.

## Purpose
Meta holds back marketing messages (error 131049) more often for people who
have not engaged recently. Production, last 30 days: Leaders Connect 573 of
2,952 sends held back. Sending marketing to people who wrote in recently
loses fewer messages. Today a client cannot target "people who replied in
the last N days" at all: segments only filter on tag, attribute and opt-in.

## What the client sees
- Campaigns > New campaign > Audience > By Segment: three one-click chips,
  "Replied in last 7 days / 30 days / 90 days". A click creates (or reuses,
  by name) a saved segment `Replied in last N days` and selects it, with the
  live match count shown. It always re-evaluates at launch time (segments
  are dynamic), so the same segment stays correct next week.
- The segment builder gains a condition "Last reply ... within N days", so
  it can be combined with tags (e.g. tag = VIP AND replied in last 30 days).

## Architecture
- New segment condition `{ field: 'last_reply', op: 'within_days', value: N }`,
  N integer 1-365 (`validate.js` `segmentConditionSchema`).
- `segmentFilter.js` compiles it to
  `exists (select 1 from chats ch where ch.contact_id = contacts.id
   and ch.client_id = contacts.client_id
   and ch.last_inbound_at >= now() - make_interval(days => $n))`.
  N is a bound parameter, never concatenated.
- Source of truth: `chats.last_inbound_at` (migration 086, written by
  `chatsRepo.insertInbound` on every inbound message).
- No migration. No new route: chips call the existing
  `POST /api/contact-segments` (create) and `/preview`.

## Data prerequisite (production write, needs owner OK)
1,640 chats have inbound messages but `last_inbound_at` null: the backfill
script `server/scripts/backfill-last-inbound-at.js` was never run with
`--apply` after migration 086 (2026-10-24). Their last inbound is Jul-Oct
2026, so the 90-day chip would undercount without it. Run: dry run first,
then `--apply` (re-runnable, only fills nulls, never overwrites).

## Impact map
- `utils/validate.js` segment schema: new union member; old saved segments
  unaffected.
- `utils/segmentFilter.js`: new branch; existing branches unchanged.
- `routes/contactSegments.js` preview/create and `routes/broadcasts.js`
  segment audience (`broadcastRecipientsRepo.createFromSegment`): both call
  `compileFilter`, so they pick the condition up with no change. Risk: query
  cost on large clients - bounded by the existing 5 s statement timeout.
- `app.js` segment builder (`segmentConditionTargetHtml`,
  `addSegmentConditionRow`, `collectSegmentFilterFromUI`) and `index.html`
  By Segment section.
- Broadcast runner still skips opted-out contacts; this filter does not
  replace consent checks.

## Edge cases
- Contact with no chat, or chat never received an inbound: not matched.
- Contact with several chats (8 in prod): matched if any chat qualifies.
- Chat with no contact (1 in prod): cannot be targeted, as today.
- N outside 1-365, non-integer, string: 400 from the schema.
- Chip clicked twice: reuses the existing same-name segment, no duplicate.
- A team member renames the auto segment: next click creates a new one
  (matching by name only, by design - simple and visible).
- Zero matches: chip still selects it; the count says 0 and Launch shows
  the existing "no recipients" error.

## Acceptance criteria
1. `last_reply`/`within_days` condition validates N 1-365 integer only.
2. Preview count equals contacts with a chat whose last inbound is within N
   days, scoped to the client.
3. Combined with a tag via AND/OR gives the correct intersection/union.
4. Each chip creates or reuses `Replied in last N days`, selects it, shows
   the count; no duplicate on a second click.
5. Launching a campaign on it creates recipients only for matching contacts.
6. Another client's chats never affect the count.
7. Existing tag/attribute/opt-in segments behave exactly as before.

## Not in scope (owner, 2026-12-08)
Auto-retry of held-back sends, pausing repeatedly held-back contacts, and a
"held back by Meta, not charged" note were proposed and not accepted.
