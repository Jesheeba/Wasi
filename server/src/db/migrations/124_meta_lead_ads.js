// Meta Lead Ads (build-docs/features/lead-ads.md), on the social Meta app.
//
// meta_lead_pages: a client's connected Facebook Pages. The Page token is
// stored encrypted (utils/encryption.js) and never returned to the browser.
// leads: one row per lead-form submission, unique on Meta's leadgen_id, so a
// webhook replay or an import overlap never duplicates.
// Also widens the forward-event CHECKs for 'lead.received' (same shape as
// 032_widen_forward_events.js). Tenant tables: wasi_app grant + RLS (as 106).
const NEW_EVENTS = "array['message.received', 'message.status', 'message_template_status_update', 'account_update', 'lead.received']::text[]";
const OLD_EVENTS = "array['message.received', 'message.status', 'message_template_status_update', 'account_update']::text[]";

function tenantTable(pgm, table) {
  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  pgm.sql(`grant select, insert, update, delete on ${table} to wasi_app`);
  pgm.sql(`alter table ${table} enable row level security`);
  pgm.sql(`alter table ${table} force row level security`);
  pgm.sql(`create policy tenant_isolation on ${table} using (client_id = ${setting}) with check (client_id = ${setting})`);
}

exports.up = (pgm) => {
  pgm.createTable('meta_lead_pages', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    // One client per Page: a Page's leads must never reach two clients.
    page_id: { type: 'text', notNull: true, unique: true },
    page_name: { type: 'text' },
    access_token_encrypted: { type: 'text', notNull: true },
    fb_user_id: { type: 'text' },
    is_enabled: { type: 'boolean', notNull: true, default: true },
    subscribed: { type: 'boolean', notNull: true, default: false },
    last_error: { type: 'text' },
    connected_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('meta_lead_pages', 'client_id');
  tenantTable(pgm, 'meta_lead_pages');

  pgm.createTable('leads', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    source: { type: 'text', notNull: true, check: "source in ('fb_lead_ads', 'ig_lead_ads')" },
    leadgen_id: { type: 'text', notNull: true, unique: true },
    page_id: { type: 'text', notNull: true },
    form_id: { type: 'text' },
    form_name: { type: 'text' },
    ad_id: { type: 'text' },
    ad_name: { type: 'text' },
    adset_id: { type: 'text' },
    campaign_id: { type: 'text' },
    campaign_name: { type: 'text' },
    field_data: { type: 'jsonb', notNull: true, default: pgm.func("'[]'::jsonb") },
    name: { type: 'text' },
    email: { type: 'text' },
    phone: { type: 'text' },
    contact_id: { type: 'uuid', references: 'contacts', onDelete: 'SET NULL' },
    status: { type: 'text', notNull: true, default: 'new', check: "status in ('new', 'contacted', 'qualified', 'lost')" },
    created_time: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('leads', ['client_id', 'created_at']);
  tenantTable(pgm, 'leads');

  for (const [table, column] of [['client_webhooks', 'events'], ['wabas', 'forward_events']]) {
    const name = table === 'wabas' ? 'wabas_forward_events_known_check' : 'client_webhooks_events_known_check';
    pgm.dropConstraint(table, name);
    pgm.addConstraint(table, name, { check: `${column} <@ ${NEW_EVENTS}` });
  }
};

exports.down = async (pgm) => {
  const live = await pgm.db.select('select (select count(*) from leads) + (select count(*) from meta_lead_pages) as n');
  if (Number(live[0].n) > 0) {
    throw new Error('Cannot roll back 124_meta_lead_ads: leads or connected Pages exist. Export and remove them first.');
  }
  const subscribed = await pgm.db.select(
    `select client_id from wabas where forward_events @> array['lead.received']::text[]
     union select client_id from client_webhooks where events @> array['lead.received']::text[]`
  );
  if (subscribed.length) {
    throw new Error(`Cannot roll back 124_meta_lead_ads: lead.received forwarding is on for client_id(s) ${subscribed.map((r) => r.client_id).join(', ')}.`);
  }
  for (const [table, column] of [['client_webhooks', 'events'], ['wabas', 'forward_events']]) {
    const name = table === 'wabas' ? 'wabas_forward_events_known_check' : 'client_webhooks_events_known_check';
    pgm.dropConstraint(table, name);
    pgm.addConstraint(table, name, { check: `${column} <@ ${OLD_EVENTS}` });
  }
  pgm.dropTable('leads');
  pgm.dropTable('meta_lead_pages');
};
