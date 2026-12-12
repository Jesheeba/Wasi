// Instagram phase E (build-docs/features/instagram-dm-rich-messages.md): conversation
// starters (ice breakers) and the persistent menu, as last accepted by Meta, so Wasi can
// show and edit them. Null = none set from Wasi.
exports.up = (pgm) => {
  pgm.addColumns('ig_accounts', { ice_breakers: { type: 'jsonb' }, persistent_menu: { type: 'jsonb' } });
};

exports.down = (pgm) => {
  pgm.dropColumns('ig_accounts', ['ice_breakers', 'persistent_menu']);
};
