// Inbound media (build-docs/features/partner-api-fixes.md #4): Meta's media
// object for a customer's photo, video, voice note, document or sticker
// ({kind, id, mime_type, sha256, filename, caption}), so the Hub API can fetch
// the file. Null for every other message. messages has a table-level grant
// for wasi_app (migration 013), so no grant change. Excluded from the
// message.received forward destructure (metaWebhook.js): Meta's id is internal.
exports.up = (pgm) => {
  pgm.addColumn('messages', { media: { type: 'jsonb' } });
};

exports.down = (pgm) => {
  pgm.dropColumn('messages', 'media');
};
