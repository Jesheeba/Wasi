// One-time links a partner app opens so its tenant can pay or connect
// Facebook Pages without a Wasi login (build-docs/features/partner-action-links.md).
// Only the token's sha256 is stored. Written by the privileged pool only
// (Hub API + public link routes), so no wasi_app grant.
exports.up = (pgm) => {
  pgm.createTable('partner_action_links', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    token_hash: { type: 'text', notNull: true, unique: true },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    api_key_id: { type: 'uuid', references: 'api_keys', onDelete: 'SET NULL' },
    purpose: { type: 'text', notNull: true, check: "purpose in ('pay', 'facebook_pages')" },
    expires_at: { type: 'timestamptz', notNull: true },
    used_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('partner_action_links', 'client_id');
};

exports.down = (pgm) => {
  pgm.dropTable('partner_action_links');
};
