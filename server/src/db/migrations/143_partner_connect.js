// "Connect with Wasi" (build-docs/features/partner-connect.md). A partner app
// (first: Zeedra) sends its tenant to Wasi, the tenant allows it, and the
// partner's server exchanges a single-use code for a Wasi API key.
//   partner_auth_codes   one row per Allow. Only the sha256 of the code is
//                        stored; 10-minute life, used once. api_key_id is the
//                        key issued with it, so a replayed code can revoke it.
//   partner_connections  one row per (partner, client): the current key.
//                        revoked_at set = disconnected.
// Platform-internal: written by routes/partner.js through the privileged pool
// (the token exchange has no tenant session), so no wasi_app grant.
exports.up = (pgm) => {
  pgm.createTable('partner_auth_codes', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    code_hash: { type: 'text', notNull: true, unique: true },
    partner_app_id: { type: 'text', notNull: true, references: 'partner_apps', onDelete: 'CASCADE' },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    redirect_uri: { type: 'text', notNull: true },
    expires_at: { type: 'timestamptz', notNull: true },
    used_at: { type: 'timestamptz' },
    api_key_id: { type: 'uuid', references: 'api_keys', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createTable('partner_connections', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    partner_app_id: { type: 'text', notNull: true, references: 'partner_apps', onDelete: 'CASCADE' },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    api_key_id: { type: 'uuid', references: 'api_keys', onDelete: 'SET NULL' },
    webhook_url: { type: 'text' },
    connected_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    revoked_at: { type: 'timestamptz' },
  });
  pgm.addConstraint('partner_connections', 'partner_connections_partner_client_unique', { unique: ['partner_app_id', 'client_id'] });
};

exports.down = (pgm) => {
  pgm.dropTable('partner_connections');
  pgm.dropTable('partner_auth_codes');
};
