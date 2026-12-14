# Instagram account card: "received" note instead of the Facebook Page warning

## Purpose
The account card warned "no Facebook Page linked, so Meta sends no comments or DMs" with a
"Check Facebook Page" button. Live on 2026-12-14 that was wrong: @sirah_digital (no Page)
received comments and sent replies and DMs. What made @mentorstnpsc start working was
Disconnect + Connect, not linking the Page. The warning sent clients to fix the wrong thing.

## Architecture
- `GET /api/instagram/status`: each account gets `lastEventAt` = newest `ig_events.created_at`
  that is not our own (`is_own = false`); null when nothing has arrived. Uses the
  `(account_id, provider_id)` unique index.
- Card (`app.js` `accountNote`), active and subscribed accounts only:
  - nothing received: info note on how to test (comment from another account) and, if nothing
    arrives, Disconnect then connect again.
  - received: "Last comment or DM received <date>".
- Removed: the Page warning, the "Check Facebook Page / Check again" button and its handler.
  `ensurePage` and `page_check` stay on the server (harmless, reported in `pageCheck`).

## Impact map
- `routes/instagram.js` status query and `accountView`; no migration, no write path.
- `app.js` Instagram account card; `index.css` `.ig-page-warn` renamed `.ig-account-note`.
- `POST /accounts/:id/resubscribe` unchanged (still used by "Receive button taps and reactions").
- Risk: an account whose events stopped long ago still shows the old date, not a warning.

## Edge cases
- Only our own replies stored (e.g. echoes): counts as nothing received.
- Not subscribed / needs reconnect: no note; the existing badges explain it.
- Date shown in the browser's locale-formatted en-IN style.

## Acceptance
- AC1 No received event: note says nothing has reached Wasi and to Disconnect then connect again.
- AC2 Received event: note shows "Last comment or DM received".
- AC3 Neither state mentions a Facebook Page; no Page-check button.
- AC4 Status API returns `lastEventAt`. AC5 Card passes axe (WCAG 2.2 AA), light and dark.
