# WhatsApp display name: show the real one, change it from Wasi

Status: built + verified locally (2026-12-08, owner approved B1 and Owner/Admin). Live check pending (MANUAL_TESTS #38).

## Purpose
- Settings > WhatsApp shows "WhatsApp Business" for numbers where `wabas.display_name` is null (a placeholder, not the real name). Confirmed for Sirah Digital's +91 73395 61631.
- Clients cannot change their display name from Wasi; they must go to WhatsApp Manager.

## Meta facts (docs read 2026-12-08, display-names + phone_number_name_update reference)
- Request: `POST /{phone-number-id}` with `new_display_name`. Returns `{success:true}`; Meta then reviews.
- Status: `GET /{phone-number-id}?fields=verified_name,name_status,new_display_name,new_name_status`. `name_status`: APPROVED, AVAILABLE_WITHOUT_REVIEW, DECLINED, EXPIRED, PENDING_REVIEW, NONE.
- Limit: 10 changes per 30 days. Official Business Account numbers: Meta support only.
- After approval the number must be **re-registered** (`POST /{id}/register` with the 2-step PIN) within **14 days**, or the request lapses.
- Webhook `phone_number_name_update`: `{display_phone_number, decision: APPROVED|DEFERRED|PENDING|REJECTED, requested_verified_name, rejection_reason}`. **Confirmed by live captures in production `audit_log`** (Evokz, 2026-11-26/27, `rejection_reason: "NONE"` as a string, not null).
- Not documented: Coexistence numbers. `/register` is refused for them ("Register endpoint is not available for SMB businesses", seen live 2026-09-08), so the API path can't complete for them.

## Scope
1. **Real name shown.** Read `verified_name` + statuses live from Meta when the WhatsApp settings load; save `verified_name` to `wabas.display_name` when it differs.
2. **Change name (Cloud API numbers only, `is_on_biz_app` false).** Owner/Admin editable field + Submit, shows pending/declined status and the rejection reason.
3. **Coexistence numbers.** Name stays read-only, with steps to change it in the WhatsApp Business app.
4. **Webhook handled.** `phone_number_name_update` updates state instead of only logging.
5. **Re-registration on approval:** see decision B.

Out of scope: a client with two connected numbers (Sirah Digital has two; settings show whichever `findByClientId` returns) - existing behaviour, separate issue.

## Architecture
- `metaClient`: `requestDisplayNameChange(phoneId, token, name)`, `getDisplayNameStatus(phoneId, token)`, `setTwoStepPin(phoneId, token, pin)` (if B1).
- `services/displayNameService.js`: `getDisplayName`, `requestChange`, `finishChange` (atomic claim, PIN reset, /register), `recordDecision` (webhook, idempotent).
- Routes in `routes/whatsappTools.js` (`/api/whatsapp-tools`, team-aware; `/api/onboarding` only takes the owner token): `GET /display-name` (Admin/Manager), `POST /display-name` and `POST /display-name/finish` (Owner/Admin).
- Migration 122: `wabas.display_name_requested/_decision/_rejection_reason/_decided_at/_reregistered_at/_error`, **plus the `wasi_app` column grant** (wabas has column-level SELECT grants - the trap from migrations 043/069).
- Webhook: stores decision/reason; auto-finishes only an approval of the name requested from Wasi (a name changed in WhatsApp Manager gets the Finish button, so Wasi never resets a PIN unasked); always keeps the audit row.
- UI: Settings > WhatsApp > Settings tab: the read-only Display Name input becomes editable for Cloud API numbers; preview card shows the real name.

## Impact map
- `routes/metaWebhook.js` (name-update handler; must stay fast, any Meta call fire-and-forget).
- `wabasRepo` / `wabas` table (new columns, grant).
- `metaClient.registerPhoneNumber` (reused; a re-register on a live number - see risks).
- Settings > WhatsApp UI (`app.js` profile/settings renderers), admin Client Detail display name (already reads `verified_name` live).
- Hub API `GET /api/v1/account` returns `display_name` (will now be correct).

## Edge cases / failure modes
- Coexistence or unknown `is_on_biz_app`: never call `/register`; no edit offered.
- Meta refuses (OBA, limit of 10/30 days, policy): show Meta's message via `reportError`.
- Same name as current: blocked client-side and server-side.
- Name validation: trimmed, 3-512 chars? (Meta has no documented max in the pages read; use 3-100 and let Meta's guidelines decide).
- Re-register fails: kept in `display_name_error`, shown with the 14-day deadline and a Finish retry button. No ops alert in v1 (visible on the screen).
- Webhook for a number Wasi doesn't know: audit only.
- Agent/Manager: read-only.

## Decisions needed
- **A. Who may change it:** Owner + Admin (recommended; it is the public identity of the business).
- **B. Re-registration after approval:**
  - B1 (recommended): automatic. On the APPROVED webhook, Wasi sets a fresh random 2-step PIN and re-registers, exactly as connect does today (Wasi already registers with a random PIN it never stores). Retry button if it fails.
  - B2: client clicks "Finish name change" and types their own PIN. They don't know it - Wasi generated it at connect - so this needs B1's PIN reset anyway.
- **C. Checked 2026-12-08:** Meta's phone-numbers guide says `POST /{id}` with `{"pin":"123456"}` sets a new PIN without the old one. Caveat: Meta is phasing out the 2-step PIN for eligible Cloud API numbers (docs dated 2026-06-28), so B1 must handle "no PIN to set" (try `/register` anyway, show Meta's error otherwise). Not confirmed against a live call.

## Acceptance criteria
1. +91 73395 61631 shows its real Meta name, not "WhatsApp Business".
2. Owner/Admin can submit a new name on a Cloud API number; status shows PENDING_REVIEW.
3. A Coexistence number shows no edit, only app instructions; no `/register` call is ever made for it (test).
4. APPROVED webhook triggers one re-register (B1) and updates `display_name`; REJECTED shows the reason.
5. Agent/Manager get 403 on the POST routes.
6. Re-register failure is visible with a retry and the 14-day deadline.
