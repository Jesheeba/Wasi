# Account switch and page loading

**Purpose.** (1) After logging out of one account and into another in the same tab, the dashboard showed the previous account's page and data under the new account's name until the new data loaded, and some lists stayed cached longer. Reported 2026-12-23: Fortune Innovatives showing Auratel's Instagram account. The server and database were correct (every query is per account); the browser page kept the old session. (2) Every refresh showed the login page for a moment before the dashboard.

**Architecture** (root CRM app only, no API or database change)
- `app.js` `showAuthView(message)`: when a session was open, the page is reloaded. A reload is the only thing that surely clears every cache, form, timer and request of the old session, including ones added later. `message` survives in `sessionStorage['wasi-signed-out']`; that key also stops the reloaded tab from resuming (it matters when another account's token is now stored).
- `html.booting`: set by a small head script before first paint when a login is stored. Hides login and dashboard, shows `#boot-view` (same layout as the dashboard). Cleared by `enterApp` when the page is ready, or by any other screen (login, suspended, partner).
- `/api/auth/me` failing for a reason other than 401: the loading screen shows "Try again" and keeps the login.
- `pageshow` (browser Back restoring a frozen page) runs the same different-account check as the `storage` event.

**Impact map:** login, Google login, team login, logout (3 buttons), 401, account change in another tab, suspended/unpaid screen, partner-only screen, OAuth returns (`?instagram=`, `?ads=`). Admin panel not touched.

**Acceptance criteria**
- AC1 After logout and login as another account, nothing of the first account is in the page, even while the second account's data is still loading.
- AC2 Refresh with a stored login never shows the login page; the loading screen shows, then the same page.
- AC3 No stored login: the login page shows at once. Expired login: the login page shows.
- AC4 Server unreachable on refresh: "Try again" shown, login kept, retry works.
- AC5 Account changed in another tab: this tab goes to the login page with the reason, and does not open the other account by itself.
- AC6 Suspended accounts still get their block screen.
