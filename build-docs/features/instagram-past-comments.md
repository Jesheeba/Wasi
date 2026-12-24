# Instagram: send a rule to people who already commented

Status: approved 2026-12-24 (owner: "yes, build them all"), D1-D3 as recommended. Built and verified locally 2026-12-25; live check `build-docs/MANUAL_TESTS.md` #90.

## Purpose
A comment rule runs only when a new comment arrives. People who commented before
the rule existed get nothing, and the only way to reach them is "Reply in DM", one
by one. This adds a button that runs a comment rule on those earlier comments.

## Meta's limits (docs read 2026-12-24)
- One private reply per comment, within 7 days of it. More messages only after the
  person answers, within 24 h of their answer.
- 750 private replies an hour per account on posts and reels. Wasi's own caps are lower.
- Live-video comments: private reply only during the broadcast.
- The two pages read (private-replies, overview) have no rule against bulk or late
  private replies. Developer Policies and the automated-chats page were NOT read:
  read them before building.

## What the client sees
1. Instagram > Rules: each comment rule gets "Send to past comments".
2. A drawer lists matching comments from the last 7 days: person, comment, age, and
   for those left out, why. Everyone who can be sent to is ticked; untick to exclude.
3. It shows the message or flow that will go out, the count, the expected finish time
   and how many comments will pass 7 days before their turn.
4. "Send to N people" asks for confirmation. Nothing is sent before that.
5. The rule row shows progress ("42 of 120 sent, 6 skipped") and a Stop button. Each
   message also appears in that person's inbox thread, as rule replies do today.

## Who is left out (checked for the list, and again just before each send)
- Comment older than 7 days, or on another post than the rule's.
- Comment does not match the rule's keywords, or has a blocked word.
- Comment already answered publicly or in DM, by a rule, a flow or a person. A comment that
  is itself a reply in a thread: also when we later named its writer (@handle) there.
- Person already got this rule, is in a flow now, or is in the middle of another rule's
  messages (asked for their number in the last 24 h, or a reminder is still to come).
- Person your team has replied to since the comment.
- Several matching comments by one person: only the newest is used. If a newer one was
  answered, interrupted or is being sent, the older ones are left out too.

## Architecture
- Runs the rule through the existing `igAutomation.runRule`, so message text, flows,
  files, rotating replies and send checks are the same code as for a new comment.
  Works for every comment action: public reply, DM, both, start a flow.
- New `services/igPastComments.js`: `eligible(clientId, rule)` + a runner (30 s tick,
  atomic claim, one try/catch per item, same shape as `sequenceRunner`), started in `index.js`.
- Tables (next free migration number at build time; 159 is taken on origin/master),
  both with client_id, RLS and a wasi_app grant:
  - `ig_past_runs`: rule_id, status running/done/stopped, reason, created_by, times.
    One running run per client.
  - `ig_past_run_items`: run_id, event_id, status pending/sending/sent/skipped/failed,
    reason. Unique (run_id, event_id).
- Routes (Owner/Admin/Manager, as for rules):
  - `GET /api/instagram/rules/:id/past-comments`: the list.
  - `POST` same path `{ eventIds, confirm: true }`: server keeps only ids that are still
    eligible, max 1,000; writes an `audit_log` row.
  - `POST /api/instagram/past-runs/:id/stop`.
- Pacing: a run may use at most HALF of the hourly and daily automatic-reply limits
  (default 30/200, so 15 an hour and 100 a day). The other half stays free for new
  comments and for flow steps after someone answers: a flow that hits the cap stops.
  Follow-ups to the same person after their send (file, number question, invitation,
  reminder, later flow steps) count in the run's half. "Both" uses two sends per person. Oldest comment first, since it expires first.
- Limit reached = the item waits. It must be checked BEFORE `runRule`, which records
  a skipped send instead of waiting.
- Result is read from `ig_sends` for that comment, not from `runRule`'s return value:
  a flow whose first message failed still returns "started".

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `igAutomation.js` | live comment rules | export `runRule`; replies to one person go one at a time (in-process queue, one server process) |
| `ig_sends` caps | live replies starved | half-limit rule, tested |
| `flowEngine.startFlow` | second flow for one person | existing one-active index; skipped with reason |
| `routes/instagram.js`, `app.js` rules table | rule edit/delete | rule delete stops its run ("The rule was deleted."); the run is kept (`rule_id` null) so its sends still count in the share |
| `index.js` runners | shared database polled by production | tests call the item function, never `tick()` |

