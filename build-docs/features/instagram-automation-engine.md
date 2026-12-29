# Instagram automations: drafts, "Go live" and the engine behind the new screens

Step 2 of the new Instagram flow builder (approved by the owner 2026-12-25; step 1: [instagram-safety](instagram-safety.md)). API and engine only. The new list, quick setup and preview screens use it next; the Rules tab and the old editor keep working.

## Purpose
Edit an automation without changing what people get, and put it live in one go. Refuse to go live with something that cannot work.

## Architecture
- An automation is one `automation_flows` row (Instagram), its steps and branches, and its starts (`ig_rules`, action `start_flow`). The live rows stay the only truth for the engine.
- **Draft:** `automation_flows.draft` holds the whole document; `draft_version` goes up on every change, so an old tab gets 409 `version_conflict`.
- **Go live:** one transaction writes steps, branches and starts. A step taken out keeps its row with `removed_at`, because runs and history point at it.
- **"New" automation:** `published_at` is set. Every changed behaviour below applies only to these. Older Instagram flows, plain rules and WhatsApp flows behave as before.
- Files: `routes/igAutomations.js`, `services/igAutomationDrafts.js`, `services/igAutomationChecks.js`; engine in `flowEngine`, `igFlowSteps`, `igAutomation`.

## API (`/api/instagram/automations`, managers; agents may only look)
`GET /`, `GET /:id`, `POST /`, `PUT /:id` `{version, doc}`, `POST /:id/publish` `{version}`, `/pause` `{stopInside}`, `/resume`, `/discard-draft` `{version}`, `/duplicate`, `DELETE /:id`. Refusals are `{error, code}`; `not_ready` carries `problems` and `advice`, each with the step it is about.

Added for the screens (tests: `igAutomationScreensApi`):
- `GET /matching`: blocked words and every rule or start that listens now, in answering order. "Test" uses it with `utils/igMatch.js`, the server's own matching code, served at `/igMatch.js` (load `/optOutKeywords.js` first).
- `GET /:id/past-comments` (`?refresh=1` asks Instagram for older ones): who already commented on the one post, judged by the draft's words. `POST /:id/past-comments` `{version, commentIds}` for a live one.
- `POST /:id/publish` also takes `sendToPast: {commentIds}`: going live and queueing are one transaction. Answer: `past: {queued, skipped, reasons, runId}`. Sending is the existing past-comments run (`services/igPastComments.js`).
- `GET /rule/:ruleId`: a plain rule as a document, or `convertible: false` and `why`. `POST /rule/:ruleId/convert` `{doc?}` makes a draft (`draft.fromRule`); the rule runs on until "Go live", which turns the same `ig_rules` row into the automation's start. Its history, place in the order and file stay, so nobody is answered twice and buttons already sent still work.
- When the rule was changed or switched off after the draft was made, publishing answers 409 `rule_changed` with `ruleVersion`; send that value (or `fromRuleVersion` of the view that was shown) as `ruleVersion` to go live anyway.
- The Rules tab cannot turn the start of a published automation back into a plain rule (409 `is_automation`), also when it read the rule just before "Go live".
- An old file offer brings the file the automation sends now, or asks the team when it has none. The same person gets the same automation by message once in 10 minutes.

## Behaviour of new automations
1. Up to 13 choices, also as the first message to a commenter (written out as text there). A typed name or number counts as a tap.
2. An answer that does not fit: asked again once after 4 quiet seconds, then the team takes over. A photo is no answer to a question.
3. A public reply goes under the comment only after the private message was accepted.
4. The same person gets the same automation once a day per post. A new start ends the automation they were in.
5. Uploaded files in a step (PDF as a page that opens), "invite to follow" for people who do not follow yet, a check "gave a WhatsApp number".
6. A name that is not known leaves no gap ("Hi!").
7. Pausing stops new starts; people inside finish, unless they are taken out too. Each start keeps its own on/off.

## Data
Migration 166: `automation_flows.draft`, `draft_version`, `published_at`; `flow_nodes.removed_at`; `contact_flow_state.start_event_id`; `flow_events.run_id` + index. Accounts that already use Instagram get their present limits (30 an hour, 200 a day) written down, because the default for new accounts is now 100 an hour and 600 a day. Apply it before the code. It refuses to roll back while drafts, published automations or removed steps exist.

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `flowEngine`, `contactFlowStateRepo`, `flowEventsRepo` | WhatsApp flows | All flow, sequence and AI-step suites |
| `igAutomation.matchRule`, limits | Which rule answers | Instagram suites, "nothing changed for old rules" tests |
| `routes/instagram.js` rules | Rules tab vs a draft | 409 `has_unpublished_changes` while a draft exists |
| `flowValidation` | Old editor activation | Its own suite; new variable checks are Instagram only |

## Acceptance
`igAutomationDrafts` and `igFlowEngine`; each test names the QA case it closes.
