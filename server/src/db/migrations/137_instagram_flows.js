// MC-6a Instagram flows (build-docs/features/mc-6-instagram-flows.md).
// - automation_flows.channel: a flow runs on WhatsApp or Instagram, fixed at creation.
// - contact_flow_state / flow_events: a run belongs to a contact (WhatsApp) OR an
//   Instagram conversation (an Instagram person has no phone, so no contacts row).
//   Exactly one is set; "one active flow" holds per conversation too.
// - ig_rules: action start_flow (flow_id, removed with the flow like WhatsApp
//   rules), applies_to story_mention.
// - ig_sends.source 'flow'; ig_conversations.auto_reply_at for the DM "*" rule
//   (once per conversation per 24 h, like chats.auto_reply_at).
// - flow_events 'reply_received': the DM that continues a flow after a comment's
//   private reply (the flow rests on that step until the person writes back).
// All tables already have table-level wasi_app grants and RLS, so new columns
// need no grant.

const EVENT_TYPES = "'entered', 'message_sent', 'button_clicked', 'timed_out', 'unmatched_input', 'superseded', 'stalled', 'completed', 'reply_captured', 'form_submitted', 'condition_evaluated', 'path_chosen', 'flow_jumped', 'http_requested'";
const eventCheck = (pgm, extra) => {
  pgm.dropConstraint('flow_events', 'flow_events_event_type_check');
  pgm.addConstraint('flow_events', 'flow_events_event_type_check', { check: `event_type in (${EVENT_TYPES}${extra})` });
};

exports.up = (pgm) => {
  pgm.addColumn('automation_flows', {
    channel: { type: 'text', notNull: true, default: 'whatsapp', check: "channel in ('whatsapp', 'instagram')" },
  });

  for (const table of ['contact_flow_state', 'flow_events']) {
    pgm.alterColumn(table, 'contact_id', { notNull: false });
    pgm.addColumn(table, {
      ig_conversation_id: { type: 'uuid', references: 'ig_conversations', onDelete: 'CASCADE' },
    });
    pgm.addConstraint(table, `${table}_one_subject_check`, { check: 'num_nonnulls(contact_id, ig_conversation_id) = 1' });
  }
  pgm.sql(`create unique index contact_flow_state_one_active_per_ig_conversation
             on contact_flow_state (client_id, ig_conversation_id)
             where ig_conversation_id is not null and status in ('active', 'processing')`);
  pgm.createIndex('flow_events', ['ig_conversation_id', 'created_at'], { where: 'ig_conversation_id is not null' });
  eventCheck(pgm, ", 'reply_received'");

  pgm.dropConstraint('ig_rules', 'ig_rules_action_check');
  pgm.addConstraint('ig_rules', 'ig_rules_action_check', { check: "action in ('public_reply', 'private_reply', 'both', 'dm_reply', 'start_flow')" });
  pgm.dropConstraint('ig_rules', 'ig_rules_applies_to_check');
  pgm.addConstraint('ig_rules', 'ig_rules_applies_to_check', { check: "applies_to in ('comment', 'dm', 'story', 'story_mention')" });
  pgm.addColumn('ig_rules', { flow_id: { type: 'uuid', references: 'automation_flows', onDelete: 'CASCADE' } });
  pgm.addConstraint('ig_rules', 'ig_rules_flow_check', { check: "(action = 'start_flow') = (flow_id is not null)" });

  pgm.dropConstraint('ig_sends', 'ig_sends_source_check');
  pgm.addConstraint('ig_sends', 'ig_sends_source_check', { check: "source in ('rule', 'ai', 'human', 'flow')" });

  pgm.addColumn('ig_conversations', { auto_reply_at: { type: 'timestamptz' } });
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select(
    `select (select count(*) from automation_flows where channel = 'instagram')
          + (select count(*) from ig_rules where action = 'start_flow' or applies_to = 'story_mention')
          + (select count(*) from ig_sends where source = 'flow')
          + (select count(*) from flow_events where event_type = 'reply_received') as n`
  );
  if (Number(n) > 0) throw new Error('Cannot roll back 137_instagram_flows: Instagram flows, flow rules or flow sends exist. Delete them first.');
  pgm.dropColumn('ig_conversations', 'auto_reply_at');
  pgm.dropConstraint('ig_sends', 'ig_sends_source_check');
  pgm.addConstraint('ig_sends', 'ig_sends_source_check', { check: "source in ('rule', 'ai', 'human')" });
  pgm.dropConstraint('ig_rules', 'ig_rules_flow_check');
  pgm.dropColumn('ig_rules', 'flow_id');
  pgm.dropConstraint('ig_rules', 'ig_rules_applies_to_check');
  pgm.addConstraint('ig_rules', 'ig_rules_applies_to_check', { check: "applies_to in ('comment', 'dm', 'story')" });
  pgm.dropConstraint('ig_rules', 'ig_rules_action_check');
  pgm.addConstraint('ig_rules', 'ig_rules_action_check', { check: "action in ('public_reply', 'private_reply', 'both', 'dm_reply')" });
  eventCheck(pgm, '');
  pgm.dropIndex('flow_events', ['ig_conversation_id', 'created_at']);
  pgm.sql('drop index contact_flow_state_one_active_per_ig_conversation');
  for (const table of ['flow_events', 'contact_flow_state']) {
    pgm.sql(`delete from ${table} where contact_id is null`);
    pgm.dropConstraint(table, `${table}_one_subject_check`);
    pgm.dropColumn(table, 'ig_conversation_id');
    pgm.alterColumn(table, 'contact_id', { notNull: true });
  }
  pgm.dropColumn('automation_flows', 'channel');
};
