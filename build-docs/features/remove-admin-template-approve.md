# Remove Approve/Reject from admin Templates Review

Status: approved and built (2026-11-30)

## Purpose
Admin > Templates Review had Approve and Reject buttons (since the initial
commit, 2026-08-17). They called `PATCH /api/admin/templates/:id`, which only
changed Wasi's copy of the status and never told Meta. On 2026-11-30 a misclick
approved Sirah Digital's `auratel_reminder_24h` while Meta still had it
pending. The trigger from migration 110 also stamped `approved_at`, so setting
it back to Pending would still have left it sendable
(`messagingService.isTemplateSendable` treats pending + `approved_at` as an
edit under re-review). Undone by hand on production the same day (status
pending, `approved_at` null, audit row `template_approval_reverted`).

The real status already comes from Meta three ways: the
`message_template_status_update` webhook, template sync, and the live check
before a send. The buttons can only make Wasi show something false.

## Change
- `server/src/routes/admin.js`: `PATCH /templates/:id` removed. `GET /templates`
  stays (view-only list).
- `server/src/utils/validate.js`: `templateStatusUpdateSchema` removed (no other user).
- `server/src/repositories/messageTemplatesRepo.js`: `updateStatus` removed
  (only caller was that route; the webhook uses its own functions).
- `admin/app.js`: Approve/Reject buttons in the list and the detail popup
  removed, plus `confirmTemplateDecision`. Detail popup notes the status comes
  from Meta. `admin/index.html`: page subtitle says the same.

## Impact map
- Admin role policy (`requireAdminRole`): one fewer route; nothing else changes.
- Webhook, sync, send guard: untouched.
- Tests: `api.test.js` flip test replaced (AC1); `adminUiRedesign.test.js`
  Approve-confirm test replaced (AC2). Its "failed confirm stays open" check
  moved to the payment-reminders confirm, with the request intercepted.

## Edge cases
- A missed Meta webhook: template sync and the pre-send live check still correct it.
- Old admin tab still open with buttons: the PATCH now returns 404, nothing changes.

## Acceptance criteria
1. `PATCH /api/admin/templates/:id` returns 404 and the template's status and
   `approved_at` are unchanged; `GET /api/admin/templates` still lists it.
2. Templates Review shows no Approve/Reject in the list or the detail popup;
   View still shows the body.
