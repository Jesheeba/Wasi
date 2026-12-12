// Instagram rich messages, phase D (build-docs/features/instagram-dm-rich-messages.md).
// ig_sends.extra: what else a send carried ({ quickReplies, cards, heart, mediaShareId,
//   replyToEventId }), for the thread view. ig_sends.customer_reaction: the person's
//   emoji on our message. ig_events.our_reaction: our emoji on theirs.
// ig_rules.quick_replies / cards: buttons and a card carousel a DM rule sends.
// ig_accounts.webhook_fields: what Meta accepted when we subscribed the account.
exports.up = (pgm) => {
  pgm.addColumns('ig_sends', { extra: { type: 'jsonb' }, customer_reaction: { type: 'text' } });
  pgm.addColumns('ig_events', { our_reaction: { type: 'text' } });
  pgm.addColumns('ig_rules', { quick_replies: { type: 'text[]' }, cards: { type: 'jsonb' } });
  pgm.addColumns('ig_accounts', { webhook_fields: { type: 'text' } });
  pgm.createIndex('ig_sends', ['account_id', 'provider_id'], { name: 'ig_sends_account_provider_idx', where: 'provider_id is not null' });
};

exports.down = (pgm) => {
  pgm.dropIndex('ig_sends', [], { name: 'ig_sends_account_provider_idx' });
  pgm.dropColumns('ig_accounts', ['webhook_fields']);
  pgm.dropColumns('ig_rules', ['quick_replies', 'cards']);
  pgm.dropColumns('ig_events', ['our_reaction']);
  pgm.dropColumns('ig_sends', ['extra', 'customer_reaction']);
};
