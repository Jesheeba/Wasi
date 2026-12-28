// Sales leads, step 2 (build-docs/features/sales-leads.md): booked demo calls
// and the Google account that hosts them and sends Wasi's own email.
//
//   call_at        start of the booked demo. Kept after the call has passed.
//   call_no        goes up with every booking or move, so each booked time gets
//                  its own confirmation and reminders, once.
//   call_link      the Google Meet link. call_at without a link = being booked.
//   google_token_encrypted   refresh token. Never in an answer or a log.
//   google_broken_at         Google said the access is gone; connect again.
//
// Platform-internal, privileged connection only: no wasi_app grant.
exports.up = (pgm) => {
  pgm.addColumns('sales_leads', {
    call_at: { type: 'timestamptz' },
    call_booked_at: { type: 'timestamptz' },
    call_no: { type: 'integer', notNull: true, default: 0 },
    call_event_id: { type: 'text' },
    call_link: { type: 'text' },
  });
  pgm.createIndex('sales_leads', 'call_at', { where: 'call_at is not null' });
  pgm.addColumns('sales_settings', {
    google_email: { type: 'text' },
    google_token_encrypted: { type: 'text' },
    google_broken_at: { type: 'timestamptz' },
  });
};

exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from sales_leads where call_no > 0) then
      raise exception 'Cannot roll back 171_sales_calls_google: demo calls were booked.';
    end if;
  end $$`);
  pgm.dropColumns('sales_settings', ['google_email', 'google_token_encrypted', 'google_broken_at']);
  pgm.dropColumns('sales_leads', ['call_at', 'call_booked_at', 'call_no', 'call_event_id', 'call_link']);
};
