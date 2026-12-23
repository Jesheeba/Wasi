# Marketing consent through the Hub API (partner-managed accounts)

Status: **approved by the owner and built** (2026-12-23). Requested by Zeedra.

## Purpose
- Accounts on an API-only partner plan see only "Your account is managed in Zeedra", so nobody can confirm marketing consent. Marketing sends to contacts with no recorded opt-in fail with 409 `consent_required`.
- Let the partner collect the confirmation on its own screen and record it in Wasi.

## Changes from the request (approved)
1. **Partner keys only.** The confirmation binds the business legally; in Wasi only the Owner or an Admin can give it. An ordinary API key (n8n, scripts) proves neither. Only the key issued by Connect with Wasi (`partner_connections.api_key_id`) may call the PUT; others get 403 `partner_key_required`.
2. **`statement_version` is required when confirming.** We store the exact text the person accepted. If Zeedra shows an old copy after a wording change, we would record text nobody saw. A mismatch gives 409 `statement_outdated`.
3. **`confirmed_by` is required for both confirm and withdraw.** It is stored as reported by the partner, not verified by Wasi.

## API
- `PUT /api/v1/account/marketing-consent`
  - Body: `{ "confirmed": true, "confirmed_by": "<name or email>", "statement_version": "v1" }`; `statement_version` is optional when `confirmed` is false. `confirmed_by`: trimmed, 1-200 characters. Unknown fields: 400.
  - 200: `{ marketing_consent: {...} }`, the same object as below.
- `GET /api/v1/account` adds, whether or not WhatsApp is connected:
  `marketing_consent: { confirmed, confirmed_at, statement: { version, text } }`. `confirmed_at` is null when not confirmed or withdrawn. `confirmed_by` is not returned (any API key can read this).
- Wording comes from `ACCOUNT_CONSENT_STATEMENT` (`utils/consentStatement.js`), never copied. It is still a draft pending legal review.

## Architecture
- Migration (next free number): `marketing_consent_attestations.actor_type` also allows `partner`; new nullable columns `actor_name`, `api_key_id` (FK, on delete set null). The table-level `wasi_app` grant already covers new columns. `down()` refuses if partner rows exist.
- `marketingConsentRepo.record` accepts the new fields; `getCurrent` and the send rule stay as they are.
- `apiV1Account.js`: the PUT and the GET field. One `audit_log` row per change (`actor_type 'api_key'`).

## Impact map
- `messagingService.assertConsentForTemplate`, broadcasts, sequences: unchanged, they read the latest row. `opted_out` is checked first, so it stays blocked.
- Settings > Marketing consent: must show a `partner` actor sensibly.
- MCP server: reads `GET /account`; an added field is harmless.
- Docs: `/developers` (drift test), `crm-integration-guide.md`, Zeedra handover, `CLAUDE.md`.

## Edge cases
- Same value sent twice: 200, no new row, original `confirmed_at` kept. If the wording version changed, a new confirmation is recorded.
- Withdraw when never confirmed: 200, nothing written.
- Partner disconnected (key revoked): 401. The recorded confirmation stays until withdrawn.
- Unpaid or suspended account: 402, as with other calls.

## Acceptance criteria
1. A partner key confirms: a Marketing send to an `unknown` contact goes through.
2. `false` withdraws: the same send gives `consent_required` again.
3. An `opted_out` contact stays `contact_opted_out` in both states.
4. A non-partner key: 403 and nothing written.
5. Old or missing `statement_version` on confirm: refused, nothing written.
6. Missing or empty `confirmed_by`, or a non-boolean `confirmed`: 400.
7. The row stores the verbatim text, version, name and key; an audit row is written.
8. `GET /api/v1/account` reports the right state, connected or not.
9. Repeating the same value adds no row.
10. One client's confirmation never affects another client.
11. The Allow screen tells the business that the partner can record its marketing consent confirmation.

## Not solved in code
- Wasi cannot check who ticked the box in the partner's app. The partner must promise in writing that only an owner or admin confirms, with a box that is not ticked in advance.
- Businesses connected before this change did not see the new Allow line.
