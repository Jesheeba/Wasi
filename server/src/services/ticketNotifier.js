// Tells the Wasi team about a new support ticket by email and WhatsApp
// (build-docs/features/ticket-notifications.md). Never throws: the ticket is
// already saved, and each channel's outcome is stored on it for admin.
const { pool } = require('../db/pool');
const clientsRepo = require('../repositories/clientsRepo');
const emailService = require('../utils/emailService');
const clientNotifier = require('./clientNotifier');

const TEMPLATE = 'wasi_support_ticket';
const EMAIL_TO = 'support@sirahdigital.in';
// Sirah Digital's own Wasi account (owner, 2026-12-23): alerts go to the
// WhatsApp number connected to it, so they follow a number change.
const WHATSAPP_CLIENT_ID = '6ce697ed-ec63-48cf-9618-59f2a38f0593';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Meta refuses template values with line breaks, tabs or long runs of spaces.
const oneLine = (s, max) => {
  const t = String(s || '-').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

async function outcome(send) {
  try {
    const result = await send();
    return result?.sent === false ? { sent: false, error: 'Email is not set up. Connect Google in Admin > Leads.' } : { sent: true };
  } catch (err) {
    console.error('ticketNotifier: send failed:', err.message);
    return { sent: false, error: String(err.message).slice(0, 300) };
  }
}

async function sendEmail(ticket, client) {
  return emailService.sendEmail({
    to: (process.env.SUPPORT_TICKET_EMAIL_TO || '').trim() || EMAIL_TO,
    replyTo: client.email,
    subject: `[Wasi ticket] ${oneLine(client.name, 60)}: ${oneLine(ticket.subject, 150)}`,
    html: `<p><strong>${esc(client.name)}</strong> (${esc(client.email)}) raised a ticket${ticket.page ? ` from the ${esc(ticket.page)} page` : ''}.</p>
<p><strong>${esc(ticket.subject)}</strong></p>
<p style="white-space:pre-wrap">${esc(ticket.message)}</p>
<p>Reply to this email to answer the client, and set the status in Wasi admin > Tickets.</p>`,
  });
}

async function sendWhatsApp(ticket, client) {
  const phone = (process.env.SUPPORT_TICKET_WHATSAPP_TO || '').replace(/\D/g, '');
  const team = phone ? { name: 'Wasi team', contact_phone: phone } : await clientsRepo.findById(pool, WHATSAPP_CLIENT_ID);
  if (!team) throw new Error('No WhatsApp number to notify: the Sirah Digital account was not found.');
  return clientNotifier.sendTemplateToClient(team, {
    name: TEMPLATE,
    bodyParams: {
      client_name: oneLine(client.name, 60),
      ticket_subject: oneLine(ticket.subject, 150),
      ticket_message: oneLine(ticket.message, 400),
      client_email: oneLine(client.email, 100),
    },
  });
}

async function notifyNewTicket(ticket) {
  try {
    const client = await clientsRepo.findById(pool, ticket.client_id);
    const [email, whatsapp] = await Promise.all([outcome(() => sendEmail(ticket, client)), outcome(() => sendWhatsApp(ticket, client))]);
    await pool.query('update support_tickets set notifications = $2 where id = $1', [ticket.id, { email, whatsapp }]);
  } catch (err) {
    console.error(`ticketNotifier: could not notify about ticket ${ticket.id}:`, err.message);
  }
}

// A business asked for a demo (sales-leads.md). Same people, same two channels,
// so a request is not missed until someone opens the Leads page. Never throws.
async function notifyDemoRequest(lead, when, booked = false) {
  const from = { name: lead.business_name || lead.name, email: lead.email || 'no email' };
  const request = {
    subject: `${booked ? 'Demo booked' : 'Demo request'} for ${when}`,
    message: booked
      ? `${lead.name} booked a demo on ${when}. Mobile: +${lead.phone}. It is in the calendar with a Google Meet link. The card is in Wasi admin > Leads.`
      : `${lead.name} asked for a demo on ${when}. Mobile: +${lead.phone}. Confirm the time with them, then update the card in Wasi admin > Leads.`,
  };
  await Promise.all([
    outcome(() => emailService.sendEmail({
      to: (process.env.SUPPORT_TICKET_EMAIL_TO || '').trim() || EMAIL_TO,
      replyTo: lead.email || undefined,
      subject: `[Wasi demo] ${oneLine(from.name, 60)}: ${when}`,
      html: `<p>${esc(request.message)}</p>`,
    })),
    outcome(() => sendWhatsApp(request, from)),
  ]);
}

module.exports = { notifyNewTicket, notifyDemoRequest, TEMPLATE };
