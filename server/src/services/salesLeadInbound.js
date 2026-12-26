// WhatsApp events on Wasi's own number that concern its sales leads
// (build-docs/features/sales-leads.md). Never throws: chats, forwarding and
// billing receipts must not depend on it.
const salesLeadsRepo = require('../repositories/salesLeadsRepo');
const messagesRepo = require('../repositories/salesLeadMessagesRepo');
const clientNotifier = require('./clientNotifier');

async function onMessage(waba, phone, body, optedOut) {
  try {
    if (!phone || !clientNotifier.isSenderWaba(waba)) return;
    if (optedOut) await salesLeadsRepo.optOut({ phone }, 'whatsapp');
    else await salesLeadsRepo.noteReply(phone, body);
  } catch (err) {
    console.error('salesLeadInbound: message failed:', err.message);
  }
}

async function onStatus(waba, status, error) {
  try {
    if (clientNotifier.isSenderWaba(waba)) await messagesRepo.updateStatusByMetaId(status.id, status.status, error?.title);
  } catch (err) {
    console.error('salesLeadInbound: status failed:', err.message);
  }
}

module.exports = { onMessage, onStatus };
