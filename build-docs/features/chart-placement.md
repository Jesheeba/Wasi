# Chart placement and data-honesty plan (approved 2026-12-01, placed in phase 3)

Owner request 2026-12-01: charts must look premium, like high-profile apps,
and their placement must be decided so the app never misrepresents data.
Approval of this plan gates phase 2 (`pro-redesign-program.md`).

The chart kit (`charts.js`, styles in `design-system.css`, shown with sample
data on `/design/#charts`) is built. Nothing below is wired to real data yet.

## Plain language first (owner, 2026-12-01: "simple for laymen")
The first version was correct but too much to take in. Every chart now:
- answers one question, written above it as a question, with the answer as a
  plain sentence before the picture ("You sent 12,480 messages in November.
  Your busiest day was 7 Nov.");
- shows one idea: single series where possible, three gridlines, three date
  labels, one marked fact (the busiest day) instead of a legend to decode;
- uses words people know from WhatsApp: "Delivered ✓✓", "Seen (blue
  ticks)", "Replies from customers", never "read rate (at least)";
- says shares as "7 in 10", switching to "98 in 100" near the ends so a share
  is never rounded to "all" or "none" when it is not (charts.js `share`);
- keeps the sentence and the picture in agreement (same rounding);
- names a problem in words with what it means ("275 could not be delivered:
  number not on WhatsApp, or the customer blocked you").
The four-part stacked outcome columns were replaced on Home by the
**journey** (Sent -> Delivered ✓✓ -> Seen, each against Sent) plus one
problem line. Stacked columns stay in the kit for admin-only views.

## How the charts are designed
Method: the dataviz procedure (form first, colour last, palette validated by
script, thin marks, hover layer, table view, render and look).
- Forms: line (trend), stacked columns (outcomes per day, parts that cannot
  overlap), ranked horizontal bars (compare named items), tall segmented bar
  (one whole, at a glance), stat tile + sparkline (headline numbers), meter.
  No pies or donuts, no 3D, no dual axes, no gauges.
- Colour, validated with the six-checks script in both modes:
  series emerald / blue / gold / rose / violet in that fixed order;
  stages (sent, delivered, read) one emerald ramp, later stage = stronger;
  red only for "failed", always labelled. Gold is below 3:1 on white, so every
  chart keeps a legend and a table view (the required relief).
- Marks: 2px lines, columns <= 24px with 4px rounded tops square at the
  baseline, 2px surface gaps between stacked parts, hairline solid grid,
  values in text colours (never the series colour).
- Interaction: crosshair tooltip on lines (all series, value first),
  per-column tooltip with total, arrow keys move through points, every chart
  has "View as table". Labels inserted as text, never HTML.
- Data figures in the UI sans with proportional digits; serif stays on page
  titles only (dataviz rule: a serif number reads as decoration).

## Honesty rules (enforced by the kit or by the endpoint)
1. Counts start at zero; rates run 0-100%. No truncated axes.
2. One scale per chart; two measures of different units get two charts.
3. Unknown is a gap, never zero. A day before the account had WhatsApp is
   unknown, not zero.
4. The current day (or month) is incomplete: hollow point / faded column,
   labelled "so far". Period-over-period deltas compare complete periods of
   equal length.
5. Rates come from totals (sum of delivered / sum of sent), never an average
   of daily rates. Table view shows the counts behind every rate.
6. Small samples: a rate is shown only when its denominator is >= 20 (50 for
   ranking templates or campaigns); otherwise "Not enough data".
7. Read counts are a minimum (read receipts can be turned off); every read
   metric is labelled "Read (at least)".
8. Message outcomes are exclusive buckets at the furthest stage reached, so
   stacks add up to messages sent.
9. Days are India time (IST) everywhere, stated on the chart.
10. Previous-period delta of a zero base shows "New", never +infinity %.
11. Meta-sourced numbers say "As reported by Meta"; estimates say "Estimate".
12. Sample data appears only on `/design/`, always badged "Sample data".

## Placement

| Where | Chart | Question it answers | Form | Real source |
|---|---|---|---|---|
| **Home** (new, phase 3) | KPI row: Messages sent, Delivered ✓✓, Seen (blue ticks), Replies from customers, New contacts | How is my WhatsApp doing this period? | stat tiles with a plain delta ("12% more than October"), shares as "x in 10"; sparkline on counts only | `messages` (direction, status, sent_at), `contacts.created_at` - new `GET /api/analytics/daily` (phase 2) |
| Home | How many messages did you send? | Is volume going up or down? | single-series line with the busiest day marked in words | same endpoint |
| Home | Did your messages reach people? | Are my messages reaching people? | journey: Sent -> Delivered ✓✓ -> Seen, plus one problem line in words | `messages.status` at furthest stage |
| Home | Messaging limit | How close am I to Meta's daily cap? | meter, labelled "approx." | existing `GET /api/broadcasts/tier-status` |
| Home | Recent campaigns | Which campaigns worked? | list rows with thin segmented outcome bars | existing `broadcastsRepo` stats |
| **Analytics** (phase 3) | Date range row (7 / 30 / 90 days, IST) scoping every chart below | - | filter row | - |
| Analytics > Messages | same line + stacked columns, plus failures by reason | Why did sends fail? | ranked bars by error reason (plain-language map exists) | `messages.meta_error_code` |
| Analytics > Campaigns | Read rate by campaign | Which campaigns got read? | ranked bars, campaigns with >= 50 recipients | `broadcast_recipients` effective status |
| Analytics > Templates | Read and click rate by template | Which templates perform? | ranked bars, "As reported by Meta" | existing `/template-insights` (Meta) |
| Analytics > Costs | WhatsApp spend by category | What am I paying Meta for? | stacked columns by category, INR, "As reported by Meta" | existing `/meta-cost` (Meta pricing analytics) |
| Analytics > Ad leads | Leads by ad (+ cost per lead when ads connected) | Which ads bring chats? | ranked bars | existing `/ctwa` |
| **Campaign detail** (existing modal) | How did this campaign do? | What happened to my recipients? | 3-part bar (Saw it / Delivered, not seen yet / Did not reach) with a one-line answer; opted-out skips said in a note | existing `GET /api/broadcasts/:id` |
| **Admin Statistics** (phase 3) | Messages per day, new clients per day, webhook deliveries delivered vs failed, API keys issued | Platform health | restyled with the kit; days moved to IST | existing `GET /api/admin/stats` |
| **Admin Dashboard** | Clients by status | Where are clients stuck? | ranked bars (already bars) | existing |

## What will NOT be charted (would mislead)
- **Conversation cost from `usage_logs.conversations_billed`**: nothing writes
  that column, so it is always 0. Costs come only from Meta's own figures.
- **Tag "conversion rate"** (`/api/analytics/tags`): it means "has been sent
  any message", not a conversion. If shown, it is named "Contacts messaged".
- **Agent response time**: Wasi cannot tell a person's reply from a flow,
  campaign or API send (no sender column), so a "response time" would mix
  bots with people. Not charted until sends record who sent them.
- **Daily read-rate line**: small daily denominators swing wildly; read rate
  is shown as a period total with its delta instead.
- **Cumulative growth lines**: they hide drops; per-day counts are shown.
- **Pies / donuts / gauges**: replaced by bars, segmented bars and meters.
- **Admin per-day charts before the IST fix**: grouped by the server's UTC
  day today, so a message at 3 am IST lands on the previous day. Fixed in
  phase 2 before restyling.

## Phase 2 scope this unlocks (after approval)
`GET /api/analytics/daily?days=7|30|90` (IST days, zero-filled only after
the account's WhatsApp connection date, previous-period totals, sample-size
flags), the `messages (client_id, sent_at)` index migration, admin stats IST
fix, and the kit loaded in the CRM and admin. Phase 3 places the charts.
