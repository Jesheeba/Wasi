// Setup assistant step 3 (build-docs/features/agentic-onboarding.md): more
// kinds of suggestion card. template and flow open in their own screen
// (the person submits / generates there); business_profile, ai_profile and
// knowledge_qa are applied from the card. Only widens the CHECK.
const OLD = "kind in ('tag', 'contact_field', 'quick_reply')";
const NEW = "kind in ('tag', 'contact_field', 'quick_reply', 'template', 'flow', 'business_profile', 'ai_profile', 'knowledge_qa')";

exports.up = (pgm) => {
  pgm.dropConstraint('setup_agent_proposals', 'setup_agent_proposals_kind_check');
  pgm.addConstraint('setup_agent_proposals', 'setup_agent_proposals_kind_check', { check: NEW });
};

// Refuses while cards of the new kinds exist, instead of deleting them.
exports.down = (pgm) => {
  pgm.sql(`do $$ begin
    if exists (select 1 from setup_agent_proposals where not (${OLD})) then
      raise exception 'Cannot roll back 120_setup_agent_more_kinds: setup_agent_proposals has cards of the new kinds';
    end if;
  end $$`);
  pgm.dropConstraint('setup_agent_proposals', 'setup_agent_proposals_kind_check');
  pgm.addConstraint('setup_agent_proposals', 'setup_agent_proposals_kind_check', { check: OLD });
};
