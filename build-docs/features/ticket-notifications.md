# Ticket notifications

## Purpose
Tickets raised in Wasi only appeared on admin's Tickets page, so nobody knew
until they looked. Now each new ticket reaches the Wasi team by email and WhatsApp.

## Owner decision (2026-12-24)
Email to support@sirahdigital.in, and a WhatsApp message to the number connected
on the Sirah Digital account (riyaz.livechat@gmail.com).

## Architecture
- Every ticket, from any page, goes through `POST /api/support-tickets`. After it
  answers (which saves the ticket) it calls `services/ticketNotifier.js`.
- Email: `emailService` (Resend). Reply-To is the client, so replying answers them.
  `SUPPORT_TICKET_EMAIL_TO` overrides the address.
- WhatsApp: template `wasi_support_ticket`, sent by `clientNotifier` from Wasi's own
  sender (the support account, 73395 61631) to the number connected on the Sirah
  Digital account, looked up by client id. `SUPPORT_TICKET_WHATSAPP_TO` overrides it.
  The message also shows in the support account's inbox.
- Migration 157: `support_tickets.notifications` (jsonb) keeps each channel's result.
  Admin Tickets shows "Email sent" / "WhatsApp not sent: reason". Never sent to clients.

## Needed on the live server
- `RESEND_API_KEY` and `EMAIL_FROM` with a domain verified at Resend. Without them no
  Wasi email goes out at all (also password reset and team invites).
- The template approved by Meta on the support account (Utility, English; submitted
  2026-12-28, text lengthened because Meta refuses few words around four fields), fields:
  `client_name`, `ticket_subject`, `ticket_message`, `client_email`.

      A new Wasi support ticket was received from {{client_name}}.

      Subject: {{ticket_subject}}
      Message: {{ticket_message}}
      Client email: {{client_email}}

      Please open the Tickets page in Wasi admin to read the full message and answer this client.

## Impact map
- Client support panel, Support page and "Message the Wasi team" on the locked
  Instagram page: same request and answer as before.
- `supportTicketsRepo` client reads list their columns instead of `*`.
- `clientNotifier`, `emailService` (new optional `replyTo`): billing messages unchanged.
- Each WhatsApp message is one paid Utility message on the support account.

## Edge cases
- Either channel fails or is not set up: the ticket is saved, the other channel
  still goes, the reason is on admin Tickets.
- Line breaks and long text: Meta refuses them in template fields, so they become
  spaces and the message is cut at 400 characters. The email has the full text.
- Text from the client is escaped in the email.
- One account can raise 20 tickets an hour, then 429.
- No retry: a server restart in that second loses the alert, not the ticket.

## Acceptance criteria
- AC1 a new ticket emails support@sirahdigital.in with who, page, subject and message.
- AC2 it sends the template from the support number to the Sirah Digital number.
- AC3 a failing channel never affects the ticket or the other channel.
- AC4 admin Tickets shows what was sent and why not; clients never see it.
- AC5 more than 20 tickets an hour from one account are refused.

Tests: `server/test/ticketNotifications.test.js`.
