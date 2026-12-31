// Instagram Comments page (build-docs/features/instagram-comments-workspace.md):
// likes, "done", AI reply suggestions, and "Instagram refuses our private messages".
exports.up = (pgm) => {
  // reply_lock_until: somebody is answering this one now, so a second press sends nothing.
  pgm.addColumns('ig_events', { liked_at: { type: 'timestamptz' }, done_at: { type: 'timestamptz' }, reply_lock_until: { type: 'timestamptz' } });
  pgm.sql("create index ig_events_engage on ig_events (client_id, created_at desc, id desc) where kind in ('comment', 'mention') and not is_own and deleted_at is null");
  pgm.sql("create index ig_events_engage_mentions on ig_events (client_id, created_at desc, id desc) where kind = 'mention' and not is_own and deleted_at is null");
  // The post a comment belongs to: an advert made from a post has its own media id. A column, because
  // under row level security Postgres does not use an index on a JSON expression.
  pgm.sql("alter table ig_events add column post_id text generated always as (coalesce(raw->'media'->>'original_media_id', media_id)) stored");
  pgm.createIndex('ig_events', ['client_id', 'post_id'], { name: 'ig_events_engage_post', where: "kind in ('comment', 'mention') and not is_own and deleted_at is null" });
  pgm.addColumn('ig_accounts', { dm_blocked_at: { type: 'timestamptz' } });
  pgm.addColumn('ig_settings', { suggest_replies: { type: 'boolean', notNull: true, default: false } });
  // One row per suggestion the AI was asked for, also when it had no answer.
  pgm.createTable('ig_suggestions', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    event_id: { type: 'uuid', notNull: true, references: 'ig_events', onDelete: 'CASCADE' },
    text: { type: 'text' }, // null: no answer
    outcome: { type: 'text', notNull: true, check: "outcome in ('suggested', 'refused_out_of_scope', 'model_error')" },
    sent_as: { type: 'text', check: "sent_as in ('written', 'edited')" }, // null: not used
    asked_by: { type: 'text' },
    model: { type: 'text' },
    tokens_in: { type: 'integer', notNull: true, default: 0 },
    tokens_out: { type: 'integer', notNull: true, default: 0 },
    cost_paise: { type: 'integer', notNull: true, default: 0 },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('ig_suggestions', ['client_id', { name: 'created_at', sort: 'DESC' }]);
  pgm.createIndex('ig_suggestions', 'event_id');
  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  pgm.sql('grant select, insert, update, delete on ig_suggestions to wasi_app');
  pgm.sql('alter table ig_suggestions enable row level security');
  pgm.sql('alter table ig_suggestions force row level security');
  pgm.sql(`create policy tenant_isolation on ig_suggestions using (client_id = ${setting}) with check (client_id = ${setting})`);
};
exports.down = (pgm) => {
  pgm.dropTable('ig_suggestions');
  pgm.dropColumn('ig_settings', 'suggest_replies');
  pgm.dropColumn('ig_accounts', 'dm_blocked_at');
  pgm.dropColumn('ig_events', 'post_id'); // with its index
  pgm.dropIndex('ig_events', [], { name: 'ig_events_engage_mentions' });
  pgm.dropIndex('ig_events', [], { name: 'ig_events_engage' });
  pgm.dropColumns('ig_events', ['liked_at', 'done_at', 'reply_lock_until']);
};
