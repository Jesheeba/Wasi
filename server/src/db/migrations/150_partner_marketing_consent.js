// A partner app (Connect with Wasi) can record the account's marketing consent
// confirmation through the Hub API (build-docs/features/partner-marketing-consent.md).
// actor_name is the person as reported by the partner; api_key_id is the
// partner's key. No new grant: migration 111 granted wasi_app at table level.

exports.up = (pgm) => {
  pgm.addColumns('marketing_consent_attestations', {
    actor_name: { type: 'text' },
    api_key_id: { type: 'uuid', references: 'api_keys', onDelete: 'SET NULL' },
  });
  pgm.dropConstraint('marketing_consent_attestations', 'marketing_consent_attestations_actor_type_check');
  pgm.addConstraint('marketing_consent_attestations', 'marketing_consent_attestations_actor_type_check',
    "check (actor_type in ('owner', 'team_member', 'partner'))");
};

// The rows are a legal record; never drop who confirmed.
exports.down = (pgm) => {
  pgm.sql(`
    do $$ begin
      if exists (select 1 from marketing_consent_attestations where actor_type = 'partner') then
        raise exception 'Refusing to roll back 150_partner_marketing_consent: partner confirmations exist.';
      end if;
    end $$;
  `);
  pgm.dropConstraint('marketing_consent_attestations', 'marketing_consent_attestations_actor_type_check');
  pgm.addConstraint('marketing_consent_attestations', 'marketing_consent_attestations_actor_type_check',
    "check (actor_type in ('owner', 'team_member'))");
  pgm.dropColumns('marketing_consent_attestations', ['actor_name', 'api_key_id']);
};
