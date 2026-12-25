// Instagram automations: a draft next to the live version, and a run that knows its start.
// - automation_flows.draft: unpublished changes (null = none); draft_version guards two people
//   saving at once; published_at is set by the first publish from the Automations API.
// - flow_nodes.removed_at: a step taken out by a publish. The row stays, because runs and
//   history point at it (contact_flow_state.current_node_id has no ON DELETE).
// - contact_flow_state.start_event_id: the comment or message that started the run.
// - flow_events.run_id: contact_flow_state.id, without a foreign key: history outlives the run.
// - ig_settings: every client that already uses Instagram without a settings row gets today's
//   limits written down, so a later change of the code's default does not change theirs.
// All these tables have table-level wasi_app grants and RLS (migrations 023, 125, 126), so
// the new columns need neither. Every column is optional: the version running during the
// deploy keeps working.
exports.up = (pgm) => {
  pgm.addColumns('automation_flows', {
    draft: { type: 'jsonb' },
    draft_version: { type: 'integer', notNull: true, default: 0 },
    published_at: { type: 'timestamptz' },
  });
  pgm.addColumn('flow_nodes', { removed_at: { type: 'timestamptz' } });
  pgm.addColumn('contact_flow_state', { start_event_id: { type: 'uuid', references: 'ig_events', onDelete: 'SET NULL' } });
  pgm.createIndex('contact_flow_state', 'start_event_id', { where: 'start_event_id is not null' });
  pgm.addColumn('flow_events', { run_id: { type: 'uuid' } });
  pgm.sql('create index flow_events_flow_history on flow_events (client_id, flow_id, created_at desc)');
  pgm.sql(`insert into ig_settings (client_id, hourly_cap, daily_cap)
           select distinct client_id, 30, 200 from ig_accounts
           on conflict (client_id) do nothing`);
};

// The ig_settings rows stay: they hold the limits those clients had anyway.
exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select(
    `select (select count(*) from automation_flows where published_at is not null or draft is not null)
          + (select count(*) from flow_nodes where removed_at is not null) as n`
  );
  if (Number(n) > 0) throw new Error('Cannot roll back 166_ig_automation_drafts: published automations, drafts or removed steps exist.');
  pgm.sql('drop index flow_events_flow_history');
  pgm.dropColumn('flow_events', 'run_id');
  pgm.dropIndex('contact_flow_state', 'start_event_id', { where: 'start_event_id is not null' });
  pgm.dropColumn('contact_flow_state', 'start_event_id');
  pgm.dropColumn('flow_nodes', 'removed_at');
  pgm.dropColumns('automation_flows', ['draft', 'draft_version', 'published_at']);
};
