// Instagram DM files, phase C (build-docs/features/instagram-dm-rich-messages.md):
// a DM or story-reply rule can send a file (ig_files, migration 127) after its
// reply. Comment rules cannot: a private reply's attachment support is not
// documented by Meta, and the owner does not want comment automation.
exports.up = (pgm) => {
  pgm.addColumn('ig_rules', { file_id: { type: 'uuid', references: 'ig_files', onDelete: 'SET NULL' } });
};

exports.down = (pgm) => {
  pgm.dropColumn('ig_rules', 'file_id');
};
