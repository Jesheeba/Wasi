# Home: what your messages cost

Owner request 2026-12-14: show what sending messages costs, on the dashboard.

## Purpose
Costs were spread over two screens (Analytics > WhatsApp cost; Settings > AI
Assistant activity) and neither was on Home. One card on Home answers "what did
my messages cost this period".

## Architecture
- `GET /api/analytics/costs?days=7|30|90` (Admin/Manager, analytics router;
  other values fall back to 30).
  - `whatsapp`: Meta `pricing_analytics` for the period (same summing as
    `/meta-cost`, shared `summarizePricing`), plus the WABA's billing
    `currency` (`metaClient.getWabaCurrency`, best effort, null if Meta
    omits it). `{connected:false}` without a connected WABA; `{error}` if
    Meta fails. Never stored.
  - `ai`: sum of `cost_paise` in `ai_replies`, `ig_sends`, `ai_builder_calls`
    for the period, through `req.db` (RLS). Wasi's estimate from tokens; the
    provider bills the client's own key.
- Home card `#home-costs` (manage-only), follows the overview's 7/30/90 buttons,
  links to Analytics > WhatsApp cost and Settings > AI Assistant. AI tile only
  when there was AI use.

## Impact map
- `routes/analytics.js`: `/meta-cost` refactored onto `summarizePricing` (same
  output, existing tests unchanged).
- `metaClient.js`: new `getWabaCurrency`. One extra Graph call per Home load.
- `app.js` `renderHome`, overview period click handler; `index.html` Home.
- No migration, no new table.

## Edge cases
- No WABA: tile says connect first; no Meta call.
- Meta error: WhatsApp tile shows Meta's message, AI part still shown (200).
- Unknown currency: amount without a symbol, note says billing currency.
- Fast period clicks: only the latest response renders.
- Agents: Home returns before the card (manage-only).
- Not included: Wasi subscription; Meta's figure for today can still change.

## Acceptance criteria
1. Home shows Meta's charge and message count for the selected period, with the
   account's currency symbol when Meta gives one.
2. AI estimate counts only AI use inside the period, from all three sources.
3. A Meta failure or missing WABA does not hide the AI figure or break Home.
4. Period buttons update the card; "WhatsApp cost details" opens the cost tab.
