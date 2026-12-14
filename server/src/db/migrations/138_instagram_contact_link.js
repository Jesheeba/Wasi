// MC-6b Instagram -> WhatsApp contact link (build-docs/features/mc-6-instagram-flows.md).
// - flow_nodes.type gains ask_whatsapp_number (Instagram flows only): asks for
//   a WhatsApp number and waits, like capture_reply ('always' / 'timeout').
// - ig_conversations.contact_id: the WhatsApp contact this Instagram person is
//   linked to (tag / field / sequence steps act on it). Set by the step when
//   the number is new (it creates the contact), or by a person in the inbox
//   when the number already belonged to a contact. Deleting the contact
//   unlinks, the conversation stays.
// - ig_conversations.whatsapp_phone / whatsapp_phone_at: the last number the
//   person gave, kept even when it is not linked (the inbox offers the link).
// ig_conversations already has a table-level wasi_app grant and RLS, so the
// new columns need no grant.

const NODE_TYPES = "'send_text', 'send_interactive_buttons', 'send_template', 'delay', 'action', 'end', 'capture_reply', 'send_form', 'condition', 'send_media', 'send_list', 'randomizer', 'go_to_flow', 'notify_team', 'http_request'";
const setNodeCheck = (pgm, extra) => {
  pgm.dropConstraint('flow_nodes', 'flow_nodes_type_check');
  pgm.addConstraint('flow_nodes', 'flow_nodes_type_check', { check: `type in (${NODE_TYPES}${extra})` });
};

exports.up = (pgm) => {
  setNodeCheck(pgm, ", 'ask_whatsapp_number'");
  pgm.addColumn('ig_conversations', {
    contact_id: { type: 'uuid', references: 'contacts', onDelete: 'SET NULL' },
    whatsapp_phone: { type: 'text' },
    whatsapp_phone_at: { type: 'timestamptz' },
  });
  pgm.createIndex('ig_conversations', 'contact_id', { where: 'contact_id is not null' });
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select(
    `select (select count(*) from flow_nodes where type = 'ask_whatsapp_number')
          + (select count(*) from ig_conversations where contact_id is not null or whatsapp_phone is not null) as n`
  );
  if (Number(n) > 0) throw new Error('Cannot roll back 138_instagram_contact_link: Ask for WhatsApp number steps or linked Instagram chats exist.');
  pgm.dropIndex('ig_conversations', 'contact_id', { where: 'contact_id is not null' });
  pgm.dropColumn('ig_conversations', ['contact_id', 'whatsapp_phone', 'whatsapp_phone_at']);
  setNodeCheck(pgm, '');
};
