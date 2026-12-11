// Instagram automation, step IG1 (build-docs/features/instagram-automation.md):
// connected accounts (Instagram API with Unified Login, social Meta app),
// what people sent (ig_events), who they are (ig_conversations) and what
// Wasi sent back (ig_sends). Tokens encrypted (utils/encryption.js), never
// returned to the browser. Tenant tables: wasi_app grant + RLS (as 106).
function tenantTable(pgm, table) {
  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  pgm.sql(`grant select, insert, update, delete on ${table} to wasi_app`);
  pgm.sql(`alter table ${table} enable row level security`);
  pgm.sql(`alter table ${table} force row level security`);
  pgm.sql(`create policy tenant_isolation on ${table} using (client_id = ${setting}) with check (client_id = ${setting})`);
}

const clientId = { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' };
const now = (pgm) => ({ type: 'timestamptz', notNull: true, default: pgm.func('now()') });

exports.up = (pgm) => {
  pgm.createTable('ig_accounts', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: clientId,
    // One client per account: an account's messages must never reach two clients.
    ig_user_id: { type: 'text', notNull: true, unique: true },
    username: { type: 'text' },
    access_token_encrypted: { type: 'text', notNull: true },
    status: { type: 'text', notNull: true, default: 'active', check: "status in ('active', 'expired', 'revoked')" },
    webhook_subscribed: { type: 'boolean', notNull: true, default: false },
    last_error: { type: 'text' },
    connected_at: now(pgm),
  });
  pgm.createIndex('ig_accounts', 'client_id');
  tenantTable(pgm, 'ig_accounts');

  // One row per Instagram user who commented on or messaged an account. The
  // ai_* columns mean the same as on WhatsApp `chats` (services/aiAgent/gates.js).
  pgm.createTable('ig_conversations', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: clientId,
    account_id: { type: 'uuid', notNull: true, references: 'ig_accounts', onDelete: 'CASCADE' },
    ig_user_id: { type: 'text', notNull: true },
    handle: { type: 'text' },
    last_inbound_at: { type: 'timestamptz' }, // last DM / story reply: opens the 24 h DM window
    last_human_reply_at: { type: 'timestamptz' }, // a person replied (fed to the AI's human-active gate)
    ai_muted: { type: 'boolean', notNull: true, default: false },
    ai_cooldown_until: { type: 'timestamptz' },
    ai_handover_reason: { type: 'text' }, // set = "needs a person"
    ai_handover_at: { type: 'timestamptz' },
    last_activity_at: now(pgm),
    created_at: now(pgm),
  });
  pgm.addConstraint('ig_conversations', 'ig_conversations_account_user_key', { unique: ['account_id', 'ig_user_id'] });
  pgm.createIndex('ig_conversations', ['client_id', 'last_activity_at']);
  tenantTable(pgm, 'ig_conversations');

  pgm.createTable('ig_events', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: clientId,
    account_id: { type: 'uuid', notNull: true, references: 'ig_accounts', onDelete: 'CASCADE' },
    conversation_id: { type: 'uuid', references: 'ig_conversations', onDelete: 'SET NULL' },
    kind: { type: 'text', notNull: true, check: "kind in ('comment', 'mention', 'dm', 'story_reply', 'story_mention')" },
    provider_id: { type: 'text', notNull: true },
    author_id: { type: 'text' },
    author_handle: { type: 'text' },
    text: { type: 'text' },
    media_id: { type: 'text' },
    parent_id: { type: 'text' },
    is_own: { type: 'boolean', notNull: true, default: false }, // the account's own comment: never acted on
    occurred_at: { type: 'timestamptz' },
    raw: { type: 'jsonb' },
    created_at: now(pgm),
  });
  pgm.addConstraint('ig_events', 'ig_events_account_provider_key', { unique: ['account_id', 'provider_id'] });
  pgm.createIndex('ig_events', ['conversation_id', 'created_at']);
  tenantTable(pgm, 'ig_events');

  pgm.createTable('ig_sends', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: clientId,
    account_id: { type: 'uuid', notNull: true, references: 'ig_accounts', onDelete: 'CASCADE' },
    conversation_id: { type: 'uuid', references: 'ig_conversations', onDelete: 'SET NULL' },
    event_id: { type: 'uuid', references: 'ig_events', onDelete: 'SET NULL' },
    channel: { type: 'text', notNull: true, check: "channel in ('public', 'private', 'dm')" },
    body: { type: 'text', notNull: true },
    source: { type: 'text', notNull: true, check: "source in ('rule', 'ai', 'human')" },
    rule_id: { type: 'uuid' },
    // shadow = AI reply written but not sent (AI pilot gate); skipped = a
    // limit or window stopped it (reason says which).
    status: { type: 'text', notNull: true, check: "status in ('sent', 'failed', 'shadow', 'skipped')" },
    reason: { type: 'text' },
    provider_id: { type: 'text' },
    sent_by: { type: 'text' }, // owner / team member id for human sends
    created_at: now(pgm),
  });
  pgm.createIndex('ig_sends', ['conversation_id', 'created_at']);
  pgm.createIndex('ig_sends', ['client_id', 'source', 'created_at']);
  // At most one sent private reply per comment (Meta allows exactly one).
  pgm.sql("create unique index ig_sends_one_private_reply on ig_sends (event_id) where channel = 'private' and status = 'sent'");
  tenantTable(pgm, 'ig_sends');
};

exports.down = async (pgm) => {
  const live = await pgm.db.select('select count(*)::int as n from ig_accounts');
  if (live[0].n > 0) throw new Error('Cannot roll back 125_instagram: Instagram accounts are connected. Disconnect and remove them first.');
  pgm.dropTable('ig_sends');
  pgm.dropTable('ig_events');
  pgm.dropTable('ig_conversations');
  pgm.dropTable('ig_accounts');
};
