// A location or contact card sent on WhatsApp, for the inbox
// (build-docs/features/inbox-shared-location-contacts.md). Meta's documented
// shapes, not yet confirmed against a live capture: every field is checked.
const MAX_CONTACTS = 20;
const MAX_VALUES = 10;

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null);
const list = (v) => (Array.isArray(v) ? v : []);
const values = (items, pick) => list(items).map((i) => text(i && pick(i))).filter(Boolean).slice(0, MAX_VALUES);

function coordinate(value, limit) {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof n === 'number' && Math.abs(n) <= limit ? n : null;
}

function location(loc) {
  const latitude = coordinate(loc?.latitude, 90);
  const longitude = coordinate(loc?.longitude, 180);
  if (latitude === null || longitude === null) return null;
  return { kind: 'location', latitude, longitude, name: text(loc.name), address: text(loc.address) };
}

function contacts(items) {
  const cards = list(items).map((c) => ({
    name: text(c?.name?.formatted_name) || text([c?.name?.first_name, c?.name?.last_name].filter(Boolean).join(' ')),
    company: text(c?.org?.company),
    phones: values(c?.phones, (p) => p.phone || p.wa_id),
    emails: values(c?.emails, (e) => e.email),
  })).filter((c) => c.name || c.phones.length || c.emails.length);
  if (!cards.length) return null;
  return { kind: 'contacts', contacts: cards.slice(0, MAX_CONTACTS), more: Math.max(0, cards.length - MAX_CONTACTS) };
}

// null when the message is neither, or Meta sent nothing usable.
function sharedContent(msg) {
  if (msg?.type === 'location') return location(msg.location);
  if (msg?.type === 'contacts') return contacts(msg.contacts);
  return null;
}

module.exports = { sharedContent };
