# Instagram on/off per account (admin switch)

## Purpose
Instagram is off until the account pays for a plan with Instagram, or an admin
switches it on for that account with one click.

## Owner decision (2026-12-23)
"make instagram active for all account so we can disable them just by clicking
a toggle on Admin". Replaces the `SOCIAL_CLIENTS` env list, which is now ignored.

Later the same day, replacing the default above: "make Instagram off by default
for clients without an Instagram plan".

## Architecture
- Migration 154: `clients.instagram_enabled` (boolean, not null, default true),
  with a column SELECT grant for `wasi_app`. On for existing and new accounts.
- Migration 156: the default is now off, and existing accounts are switched off,
  except those with a paid Instagram plan or an Instagram account connected
  (on 2026-12-23: Auratel-Sirah Digital, Sirah Digital, TNPSC mentors NEW), whose
  live replies would have stopped. An admin can switch those off by hand.
- `partnerPlan.instagramAllowed`: switched on and the account is not blocked
  (`pending_setup` or `suspended`). The plan is no longer checked. Used by the
  Instagram routes, the connect callback and webhook ingest.
- Admin: Client Detail > Service & Payment has an Instagram switch. It calls
  `PATCH /api/clients/:id` with `{ "instagram_enabled": true|false }`
  (`super_admin`, `platform_admin`, `support`; billing admins get 403).
- No confirm step: nothing is deleted, and switching on restores everything.
- Each change writes `audit_log`: `instagram_enabled` or `instagram_disabled`.
- While off, the client sees an "Add" badge in the menu (was "Locked" until 2026-12-31), in a lighter colour, and a locked page
  instead of Connect (`renderIgLocked`), worded by case from
  `GET /api/instagram/status` `{ enabled: false, inPlan }`:
  - plan has no Instagram: what it does, the price with GST, "Add Instagram"
    (opens the plan picker on Growth + Instagram), "Message the Wasi team".
  - plan includes it but it is switched off: no buy button, only the team.
  - team member: no buy button, told to ask the account owner.
- A tab already open changes to the locked page when Connect is clicked or the
  tab is opened again; it unlocks the same way.
- Admin Clients list marks accounts with Instagram on, and the toast after a
  switch names the account's email (two accounts can have nearly the same name).
- Paying for a plan that includes Instagram switches it on; moving from such a
  plan to one without it switches it off; any other payment leaves an admin's
  choice alone (`subscriptionPayment.js`, first confirmation only).
- The Home checklist of WhatsApp accounts no longer has a connect-Instagram step.

## Impact map
- `partnerPlan`, `socialMeta` (`clientAllowed` removed), `clientsRepo`
  `SAFE_COLUMNS` (apply migration 154 before the code), `validate.js`,
  `routes/clients.js`, `routes/instagram.js`, `subscriptionPayment.js`.
- Instagram plans (`instagram-plans.md`): access no longer depends on the plan.
- Admin Client Detail; CRM Instagram page, menu badge and Home checklist.
- Lead Ads: unchanged, on for every account.

## Edge cases
- Switched off with an account connected: the connection and rules are kept.
  Comments and DMs that arrive while off are not stored and do not come back.
- Unpaid or suspended account: no Instagram, even when the switch is on.
- A connect sign-in finished after the switch went off is refused.
- Same value sent again: no new audit row.
- The save fails: the switch goes back and the error is shown.
- `SOCIAL_CLIENTS` still set on the server: no effect, can be removed.

## Acceptance criteria
- AC1 a new account has no Instagram until it pays for it or an admin switches it on.
- AC2 switched off: status is off, connect is refused, events are not stored;
  switching on restores it; both are audited.
- AC3 only full and support admins can switch it, not billing admins or clients;
  a non-boolean value is 400.
- AC4 the connected account survives off and on.
- AC5 an unpaid or suspended account has no Instagram even when switched on.
- AC6 the switch works with one click on Client Detail; the Clients list shows it.
- AC7 a switched-off client sees why, the price and how to get it, never Connect;
  a client whose plan includes it is not asked to buy; team members cannot buy.
- AC8 a tab left open locks and unlocks without a manual reload.
- AC9 migration 156 switches off existing accounts, except paying or connected ones.
- AC10 changing to a plan without Instagram ends it; a renewal keeps an admin's switch.

Tests: `server/test/instagramAdminSwitch.test.js`, `server/test/instagramPlansUI.test.js` (AC7, AC8), `server/test/instagramPlans.test.js` (AC10).
