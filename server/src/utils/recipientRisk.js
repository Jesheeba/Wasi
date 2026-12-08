// How likely one campaign recipient is to receive the message
// (build-docs/features/campaign-recipient-review.md). Advice for the Review
// step only; the send path's own rules are unchanged.
//
// row: { opt_in_status, last_inbound_at, held_back_at } from
// broadcastRecipientsRepo.previewAudience. marketing: the template is
// Marketing (or unknown - treated as Marketing, as routes/broadcasts.js
// does). attested: the client's marketing-consent attestation, which lets
// 'unknown' contacts receive Marketing (messagingService
// assertConsentForTemplate).

const DAY_MS = 86400000;
const REPLY_WINDOW_DAYS = 30;

const fmt = (t) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

function recipientRisk(row, { marketing = true, attested = false, now = Date.now() } = {}) {
  const lastIn = row.last_inbound_at ? new Date(row.last_inbound_at).getTime() : null;
  const heldAt = row.held_back_at ? new Date(row.held_back_at).getTime() : null;
  if (marketing && row.opt_in_status === 'opted_out') {
    return { level: 'red', reason: 'Opted out of marketing messages - will be skipped.' };
  }
  if (marketing && !attested && row.opt_in_status !== 'opted_in') {
    return { level: 'red', reason: 'Not opted in to marketing messages - will be skipped.' };
  }
  // Meta's per-user marketing limit (131049) only holds back Marketing.
  if (marketing && heldAt && (!lastIn || lastIn < heldAt)) {
    return { level: 'red', reason: `Meta held back a marketing message to them on ${fmt(heldAt)}; no reply since.` };
  }
  if (lastIn && now - lastIn <= REPLY_WINDOW_DAYS * DAY_MS) {
    return { level: 'green', reason: `Replied on ${fmt(lastIn)}.` };
  }
  return { level: 'yellow', reason: lastIn ? `Last replied on ${fmt(lastIn)}.` : 'Has never replied.' };
}

module.exports = { recipientRisk, REPLY_WINDOW_DAYS };
