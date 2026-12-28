# Sales leads, demo calls and follow-ups (Wasi Admin)

**Status 2026-12-28:** all 6 steps built and tested locally. Steps 1 and 3 to 6 are live; step 2 waits for deploy and the Google setup.

Source: NUSI's "Lead Management and Nurturing Sequence" (26 Dec 2026), rebuilt for Wasi's own sales. Nothing here touches clients' own leads (`leads`, Lead Ads).

## Purpose
Wasi has no place to track businesses that may buy it. Today: 3 unpaid signups sit in Clients unnoticed, none with a phone number (production, 2026-12-26). There is no demo booking and no follow-up.

## Owner decisions (2026-12-26)
- Wasi's own leads, not NUSI's.
- Sources: demo form, unpaid signups, webinar form, survey form, added by hand.
- Meet links come from a Google Calendar connection.
- The offer is free setup help only. No refund, no trial.

## Changed from the NUSI document, and why
| NUSI | Wasi | Why |
|---|---|---|
| Plain-text WhatsApp | Approved Meta templates only | Wasi sends through Meta's API, which refuses plain text more than 24 hours after the person last wrote |
| A reply does not stop the sequence | A reply pauses it and flags the card | Otherwise someone who just answered gets the next automatic message |
| No opt-out | STOP on WhatsApp, unsubscribe link in every follow-up email | Needed by law and by Meta; protects the number all Wasi billing messages use |
| WhatsApp to every lead | Only with recorded permission (tick box on forms; "they agreed" tick in Add lead) | Same reason |
| A failed message is never retried | Up to 3 tries, inside the cut-off | One short outage should not lose a message |
| Late sending joins older leads partway | Only leads that enter the stage after the switch goes on | No surprise messages to old leads |
| "Didn't book" entry deleted when they book | Same card moves, history kept | Makes the numbers in "Reports" possible |
| Nurturing has no date | "Follow up on" date, overdue shown on the board | NUSI's team keeps it in a separate calendar |
| - | New stage "Signed up, not paid" with its own sequence | Wasi sells by self-signup; NUSI does not |

## Wasi's own Google account (step 2)
- One "Connect Google" in Admin > Leads > Follow-ups and forms, for support@sirahdigital.in. Full-access admins only.
- **Calendar:** hosts the demo calls, Meet links and invites. **Mail:** every email Wasi sends goes from this address and shows in its Sent folder: demo messages, follow-ups, ticket alerts, team invites, password resets, flow "Notify Team" emails.
- Permissions: calendar events, busy times, send mail. Wasi cannot read the mailbox.
- Connecting reads the calendar and sends one test email first, so "Connected" means both work.
- Not connected: email goes through Resend if that is set up, and the demo form takes a **preferred** time that the team confirms.
- Access removed at Google: banner on Leads, no bookings, no email; follow-ups wait and are not used up.
- Change or cancel a demo in Wasi. Wasi does not read changes made in Google Calendar.
- `wasiGoogle.js` (account, token), `googleCalendar.js`, `gmail.js`, `salesCalls.js` (free times, book, move, cancel). Migration 171. The event id is chosen by us, so a lost answer cannot make two events.

## Found while building
- **Replies by email cannot be seen by Wasi** (they land in the support mailbox). Someone must press "Pause follow-ups" on the card. WhatsApp replies pause by themselves.
- WhatsApp codes go to Indian mobiles only (cost). Others get a WhatsApp link to the team.
- Until the code message is approved, the demo page shows that WhatsApp link instead of the form.
- If several steps are due (switch on late, server down), only the latest one goes.
- Moving a card clears a pause.
- Webinar and survey forms do not verify the number, so they save it without WhatsApp permission.
- Follow-ups cannot be switched on while Wasi has no way to send email.
- 14 templates: the code, 9 lead messages (Marketing), 4 call messages (Utility).
- Gmail has no way to drop a repeated mail: after a lost answer an email is not tried again.

