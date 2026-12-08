# One login for owners and teammates (no Organization ID)

Status: PLANNED - awaiting owner approval (2026-12-08). Nothing built.

## Purpose
A teammate logs in on a separate screen ("Log in as a team member") with
Organization ID + email + password. The Organization ID only reaches them in
the invite email, which production has never sent (no `RESEND_API_KEY`), so
new teammates cannot log in after their first session. Wati, Interakt,
Gallabox and AiSensy all use one email + password login (research
2026-12-08). Goal: one form for everyone, Organization ID asked for never in
the normal case.

## Out of scope
- Google login for teammates (owners only today; unchanged).
- Password reset for teammates (none exists; see Open questions).
- Changing how owner or teammate tokens are signed or checked.

## Current state (read 2026-12-08)
- Owner: `POST /api/auth/login` (`routes/auth.js`) - `clientsRepo.findByEmail`
  (exact match), bcrypt, `signClientToken`; app stores `actor_type=owner`.
- Teammate: `POST /api/auth/team/login` (`routes/authTeam.js`) -
  `teamMembersRepo.findForLogin(tenantSlug, email)`; `team_members.email` is
  unique per account only (`team_members_client_email_unique`), which is why
  the Organization ID exists.
- Both use `authLimiter` (20 / 15 min per IP + email).
- Frontend: `#login-form` and `#team-login-form` in `index.html`, handlers in
  `app.js` (~lines 770-880), `actor_type` in localStorage drives `/me` vs
  `/team/me` on reload.

## Design
### API: `POST /api/auth/login` accepts both
Body stays `{email, password}`, plus optional `accountId` (second step).
1. Collect candidates for the email (case-insensitive, trimmed):
   the owner row (`clients.email`) and every `team_members` row with a
   `password_hash` (accepted invites only), each joined to its account's
   name, status and tenant slug.
2. bcrypt-compare the password against each candidate (at most a handful).
   If there are no candidates, still run one compare against a fixed dummy
   hash so response time does not reveal whether the email exists.
3. Keep only candidates whose password matched:
   - 0 -> 401 "Invalid email or password" (unchanged wording).
   - 1 -> log in as today: owner -> `{token, client, actorType:'owner'}`;
     teammate -> `{token, teamMember, actorType:'team_member'}`.
   - 2+ -> 200 `{chooseAccount:[{accountId, accountName, role}], ...}` and no
     token. The browser re-posts email + password + chosen `accountId`; the
     server re-checks the password before issuing the token.
   Only accounts where that password was correct are ever listed, so the
   picker cannot be used to find which companies an email belongs to.
4. Suspended / unpaid accounts: same behaviour as today for each path
   (owner gets the billing screen; teammate token is refused by
   `requireClientOrTeamAuth`). The picker still lists them, marked.
- `POST /api/auth/team/login` keeps working unchanged (old bookmarks, n8n or
  scripts that may call it). It is no longer linked from the UI.

### Frontend
- One form: Email, Password, Login (plus Google, unchanged).
- "Log in as a team member" link and the team form are removed from view
  (team form markup deleted; old `#team-login` hash falls back to the main
  form).
- On `chooseAccount`: show a small "Choose account" list (account name +
  role), then re-submit with `accountId`.
- `actor_type` is set from the response's `actorType`, not from which form
  was used.
- Invite dialog, WhatsApp message and accept-invite success page drop the
  "Organization ID" line once this ships.

## Impact map
| Area | Change | Could break |
|---|---|---|
| `routes/auth.js` `/login` | candidates + picker | owner login (main risk; full test table below) |
| `teamMembersRepo` | new `findLoginCandidatesByEmail` (privileged pool, same as `findForLogin`) | none (additive) |
| `clientsRepo.findByEmail` | not changed; candidate query is new | - |
| `validate.js` `loginSchema` | optional `accountId` uuid | stricter parse must not reject existing bodies |
| `routes/authTeam.js` `/login` | unchanged | - |
| `index.html` / `app.js` login | single form + picker | session resume (`actor_type`), Google login, suspended screen |
| Rate limit | same `authLimiter`, keyed IP + email | picker second step counts as another attempt (fine) |
| Mobile app (Capacitor) | loads the same page | none extra |
| Accessibility test | new picker must pass axe | `accessibility.test.js` |

## Edge cases and failure modes
- Same email is an owner of A and a teammate of B with the same password ->
  picker. With different passwords -> only the matching one logs in.
- Teammate invited but not accepted (no password) -> never a candidate ->
  "Invalid email or password" (as today).
- Email case: `Aakash@...` vs `aakash@...` - match case-insensitively
  (today's exact match is a latent bug for both paths).
- Removed teammate -> row gone -> not a candidate.
- `accountId` not among the matched candidates (tampered) -> 401.
- Many candidates: cap at 10 compares; beyond that 401 and log (not
  realistic, protects bcrypt CPU).
- Network failure between picker and second post -> form keeps values,
  error shown in the form.

## Acceptance criteria
1. Owner logs in with email + password exactly as before (token, client,
   billing screen when suspended).
2. A teammate logs in on the same form with email + password only.
3. Email in two accounts with the same password -> picker lists exactly those
   two; choosing one logs into it.
4. Wrong password, unknown email, unaccepted invite -> identical 401 text.
5. Tampered `accountId` -> 401.
6. `POST /api/auth/team/login` with Organization ID still works.
7. Reload keeps the right session type (owner vs teammate).
8. No Organization ID shown anywhere in the normal flow.
9. axe: zero violations on login and picker, light and dark.

## Tests
`server/test/unifiedLogin.test.js` (stubbed repos, no DB): one per criterion
1-6 plus timing dummy-compare and case-insensitive match. UI criteria 7-9 in
Playwright alongside `settingsRedesign`/`accessibility` (need local DB).

## Build order
1. Repo candidate query + `/login` logic + tests.
2. Frontend single form + picker.
3. Remove Organization ID lines (invite dialog, WhatsApp text, accept page).
4. Docs: CHANGELOG, MANUAL_TESTS, CLAUDE.md inventory row.
Estimate: about half a day.

## Open questions (owner)
1. Teammate "Forgot password": none exists today; a teammate who forgets must
   be removed and re-invited. Add it in the same change (needs email working)?
2. Keep the old team-login screen reachable via a direct link for a while, or
   delete it outright?
