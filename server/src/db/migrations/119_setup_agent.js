// Setup assistant (build-docs/features/agentic-onboarding.md).
// - setup_agent_sessions: one chat. `messages` is the model conversation as
//   sent to the API (tool calls, tool results and thinking blocks kept
//   unchanged, which the API requires). `busy_until` is a short lease so two
//   messages on the same chat are never answered at once.
// - setup_agent_proposals: one card per proposed change. Nothing changes in
//   the account until a person applies it; applying is idempotent (status
//   checked and set in the same transaction).
// Usage (cost, monthly cap) is in ai_builder_calls, feature 'setup' (migration 118).
// Tenant-scoped (written through req.db): wasi_app grant + tenant_isolation
// RLS, same as 118.
exports.up = (pgm) => {
  pgm.createTable('setup_agent_sessions', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    actor_type: { type: 'text', notNull: true, check: "actor_type in ('owner', 'team_member')" },
    actor_id: { type: 'uuid' },
    messages: { type: 'jsonb', notNull: true, default: pgm.func("'[]'::jsonb") },
    busy_until: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('setup_agent_sessions', ['client_id', 'updated_at']);

  pgm.createTable('setup_agent_proposals', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    session_id: { type: 'uuid', notNull: true, references: 'setup_agent_sessions', onDelete: 'CASCADE' },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    kind: { type: 'text', notNull: true, check: "kind in ('tag', 'contact_field', 'quick_reply')" },
    input: { type: 'jsonb', notNull: true },
    status: { type: 'text', notNull: true, default: 'proposed', check: "status in ('proposed', 'applied', 'dismissed', 'failed')" },
    result_id: { type: 'uuid' },
    error: { type: 'text' },
    applied_by_type: { type: 'text' },
    applied_by_id: { type: 'uuid' },
    applied_at: { type: 'timestamptz' },
    // clock_timestamp, not now(): one turn inserts several cards in one
    // transaction, and cards are listed in the order they were suggested.
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('clock_timestamp()') },
  });
  pgm.createIndex('setup_agent_proposals', ['session_id', 'created_at']);

  const setting = "nullif(current_setting('app.current_client_id', true), '')::uuid";
  for (const t of ['setup_agent_sessions', 'setup_agent_proposals']) {
    pgm.sql(`grant select, insert, update, delete on ${t} to wasi_app`);
    pgm.sql(`alter table ${t} enable row level security`);
    pgm.sql(`alter table ${t} force row level security`);
    pgm.sql(`create policy tenant_isolation on ${t} using (client_id = ${setting}) with check (client_id = ${setting})`);
  }
};

// Chat history and unapplied suggestions only; applied changes live in their
// own tables. Safe to drop.
exports.down = (pgm) => {
  pgm.dropTable('setup_agent_proposals');
  pgm.dropTable('setup_agent_sessions');
};
