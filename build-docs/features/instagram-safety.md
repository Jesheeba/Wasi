# Instagram automation: safety and reliability

Step 1 of the new Instagram flow builder (approved by the owner 2026-12-25). No new screens. The run engine is shared with WhatsApp bot flows, so parts 3 to 5 apply there too (units B1 and B2 of `automation-fix-plan.md`, except the WhatsApp "End flow" button and linking a later failed delivery back to its run).

## What it does
1. **STOP / START in a DM.** Whole message only, same word lists as WhatsApp. STOP ends the running flow, empties the person's place in the waiting line and sends one confirmation. No rule, flow, reminder, past-comment or AI message goes to them until START. A person on the team can still reply. Comments are not read as STOP.
2. **"Talk to a person"** (English, Tamil, Hindi, whole message): the flow ends, the chat is flagged for the team, the AI pauses. A rule keyword or a button with those exact words wins.
3. **A run nobody answers ends after 7 days**, silently (`run_ended`, reason `expired`). A later message is an ordinary one. A manager can take a person out of an Instagram flow: `POST /api/instagram/conversations/:id/flow/cancel`.
4. **One next step.** A run is claimed before anything is sent, so two messages, or a message and a timeout, move it once. Each step is noted before it is sent, so a restart never sends it twice.
5. **Old buttons.** A tap on an earlier step's button does not answer the current question. Instagram button payloads are now `wf:<step>:<button>`; ones already sent still work.
6. **Waiting line.** An answer held by the hourly or daily limit waits and goes out when there is room (messages first, then comments, oldest first); given up after Instagram's window (7 days for a comment, 24 hours for a message). A flow step held by the limit is tried again every 5 minutes.
7. **Editor.** Typing keeps focus and saves in the background, failed saves can be retried. Instagram flows show the Instagram rules that start them, and the add-step menu offers only steps the channel has. Deleting a flow names its Instagram rules. A step or branch id must belong to the flow in the address.
8. **Send to past comments** says when Instagram counts more comments than it shares with Wasi (hidden comments).

## Data
Migration 164: `ig_conversations.opted_out_at`; `ig_events.auto_state` / `auto_at` / `auto_rule_id` (the event row is its own queue entry). Existing events stay null and are never picked up. `contact_flow_state.context` (already there) holds the step a pass is at.

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `flowEngine`, `flowRunner`, `contactFlowStateRepo` | WhatsApp flows | All flow, rule, sequence and AI-step tests |
| `igAutomation`, `instagramService`, `igPastComments` | Double or missing replies | Instagram suites, race tests on two connections |
| `flowNodesRepo` / `flowEdgesRepo` update and remove | Callers | Now take the flow id; only `routes/automationFlows.js` calls them |

## Acceptance
Tests are named after the QA case they close: `instagramSafety`, `automationRunSafety`, `instagramBuilderRepairs`, `instagramBuilderRepairsUI`.
