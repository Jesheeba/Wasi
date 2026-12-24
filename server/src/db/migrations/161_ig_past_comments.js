// Instagram: send a comment rule to people who already commented
// (build-docs/features/instagram-past-comments.md). ig_past_runs is one press of
// the button; ig_past_run_items one comment in it. services/igPastComments.js.
function tenantTable(pgm, table) {
  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  pgm.sql(`grant select, insert, update, delete on ${table} to wasi_app`);
  pgm.sql(`alter table ${table} enable row level security`);
  pgm.sql(`alter table ${table} force row level security`);
  pgm.sql(`create policy tenant_isolation on ${table} using (client_id = ${setting}) with check (client_id = ${setting})`);
}

const id = (pgm) => ({ type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') });
const parent = (table) => ({ type: 'uuid', notNull: true, references: table, onDelete: 'CASCADE' });

exports.up = (pgm) => {
  pgm.createTable('ig_past_runs', {
    id: id(pgm),
    client_id: parent('clients'),
    // null once the rule is deleted: what was sent still counts in the limits
    rule_id: { type: 'uuid', references: 'ig_rules', onDelete: 'SET NULL' },
    status: { type: 'text', notNull: true, default: 'running', check: "status in ('running', 'done', 'stopped')" },
    reason: { type: 'text' }, // why it stopped
    created_by: { type: 'text' }, // team member id, or the client id for the owner
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    finished_at: { type: 'timestamptz' },
  });
  pgm.createIndex('ig_past_runs', ['client_id', 'created_at']);
  pgm.sql("create unique index ig_past_runs_one_running on ig_past_runs (client_id) where status = 'running'");
  tenantTable(pgm, 'ig_past_runs');

  pgm.createTable('ig_past_run_items', {
    id: id(pgm),
    client_id: parent('clients'),
    run_id: parent('ig_past_runs'),
    event_id: parent('ig_events'),
    status: { type: 'text', notNull: true, default: 'pending', check: "status in ('pending', 'sending', 'sent', 'skipped', 'failed')" },
    reason: { type: 'text' },
    claimed_at: { type: 'timestamptz' }, // when the runner took it; sends after this are its own
  });
  pgm.addConstraint('ig_past_run_items', 'ig_past_run_items_run_event_key', { unique: ['run_id', 'event_id'] });
  pgm.createIndex('ig_past_run_items', 'event_id');
  tenantTable(pgm, 'ig_past_run_items');

  // "Did the business reply in this comment's thread?", asked for every comment in the list.
  pgm.createIndex('ig_events', ['account_id', 'parent_id'], { name: 'ig_events_replies', where: 'parent_id is not null' });
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select('select count(*)::int as n from ig_past_runs');
  if (n > 0) throw new Error('Cannot roll back 161_ig_past_comments: runs to past comments exist. Delete them first.');
  pgm.dropIndex('ig_events', [], { name: 'ig_events_replies' });
  pgm.dropTable('ig_past_run_items');
  pgm.dropTable('ig_past_runs');
};
