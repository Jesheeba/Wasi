// Condition step (build-docs/features/mc-2-flow-condition.md):
// - flow_nodes.type gains 'condition' (if/else on tag, field, opt-in, time).
// - flow_edges.condition_type gains 'true' / 'false' (its two branches).
// - flow_events.event_type gains 'condition_evaluated' (result + checks in detail).
// No new columns, so no grant changes.
const NODE_TYPES = "'send_text', 'send_interactive_buttons', 'send_template', 'delay', 'action', 'end', 'capture_reply', 'send_form'";
const EDGE_TYPES = "'always', 'button_id', 'keyword', 'default', 'timeout'";
const EVENT_TYPES = "'entered', 'message_sent', 'button_clicked', 'timed_out', 'unmatched_input', 'superseded', 'stalled', 'completed', 'reply_captured', 'form_submitted'";

function setChecks(pgm, extraNode, extraEdge, extraEvent) {
  pgm.dropConstraint('flow_nodes', 'flow_nodes_type_check');
  pgm.addConstraint('flow_nodes', 'flow_nodes_type_check', { check: `type in (${NODE_TYPES}${extraNode})` });
  pgm.dropConstraint('flow_edges', 'flow_edges_condition_type_check');
  pgm.addConstraint('flow_edges', 'flow_edges_condition_type_check', { check: `condition_type in (${EDGE_TYPES}${extraEdge})` });
  pgm.dropConstraint('flow_events', 'flow_events_event_type_check');
  pgm.addConstraint('flow_events', 'flow_events_event_type_check', { check: `event_type in (${EVENT_TYPES}${extraEvent})` });
}

exports.up = (pgm) => setChecks(pgm, ", 'condition'", ", 'true', 'false'", ", 'condition_evaluated'");

exports.down = (pgm) => {
  // Refuse rather than silently break rows a client created.
  pgm.sql(`do $$ begin
    if exists (select 1 from flow_nodes where type = 'condition')
      or exists (select 1 from flow_edges where condition_type in ('true', 'false'))
      or exists (select 1 from flow_events where event_type = 'condition_evaluated') then
      raise exception 'Cannot roll back 133: condition steps, their branches or their events exist';
    end if; end $$;`);
  setChecks(pgm, '', '', '');
};
