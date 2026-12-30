// Instagram "What happened" (build-docs/features/instagram-what-happened.md): why an incoming
// event got no automatic answer, when nothing else in the database says so. { code, ... }.
exports.up = (pgm) => {
  pgm.addColumn('ig_events', { auto_note: { type: 'jsonb' } });
  pgm.createIndex('ig_events', ['client_id', { name: 'created_at', sort: 'DESC' }], { name: 'ig_events_client_recent' });
  pgm.createIndex('ig_sends', 'event_id', { name: 'ig_sends_event', where: 'event_id is not null' });
  pgm.createIndex('contact_flow_state', ['ig_conversation_id', 'created_at'], { name: 'contact_flow_state_ig_runs', where: 'ig_conversation_id is not null' });
};
exports.down = (pgm) => {
  pgm.dropIndex('contact_flow_state', [], { name: 'contact_flow_state_ig_runs' });
  pgm.dropIndex('ig_sends', [], { name: 'ig_sends_event' });
  pgm.dropIndex('ig_events', [], { name: 'ig_events_client_recent' });
  pgm.dropColumn('ig_events', 'auto_note');
};
