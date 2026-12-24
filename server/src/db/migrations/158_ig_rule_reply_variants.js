// Instagram rules: extra public replies and DMs that take turns, one per person
// (build-docs/features/instagram-rotating-replies.md). reply_text / dm_text stay the
// first ones; reply_turn counts automatic answers. ig_rules has a table-level
// wasi_app grant and RLS, so the new columns need no grant.
exports.up = (pgm) => {
  pgm.addColumns('ig_rules', {
    reply_variants: { type: 'text[]' },
    dm_variants: { type: 'text[]' },
    reply_turn: { type: 'bigint', notNull: true, default: 0 },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns('ig_rules', ['reply_variants', 'dm_variants', 'reply_turn']);
};
