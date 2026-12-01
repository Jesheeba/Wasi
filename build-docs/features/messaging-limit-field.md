# Messaging limit: read Meta's current field

## Purpose
Wasi read each number's daily limit from `messaging_limit_tier`, which Meta has
deprecated. It is missing on several numbers (Fortune, Know Mind, A1 Sivakasi,
TNPSC show `unknown`), so the limit card, the campaign launch warning and the
near-capacity alert run blind for them.

## Architecture
- `metaClient.getMessagingLimit(phoneNumberId, token)`: GET
  `/{phone}?fields=whatsapp_business_manager_messaging_limit`, its own call
  (an unsupported field must not fail the shared `getPhoneNumberDetails`),
  pinned to `META_LIMIT_GRAPH_API_VERSION` (default `v27.0`, the version in
  Meta's own example). Returns the string or null.
- `messagingTierRefreshRunner.refreshOne`: new field first; if it errors or is
  absent, fall back to the legacy field; still `unknown` if neither has a value.
  Logs the value and which field it came from, to confirm the live shape.
- `messagingTierCap`: adds `TIER_2K` (2,000; Meta's current ladder is
  250 / 2,000 / 10,000 / 100,000 / unlimited). Any other unknown value stays
  null = "cap unknown", never guessed.
- No migration. Same column `wabas.messaging_tier`.

## Impact map
- `utils/metaClient.js`: new function, cap map entry. `getPhoneNumberDetails`
  unchanged (also used by sendability monitor, admin retry, connect flow).
- `services/messagingTierRefreshRunner.js`: hourly runner + admin manual refresh
  route (`routes/admin.js`), both call `refreshOne`.
- Readers of `messaging_tier`, unchanged code: `messagingLimitService`
  (client limit card, Hub API `/account`), `routes/broadcasts.js` launch
  warning, `alertRunner` near-capacity alert, `sendabilityMessages`
  (`TIER_250` note), admin Client Detail. A new value such as `TIER_2K` now
  gets a real cap in all of them.
- `metaWebhook.js` `account_update`: left reading the legacy field; the
  webhook's replacement field shape is unconfirmed live.

## Edge cases
- New field unsupported on the pinned version -> error -> fallback, logged.
- Token invalid -> both calls fail -> `ok:false`, row untouched (as before).
- Unknown enum value -> stored as-is, cap null.
- The limit is per business portfolio, shared by its numbers; Wasi still shows
  it per number (known limitation, `docs/ai-agent/BUILD_PLAN.md` 3.12).

## Acceptance criteria
1. New field present -> stored; requested on the pinned version.
2. New field call fails -> legacy value stored.
3. New field absent, legacy present -> legacy value stored.
4. Neither -> `unknown`. Both calls fail -> `ok:false`.
5. `messagingTierCap('TIER_2K') === 2000`.
6. Live: after deploy, admin "Refresh Messaging Tier" on Fortune shows a real tier.
