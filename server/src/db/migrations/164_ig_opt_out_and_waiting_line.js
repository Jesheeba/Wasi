// Instagram phase 0 (services/igAutomation.js, services/igWaitingLine.js).
// - ig_conversations.opted_out_at: this person wrote STOP; no automatic message until START.
// - ig_events.auto_state: what automation still owes this event. A column, not a table:
//   there is exactly one automatic answer per event, so the event row itself is the queue
//   entry, and one state answers both "waits for room under the limit" and "stored, but the
//   process stopped before handling it".
//     new          stored, not handled yet
//     handling     being handled now (auto_at = since when)
//     waiting      a sending limit held the answer back; auto_rule_id = whose answer
//     interrupted  the process stopped while handling; may be out, never sent again
//     null         finished, or from before this migration: never picked up
// Both tables have table-level wasi_app grants and RLS (migration 125), so the new
// columns need neither.
exports.up = (pgm) => {
  pgm.addColumn('ig_conversations', { opted_out_at: { type: 'timestamptz' } });
  pgm.addColumns('ig_events', {
    auto_state: { type: 'text', check: "auto_state in ('new', 'handling', 'waiting', 'interrupted')" },
    auto_at: { type: 'timestamptz' },
    auto_rule_id: { type: 'uuid', references: 'ig_rules', onDelete: 'SET NULL' },
  });
  pgm.createIndex('ig_events', ['client_id', 'auto_state'], { name: 'ig_events_auto_state', where: 'auto_state is not null' });
  pgm.createIndex('ig_events', 'auto_rule_id', { where: 'auto_rule_id is not null' }); // deleting a rule looks here
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select(
    `select (select count(*) from ig_conversations where opted_out_at is not null)
          + (select count(*) from ig_events where auto_state is not null) as n`
  );
  if (Number(n) > 0) throw new Error('Cannot roll back 164_ig_opt_out_and_waiting_line: people have opted out, or automatic answers are waiting.');
  pgm.dropIndex('ig_events', 'auto_rule_id');
  pgm.dropIndex('ig_events', [], { name: 'ig_events_auto_state' });
  pgm.dropColumns('ig_events', ['auto_state', 'auto_at', 'auto_rule_id']);
  pgm.dropColumn('ig_conversations', 'opted_out_at');
};
