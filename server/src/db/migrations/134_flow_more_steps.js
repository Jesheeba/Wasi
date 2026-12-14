// More flow steps (build-docs/features/mc-3-flow-steps.md):
// - flow_nodes.type gains send_media, send_list, randomizer, go_to_flow,
//   notify_team, http_request (http_request is built in MC-3b; widened here so
//   the owner applies one migration, not two).
// - flow_edges.condition_type gains 'path' (a randomizer path, value = path id)
//   and 'success' / 'failure' (http_request). List rows reuse 'button_id'.
// - flow_events.event_type gains path_chosen, flow_jumped, http_requested.
// No new columns, so no grant changes.
const NODE_TYPES = "'send_text', 'send_interactive_buttons', 'send_template', 'delay', 'action', 'end', 'capture_reply', 'send_form', 'condition'";
const EDGE_TYPES = "'always', 'button_id', 'keyword', 'default', 'timeout', 'true', 'false'";
const EVENT_TYPES = "'entered', 'message_sent', 'button_clicked', 'timed_out', 'unmatched_input', 'superseded', 'stalled', 'completed', 'reply_captured', 'form_submitted', 'condition_evaluated'";
const NEW_NODES = ['send_media', 'send_list', 'randomizer', 'go_to_flow', 'notify_team', 'http_request'];
const NEW_EDGES = ['path', 'success', 'failure'];
const NEW_EVENTS = ['path_chosen', 'flow_jumped', 'http_requested'];
const extra = (xs) => xs.map((x) => `, '${x}'`).join('');

function setChecks(pgm, extraNode, extraEdge, extraEvent) {
  pgm.dropConstraint('flow_nodes', 'flow_nodes_type_check');
  pgm.addConstraint('flow_nodes', 'flow_nodes_type_check', { check: `type in (${NODE_TYPES}${extraNode})` });
  pgm.dropConstraint('flow_edges', 'flow_edges_condition_type_check');
  pgm.addConstraint('flow_edges', 'flow_edges_condition_type_check', { check: `condition_type in (${EDGE_TYPES}${extraEdge})` });
  pgm.dropConstraint('flow_events', 'flow_events_event_type_check');
  pgm.addConstraint('flow_events', 'flow_events_event_type_check', { check: `event_type in (${EVENT_TYPES}${extraEvent})` });
}

exports.up = (pgm) => setChecks(pgm, extra(NEW_NODES), extra(NEW_EDGES), extra(NEW_EVENTS));

exports.down = (pgm) => {
  const list = (xs) => xs.map((x) => `'${x}'`).join(', ');
  // Refuse rather than silently break rows a client created.
  pgm.sql(`do $$ begin
    if exists (select 1 from flow_nodes where type in (${list(NEW_NODES)}))
      or exists (select 1 from flow_edges where condition_type in (${list(NEW_EDGES)}))
      or exists (select 1 from flow_events where event_type in (${list(NEW_EVENTS)})) then
      raise exception 'Cannot roll back 134: new flow steps, their branches or their events exist';
    end if; end $$;`);
  setChecks(pgm, '', '', '');
};
