// Idempotency-Key on POST /api/v1/messages (build-docs/features/hub-api-idempotency.md).
// One row per (API key, Idempotency-Key): response is null while the send is
// in flight, then the answer that is replayed for 24 hours. Written by the
// privileged pool only (Hub API), so no wasi_app grant.
exports.up = (pgm) => {
  pgm.createTable('api_idempotency_keys', {
    api_key_id: { type: 'uuid', notNull: true, references: 'api_keys', onDelete: 'CASCADE' },
    idem_key: { type: 'text', notNull: true },
    request_hash: { type: 'text', notNull: true },
    status_code: { type: 'integer' },
    response: { type: 'jsonb' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('api_idempotency_keys', 'api_idempotency_keys_pkey', { primaryKey: ['api_key_id', 'idem_key'] });
  pgm.createIndex('api_idempotency_keys', 'created_at');
};

exports.down = (pgm) => {
  pgm.dropTable('api_idempotency_keys');
};
