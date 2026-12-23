// Instagram is off by default; a plan with Instagram or an admin switches it on
// (owner, 2026-12-23, build-docs/features/instagram-admin-switch.md). Existing
// accounts are switched off too, except those that pay for it or already have
// an Instagram account connected: switching those off would stop live replies.
exports.up = (pgm) => {
  pgm.alterColumn('clients', 'instagram_enabled', { default: false });
  pgm.sql(`update clients c set instagram_enabled = false
    where instagram_enabled
      and not exists (select 1 from ig_accounts a where a.client_id = c.id and a.status <> 'revoked')
      and not exists (select 1 from subscriptions s join plans p on p.id = s.plan
                       where s.client_id = c.id and p.instagram
                         and (s.status in ('active', 'trial') or (s.status = 'cancelled' and s.renews_at is not null)))`);
};

// The rows switched off are not remembered: an admin switches them on again.
exports.down = (pgm) => {
  pgm.alterColumn('clients', 'instagram_enabled', { default: true });
};
