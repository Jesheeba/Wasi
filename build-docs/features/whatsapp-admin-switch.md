# WhatsApp on/off per account (admin switch)

## Purpose
Some accounts buy only Instagram. An admin can switch WhatsApp off for them,
separately from Service (the whole account) and Instagram.

## Owner request (2026-12-30)
"add separate service for whatsapp, if people only avail the insta i want to
turn on and off".

## Architecture
- Migration 175: `clients.whatsapp_enabled` (boolean, default true, SELECT grant
  for `wasi_app`). Off only for accounts now on a plan without WhatsApp.
- It decides WhatsApp access from here on, not the plan (same idea as
  `instagram-admin-switch.md`). `/api/auth/me` and the team login return it as
  `whatsapp`, which already hides the WhatsApp pages (`applyPlanGating`).
- Admin: Client Detail > Service & Payment has a WhatsApp switch,
  `PATCH /api/clients/:id` `{ "whatsapp_enabled": true|false }` (full and support
  admins, billing 403). Audited as `whatsapp_enabled` / `whatsapp_disabled`.
- It asks first only when a number is connected; otherwise one click.
- Paying: WhatsApp follows the plan when the plan changes it, or on the first
  plan. A renewal leaves an admin's switch alone.

## While off
- Nothing is sent: inbox, retry, reactions, Hub API, flows, rules, sequences,
  campaigns, queued retries (`accountBlockReason`, code `whatsapp_off`).
- WhatsApp changes are refused with 403 `whatsapp_off` (`plan_no_whatsapp` when
  the plan has none); Hub API writes to messages and templates too. Reading works.
- Campaigns, sequences and waiting WhatsApp flows are held and continue when it
  is on again. Instagram flows go on.
- The number stays connected. Customer messages are still stored and forwarded
  to the client's webhook. Unlike Instagram, nothing that arrives is lost.
- No "needs a person" alert and no ringing call for WhatsApp.
- Client app (owner, 2026-12-30): nothing is hidden. In the menu, what works
  comes first; every WhatsApp page follows under one "WhatsApp" heading with one
  "Add" button, in a lighter colour (no "Locked" words; screen readers hear "needs
  WhatsApp"). Settings sections and the Rules and Sequences tabs keep their place
  and are lighter too. They open and show what
  they are; using any control there opens "Add WhatsApp" with only the plan that adds
  it (Growth + Instagram when Instagram is paid here, else Growth) and what is paid now (`fair-plan-changes.md`)
  (owner, 2026-12-31: never the plan they already have). "Add Instagram" is the same. One capture listener on
  `.wa-locked-area` in `app.js` does it, so a new control is covered by itself. A
  new WhatsApp page or Settings section must be added to `WHATSAPP_VIEWS` or
  `WHATSAPP_SETTINGS`.
- Not offered to buy: a plan that already includes WhatsApp (`whatsappInPlan` in
  `/me`), team members, the Android app. They get "Message the Wasi team".

## Impact map
- `serviceAccess`, `partnerPlan`, `requireActiveSubscription`, `requireApiKey`,
  `requireClientAuth`, `requireClientOrTeamAuth`, `messagingService`,
  `messageRetryRunner`, `subscriptionPayment`, `clientsRepo` (apply migration 175
  before the code), `broadcastsRepo`, `sequencesRepo`, `contactFlowStateRepo`,
  `routes/{clients,auth,authTeam,chats,calls}.js`, `admin/app.js`, `/developers`.

## Edge cases
- A CRM tab already open: switched off, it keeps its menu until it is reloaded, and the server refuses changes at once. Switched on, it reloads when the client comes back to the tab.
- A message already queued for retry is marked failed, not sent later.
- Both switches off: only Home, Contacts, Support and part of Settings work; the rest is locked.

## Acceptance criteria
- AC1 on for a new account; each change is saved and audited once.
- AC2 only full and support admins; a non-boolean value is 400.
- AC3 off: nothing is sent from any path, changes are refused, reading works, the number stays connected; on restores it.
- AC4 campaigns, sequences and WhatsApp flows are held; Instagram flows go on.
- AC5 no WhatsApp "needs a person" alert or ringing call while off.
- AC6 paying follows a plan change; a renewal keeps the switch.
- AC7 migration 175 switches off only accounts on a plan without WhatsApp.
- AC8 one click without a number, asks first with one; the Clients list shows "WhatsApp off".
- AC9 with WhatsApp off every page stays in the menu, WhatsApp ones grouped, and opens; using a WhatsApp page shows the plans (or "Message the Wasi team"), and Instagram pages work as before.

Tests: `server/test/whatsappAdminSwitch.test.js`.
