// What happened when the Wasi team was told about a new ticket, per channel
// (build-docs/features/ticket-notifications.md). Admin only: the reads for clients
// in supportTicketsRepo leave it out. Null on tickets raised before this.
exports.up = (pgm) => {
  pgm.addColumn('support_tickets', { notifications: { type: 'jsonb' } });
};

exports.down = (pgm) => {
  pgm.dropColumn('support_tickets', 'notifications');
};
