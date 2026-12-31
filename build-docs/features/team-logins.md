# Team logins: the account admin creates the email and password (PLAN, not approved, nothing built)

## Purpose
Owner, 2026-12-31: a team member's email does not work. The account admin should create the email and password.

## What was found (live code on a throwaway database + read-only production check, 2026-12-31)
Accept link -> set password -> team login works. It fails in practice because:
1. An admin cannot set a password. The only way in is an invite link.
2. The invite email does not go out: Google is not connected in Admin > Leads, and `RESEND_API_KEY` was last noted missing. The link is shown to the admin instead and dies after 7 days.
3. A team member who uses the normal login form gets "Invalid email or password". They must find "Log in as a team member" and type an Organization ID.
4. The Organization ID is not guessable: Sirah Digital's is `demo`. A wrong one gives the same "Invalid email or password".
5. Email and Organization ID are case-sensitive: `Asha@Shop.in` cannot log in as `asha@shop.in`.
6. Forgot password does nothing for team members but says a link was sent. Resend is refused (409) once active, so the only fix is remove and add again, which unassigns their chats.
7. Security: a Manager can create an Admin, receive that Admin's invite link, and delete Admins.
- Production: 3 members in total, none has ever used the team login form (`last_login_at` empty). One Sirah Digital Admin is still "Invited" with a link that expired 2026-12-15.

## Design
- Add person: name, email, role, and a password (typed or generated). Shown once with "Copy login details" and "Send on WhatsApp". The email invite stays as the other choice.
- The person must choose their own password at first login (the admin knows the first one).
- One login form: email + password. Owner accounts are checked first, then team members. If the same email and password fit several businesses, ask which one. The Organization ID field goes away; `/api/auth/team/login` keeps working.
- "Reset password" on each row (Owner/Admin): new first password, signs the person out everywhere. Chats stay assigned.
- Forgot password works for team members when email is set up.
- Only Owner/Admin create, reset or remove people. Managers keep the list read-only.

## Impact map
| Touches | What could break |
|---|---|
| Migration: `team_members.must_change_password`; stored emails to lower case; unique on (`client_id`, `lower(email)`) | two rows that differ only in capitals (none in production today) |
| `routes/teamMembers.js`, `teamMembersRepo`, `validate.js` | Manager invites stop; tests that use them |
| `routes/auth.js` `/login`, `/forgot-password`, `/reset-password`; `authTeam.js` | owner login must not change; equal answer and timing for unknown emails |
| `requireClientOrTeamAuth` | until the password is changed, only the change-password call is allowed |
| `app.js` login + Team page, `accept-team-invite.html`, Android app (loads the site) | `actor_type` must be set from the answer |

## Edge cases
- The same email owns one account and is a member of another: both offered.
- Wrong password for a known email: same message as an unknown email; existing login limit applies.
- Passwords never logged, never returned again, 8+ characters.
- Suspended account: login works, then the existing blocked screen.

## Acceptance criteria
1. Owner/Admin adds a person with a password; that person logs in on the normal form with no email sent.
2. First login forces a new password; nothing else opens before that.
3. Any capitals or spaces around the email work.
4. Reset password ends old sessions and keeps assigned chats.
5. Manager and Agent get 403 on create, reset, remove.
6. Owner login, Google login and old invite links work as before.
