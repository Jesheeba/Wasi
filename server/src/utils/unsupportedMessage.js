// Inbound type "unsupported": Meta says a message arrived but not what it said
// (build-docs/features/inbox-media-and-unsupported.md).
// "Currently unavailable": a customer's first message to a number that is also
// on the WhatsApp Business app. Meta may send the real message moments later.
const UNAVAILABLE_CODE = 131060;

const short = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : null);

// { kind, code } or null. kind is Meta's word for it ("edit", "poll_creation"),
// or the error title when Meta gives no kind.
function unsupportedDetails(msg) {
  if (msg?.type !== 'unsupported') return null;
  const error = Array.isArray(msg.errors) ? msg.errors[0] : null;
  const code = Number(error?.code);
  return {
    kind: short(msg.unsupported?.type) || short(error?.title),
    code: Number.isInteger(code) && code > 0 && code < 2147483647 ? code : null,
  };
}

module.exports = { unsupportedDetails, UNAVAILABLE_CODE };
