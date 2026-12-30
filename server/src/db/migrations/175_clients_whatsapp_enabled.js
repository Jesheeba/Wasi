// WhatsApp on/off per account, switched by an admin on Client Detail
// (build-docs/features/whatsapp-admin-switch.md). On for every account except
// those now on a plan without WhatsApp. Decides WhatsApp access from here on,
// not the plan (like instagram_enabled, 154).
// clients has column-level SELECT grants for wasi_app (013, 043, 069, 154).
exports.up = (pgm) => {
  pgm.addColumn('clients', { whatsapp_enabled: { type: 'boolean', notNull: true, default: true } });
  pgm.sql('grant select (whatsapp_enabled) on clients to wasi_app');
  // The same "current plan" as partnerPlan.activePlan.
  pgm.sql(`update clients c set whatsapp_enabled = false
    where not coalesce((select p.whatsapp from subscriptions s join plans p on p.id = s.plan
                         where s.client_id = c.id
                           and (s.status in ('active', 'trial') or (s.status = 'cancelled' and s.renews_at is not null))
                         order by s.created_at desc limit 1), true)`);
};

exports.down = (pgm) => {
  pgm.dropColumn('clients', 'whatsapp_enabled');
};
