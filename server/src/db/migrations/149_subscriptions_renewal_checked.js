// Renewal check (build-docs/features/renewal-check.md): an account that paid
// through Wasi is suspended 3 days after its paid month ends.
// renewal_checked = false puts a subscription back on offline billing (admin's
// manual Paid/Unpaid): set by an admin reactivating the account, and here for
// every paid row already past its end at launch (owner, 2026-12-22: TNPSC
// mentors NEW, the only one, stays on manual billing). subscriptions has a
// table-level wasi_app grant (migration 013), so no column grant is needed.
exports.up = (pgm) => {
  pgm.addColumn('subscriptions', { renewal_checked: { type: 'boolean', notNull: true, default: true } });
  pgm.sql(`update subscriptions set renewal_checked = false
            where status in ('active', 'cancelled') and renews_at is not null and renews_at < now()`);
};

exports.down = (pgm) => {
  pgm.dropColumn('subscriptions', 'renewal_checked');
};
