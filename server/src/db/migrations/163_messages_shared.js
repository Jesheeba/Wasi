// A location or contact card sent in a chat
// (build-docs/features/inbox-shared-location-contacts.md):
// { kind: 'location', latitude, longitude, name, address } or
// { kind: 'contacts', contacts: [{ name, company, phones, emails }], more }.
// No new grant: messages has a table-level wasi_app grant.
exports.up = (pgm) => pgm.addColumn('messages', { shared: { type: 'jsonb' } });

exports.down = async (pgm) => {
  const [used] = await pgm.db.select('select 1 from messages where shared is not null limit 1');
  if (used) throw new Error('Cannot roll back 163_messages_shared: messages hold shared locations or contacts that would be lost.');
  pgm.dropColumn('messages', 'shared');
};
