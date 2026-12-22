// Partner trial (build-docs/features/partner-trial.md): a partner tenant
// (Zeedra) gets 7 days free before paying.
// - clients.status gains 'trial' (not blocked, services/serviceAccess.js).
// - clients.trial_ends_at: set once when the trial starts, never cleared, so
//   an account can trial only once. wasi_app's SELECT grant on clients is
//   column-scoped (migration 013), so the new column is granted here.
// - trial_numbers: every WhatsApp number that has had a trial, so a new
//   account with the same number gets no second trial. Platform-internal
//   (privileged pool only, no wasi_app grant). client_id is deliberately not
//   a foreign key: the record must outlive a deleted account.
exports.up = (pgm) => {
  pgm.addColumn('clients', { trial_ends_at: { type: 'timestamptz' } });
  pgm.sql('alter table clients drop constraint clients_status_check');
  pgm.sql(`alter table clients add constraint clients_status_check
    check (status in ('pending_setup', 'payment_confirmed', 'active', 'suspended', 'trial'))`);
  pgm.sql('grant select (trial_ends_at) on clients to wasi_app');
  pgm.createTable('trial_numbers', {
    phone: { type: 'text', primaryKey: true },
    client_id: { type: 'uuid', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
};

exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from clients where status = 'trial') then
      raise exception 'Cannot roll back 148_partner_trial: clients on trial exist';
    end if; end $$`);
  pgm.dropTable('trial_numbers');
  pgm.sql('revoke select (trial_ends_at) on clients from wasi_app');
  pgm.sql('alter table clients drop constraint clients_status_check');
  pgm.sql(`alter table clients add constraint clients_status_check
    check (status in ('pending_setup', 'payment_confirmed', 'active', 'suspended'))`);
  pgm.dropColumn('clients', 'trial_ends_at');
};
