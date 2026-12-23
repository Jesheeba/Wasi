// Instagram on/off per account, switched by an admin on Client Detail
// (build-docs/features/instagram-admin-switch.md). On for every account,
// existing and new; replaces the SOCIAL_CLIENTS env list.
// clients has column-level SELECT grants for wasi_app (013, 043, 069), so a
// column added to clientsRepo SAFE_COLUMNS needs its own grant.
exports.up = (pgm) => {
  pgm.addColumn('clients', { instagram_enabled: { type: 'boolean', notNull: true, default: true } });
  pgm.sql('grant select (instagram_enabled) on clients to wasi_app');
};

exports.down = (pgm) => {
  pgm.dropColumn('clients', 'instagram_enabled');
};
