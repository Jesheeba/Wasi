# Partner API: connected Pages and past leads

## Purpose
A Zeedra tenant connects a Facebook Page through a one-time link but can't see it in Zeedra, nor pull leads from before the connection: both existed only on Wasi's own Ads screen. Approved by the owner 2026-12-25.

## Architecture
- `routes/apiV1Pages.js`, scoped to the API key's client; the Page token is never returned.
  - `GET /api/v1/pages`: name, enabled, subscribed, last_error, and the last import.
  - `POST /api/v1/pages/{id}/import-leads`: 202, then runs in the background.
- `leadAdsService.startImport`: one atomic UPDATE claims the Page, so there's one run at a time. Progress is saved every 25 leads and doubles as the heartbeat; 15 silent minutes means the run died with its server.
- Migration 162: `import_*` columns on `meta_lead_pages`.
- API imports don't forward `lead.received`; the partner reads `GET /api/v1/leads`.

## Impact map
- `saveLead` / `importPastLeads` are shared with the `leadgen` webhook and the Ads screen: their defaults are unchanged (they still forward).
- `marketing/developers.html`: both endpoints documented.

## Edge cases
- Another account's Page: 404. A second start: 409 `import_running`.
- Meta error 190 (token no longer accepted): the import fails and the Page is marked `subscribed = false`.
- Meta keeps 90 days of leads; at most 5,000 per form (`graphAll`).

## Acceptance criteria (test/partnerLeadPages.test.js)
1. Lists only the key's Pages, without the token.
2. Another account sees and imports nothing.
3. Import answers 202, ends `done` with counts; a second run adds 0.
4. Simultaneous starts give one run; nothing is forwarded.
5. A Meta failure shows its reason; error 190 marks the Page for reconnecting.
6. An interrupted run reads as failed and can be restarted.