## Stages
| Stage | Filled by |
|---|---|
| Didn't book | System: code verified, no time picked |
| Signed up, not paid | System: unpaid account older than 1 hour |
| Webinar / Survey | System |
| New | System (call booked) or team |
| Contacted, Not attended, Demo done, Nurturing, Lost | Team |
| Won | Team, or system when the linked account pays |

- Moving a card (drag, or a stage picker that works by keyboard and on phones) shows the message first: Send, edit the email, or move without sending. WhatsApp text cannot be edited, because Meta approves it as written.
- Stage messages: forward moves or Lost only, once per stage. Webinar and survey leads never get stage messages or sequences.
- Leads that book a call after a webinar or survey move to New and are then treated like any demo lead.

## Demo calls
- 45 minutes. Website: Mon-Fri 11, 12, 2, 3, 4 IST, from 2 hours to 14 days ahead. Team: any time, up to 90 days.
- Website times that clash with another lead's call **or a busy time in the connected calendar** are not offered. Team: same start is refused, overlap needs "Book anyway".
- Booking creates a Google Calendar event with its own Meet link and emails the invite. Moving a call updates that event and restarts the reminders; cancelling removes it.
- Confirmation at booking (team can turn it off), then reminders 1 day (only if booked 24 hours ahead), 1 hour (both WhatsApp and email) and 5 minutes before (WhatsApp). Only while New or Contacted.
- Google not connected or failing: the website form still takes the lead and says the team will confirm the time; nobody is told a call is booked when it is not.

## Follow-up sequences
| Seq. | Who | Starts | Stops when |
|---|---|---|---|
| A | Didn't book | lead saved | books, or card moved |
| S | Signed up, not paid | signup | pays, or card moved |
| C | Not attended | card moved | new call, or card moved |
| D | Demo done | card moved | card moved |

- Every sequence also stops on STOP or unsubscribe, and pauses on any reply. "Resume" on the card continues it.
- 9 am to 8 pm IST. Each message once per lead, ever. Skipped when more than 2 days late.
- No phone or no WhatsApp permission: the message goes by email instead. No email: WhatsApp if allowed, else skipped. The card shows why.
- One switch per sequence on the Leads page, all **off** at first. Only full-access admins can switch them.

## Architecture
- Migration (next free number when built), four tables, privileged pool only, no `wasi_app` grant, as `payment_notifications`:
  - `sales_leads`: contact details, business type, source, stage and since when, linked `client_id` (set null on delete), call time and calendar event, follow-up date, consent text and time, opt-out time, pause reason, notes. Phone unique when present, digits with 91.
  - `sales_lead_events`: timeline and the basis of every report (stage from/to, call booked/moved, reply, note, who).
  - `sales_lead_messages`: one row per lead + message key + channel (unique, so never twice), status, Meta id, error, tries.
  - `sales_settings`: one row. Encrypted Google token, switches with "on since", webinar details, survey open or closed.
