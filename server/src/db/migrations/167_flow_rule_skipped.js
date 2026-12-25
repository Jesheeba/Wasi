// Automation fix plan B3 (build-docs/features/automation-fix-plan.md).
// flow_events.event_type gains rule_skipped: a keyword or trigger rule matched
// but its flow did not run (archived, draft, other channel, no first step),
// with ruleId and reason in detail. A later migration that rebuilds this check
// must keep every value listed here.
// flow_events has a table-level wasi_app grant and RLS; no grant needed.

const EVENT_TYPES = "'entered', 'message_sent', 'button_clicked', 'timed_out', 'unmatched_input', 'superseded', 'stalled', 'completed', 'reply_captured', 'form_submitted', 'condition_evaluated', 'path_chosen', 'flow_jumped', 'http_requested', 'reply_received', 'ai_step_ran', 'run_ended'";

const setCheck = (pgm, extra) => {
  pgm.dropConstraint('flow_events', 'flow_events_event_type_check');
  pgm.addConstraint('flow_events', 'flow_events_event_type_check', { check: `event_type in (${EVENT_TYPES}${extra ? ", 'rule_skipped'" : ''})` });
};

exports.up = (pgm) => setCheck(pgm, true);

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select("select count(*) as n from flow_events where event_type = 'rule_skipped'");
  if (Number(n) > 0) throw new Error('Cannot roll back 167_flow_rule_skipped: rule_skipped events exist.');
  setCheck(pgm, false);
};
