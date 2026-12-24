// After an Instagram comment rule's file: a follow invitation and one reminder
// (build-docs/features/instagram-ready-made.md). The invitation replaces "must follow first",
// which Meta's spam policy names; no rule had it on. require_follow/follow_text stay, unused,
// so the version running during the deploy keeps working.
// remind_at is cleared by any message from the person or a reply from the team.
// Both tables have table-level wasi_app grants and RLS.
exports.up = (pgm) => {
  pgm.addColumns('ig_rules', {
    invite_follow: { type: 'boolean', notNull: true, default: false },
    invite_text: { type: 'text' },
    reminder_hours: { type: 'smallint', check: 'reminder_hours between 1 and 22' },
    reminder_text: { type: 'text' },
  });
  pgm.addColumns('ig_conversations', {
    remind_at: { type: 'timestamptz' },
    remind_rule_id: { type: 'uuid', references: 'ig_rules', onDelete: 'SET NULL' },
  });
  pgm.createIndex('ig_conversations', 'remind_at', { where: 'remind_at is not null' });
};

exports.down = (pgm) => {
  pgm.dropColumns('ig_conversations', ['remind_at', 'remind_rule_id']);
  pgm.dropColumns('ig_rules', ['invite_follow', 'invite_text', 'reminder_hours', 'reminder_text']);
};