- `routes/salesLeads.js` at `/api/admin/sales-leads`: list, add, edit, move, book, note, export, settings. Full-access and support admins; settings full-access only; billing admins no access. Changes in `audit_log`.
- `routes/salesPublic.js` at `/api/book-demo`: send code, verify, times, book, webinar, survey, unsubscribe.
- `services/salesLeadRunner.js`, every minute: reminders, sequences, unpaid signups in, paid accounts to Won. Atomic claim before sending, no database connection held during a Google, Meta or email call.
- `utils/googleCalendar.js`: consent, busy times, create, move, cancel. Shares sign-in and token refresh with `utils/googleSheets.js`; plain `fetch`, no new package.
- Sending reuses `clientNotifier.resolveSenderWaba` + `metaClient.sendTemplateMessage` (Wasi's own number) and `emailService`. Delivered/read come from the existing status webhook.
- Pages: Admin > Clients group > **Leads** (board, list, today's calls, reports); `marketing/book-demo.html`, `webinar.html`, `survey.html` in the current site design.

## Impact map
| Touches | What could break |
|---|---|
| `metaWebhook.js` | one isolated call after an inbound message or status on Wasi's own number; a failure there must not affect chats, billing receipts or forwarding |
| `clientNotifier.js` | template sender split out for non-clients; billing and ticket messages must be unchanged |
| `utils/googleSheets.js` | shared token code moved; Sheets tests re-run |
| `emailService.js` | unsubscribe header (new optional field) |
| `clients` | one new column, `signup_partner_app_id`, set at signup from a partner page (Zeedra) so those accounts are not listed as Wasi leads; otherwise read only |
| `routes/auth.js`, `marketing/signup.js` | signup now sends the partner name; signup and Google signup re-tested |
| `admin/*` | new nav item and view |
| `marketing/*`, sitemap, Dockerfile | "Book a demo" links; new pages are inside `marketing/`, already copied |
| Privacy policy | must name lead data, Google Calendar and follow-ups |
| Support inbox | lead messages appear there, so the team answers in the normal inbox |

## Edge cases
- Code abuse (each code costs money): 3 per number and 5 per address an hour, a daily total cap, 10-minute life, 5 wrong tries. Nothing is saved before the code is right.
- Two people pick the same time together: one wins, the other sees fresh times.
- The same person again (phone, else email): existing card updated, never a duplicate; Won and Lost come back as New with history kept.
- Add lead with a known number: refused, with a link to the card.
- Zeedra's unpaid tenants are left out: they are Zeedra's customers.
- Unpaid signups have no phone, so sequence S is email only.
- Call booked less than an hour ahead: passed reminders are skipped.
- Template not approved yet: skipped with the reason on the card; email still goes.
- Google access removed: banner on Leads, existing calls keep their links.
- Lead text is shown as text in admin, emails, and CSV (no formulas).
- Server restarted mid-send: a claimed message is not sent twice.

## Acceptance criteria
1. Each source puts one card in the right stage; repeats update it.
2. Every stage move, message, reply and call is on the card's timeline with who and when.
3. A stage message goes once, forward or to Lost only, never to webinar or survey leads, never without the admin choosing Send.
4. Website offers only free, allowed times; two bookings for one time give one call.
5. Booking makes one calendar event with a Meet link; moving updates it, cancelling removes it.
6. Reminders go at the right IST times, once per booked time, only in New or Contacted.
7. Each sequence follows its timing, hours and stop rules; nothing goes while its switch is off or to leads from before it.
8. A reply pauses; STOP or unsubscribe ends all follow-ups on both channels; call reminders for a booked call still go by email.
9. WhatsApp never goes without recorded permission.
10. A paid account moves its card to Won and stops sequence S.
11. Roles are enforced on the server; the Google token never appears in an answer or log.
13. Connecting needs a full-access admin, their own sign-in and every permission; mail then goes from that address, once, and a lost connection is shown.
12. With everything off, billing messages, tickets, chats and Google Sheets behave as before.

## Build order
1. **Built** (migration 169). Leads page.
2. **Built** (migration 171). Google: connect, book, move and cancel calls, invites, confirmation, reminders, today's demos, email from the same account.
3. **Built** (migration 170). Public Book a demo page with the WhatsApp code.
4. **Built.** Stage messages, sequences, reply and STOP handling, switches.
5. **Built.** Webinar and survey forms, closed until opened in Admin.
6. **Built.** Report: who got further at each step, sources, messages.

## Needed from the owner
1. Google Cloud, project Wasi: enable the Google Calendar API and the Gmail API; add the redirect `https://wasi.sirahagents.com/api/admin-calendar/callback` to the "Wasi Web" client.
2. `GOOGLE_CLIENT_SECRET` on the server, then deploy (migration 171 runs first).
3. Admin > Leads > Follow-ups and forms: Connect Google, read the texts, "Send to Meta for approval", then switch follow-ups on.
4. Webinar and survey: enter the details there and open the form.

## Texts
Stage messages and sequences: `server/src/services/salesLeadTexts.js` (the only copy, also shown in Admin). A changed WhatsApp text needs a new template name.

Call messages (confirmation, 1 day, 1 hour, 5 minutes) are in the same file, as Utility templates.
