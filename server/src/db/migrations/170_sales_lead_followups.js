// Sales leads, steps 3 to 5 (build-docs/features/sales-leads.md): the public
// demo form, follow-up messages, and the webinar and survey forms.
//
//   sales_leads.requested_call_at  the time the person asked for on the demo
//     form. A wish, not a booking: the team confirms it.
//   sales_lead_codes     WhatsApp codes sent by the demo form; also what the
//     sending limits are counted from. Deleted after two days.
//   sales_lead_messages  one row per lead, message and channel, so nothing is
//     ever sent twice.
//   sales_settings       one row: follow-up switches, webinar and survey forms.
//
// Platform-internal, privileged connection only: no wasi_app grant.
exports.up = (pgm) => {
  pgm.addColumns('sales_leads', {
    requested_call_at: { type: 'timestamptz' },
    paused_at: { type: 'timestamptz' }, // follow-ups wait: they replied, or the team paused
    pause_reason: { type: 'text', check: "pause_reason in ('reply', 'team')" },
    opted_out_at: { type: 'timestamptz' }, // STOP or unsubscribe: ends both channels
  });

  pgm.createTable('sales_lead_codes', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    phone: { type: 'text', notNull: true },
    code_hash: { type: 'text', notNull: true },
    ip: { type: 'text' },
    tries: { type: 'integer', notNull: true, default: 0 },
    used_at: { type: 'timestamptz' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('sales_lead_codes', ['created_at']);
  pgm.createIndex('sales_lead_codes', ['phone', 'created_at']);

  pgm.createTable('sales_lead_messages', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    lead_id: { type: 'uuid', notNull: true, references: 'sales_leads', onDelete: 'CASCADE' },
    key: { type: 'text', notNull: true }, // salesLeadTexts.js: 'A1', 'contacted', ...
    channel: { type: 'text', notNull: true, check: "channel in ('whatsapp', 'email')" },
    // skipped = could not be sent for a reason that will not change by itself
    status: { type: 'text', notNull: true, default: 'sending', check: "status in ('sending', 'retry', 'sent', 'delivered', 'read', 'failed', 'skipped')" },
    subject: { type: 'text' },
    body: { type: 'text', notNull: true },
    meta_message_id: { type: 'text' },
    error: { type: 'text' },
    tries: { type: 'integer', notNull: true, default: 1 },
    next_try_at: { type: 'timestamptz' },
    admin_id: { type: 'uuid', references: 'admin_users', onDelete: 'SET NULL' }, // null = a follow-up
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    sent_at: { type: 'timestamptz' },
  });
  pgm.addConstraint('sales_lead_messages', 'sales_lead_messages_once', 'unique (lead_id, key, channel)');
  pgm.createIndex('sales_lead_messages', 'meta_message_id', { where: 'meta_message_id is not null' });
  pgm.createIndex('sales_lead_messages', 'next_try_at', { where: "status = 'retry'" });

  pgm.createTable('sales_settings', {
    id: { type: 'boolean', primaryKey: true, default: true, check: 'id' }, // only one row can exist
    sequences: { type: 'jsonb', notNull: true, default: '{}' }, // { A: "<on since>" }; absent = off
    webinar: { type: 'jsonb', notNull: true, default: '{}' },
    survey: { type: 'jsonb', notNull: true, default: '{}' },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.sql('insert into sales_settings default values');
};

exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from sales_lead_messages) then
      raise exception 'Cannot roll back 170_sales_lead_followups: messages were sent to leads.';
    end if;
  end $$`);
  pgm.dropTable('sales_settings');
  pgm.dropTable('sales_lead_messages');
  pgm.dropTable('sales_lead_codes');
  pgm.dropColumns('sales_leads', ['requested_call_at', 'paused_at', 'pause_reason', 'opted_out_at']);
};
