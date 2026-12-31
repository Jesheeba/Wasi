// "Send later" for campaigns (build-docs/features/campaign-scheduling.md).
// scheduled_at is the exact time; the older scheduled_date (a day, no time)
// is still filled so code from before this migration never starts one early.
// broadcasts has a table-level wasi_app grant (migration 013), so new columns
// need no grant.
exports.up = (pgm) => {
  pgm.addColumns('broadcasts', {
    scheduled_at: { type: 'timestamptz' },
    status_reason: { type: 'text' }, // why a campaign is 'Missed'
  });
  pgm.createIndex('broadcasts', 'scheduled_at', { where: "status = 'Scheduled'" });
};

exports.down = (pgm) => {
  pgm.dropIndex('broadcasts', 'scheduled_at', { where: "status = 'Scheduled'" });
  pgm.dropColumns('broadcasts', ['scheduled_at', 'status_reason']);
};