Base: origin/master (`ab7583f`), which is ahead of the local checkout, and there is
uncommitted automation work in `flowEngine.js` and `instagramService.js`. Build in a
separate worktree.

## Edge cases
- Rule off, or its flow not active: button disabled with the reason; a run already
  going stops with it.
- Flow whose first step is not Send Text or Ask Question: refused up front (a private
  reply is text only).
- Automatic replies paused, Instagram disconnected or account unpaid: run waits;
  comments that pass 7 days meanwhile are skipped with that reason.
- Rule edited during a run: later sends use the new text.
- Comment deleted, or on a live video: Meta refuses, item failed with its message.
- Server restarts mid-send: that item is marked failed ("check the thread"), never
  retried, so nobody gets a public reply twice.
- Two managers press Send together: the second gets 409.
- DMs typed in the Instagram app are not visible to Wasi, so those people are not left out.

## Acceptance criteria
1. Listing sends nothing; POST without `confirm: true` is 400.
2. A matching 2-day-old comment gets the rule's DM once; pressing again sends nothing.
3. A start-flow rule sends the flow's first message and continues when they answer.
4. Each reason in "Who is left out" has a test, both for the list and at send time.
5. A run never uses more than half of either limit; a new comment is still answered.
6. Stop leaves pending items unsent; a restart resumes a running run.
7. Another client's rule, comment ids or run: 404 / ignored. Agent role: 403.
8. Existing Instagram rule, flow and file tests still pass.

## Build order
1. Comments already in Wasi: everything above. One feature, one commit.
2. Comments from before Instagram was connected (separate, after a live check):
   - Read-only check first: does our token return `from.id` on
     `GET /{media}/comments`, and is it the same id the webhook sends?
   - The API gives 50 per query, newest first, no date filter, top-level only: page
     until 7 days back. Any-post rules look at the newest 50 posts.
   - Store as `ig_events` without running automation, and without moving old threads to
     the top of the inbox. Import only comments older than 5 minutes: importing one before
     its webhook arrives would make the live rule skip it as already seen.

## Out of scope
Comments older than 7 days in DM, repeat messages to the same people, scheduling,
sending hours, Facebook comments, WhatsApp.

## Owner decisions
- D1: share of the reply limits a run may use. Recommended: half.
- D2: a "both" rule also posts its public reply under old comments. Recommended: yes,
  same as for a new comment.
- D3: build part 2? Recommended: part 1 first, then the check.

## Policy check (2026-12-24)
- Developer Policies 5.2: DMs need opt-in; 5.4: heavy negative feedback can limit the app.
  No rule against sending within the 7 days or in a batch. Instagram's "Automated chats"
  help page could not be read. So a `*` rule (matches any comment, nobody typed a keyword)
  shows a caution in the drawer.

## API contract
Errors are `{ error: "plain words" }`. All routes Admin/Manager (Owner passes).
- `GET /api/instagram/rules/:id/past-comments?refresh=1` ->
  `{ rule: {id,name,action,matchesAny,version}, blocked: null|"reason", waiting: null|"why nothing would go out right now", imported: n, importError: null|"text",
     people: [{ eventId, handle, text, at, expiresAt }],
     skipped: [{ handle, text, at, reason }], message: { publicReply, dm, flowName },
     pace: { perHour, perDay, sendsPerPerson, leftHour, leftDay }, estimate: { hours, willExpire }, running: run|null }`
  `refresh=1` first imports from Meta (part 2). Without it: stored comments only.
  people newest first, max 1,000; skipped max 200.
  rule.version changes when the rule would answer other comments or send something else
  (another flow too; not edits inside the flow, a new name, order or on/off). Send it back in the POST.
  pace counts sends, not people. leftHour / leftDay: sends past comments may still make now
  (the smaller of their share left and the overall limit left); the estimate starts from them.
- `POST /api/instagram/rules/:id/past-comments` `{ eventIds: [uuid], confirm: true, version }` -> 201 run.
  400 not confirmed / nobody eligible; 409 `version` missing or old, a run is already going, or `blocked`.
- `GET /api/instagram/past-runs` -> `{ runs: [run] }` latest run per rule.
- `POST /api/instagram/past-runs/:id/stop` -> run. 404 if not this client's.
- run = `{ id, ruleId, status: running|done|stopped, reason, waiting: null|"why nothing is going out now",
     total, sent, skipped, failed, pending, createdAt, finishedAt }`
