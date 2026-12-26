# Sales leads, demo calls and follow-ups (Wasi Admin) - PLAN, waiting for approval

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
12. With everything off, billing messages, tickets, chats and Google Sheets behave as before.

## Build order (each: tests, commit, push)
1. **Built 2026-12-26 (migration 169).** Leads page: stages, Add lead, unpaid signups, timeline, follow-up date, search, filters, export.
2. Google Calendar: connect, book and move calls, invites, confirmation, reminders, today's calls.
3. Public Book a demo page with the WhatsApp code.
4. Stage messages, sequences, reply and STOP handling, switches.
5. Webinar and survey forms (shown only when switched on).
6. Reports: booking recovery (A), signup recovery (S), rebooking (C), close rate (D), attendance.

## Needed from the owner
1. **Email service:** `RESEND_API_KEY` and `EMAIL_FROM` on the server. Missing when last checked (2026-12-08). Without them no email in this plan is sent, which is most of the follow-ups. Needed before step 4.
2. **Google:** `GOOGLE_CLIENT_SECRET` (already needed for Google Sheets), enable the Google Calendar API, add the redirect address `https://wasi.sirahagents.com/api/admin-calendar/callback`, then connect the account that will host the calls. Google may show an "unverified app" warning to that one person.
3. **Meta templates:** approve the texts below; 14 templates are then submitted from the support account.
4. **Webinar and survey:** Wasi has none today. Topic, date and link, and the survey questions, before step 5.

## Texts to approve
`[Name]`, `[Time]`, `[Link]` are filled in. "Demo page" is `https://wasi.sirahagents.com/marketing/book-demo.html`. All follow-ups carry "Reply STOP to stop these messages" (WhatsApp) or an unsubscribe link (email).

### Calls (WhatsApp, Utility; first three also by email)
- **Confirmation:** Hi [Name], your Wasi demo is booked for [Time] (45 minutes). Join on Google Meet: [Link]. To change the time, reply to this message. - Team Wasi
- **1 day before:** Hi [Name], a reminder that your Wasi demo is tomorrow, [Time] (45 minutes). Join on Google Meet: [Link]. To change the time, reply to this message. - Team Wasi
- **1 hour before:** Hi [Name], your Wasi demo starts in 1 hour, at [Time]. Join on Google Meet: [Link]. To change the time, reply to this message. - Team Wasi
- **5 minutes before (WhatsApp only):** Hi [Name], your Wasi demo starts in 5 minutes, at [Time]. Please join here: [Link]. We are ready for you. - Team Wasi
- **Code (Authentication):** Meta's fixed wording.

### Stage messages (WhatsApp and email)
- **Contacted:** Hi [Name], thank you for speaking with us. Next is a 45-minute demo of Wasi, using the way your business answers customers today. Reply with a day and time that suits you, and we will set it up. - Team Wasi
- **Not attended:** Hi [Name], we were ready for your Wasi demo on [Time] but could not connect with you. No problem. Pick a new time here: [demo page], or reply and we will set it up. - Team Wasi
- **Demo done:** Hi [Name], thank you for joining the Wasi demo. When you are ready, start here: https://wasi.sirahagents.com/marketing/signup.html. We help you connect your number, import your contacts and train your team, at no extra charge. Reply if you have a question. - Team Wasi
- **Won:** Welcome to Wasi, [Name]. Your next step is connecting your WhatsApp number, and we will help you with it. Reply here whenever you need us. - Team Wasi
- **Lost:** Hi [Name], thank you for taking the time to look at Wasi. If things change, reply to this message and we will pick up from there. We wish your business well. - Team Wasi

### Sequence A: started the form, no time picked
**A1, 1 hour, WhatsApp:** Hi [Name], you were one step away from your Wasi demo: only the time was missing. It takes 45 minutes and is built around how your business answers customers today. Pick a time: [demo page] - Team Wasi

