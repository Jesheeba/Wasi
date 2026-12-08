// WhatsApp calling, phase 1 (build-docs/features/whatsapp-calling.md).
//
// One row per voice call a customer places to the business number. Created
// by the `calls` webhook (event connect), answered from the browser inbox,
// closed by the webhook (event terminate) or a local hang up/decline.
// meta_call_id is unique so a redelivered webhook never makes a second row.
// offer_sdp/answer_sdp are only needed while the call is being set up and are
// cleared when it ends. answered_by_id is not a foreign key (same as
// consent_events): deleting a team member never erases who took a call.
//
// Tenant table: wasi_app grant + RLS, same as 097. The webhook writes with the
// privileged pool and scopes by client_id explicitly.
exports.up = (pgm) => {
  pgm.createTable('whatsapp_calls', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    waba_id: { type: 'uuid', references: 'wabas', onDelete: 'SET NULL' },
    chat_id: { type: 'uuid', references: 'chats', onDelete: 'SET NULL' },
    contact_id: { type: 'uuid', references: 'contacts', onDelete: 'SET NULL' },
    meta_call_id: { type: 'text', notNull: true, unique: true },
    direction: { type: 'text', notNull: true, default: 'inbound', check: "direction in ('inbound', 'outbound')" },
    status: {
      type: 'text', notNull: true, default: 'ringing',
      check: "status in ('ringing', 'connecting', 'in_progress', 'completed', 'missed', 'rejected', 'failed')",
    },
    caller_phone: { type: 'text' },
    caller_name: { type: 'text' },
    offer_sdp: { type: 'text' },
    answer_sdp: { type: 'text' },
    answered_by_type: { type: 'text', check: "answered_by_type in ('owner', 'team_member')" },
    answered_by_id: { type: 'uuid' },
    answered_by_name: { type: 'text' },
    ringing_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    connecting_at: { type: 'timestamptz' },
    answered_at: { type: 'timestamptz' },
    ended_at: { type: 'timestamptz' },
    duration_seconds: { type: 'integer' },
    end_reason: { type: 'text' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createIndex('whatsapp_calls', ['client_id', 'status']);
  pgm.createIndex('whatsapp_calls', ['chat_id', 'ringing_at']);

  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  pgm.sql('grant select, insert, update, delete on whatsapp_calls to wasi_app');
  pgm.sql('alter table whatsapp_calls enable row level security');
  pgm.sql('alter table whatsapp_calls force row level security');
  pgm.sql(`create policy tenant_isolation on whatsapp_calls using (client_id = ${setting}) with check (client_id = ${setting})`);
};

// Refuses to drop real call history (same live-row check as 032's down()).
exports.down = async (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from whatsapp_calls) then
      raise exception 'Cannot roll back 121_whatsapp_calls: whatsapp_calls has rows (real call history).';
    end if;
  end $$;`);
  pgm.dropTable('whatsapp_calls');
};
