// Login codes that never arrived (build-docs/features/undelivered-login-codes.md).
// messages.undelivered_at: when Wasi gave up waiting for Meta's "delivered" on
// an Authentication send. `status` stays 'sent', so a late "delivered" still
// lands normally. Also widens the forward-event CHECKs for 'message.undelivered'
// (same shape as 124). No new grant: messages has a table-level wasi_app grant.
const OLD_EVENTS = "array['message.received', 'message.status', 'message_template_status_update', 'account_update', 'lead.received']::text[]";
const NEW_EVENTS = "array['message.received', 'message.status', 'message.undelivered', 'message_template_status_update', 'account_update', 'lead.received']::text[]";
const TARGETS = [
  ['client_webhooks', 'events', 'client_webhooks_events_known_check'],
  ['wabas', 'forward_events', 'wabas_forward_events_known_check'],
];

function setEvents(pgm, events) {
  for (const [table, column, name] of TARGETS) {
    pgm.dropConstraint(table, name);
    pgm.addConstraint(table, name, { check: `${column} <@ ${events}` });
  }
}

exports.up = (pgm) => {
  pgm.addColumn('messages', { undelivered_at: { type: 'timestamptz' } });
  // What the runner scans every minute: only messages still waiting on Meta.
  pgm.sql(`create index messages_awaiting_delivery_idx on messages (sent_at)
            where direction = 'out' and status = 'sent' and undelivered_at is null`);
  setEvents(pgm, NEW_EVENTS);
};

exports.down = async (pgm) => {
  const subscribed = await pgm.db.select(
    `select client_id from wabas where forward_events @> array['message.undelivered']::text[]
     union select client_id from client_webhooks where events @> array['message.undelivered']::text[]`
  );
  if (subscribed.length) {
    throw new Error(`Cannot roll back 153_messages_undelivered_at: message.undelivered forwarding is on for client_id(s) ${subscribed.map((r) => r.client_id).join(', ')}.`);
  }
  setEvents(pgm, OLD_EVENTS);
  pgm.sql('drop index if exists messages_awaiting_delivery_idx');
  pgm.dropColumn('messages', 'undelivered_at');
};
