// Instagram link click count (build-docs/features/instagram-link-clicks.md). One row per link
// per message. Which message it belongs to: its id is in ig_sends.extra.links.
exports.up = (pgm) => {
  pgm.createTable('ig_links', {
    id: { type: 'uuid', primaryKey: true },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    url: { type: 'text', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    first_opened_at: { type: 'timestamptz' },
  });
  pgm.createIndex('ig_links', 'client_id');
  // Written only by the sender and the public page (not tenant roles); the app reads.
  pgm.sql('grant select on ig_links to wasi_app');
  pgm.sql('alter table ig_links enable row level security');
  pgm.sql('alter table ig_links force row level security');
  pgm.sql(`create policy tenant_isolation on ig_links using (client_id = nullif(current_setting('app.current_client_id', true), '')::uuid)`);
};
exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select('select count(*) as n from ig_links');
  if (Number(n) > 0) throw new Error('Cannot roll back 181_ig_links: links in messages already sent would stop opening.');
  pgm.dropTable('ig_links');
};
