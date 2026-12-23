const { Router } = require('express');
const supportTicketsRepo = require('../repositories/supportTicketsRepo');
const { asyncHandler } = require('../utils/asyncHandler');
const { supportTicketCreateSchema } = require('../utils/validate');
const { requireRole } = require('../middleware/requireRole');
const { resolveSenderWaba } = require('../services/clientNotifier');
const ticketNotifier = require('../services/ticketNotifier');
const { supportTicketLimiter } = require('../middleware/rateLimit');

const router = Router();

router.use(requireRole('Admin', 'Manager', 'Agent'));

router.get('/', asyncHandler(async (req, res) => {
  res.json(await supportTicketsRepo.listByClientId(req.db, req.clientId));
}));

// How to reach the Wasi team outside a ticket. The WhatsApp number is the
// one Wasi's own account (the Wasi Demo Client) is connected with - the same
// number billing messages come from - unless SUPPORT_WHATSAPP_NUMBER is set.
// Only the public display number leaves the server. Hours are shown only when
// SUPPORT_HOURS is set; nothing is invented.
router.get('/contact', asyncHandler(async (req, res) => {
  let whatsapp = (process.env.SUPPORT_WHATSAPP_NUMBER || '').trim() || null;
  if (!whatsapp) {
    try {
      whatsapp = (await resolveSenderWaba()).display_phone_number || null;
    } catch {
      whatsapp = null; // not connected: the panel hides the WhatsApp link
    }
  }
  res.json({ whatsapp, hours: (process.env.SUPPORT_HOURS || '').trim() || null });
}));

router.post('/', supportTicketLimiter, asyncHandler(async (req, res) => {
  const data = supportTicketCreateSchema.parse(req.body);
  const ticket = await supportTicketsRepo.create(req.db, req.clientId, data);
  res.status(201).json(ticket);
  // After the answer, which commits the ticket; the client never waits for it.
  ticketNotifier.notifyNewTicket(ticket);
}));

module.exports = router;
