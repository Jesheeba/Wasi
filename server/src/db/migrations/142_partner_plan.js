// Partner apps and partner plans (build-docs/features/partner-plan.md,
// partner-connect.md). First partner: Zeedra, a Sirah Digital product whose
// tenants use Wasi as their WhatsApp gateway.
//   partner_apps       one row per partner. secret_hash / redirect_uris /
//                      webhook_hosts are set by scripts/create-partner-app.js
//                      (the secret is shown once); null secret = connect is off.
//                      Platform-internal: privileged pool only, no wasi_app grant.
//   plans.partner_app_id  set = offered only through that partner, never on
//                      the public pricing or GET /api/billing/plans.
//   plans.api_only     the account uses the Hub API only; the CRM app's own
//                      screens answer 403 plan_api_only (middleware/requireActiveSubscription.js).
// plans has a table-level select grant for wasi_app (migration 013), so the
// new columns need no grant change.
exports.up = (pgm) => {
  pgm.createTable('partner_apps', {
    id: { type: 'text', primaryKey: true },
    name: { type: 'text', notNull: true },
    secret_hash: { type: 'text' },
    redirect_uris: { type: 'text[]', notNull: true, default: pgm.func("'{}'::text[]") },
    webhook_hosts: { type: 'text[]', notNull: true, default: pgm.func("'{}'::text[]") },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addColumns('plans', {
    partner_app_id: { type: 'text', references: 'partner_apps', onDelete: 'RESTRICT' },
    api_only: { type: 'boolean', notNull: true, default: false },
  });
  pgm.sql(`insert into partner_apps (id, name) values ('zeedra', 'Zeedra')`);
  pgm.sql(`insert into plans (id, price_inr, conversation_limit, partner_app_id, api_only)
           values ('Zeedra', 2500, null, 'zeedra', true)`);
};

exports.down = (pgm) => {
  pgm.sql(`
    do $$
    begin
      if exists (select 1 from subscriptions where plan = 'Zeedra') then
        raise exception 'Cannot roll back 142_partner_plan: subscriptions exist on the Zeedra plan.';
      end if;
    end $$;
  `);
  pgm.sql(`delete from plans where id = 'Zeedra'`);
  pgm.dropColumns('plans', ['partner_app_id', 'api_only']);
  pgm.dropTable('partner_apps');
};
