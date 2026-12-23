// A WhatsApp address is a phone number or, when the customer hides it, Meta's
// business-scoped user ID ("IN.1349...", or "IN.ENT.1349..." for a parent ID).
// build-docs/features/hidden-phone-numbers.md
const isUserId = (v) => /^[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]{1,128}$/.test(String(v ?? ''));

// For anything that shows or uses the number itself: '' while it is hidden.
const phoneOnly = (address) => (isUserId(address) ? '' : address || '');

// The recipient fields of a Graph send: `recipient` for an ID, `to` for a number.
const recipientFields = (address) => (isUserId(address)
  ? { recipient_type: 'individual', recipient: address }
  : { to: address });

module.exports = { isUserId, phoneOnly, recipientFields };
