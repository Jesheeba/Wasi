// Google Sheets (build-docs/features/google-sheets.md).
//
// google_sheets_connections: one Google sheet per client. A tab is on when its
// *_since is set; only items from that moment on are sent. The tenant role may
// read everything except the token and writes nothing: the route writes on the
// privileged pool, always scoped by client_id.
// google_sheet_rows: which item already has a row. 'sending' is a claim made
// before the call to Google, so a crash or a lost answer never sends it twice.
// Only the background job uses it, hence no grant.
exports.up = (pgm) => {
  pgm.createTable('google_sheets_connections', {
    client_id: { type: 'uuid', primaryKey: true, references: 'clients', onDelete: 'CASCADE' },
    google_email: { type: 'text' },
    refresh_token_encrypted: { type: 'text', notNull: true },
    spreadsheet_id: { type: 'text', notNull: true },
    enquiries_since: { type: 'timestamptz' },
    leads_since: { type: 'timestamptz' },
    forms_since: { type: 'timestamptz' },
    status: { type: 'text', notNull: true, default: 'active', check: "status in ('active', 'needs_reconnect')" },
    last_error: { type: 'text' },
    last_row_at: { type: 'timestamptz' },
    failures: { type: 'integer', notNull: true, default: 0 },
    next_attempt_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    connected_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.createTable('google_sheet_rows', {
    client_id: { type: 'uuid', notNull: true, references: 'google_sheets_connections(client_id)', onDelete: 'CASCADE' },
    kind: { type: 'text', notNull: true, check: "kind in ('enquiries', 'leads', 'forms')" },
    source_id: { type: 'uuid', notNull: true },
    status: { type: 'text', notNull: true, default: 'sending', check: "status in ('sending', 'sent')" },
    claimed_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  }, { constraints: { primaryKey: ['client_id', 'kind', 'source_id'] } });
  pgm.createIndex('google_sheet_rows', ['client_id', 'kind', 'claimed_at'], { where: "status = 'sending'" });

  const setting = `nullif(current_setting('app.current_client_id', true), '')::uuid`;
  pgm.sql(`grant select (client_id, google_email, spreadsheet_id, enquiries_since, leads_since, forms_since,
    status, last_error, last_row_at, failures, connected_at) on google_sheets_connections to wasi_app`);
  pgm.sql('alter table google_sheets_connections enable row level security');
  pgm.sql('alter table google_sheets_connections force row level security');
  pgm.sql(`create policy tenant_isolation on google_sheets_connections using (client_id = ${setting}) with check (client_id = ${setting})`);
  pgm.sql('alter table google_sheet_rows enable row level security');
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select('select count(*)::int as n from google_sheets_connections');
  if (n > 0) throw new Error(`Cannot roll back 168_google_sheets: ${n} client(s) have a connected sheet.`);
  pgm.dropTable('google_sheet_rows');
  pgm.dropTable('google_sheets_connections');
};
