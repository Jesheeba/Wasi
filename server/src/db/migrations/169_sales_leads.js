// Wasi's own sales leads (build-docs/features/sales-leads.md), step 1. Not to be
// confused with `leads`, which holds clients' Facebook/Instagram lead-form leads.
//
//   sales_leads        one card per business that may buy Wasi.
//   sales_lead_events  the card's timeline, and later the basis of the reports.
//   clients.signup_partner_app_id  set when the account was created on a partner's
//     connect page: an unpaid Zeedra tenant is Zeedra's customer, not Wasi's lead.
//
// Platform-internal, privileged connection only: no wasi_app grant.
const STAGES = ['didnt_book', 'signed_up', 'webinar', 'survey', 'new', 'contacted', 'not_attended', 'demo_done', 'nurturing', 'won', 'lost'];

exports.up = (pgm) => {
  pgm.createTable('sales_leads', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    name: { type: 'text', notNull: true },
    business_name: { type: 'text' },
    phone: { type: 'text', unique: true }, // digits with country code
    email: { type: 'text' },
    city: { type: 'text' },
    business_type: { type: 'text' },
    team_size: { type: 'text' },
    source: { type: 'text', notNull: true },
    stage: { type: 'text', notNull: true, check: `stage in (${STAGES.map((s) => `'${s}'`).join(', ')})` },
    stage_since: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    lost_reason: { type: 'text' },
    follow_up_on: { type: 'date' },
    // Set = the person agreed to WhatsApp messages from Wasi. Null = email only.
    whatsapp_consent_at: { type: 'timestamptz' },
    client_id: { type: 'uuid', unique: true, references: 'clients', onDelete: 'SET NULL' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('sales_leads', 'created_at');
  pgm.sql('create index sales_leads_email_idx on sales_leads (lower(email))');

  pgm.createTable('sales_lead_events', {
    id: { type: 'bigserial', primaryKey: true },
    lead_id: { type: 'uuid', notNull: true, references: 'sales_leads', onDelete: 'CASCADE' },
    type: { type: 'text', notNull: true },
    detail: { type: 'jsonb', notNull: true, default: '{}' },
    admin_id: { type: 'uuid', references: 'admin_users', onDelete: 'SET NULL' }, // null = the system
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('sales_lead_events', ['lead_id', 'created_at']);

  pgm.addColumn('clients', { signup_partner_app_id: { type: 'text', references: 'partner_apps', onDelete: 'SET NULL' } });
};

exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from sales_leads) then
      raise exception 'Cannot roll back 169_sales_leads: sales leads exist.';
    end if;
  end $$`);
  pgm.dropColumn('clients', 'signup_partner_app_id');
  pgm.dropTable('sales_lead_events');
  pgm.dropTable('sales_leads');
};
