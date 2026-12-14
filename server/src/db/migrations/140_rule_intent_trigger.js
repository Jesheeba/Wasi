// MC-7b intent triggers (build-docs/features/mc-7-ai-in-flows.md).
//   automation_rules.trigger_type  + 'intent': the rule starts when the AI judges the
//                                  message means `trigger` (plain words)
//   automation_rules.intent_examples  3-5 example messages, only on intent rules
//   automation_rules_one_source_rule  intent rules are not source rules (many allowed)
//   ai_replies.outcome             + intent_matched / intent_none / intent_failed
// automation_rules and ai_replies keep their existing grants (table-level for
// automation_rules, migration 013), so no grant change.
const OUTCOMES = "'sent', 'shadow', 'refused_out_of_scope', 'no_knowledge', 'model_error', 'send_failed', 'rate_limited', 'step_done', 'step_failed'";

const sourceIndex = (excluded) => `create unique index automation_rules_one_source_rule
    on automation_rules (client_id, trigger_type, coalesce(ad_id, ''), coalesce(qr_code_id::text, ''))
    where trigger_type not in (${excluded}) and not (trigger_type = 'qr_code' and qr_code_id is null)`;

exports.up = (pgm) => {
  pgm.addColumns('automation_rules', { intent_examples: { type: 'text[]' } });
  pgm.dropConstraint('automation_rules', 'automation_rules_trigger_type_check');
  pgm.addConstraint('automation_rules', 'automation_rules_trigger_type_check', {
    check: "trigger_type in ('keyword', 'new_chat', 'ad', 'qr_code', 'intent')",
  });
  pgm.addConstraint('automation_rules', 'automation_rules_intent_examples_check', {
    check: "intent_examples is null or trigger_type = 'intent'",
  });
  pgm.sql('drop index automation_rules_one_source_rule');
  pgm.sql(sourceIndex("'keyword', 'intent'"));

  pgm.dropConstraint('ai_replies', 'ai_replies_outcome_check');
  pgm.addConstraint('ai_replies', 'ai_replies_outcome_check', {
    check: `outcome in (${OUTCOMES}, 'intent_matched', 'intent_none', 'intent_failed')`,
  });
};

exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from automation_rules where trigger_type = 'intent')
       or exists (select 1 from ai_replies where outcome like 'intent\\_%') then
      raise exception 'Cannot roll back 140_rule_intent_trigger: intent rules or their usage rows exist. Delete them first.';
    end if;
  end $$`);
  pgm.dropConstraint('ai_replies', 'ai_replies_outcome_check');
  pgm.addConstraint('ai_replies', 'ai_replies_outcome_check', { check: `outcome in (${OUTCOMES})` });
  pgm.sql('drop index automation_rules_one_source_rule');
  pgm.sql(sourceIndex("'keyword'"));
  pgm.dropConstraint('automation_rules', 'automation_rules_intent_examples_check');
  pgm.dropConstraint('automation_rules', 'automation_rules_trigger_type_check');
  pgm.addConstraint('automation_rules', 'automation_rules_trigger_type_check', {
    check: "trigger_type in ('keyword', 'new_chat', 'ad', 'qr_code')",
  });
  pgm.dropColumns('automation_rules', ['intent_examples']);
};
