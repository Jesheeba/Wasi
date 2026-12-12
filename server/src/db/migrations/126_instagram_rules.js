// Instagram rules + auto DM + AI usage (build-docs/features/instagram-automation.md, IG2/IG3).
// ig_rules: keyword rules for comments, DMs and story replies.
// ig_settings: one row per client (pause, caps, blocklist, AI on/off).
// ig_sends gains model/cost for AI replies (ai_replies is tied to WhatsApp chats).
function tenantTable(pgm, table) {
  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  pgm.sql(`grant select, insert, update, delete on ${table} to wasi_app`);
  pgm.sql(`alter table ${table} enable row level security`);
  pgm.sql(`alter table ${table} force row level security`);
  pgm.sql(`create policy tenant_isolation on ${table} using (client_id = ${setting}) with check (client_id = ${setting})`);
}

const now = (pgm) => ({ type: 'timestamptz', notNull: true, default: pgm.func('now()') });

exports.up = (pgm) => {
  pgm.createTable('ig_rules', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    name: { type: 'text', notNull: true },
    applies_to: { type: 'text', notNull: true, check: "applies_to in ('comment', 'dm', 'story')" },
    media_id: { type: 'text' }, // comments on one post only; null = any post
    keywords: { type: 'text[]', notNull: true }, // '*' = any comment
    action: { type: 'text', notNull: true, check: "action in ('public_reply', 'private_reply', 'both', 'dm_reply')" },
    reply_text: { type: 'text' }, // public reply, or the DM for dm_reply
    dm_text: { type: 'text' }, // private reply to a comment
    enabled: { type: 'boolean', notNull: true, default: true },
    priority: { type: 'integer', notNull: true, default: 0 },
    created_at: now(pgm),
    updated_at: now(pgm),
  });
  pgm.createIndex('ig_rules', 'client_id');
  tenantTable(pgm, 'ig_rules');

  pgm.createTable('ig_settings', {
    client_id: { type: 'uuid', primaryKey: true, references: 'clients', onDelete: 'CASCADE' },
    auto_paused: { type: 'boolean', notNull: true, default: false },
    hourly_cap: { type: 'integer', notNull: true, default: 30, check: 'hourly_cap between 1 and 200' },
    daily_cap: { type: 'integer', notNull: true, default: 200, check: 'daily_cap between 1 and 1000' },
    blocklist: { type: 'text[]', notNull: true, default: '{}' },
    ai_enabled: { type: 'boolean', notNull: true, default: false },
    updated_at: now(pgm),
  });
  tenantTable(pgm, 'ig_settings');

  pgm.addColumns('ig_sends', {
    model: { type: 'text' },
    cost_paise: { type: 'integer' },
  });
  pgm.createIndex('ig_sends', ['conversation_id', 'source', 'created_at'], { name: 'ig_sends_conv_source_idx' });
};

exports.down = async (pgm) => {
  const n = await pgm.db.select('select count(*)::int as n from ig_rules');
  if (n[0].n > 0) throw new Error('Cannot roll back 126_instagram_rules: Instagram rules exist. Delete them first.');
  pgm.dropIndex('ig_sends', [], { name: 'ig_sends_conv_source_idx' });
  pgm.dropColumns('ig_sends', ['model', 'cost_paise']);
  pgm.dropTable('ig_settings');
  pgm.dropTable('ig_rules');
};
