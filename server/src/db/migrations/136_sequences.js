// MC-5 sequences (build-docs/features/mc-5-sequences.md): drip template
// messages per contact, days after they were enrolled.
//   sequences            name, status draft | active | paused | archived
//   sequence_steps       position, delay_minutes (after the previous step, or
//                        after enrolment for the first), approved template +
//                        param mappings, optional send window (hours, India time)
//   sequence_enrolments  one contact in one sequence: next_position, next_due_at,
//                        status active | paused | completed | stopped, reason
//   sequence_sends       one row per (enrolment, step): claimed BEFORE the send
//                        (unique), so a step is never sent twice; also the history
// All four are tenant tables: wasi_app grant + RLS policy as in migration 097.
// The runner uses the privileged pool and scopes every query by client_id.
const TABLES = ['sequences', 'sequence_steps', 'sequence_enrolments', 'sequence_sends'];

exports.up = (pgm) => {
  const id = { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') };
  const clientId = { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' };
  const now = { type: 'timestamptz', notNull: true, default: pgm.func('now()') };

  pgm.createTable('sequences', {
    id, client_id: clientId,
    name: { type: 'text', notNull: true },
    status: { type: 'text', notNull: true, default: 'draft' },
    created_at: now, updated_at: now,
  });
  pgm.addConstraint('sequences', 'sequences_status_check', { check: "status in ('draft', 'active', 'paused', 'archived')" });
  pgm.createIndex('sequences', 'client_id');

  pgm.createTable('sequence_steps', {
    id, client_id: clientId,
    sequence_id: { type: 'uuid', notNull: true, references: 'sequences', onDelete: 'CASCADE' },
    position: { type: 'integer', notNull: true },
    delay_minutes: { type: 'integer', notNull: true, default: 0 },
    template_name: { type: 'text', notNull: true },
    param_mappings: { type: 'jsonb', notNull: true, default: pgm.func("'{}'::jsonb") },
    window_start_hour: { type: 'smallint' },
    window_end_hour: { type: 'smallint' },
    created_at: now, updated_at: now,
  });
  pgm.addConstraint('sequence_steps', 'sequence_steps_delay_check', { check: 'delay_minutes >= 0 and delay_minutes <= 525600' });
  pgm.addConstraint('sequence_steps', 'sequence_steps_window_check', {
    check: `(window_start_hour is null and window_end_hour is null)
      or (window_start_hour between 0 and 23 and window_end_hour between 1 and 24 and window_start_hour < window_end_hour)`,
  });
  pgm.createIndex('sequence_steps', ['sequence_id', 'position'], { unique: true });

  pgm.createTable('sequence_enrolments', {
    id, client_id: clientId,
    sequence_id: { type: 'uuid', notNull: true, references: 'sequences', onDelete: 'CASCADE' },
    contact_id: { type: 'uuid', notNull: true, references: 'contacts', onDelete: 'CASCADE' },
    status: { type: 'text', notNull: true, default: 'active' },
    next_position: { type: 'integer', notNull: true, default: 1 },
    next_due_at: { type: 'timestamptz' },
    attempts: { type: 'integer', notNull: true, default: 0 },
    reason: { type: 'text' },
    source: { type: 'text', notNull: true, default: 'manual' },
    enrolled_at: now, updated_at: now,
  });
  pgm.addConstraint('sequence_enrolments', 'sequence_enrolments_status_check', { check: "status in ('active', 'paused', 'completed', 'stopped')" });
  // Re-enrolling someone already in the sequence does nothing.
  pgm.sql(`create unique index sequence_enrolments_one_live on sequence_enrolments (sequence_id, contact_id)
    where status in ('active', 'paused')`);
  pgm.sql(`create index sequence_enrolments_due on sequence_enrolments (next_due_at) where status = 'active'`);
  pgm.createIndex('sequence_enrolments', ['client_id', 'contact_id']);

  pgm.createTable('sequence_sends', {
    id, client_id: clientId,
    enrolment_id: { type: 'uuid', notNull: true, references: 'sequence_enrolments', onDelete: 'CASCADE' },
    step_id: { type: 'uuid', notNull: true, references: 'sequence_steps', onDelete: 'CASCADE' },
    status: { type: 'text', notNull: true },
    message_id: { type: 'uuid', references: 'messages', onDelete: 'SET NULL' },
    error: { type: 'text' },
    created_at: now, updated_at: now,
  });
  pgm.addConstraint('sequence_sends', 'sequence_sends_status_check', { check: "status in ('sending', 'sent', 'failed', 'skipped')" });
  pgm.createIndex('sequence_sends', ['enrolment_id', 'step_id'], { unique: true });

  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  for (const t of TABLES) {
    pgm.sql(`grant select, insert, update, delete on ${t} to wasi_app`);
    pgm.sql(`alter table ${t} enable row level security`);
    pgm.sql(`alter table ${t} force row level security`);
    pgm.sql(`create policy tenant_isolation on ${t} using (client_id = ${setting}) with check (client_id = ${setting})`);
  }
};

exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from sequences) then
      raise exception 'Cannot roll back 136_sequences: sequences exist. Delete them first.';
    end if; end $$;`);
  for (const t of [...TABLES].reverse()) pgm.dropTable(t);
};
