# Team: remove members, resend invites, invite-link fallback

## Purpose
Owner report 2026-12-08: invites never arrived and there was no way to remove
a member. Cause: production has no `RESEND_API_KEY` (confirmed in the
container env and logs: "would have sent to ..."), and the invite route
answered `{invited:true}` regardless. The Team page had no remove control
although `DELETE /api/team-members/:id` existed.

## Changes
- `POST /api/team-members/:id/invite`: returns `{emailSent:true}` when sent;
  otherwise `{emailSent:false, reason, inviteUrl, tenantSlug}` (provider
  errors included). 409 if the member is already active.
- Team page: Resend invite (invited rows) and Remove (confirm) per row, for
  Owner/Admin/Manager, not on your own row. A failed email opens a dialog with
  the link, the organization ID and Copy link.
- `teamMembersRepo.list`/`create` return explicit columns; `password_hash`
  and `token_version` never leave the server (was `select *`).

## Impact map
`routes/teamMembers.js`, `repositories/teamMembersRepo.js`, `app.js` Team
block, `index.html` cache version. Removal: `requireClientOrTeamAuth` finds no
row -> 401 at once; chats `assigned_team_member_id` ON DELETE SET NULL;
accept-invite 404s for a deleted member.

## Edge cases
- Invite link goes only to an Admin/Manager/Owner of the same account (who
  could already create the member). Expires in 7 days, single use.
- Resend creates a new token; older links stay valid until used or expired.
- Real email still needs `RESEND_API_KEY` + `EMAIL_FROM` on a verified
  domain on the VPS (owner action). Password reset and email verification
  are affected by the same missing key.

## Acceptance
`server/test/teamInviteFallbackAndRemove.test.js` passes; MANUAL_TESTS #43.

## Follow-up (2026-12-08): reopened invite link
- Owner saw "invalid or has expired" on a link that had worked: the first
  click activated the account (token used 13:36:07, member Active), the
  second use was refused. Now: `code: 'invite_used'` with "already been
  used... log in", plus a Go to login link (`authTokensRepo.wasUsed`).
- Success screen shows the Organization ID (needed for every team login,
  and the email carrying it may never arrive) and an Open Wasi button
  instead of an automatic redirect.