**A2, 1 day, email. Subject: One phone works for 10 chats a day. Then it doesn't.**
> Hi [Name],
>
> Most businesses start with WhatsApp on one phone. It works until two people need to reply, a customer is answered twice, or an enquiry from last night is found at noon.
>
> Wasi puts your WhatsApp chats in one inbox for your whole team. You can see who is handling each chat, set replies for common questions, and send a campaign and see the result for each person.
>
> See it with your own business in 45 minutes: [demo page]
>
> Team Wasi

**A3, 3 days, WhatsApp:** Hi [Name], a quick question. Which of these takes most of your time? 1. Answering the same questions 2. Chats spread over several phones 3. Following up with people who went quiet. Reply 1, 2 or 3 and we will show you how Wasi handles it. - Team Wasi

**A4, 6 days, email. Subject: Your demo request, before we close it**
> Hi [Name],
>
> This is our last note about your demo request. If you start with Wasi, we help you with the setup at no extra charge:
> - connecting your WhatsApp number
> - importing your contacts
> - training you and your team
>
> Pick a time: [demo page]
>
> Not the right time? Reply "later" and tell us when.
>
> Team Wasi

### Sequence S: signed up, not paid (email)
**S1, 3 hours. Subject: Your Wasi account is waiting for one step**
> Hi [Name],
>
> Your Wasi account is created. It opens as soon as the payment is done: https://wasi.sirahagents.com/app
>
> Did something go wrong while paying, or do you have a question first? Reply to this email and a person will help you.
>
> Team Wasi

**S2, 2 days. Subject: Would you like to see Wasi first?**
> Hi [Name],
>
> If you want to look before you pay, book a 45-minute demo. We will show you Wasi with your own business in mind: [demo page]
>
> Team Wasi

**S3, 6 days. Subject: Shall we help you start?**
> Hi [Name],
>
> This is our last note about your account. If setup is what is holding you back, we connect your number, import your contacts and train your team with you, at no extra charge.
>
> Finish here: https://wasi.sirahagents.com/app, or reply and tell us what is missing.
>
> Team Wasi

### Sequence C: booked, did not attend (the stage message is the first)
**C2, 1 day, email. Subject: Missed the call? Here is the short version**
> Hi [Name],
>
> Business days get busy. This is what you would have seen:
> - One inbox: your team answers WhatsApp together and sees who has each chat
> - Bot flows and keyword replies: common questions are answered without you
> - Campaigns: send an approved message to a group and see who received, read or missed it
> - Contacts: import your CSV or Excel file and sort people with tags
>
> Want the full walkthrough? Pick a new time: [demo page]
>
> Team Wasi

**C3, 3 days, WhatsApp:** Hi [Name], would another time suit you better? Reply with a day and time and we will do our best to fit you in, or pick one here: [demo page] - Team Wasi

**C4, 7 days, email. Subject: Closing your demo request**
> Hi [Name],
>
> We will stop following up after this note. If you start with Wasi later, we still help you connect your number, import your contacts and train your team, at no extra charge.
>
> Book any time: [demo page]
>
> Team Wasi

### Sequence D: had the demo, has not paid (the stage message is the first)
**D2, 2 days, email. Subject: We do the setup with you**
> Hi [Name],
>
> After a demo, the question is often "when will I find time to set this up?"
>
> We do it with you: we connect your number, import your contacts and train your team, at no extra charge.
>
> Choose your plan: https://wasi.sirahagents.com/#pricing
>
> Team Wasi

**D3, 5 days, WhatsApp:** Hi [Name], what is stopping you from starting with Wasi this week? If it is the setup, we do it with you at no extra charge. If it is something else, tell us. Reply YES and we will start your setup. - Team Wasi

**D4, 14 days, email. Subject: Should we close your file?**
> Hi [Name],
>
> We will stop here. One favour: reply with one word.
> - "Yes": we start your setup
> - "Later": tell us when, and we will check back then
> - "No": and if you can, what would have changed your mind
>
> Team Wasi
