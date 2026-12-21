# Hub API: Idempotency-Key on sends

## Purpose
A partner (Zeedra) that times out after Wasi accepted a send retries and the
customer gets the message twice. With an `Idempotency-Key` header, a retry
returns the first answer instead of sending again.

## Architecture
- Header `Idempotency-Key` on `POST /api/v1/messages` only. Optional; no
  header = today's behaviour. 1-255 printable ASCII characters.
- Table `api_idempotency_keys` (migration 145): `api_key_id` (fk api_keys,
  cascade), `idem_key`, `request_hash` (sha256 of the JSON body),
  `status_code`, `response` (jsonb, null while in flight), `created_at`;
  primary key (`api_key_id`, `idem_key`). Privileged pool only, no wasi_app
  grant.
- Middleware `middleware/idempotency.js` after `requireApiKey`:
  1. Claim: insert, or take over a row older than 24 h (expired).
  2. Not claimed: same key, other body → 422 `idempotency_key_reused`;
     still in flight → 409 `idempotency_key_in_progress`; done → replay the
     stored status and body with `Idempotent-Replayed: true`.
  3. Claimed: wraps `res.json`; a response below 500 is stored, a 5xx
     deletes the row so a retry can run again.
- Rows older than 24 h are purged by alertRunner's tick.

## Impact map
- `routes/apiV1Messages.js` POST `/` (one middleware added).
- `utils/apiError.js` unchanged; error responses are captured through
  `res.json` like any other.
- `alertRunner.js` purge line. Rate limiter runs first; 429 is never stored.
- Docs: `/developers` (drift test lists the new error codes),
  `crm-integration-guide.md`.

## Edge cases
- Two identical requests at once: the primary key makes one claim win; the
  other gets 409 in progress.
- Crash mid-send: the row stays in flight; that key answers 409 until it
  expires (24 h). Documented: check message status, use a new key only if the
  message is not there.
- Keys are per API key, so two tenants can use the same key text.
- Body hash: the same retry body hashes the same; any change is 422.

## Acceptance criteria
- Same key + same body twice: one message row, one Meta call, identical
  answer, second has `Idempotent-Replayed: true`.
- Same key, other body: 422 `idempotency_key_reused`, nothing sent.
- In-flight key: 409 `idempotency_key_in_progress`.
- A 5xx frees the key; a 4xx is replayed.
- Another API key with the same key text sends normally.
- No header: unchanged.
- Key over 255 chars or with control characters: 400 `invalid_idempotency_key`.
