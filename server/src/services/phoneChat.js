// Replies sent from the client's own phone, shown in the inbox
// (build-docs/features/send-from-whatsapp.md).
// PHONE_CHAT_CLIENT_IDS: comma-separated client ids, or '*'. Unset = nobody.
function enabledFor(clientId) {
  const list = String(process.env.PHONE_CHAT_CLIENT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes('*') || list.includes(clientId);
}

module.exports = { enabledFor };
