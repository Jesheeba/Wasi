// AI handover pause set by the client + "want help meanwhile?" offer
// (build-docs/features/ai-handover-pause-and-offer.md).
//   ai_agents.handover_pause_minutes  pause after a handover; null = until a
//                                     person replies, assigns or resolves
//                                     (ai_cooldown_until = 'infinity'). Default
//                                     120 keeps today's fixed 2 hours.
//   ai_agents.handover_offer_after    ask the customer after this many messages
//                                     in a row during the pause; 0 = never
//   chats / ig_conversations.ai_offer_sent_at  the offer was sent for this
//                                     handover; cleared when a person acts
// ai_agents, chats and ig_conversations have table-level wasi_app grants
// (migrations 103, 013, 125), so new columns need no grant change.
exports.up = (pgm) => {
  pgm.addColumns('ai_agents', {
    handover_pause_minutes: { type: 'integer', default: 120, check: 'handover_pause_minutes between 1 and 1440' },
    handover_offer_after: { type: 'integer', notNull: true, default: 2, check: 'handover_offer_after between 0 and 5' },
  });
  pgm.addColumns('chats', { ai_offer_sent_at: { type: 'timestamptz' } });
  pgm.addColumns('ig_conversations', { ai_offer_sent_at: { type: 'timestamptz' } });
};

exports.down = (pgm) => {
  pgm.dropColumns('ig_conversations', ['ai_offer_sent_at']);
  pgm.dropColumns('chats', ['ai_offer_sent_at']);
  pgm.dropColumns('ai_agents', ['handover_pause_minutes', 'handover_offer_after']);
};
