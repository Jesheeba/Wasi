# MC-2 Condition node (if / else)

Status: built 2026-12-14, migration 133 (tests in TESTING.md). Changes from the draft
below: each time check carries its own days/hours, read in India time (no per-client
staff hours exist outside the AI agent); a run is capped at 50 non-waiting steps;
the API refuses a second Yes/No branch; the Visual Editor drags Yes/No from two
handles; value boxes save 500 ms after typing stops.

## Purpose
Flows can only branch on what the customer just tapped or typed. They can't say "if
tagged VIP go here", "if city is Chennai", "if opted in", or "outside office hours".

## Architecture
- New node type `condition`. Config: `{match: 'all'|'any', rules: [{subject, op, value}]}`.
  Subjects: `tag` (has / has not), `field` (is, is not, contains, >, <, is empty, is set),
  `opt_in` (status is), `time` (inside / outside the client's hours; reuse the AI
  agent's `staff_hours` + timezone helper, fall back to Asia/Kolkata 09:00-18:00).
- Evaluated instantly, no send. Two outgoing edges: new condition types `true`/`false`
  (widen `flow_edges.condition_type` CHECK) - not a free-form expression language.
- Engine: `runToRest` treats it like `action` (non-waiting) and picks the edge.
- Shared evaluator in a small util; reuse `segmentFilter` operators where they match.

## Impact map
- Migration: `flow_nodes.type` + `flow_edges.condition_type` CHECKs, `flow_events`
  event `condition_evaluated` (result stored for debugging).
- `flowEngine.js` runToRest; `flowValidation.js` (needs both edges, valid subjects);
  both editors (two labelled handles on the React node); `aiFlowBuilder.js` legality.
- Flow event log / run view shows which branch was taken.

## Edge cases
- Referenced tag/field deleted -> evaluates false and logs why (never stalls a contact
  mid-conversation over a config problem); validation blocks activation.
- Field type number compared to text value -> validation error at save.
- Missing `false` edge -> blocked at activation (dead end).
- Loops (condition back to itself without a wait) -> runToRest's existing step limit;
  add one if missing.

## Acceptance criteria
1. A flow branches correctly on each subject type (table test per operator).
2. Activation is refused without both edges or with an unknown subject.
3. The run log shows "condition true/false" with the values compared.
4. Both editors build and display the node identically.
