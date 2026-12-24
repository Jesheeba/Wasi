// "Pull past leads" started through the Hub API runs in the background
// (build-docs/features/partner-lead-pages.md); these columns are its progress.
// import_updated_at is the heartbeat: a run whose server restarted goes stale.
exports.up = (pgm) => {
  pgm.addColumns('meta_lead_pages', {
    import_status: { type: 'text', check: "import_status in ('running', 'done', 'failed')" },
    import_imported: { type: 'integer', notNull: true, default: 0 },
    import_skipped: { type: 'integer', notNull: true, default: 0 },
    import_error: { type: 'text' },
    import_updated_at: { type: 'timestamptz' },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns('meta_lead_pages', ['import_status', 'import_imported', 'import_skipped', 'import_error', 'import_updated_at']);
};
