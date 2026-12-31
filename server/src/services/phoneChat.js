// "Send from WhatsApp" and replies sent from the client's own phone
// (build-docs/features/send-from-whatsapp.md).
// PHONE_CHAT_CLIENT_IDS: comma-separated client ids, or '*'. Unset = nobody
// (owner, 2026-12-31: one Sirah Digital account first, then everyone).
const wabasRepo = require('../repositories/wabasRepo');

function enabledFor(clientId) {
  const list = String(process.env.PHONE_CHAT_CLIENT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes('*') || list.includes(clientId);
}

// The number to send from, or null: only a number that is also on the
// WhatsApp Business app can send outside the 24-hour window.
async function sendingNumber(clientId) {
  if (!enabledFor(clientId)) return null;
  const waba = await wabasRepo.findByClientId(clientId);
  return waba?.status === 'connected' && waba.registration_is_on_biz_app === true ? waba.display_phone_number : null;
}

module.exports = { enabledFor, sendingNumber };
