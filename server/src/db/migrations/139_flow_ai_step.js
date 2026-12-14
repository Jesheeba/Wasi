// MC-7a AI step (build-docs/features/mc-7-ai-in-flows.md).
// - flow_nodes.type gains ai_step: classify / extract / answer with the AI
//   assistant's model and key, behind the same legal gate (AI_LIVE_ALLOWLIST,
//   consent). The model call runs in flowRunner, never in the webhook.
// - flow_events.event_type gains ai_step_ran (what the step decided, or why it
//   did not run).
// - ai_replies.flow_node_id: set when the call came from an AI step (null for
//   the assistant's own replies), so cost and cap cover both. Outcomes gain
//   step_done / step_failed for classify and extract.
// flow_nodes, flow_events and ai_replies already have table-level wasi_app
// grants and RLS, so the new column needs no grant.

const NODE_TYPES = "'send_text', 'send_interactive_buttons', 'send_template', 'delay', 'action', 'end', 'capture_reply', 'send_form', 'condition', 'send_media', 'send_list', 'randomizer', 'go_to_flow', 'notify_team', 'http_request', 'ask_whatsapp_number'";
const EVENT_TYPES = "'entered', 'message_sent', 'button_clicked', 'timed_out', 'unmatched_input', 'superseded', 'stalled', 'completed', 'reply_captured', 'form_submitted', 'condition_evaluated', 'path_chosen', 'flow_jumped', 'http_requested', 'reply_received'";
const OUTCOMES = "'sent', 'shadow', 'refused_out_of_scope', 'no_knowledge', 'model_error', 'send_failed', 'rate_limited'";

const setChecks = (pgm, extra) => {
  pgm.dropConstraint('flow_nodes', 'flow_nodes_type_check');
  pgm.addConstraint('flow_nodes', 'flow_nodes_type_check', { check: `type in (${NODE_TYPES}${extra ? ", 'ai_step'" : ''})` });
  pgm.dropConstraint('flow_events', 'flow_events_event_type_check');
  pgm.addConstraint('flow_events', 'flow_events_event_type_check', { check: `event_type in (${EVENT_TYPES}${extra ? ", 'ai_step_ran'" : ''})` });
  pgm.dropConstraint('ai_replies', 'ai_replies_outcome_check');
  pgm.addConstraint('ai_replies', 'ai_replies_outcome_check', { check: `outcome in (${OUTCOMES}${extra ? ", 'step_done', 'step_failed'" : ''})` });
};

exports.up = (pgm) => {
  setChecks(pgm, true);
  pgm.addColumn('ai_replies', {
    flow_node_id: { type: 'uuid', references: 'flow_nodes', onDelete: 'SET NULL' },
  });
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select(
    `select (select count(*) from flow_nodes where type = 'ai_step')
          + (select count(*) from flow_events where event_type = 'ai_step_ran')
          + (select count(*) from ai_replies where flow_node_id is not null or outcome in ('step_done', 'step_failed')) as n`
  );
  if (Number(n) > 0) throw new Error('Cannot roll back 139_flow_ai_step: AI steps, their run log or their usage rows exist.');
  pgm.dropColumn('ai_replies', 'flow_node_id');
  setChecks(pgm, false);
};
