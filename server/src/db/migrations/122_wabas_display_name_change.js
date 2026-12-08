// Display name change from Wasi (build-docs/features/display-name-change.md).
// Meta reviews a requested name; once approved the number must be
// re-registered within 14 days or the change lapses. These columns hold the
// last review result (from the phone_number_name_update webhook) and whether
// the re-registration happened, so the screen can say what is left to do.
// wabas has column-level SELECT grants for wasi_app (migration 013), so the
// new columns are granted explicitly (the trap migrations 043/069 fixed).
const COLUMNS = [
  'display_name_requested',
  'display_name_decision',
  'display_name_rejection_reason',
  'display_name_decided_at',
  'display_name_reregistered_at',
  'display_name_error',
];

exports.up = (pgm) => {
  pgm.addColumns('wabas', {
    display_name_requested: { type: 'text' },
    display_name_decision: { type: 'text' },
    display_name_rejection_reason: { type: 'text' },
    display_name_decided_at: { type: 'timestamptz' },
    display_name_reregistered_at: { type: 'timestamptz' },
    display_name_error: { type: 'text' },
  });
  pgm.sql(`grant select (${COLUMNS.join(', ')}) on wabas to wasi_app`);
};

exports.down = (pgm) => {
  pgm.sql(`revoke select (${COLUMNS.join(', ')}) on wabas from wasi_app`);
  pgm.dropColumns('wabas', COLUMNS);
};
