// The app page a ticket was raised from ("Campaigns", "Chats"...), so the
// Wasi team sees where the client was stuck without asking. Nullable: older
// tickets and API-created ones have none. support_tickets has a table-level
// wasi_app grant (migration 013), so the new column needs no grant change.
exports.up = (pgm) => {
  pgm.addColumn('support_tickets', { page: { type: 'text' } });
};

exports.down = (pgm) => {
  pgm.dropColumn('support_tickets', 'page');
};
