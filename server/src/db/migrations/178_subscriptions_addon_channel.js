// Fair plan changes (build-docs/features/fair-plan-changes.md). Set on a
// payment for one channel only, by an account whose other channel is already on
// without a Wasi payment (offline billing or an admin's switch). It never
// changes the other channel, and when it runs out only its own channel stops.
// subscriptions has a table-level wasi_app grant (migration 013).
exports.up = (pgm) => {
  pgm.addColumn('subscriptions', { addon_channel: { type: 'text', check: "addon_channel in ('whatsapp', 'instagram')" } });
};

exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from subscriptions where addon_channel is not null and status in ('active', 'cancelled')) then
      raise exception 'Cannot roll back 178: accounts are paying for one channel';
    end if;
  end $$`);
  pgm.dropColumn('subscriptions', 'addon_channel');
};
