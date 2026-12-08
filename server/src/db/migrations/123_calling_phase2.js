// WhatsApp calling phase 2 (build-docs/features/whatsapp-calling-phase2.md):
// the business calls the customer.
//
// 1. wabas.calling_agents_can_call: calls the business places are charged by
//    Meta, so by default only the Owner, Admins and Managers may place them
//    (owner decision 2026-12-08). This per-account switch, set by the
//    Owner/Admin in Settings > WhatsApp > Voice calls and recorded in
//    audit_log, lets Agents call too. Default off. wabas has column-level
//    SELECT grants for wasi_app (migration 013), so the new column is
//    granted explicitly (the trap migrations 043/069 fixed).
// 2. At most one live outgoing call per chat: two people pressing Call on
//    the same customer at once must not both ring them (and both be
//    charged). The route inserts the row before asking Meta, so this index
//    is the atomic claim.

exports.up = (pgm) => {
  pgm.addColumns('wabas', {
    calling_agents_can_call: { type: 'boolean', notNull: true, default: false },
  });
  pgm.sql('grant select (calling_agents_can_call) on wabas to wasi_app');
  pgm.sql(`create unique index whatsapp_calls_one_live_outbound_per_chat
    on whatsapp_calls (chat_id)
    where direction = 'outbound' and status in ('ringing', 'connecting', 'in_progress')`);
};

exports.down = (pgm) => {
  pgm.sql('drop index if exists whatsapp_calls_one_live_outbound_per_chat');
  pgm.sql('revoke select (calling_agents_can_call) on wabas from wasi_app');
  pgm.dropColumns('wabas', ['calling_agents_can_call']);
};
