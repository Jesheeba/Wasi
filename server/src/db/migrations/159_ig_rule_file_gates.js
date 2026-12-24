// "Follow us" / "share your WhatsApp number" before an Instagram comment rule's file
// (build-docs/features/instagram-file-gates.md). pending_offer holds where one person is:
// { ruleId, step: 'follow'|'whatsapp', asks, at }. Both tables have table-level wasi_app
// grants and RLS, so the new columns need no grant.
exports.up = (pgm) => {
  pgm.addColumns('ig_rules', {
    require_follow: { type: 'boolean', notNull: true, default: false },
    follow_text: { type: 'text' },
    ask_whatsapp: { type: 'boolean', notNull: true, default: false },
    whatsapp_text: { type: 'text' },
  });
  pgm.addColumns('ig_conversations', { pending_offer: { type: 'jsonb' } });
};

exports.down = (pgm) => {
  pgm.dropColumns('ig_conversations', ['pending_offer']);
  pgm.dropColumns('ig_rules', ['require_follow', 'follow_text', 'ask_whatsapp', 'whatsapp_text']);
};
