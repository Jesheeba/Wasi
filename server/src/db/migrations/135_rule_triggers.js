// MC-4 (build-docs/features/mc-4-triggers.md): rules can start from how the
// customer arrived, not only from a keyword.
//   trigger_type  keyword (every existing rule) | new_chat | ad | qr_code
//   match_mode    whole_word (the old behaviour) | exact | contains - keyword rules only
//   ad_id         Meta ad id (messages.referral.source_id); null on an ad rule = any ad
//   qr_code_id    the QR code whose prefilled message starts the rule; set null
//                 when the QR code is deleted (the delete route also disables the rule)
// automation_rules has a table-level wasi_app grant (migration 013), so the new
// columns need no grant.
//
// automation_rule_runs records "this rule already fired in this chat" for the
// once-per-chat triggers (ad, new_chat). Written only by automationEngine on
// the privileged pool, never by a tenant route: platform-internal, no wasi_app
// grant (same as alert_events / failed_consent_writes).
exports.up = (pgm) => {
  pgm.addColumns('automation_rules', {
    trigger_type: { type: 'text', notNull: true, default: 'keyword' },
    match_mode: { type: 'text', notNull: true, default: 'whole_word' },
    ad_id: { type: 'text' },
    qr_code_id: { type: 'uuid', references: 'whatsapp_qr_codes', onDelete: 'SET NULL' },
  });
  pgm.addConstraint('automation_rules', 'automation_rules_trigger_type_check', {
    check: "trigger_type in ('keyword', 'new_chat', 'ad', 'qr_code')",
  });
  pgm.addConstraint('automation_rules', 'automation_rules_match_mode_check', {
    check: "match_mode in ('whole_word', 'exact', 'contains')",
  });
  pgm.addConstraint('automation_rules', 'automation_rules_trigger_fields_check', {
    check: "(ad_id is null or trigger_type = 'ad') and (qr_code_id is null or trigger_type = 'qr_code')",
  });
  // One rule per source trigger (two rules for the same ad would mean one never
  // runs). A QR rule whose code was deleted is left out so a second deletion
  // can't collide on the null.
  pgm.sql(`create unique index automation_rules_one_source_rule
    on automation_rules (client_id, trigger_type, coalesce(ad_id, ''), coalesce(qr_code_id::text, ''))
    where trigger_type <> 'keyword' and not (trigger_type = 'qr_code' and qr_code_id is null)`);

  pgm.createTable('automation_rule_runs', {
    rule_id: { type: 'uuid', notNull: true, references: 'automation_rules', onDelete: 'CASCADE' },
    chat_id: { type: 'uuid', notNull: true, references: 'chats', onDelete: 'CASCADE' },
    client_id: { type: 'uuid', notNull: true, references: 'clients', onDelete: 'CASCADE' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('automation_rule_runs', 'automation_rule_runs_pkey', { primaryKey: ['rule_id', 'chat_id'] });
};

exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from automation_rules where trigger_type <> 'keyword' or match_mode <> 'whole_word') then
      raise exception 'Cannot roll back 135_rule_triggers: rules use the new triggers or match modes. Delete or change them first.';
    end if;
  end $$`);
  pgm.dropTable('automation_rule_runs');
  pgm.sql('drop index if exists automation_rules_one_source_rule');
  pgm.dropConstraint('automation_rules', 'automation_rules_trigger_fields_check');
  pgm.dropConstraint('automation_rules', 'automation_rules_match_mode_check');
  pgm.dropConstraint('automation_rules', 'automation_rules_trigger_type_check');
  pgm.dropColumns('automation_rules', ['trigger_type', 'match_mode', 'ad_id', 'qr_code_id']);
};
