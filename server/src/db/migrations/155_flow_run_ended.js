// Automation fix plan, Release A (build-docs/features/automation-fix-plan.md).
// flow_events.event_type gains run_ended: a run stopped from outside the flow
// (the contact opted out, later a person took over or the run expired), with
// the reason in detail.reason. contact_flow_state already allows 'cancelled'.
// flow_events has a table-level wasi_app grant and RLS; no grant needed.

const EVENT_TYPES = "'entered', 'message_sent', 'button_clicked', 'timed_out', 'unmatched_input', 'superseded', 'stalled', 'completed', 'reply_captured', 'form_submitted', 'condition_evaluated', 'path_chosen', 'flow_jumped', 'http_requested', 'reply_received', 'ai_step_ran'";

const setCheck = (pgm, extra) => {
  pgm.dropConstraint('flow_events', 'flow_events_event_type_check');
  pgm.addConstraint('flow_events', 'flow_events_event_type_check', { check: `event_type in (${EVENT_TYPES}${extra ? ", 'run_ended'" : ''})` });
};

exports.up = (pgm) => setCheck(pgm, true);

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select("select count(*) as n from flow_events where event_type = 'run_ended'");
  if (Number(n) > 0) throw new Error('Cannot roll back 155_flow_run_ended: run_ended events exist.');
  setCheck(pgm, false);
};
