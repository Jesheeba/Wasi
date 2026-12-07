// AI builder usage log (build-docs/features/agentic-flow-builder.md and
// agentic-onboarding.md). One row per generation by the AI flow builder (and
// later per setup-assistant turn), whatever the outcome, with the tokens and
// cost of every model call it made (a repair call included), so the monthly
// cap is counted from real usage and the cost is visible.
// - feature: 'flow' (describe-a-flow) or 'setup' (onboarding assistant turn).
// - outcome: 'ok' (draft saved) or 'invalid' (model output failed our checks,
//   nothing saved). A model/network error is not recorded: no tokens charged.
// - flow_id: the draft created, set null if the flow is deleted later.
// Tenant-scoped (written through req.db): wasi_app grant + tenant_isolation
// RLS policy, same as migration 103.
exports.up = (pgm) => {
  pgm.createTable('ai_builder_calls', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    feature: { type: 'text', notNull: true, check: "feature in ('flow', 'setup')" },
    outcome: { type: 'text', notNull: true, check: "outcome in ('ok', 'invalid')" },
    actor_type: { type: 'text', notNull: true, check: "actor_type in ('owner', 'team_member')" },
    actor_id: { type: 'uuid' },
    flow_id: { type: 'uuid', references: 'automation_flows', onDelete: 'SET NULL' },
    model: { type: 'text', notNull: true },
    tokens_in: { type: 'integer', notNull: true, default: 0 },
    tokens_out: { type: 'integer', notNull: true, default: 0 },
    cost_paise: { type: 'integer', notNull: true, default: 0 },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('ai_builder_calls', ['client_id', 'feature', 'created_at']);

  const setting = "nullif(current_setting('app.current_client_id', true), '')::uuid";
  pgm.sql('grant select, insert on ai_builder_calls to wasi_app');
  pgm.sql('alter table ai_builder_calls enable row level security');
  pgm.sql('alter table ai_builder_calls force row level security');
  pgm.sql(`create policy tenant_isolation on ai_builder_calls using (client_id = ${setting}) with check (client_id = ${setting})`);
};

// Usage history only (cost records); safe to drop.
exports.down = (pgm) => {
  pgm.dropTable('ai_builder_calls');
};
