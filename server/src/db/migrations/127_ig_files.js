// Instagram DM files, phase A (build-docs/features/instagram-dm-rich-messages.md).
// ig_files: one row per file a client sent (bytes live in Supabase Storage,
// utils/objectStorage.js; only the path is stored here). ig_sends.file_id
// links a sent DM to its file. Tenant table: wasi_app grant + RLS (as 125).
exports.up = (pgm) => {
  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  pgm.createTable('ig_files', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    storage_path: { type: 'text', notNull: true, unique: true },
    file_name: { type: 'text', notNull: true },
    mime: { type: 'text', notNull: true },
    kind: { type: 'text', notNull: true, check: "kind in ('image', 'video', 'audio', 'file')" },
    bytes: { type: 'integer', notNull: true },
    created_by: { type: 'text' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('ig_files', ['client_id', 'created_at']);
  pgm.sql('grant select, insert, update, delete on ig_files to wasi_app');
  pgm.sql('alter table ig_files enable row level security');
  pgm.sql('alter table ig_files force row level security');
  pgm.sql(`create policy tenant_isolation on ig_files using (client_id = ${setting}) with check (client_id = ${setting})`);
  pgm.addColumn('ig_sends', { file_id: { type: 'uuid', references: 'ig_files', onDelete: 'SET NULL' } });
};

exports.down = async (pgm) => {
  const live = await pgm.db.select('select count(*)::int as n from ig_files');
  if (live[0].n > 0) throw new Error('Cannot roll back 127_ig_files: files have been sent. Their stored copies would be orphaned.');
  pgm.dropColumn('ig_sends', 'file_id');
  pgm.dropTable('ig_files');
};
