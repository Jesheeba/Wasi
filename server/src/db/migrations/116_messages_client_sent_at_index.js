// Per-day analytics (GET /api/analytics/daily, build-docs/features/chart-placement.md)
// filter messages by client and time. Until now the only time index was
// (chat_id, sent_at), so a per-client range read had to scan every message.
//
// A plain (not CONCURRENTLY) build on purpose: production has ~24k message
// rows (13 MB, checked read-only 2026-12-01), so the build holds its lock for
// milliseconds, and CONCURRENTLY would need node-pg-migrate's noTransaction
// mode in the deploy run. Past a few million rows, build indexes on this table
// concurrently instead.
exports.up = (pgm) => {
  pgm.createIndex('messages', ['client_id', 'sent_at'], { name: 'messages_client_id_sent_at_index', ifNotExists: true });
};

exports.down = (pgm) => {
  pgm.dropIndex('messages', ['client_id', 'sent_at'], { name: 'messages_client_id_sent_at_index', ifExists: true });
};
