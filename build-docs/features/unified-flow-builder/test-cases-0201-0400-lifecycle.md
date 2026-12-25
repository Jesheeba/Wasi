# Unified flow builder - test cases TC-0201 to TC-0400: flow lifecycle, run state and timing

Area: what happens to people already inside an automation when the flow, its steps, the contact, the chat or the clock change under them. Covers status changes, editing and deleting live flows, go_to_flow, loops, the one-active-run rule, delays and timeouts, runner restarts and leases, concurrent inbound, contact and chat changes mid-run, sequences joined from flows, Hub API toggles, and the checks that block activation. **Automation only**: no AI assistant, AI step, AI trigger or AI flow-builder cases (owner scope, 2026-12-23).

Judged by reading the code only (2026-12-23). Nothing was run.

**Legend**
- Today: **Survives** = the code handles it as expected. **Fails** = the code clearly does the wrong thing. **Unclear** = depends on runtime, Meta behaviour or UI not checked.
- File shorthand: FE = `server/src/services/flowEngine.js`, FR = `services/flowRunner.js`, FV = `services/flowValidation.js`, SR = `services/sequenceRunner.js`, CFS = `repositories/contactFlowStateRepo.js`, SQ = `repositories/sequencesRepo.js`, AF = `routes/automationFlows.js`, AE = `services/automationEngine.js`, MW = `routes/metaWebhook.js`, API = `routes/apiV1Automation.js`, M023 = `db/migrations/023_automation_flows.js`, M136 = `db/migrations/136_sequences.js`, VAL = `utils/validate.js`, MS = `services/messagingService.js`, CM = `services/contactMerge.js`.
- "Run" = one `contact_flow_state` row. "Waiting" = status `active` on a buttons, list, question or form step.

### A. Status changes with people inside (draft / active / archived)

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0201 | An active flow with 40 contacts waiting on a buttons step is archived (Paused); a contact then taps a button. | The plan says people inside a paused flow finish, so the tap continues the run. | Survives | FE:876 (no status check in continueActiveFlow) | - |
| TC-0202 | An archived flow has a contact in a 2-hour delay, and the delay ends. | The run continues. | Survives | CFS:176-192 (the claim ignores flow status) | - |
| TC-0203 | The flow is archived, its keyword rule is still Enabled, and the customer sends the keyword. | No new run starts. | Survives | AE:107 (`flow.status === 'active'`) | - |
| TC-0204 | The flow is archived, its keyword rule is enabled, a `*` rule exists, and the customer sends the keyword. | The rule is released so `*` gets a chance. | Survives | AE:117-120 (release, handled:false) | - |
| TC-0205 | An active flow is set back to draft while 10 contacts are mid-flow. | Same as Pause: no new starts, runs continue. | Survives | AE:107; FE:876 | - |
| TC-0206 | The owner wants Pause to also stop the people inside ("stop everything now"). | A "stop all runs" option exists. | Fails | AF:178-205 (status only; nothing updates runs) | Add "Pause and stop runs", which sets active runs to `cancelled`. |
| TC-0207 | An archived flow is re-activated after its template was rejected in the meantime. | Activation is refused with template_not_approved. | Survives | AF:188-199; FV:224-236 | - |
| TC-0208 | The flow goes draft -> active -> draft -> active in quick succession from two browser tabs. | The last write wins, with no error, and every activation is validated. | Survives | AF:188-202 | - |
| TC-0209 | A contact completes a flow that is now archived, then sends its keyword again. | No restart. | Survives | AE:107 | - |
| TC-0210 | The flow is archived while a contact's run is mid `runToRest` (webhook sending a 3-message chain). | The chain finishes without a crash. | Survives | FE:500-658 (no status reads mid-chain) | - |
| TC-0211 | The owner pauses a flow and expects to see "N people still inside" first. | The active-run count is shown before pausing. | Fails | AF:27-29 (the list returns flows only) | Return the active-run count per flow and show it in the Pause confirm. |
| TC-0212 | Flow A is archived; flow B has a go_to_flow into A and a contact reaches that step. | The run stalls with a clear reason. | Survives | FE:558-570 (`not active` stall) | - |
| TC-0213 | One person activates a flow while another deletes its only template step. | Activation re-reads the current steps, so a stale pass is impossible. | Survives | AF:189-193 | - |
| TC-0214 | A flow with zero steps (entry null) is activated and a rule points at it. | Activation is refused ("no first step"). | Fails | FV:174-322 (no empty-flow or entry check); FE:672 | Add a blocking `no_entry_node` issue. |
| TC-0215 | Someone sets flow status to the unknown value `paused` through the CRM API. | 400 validation error. | Survives | VAL:408 | - |

### B. Editing a live flow while contacts wait

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0216 | The admin edits the body text of a buttons step while 5 contacts wait on it. | Waiting contacts are unaffected; new arrivals get the new text. | Survives | FE:876-930 (edges read live, body not resent) | - |
| TC-0217 | The admin renames button "Yes" to "Sure" (same id) while contacts wait. | An old tap still routes by id. | Survives | FE:175-186 (matches buttonId only) | - |
| TC-0218 | The admin deletes button "Price" and adds a new one (new id) while contacts wait; a contact taps the old "Price" on their phone. | The tap routes somewhere or is explained; the contact is not stranded. | Fails | FE:175-186, 931-935 (unmatched_input; keeps waiting) | Keep removed button ids as aliases to default, or warn the editor "N people are waiting here". |
| TC-0219 | The admin retargets the "Yes" branch from step 3 to step 5 (delete and recreate the edge) while a contact waits. | The contact's tap follows the new branch. | Survives | FE:877 (edges read at reply time) | - |
| TC-0220 | Between deleting the old "Yes" edge and adding the new one, a contact taps "Yes". | The tap is not lost. | Fails | FE:931-935; flowEdgesRepo update only edits priority | Edit live flows as a draft copy and publish atomically, or allow retargeting an edge in one update. |
| TC-0221 | The admin deletes the default branch on a waiting step; a contact types free text. | Warned at edit time. | Fails | AF:322-328 (an active flow's edits are not re-validated) | Re-run validateFlow after each edit to an active flow and show blocking issues. |
| TC-0222 | The admin removes the only `always` edge of a delay step while 20 contacts sit in that delay. | Warned before saving; contacts not stranded. | Fails | FE:731-742 (stall at due time); AF:322 (no warning) | Warn or refuse when removing a delay's continue branch on an active flow. |
| TC-0223 | The admin clears a send_template step's template on an active flow. | The edit is refused or the flow is flagged. | Fails | AF:239-252 (no validation on node PATCH); FE:430-438 (stall at runtime) | Validate on node edit for active flows. |
| TC-0224 | The admin changes the first step of an active flow while contacts are mid-way. | Existing runs are unaffected; new starts use the new first step. | Survives | FE:671-686 (entry read at start only) | - |
| TC-0225 | The admin sets entry_node_id to a step that belongs to another flow (crafted PATCH). | 400: the entry must belong to this flow. | Fails | VAL:409; AF:178-205 (no ownership check) | Check node.flow_id equals the flow id before saving the entry. |
| TC-0226 | The admin sets entry_node_id to a random uuid that is not a step. | 400 with a readable message. | Survives | M023 entry FK; errorHandler 23503 -> 400 "Invalid reference" | The message is generic; reword it. |
| TC-0227 | The admin changes a delay from 60 to 5 minutes while contacts are already in that delay. | Existing due times are kept, and the UI says so. | Survives | FE:625-631 (due_at fixed on arrival) | Note in the UI: "applies to new arrivals". |
| TC-0228 | The admin changes timeout_minutes on a waiting step that contacts already wait on. | Existing timers are unchanged. | Survives | FE:646-648 | - |
| TC-0229 | The admin adds a timeout edge to a step whose waiting contacts had no timer. | The existing waiters get a timer, or the editor says they won't. | Unclear | FE:646-650 (due_at set on arrival only) | Decide; maybe backfill due_at for current waiters. |
| TC-0230 | The admin points a capture_reply step at a field that is then deleted, while a contact is mid-question. | The reply is not saved, the run continues and the reason is logged. | Survives | FE:198-216 | - |
| TC-0231 | The admin swaps a send_form step's form while a contact has the old form open; the contact submits the old form. | The old submission still continues the run, or is explained. | Fails | FE:916-922 (the form id must equal the current config) | Accept a submission of the form id that was actually sent (store it on the run). |
| TC-0232 | The admin edits a condition on an active flow to check a deleted tag. | Flagged at edit time. | Fails | AF:239-252 (no check); FE:516-520 stalls at runtime | Validate the condition on edit. |
| TC-0233 | The admin reorders two keyword branches while a contact's reply is in flight. | One consistent order is applied. | Survives | flowEdgesRepo listForNode ordering | - |
| TC-0234 | The admin PATCHes an edge of flow B through `/flows/A/edges/:edgeIdOfB`. | 404 (the edge is not in this flow). | Fails | AF:313-320 (flow id ignored) | Scope node and edge PATCH/DELETE by flow id. |
| TC-0235 | The admin deletes a step of flow B through `/flows/A/nodes/:nodeOfB`. | 404. | Fails | AF:254-263 (flow id ignored) | Same as above. |
| TC-0236 | The admin sets a randomizer path's weight to 0 on an active flow. | No effect on people already past it. | Survives | FE:533-544 (a randomizer never waits) | - |
| TC-0237 | The admin edits an http_request URL on an active flow to a private IP. | Blocked when called; the failure branch runs. | Survives | FE:301-326 (flowHttp guard) | - |
| TC-0238 | Two admins edit one active flow at once: one adds an edge, the other deletes its target step. | No orphan edge is left. | Survives | M023 edge FK cascade | - |
| TC-0239 | The admin changes a button id inside the config JSON (same title) through the List view. | Warned that waiting taps will stop matching. | Fails | AF:239-252 | Warn when ids change on an active flow. |
| TC-0240 | The admin tries to add a step after an `end` step in an active flow. | The edge from `end` is refused. | Survives | FE:86; AF:282-286 | - |
| TC-0241 | The admin tries to add a keyword edge off a delay step. | Refused. | Survives | FE:82; AF:282 | - |
| TC-0242 | The admin edits a live flow half-way and walks away; contacts hit the half-edited graph for hours. | Changes go live only on "Go live / Publish". | Fails | AF:214-328 (every edit writes the live graph) | Add a draft revision for live flows. |
| TC-0243 | The admin moves steps around the canvas (position only) on an active flow. | No runtime effect. | Survives | flowNodesRepo update (position) | - |
| TC-0244 | The admin edits a `{{customer_name}}` message while a contact is mid-flow. | The next sends use the new text. | Survives | FE:164-166 | - |
| TC-0245 | The admin adds a second `always` edge to a send_text step. | Refused or flagged (it is ambiguous). | Fails | AF:265-307 (only condition/http limited); FE:653 (the first one wins silently) | Allow one `always` edge per step. |

### C. Deleting flows and steps that have runs

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0246 | The admin deletes a step where a contact is currently waiting. | A clear message, "N people are waiting here", with options. | Fails | M023:98 (current_node_id FK, no action) -> errorHandler 400 "Invalid reference" | Check for runs first and offer "move them on" or "end their run". |
| TC-0247 | The admin deletes a step where contacts' runs COMPLETED weeks ago. | The step deletes normally. | Fails | M023:98 (completed and stalled rows still reference the step) | Make the column nullable with SET NULL, or clear current_node_id on completion. |
| TC-0248 | The admin deletes the first step of an active flow. | Refused or flagged, so rules don't silently do nothing. | Fails | M023 entry SET NULL; FE:672; AE:117-120 | Block it, or move the flow to draft with a notice. |
| TC-0249 | Step 3 is deleted while a contact on step 2 (send_text -> step 3) is being advanced. | The contact stays at step 2 and the run stalls with a logged reason. | Survives | FE:580-588 | - |
| TC-0250 | The admin deletes a whole flow with 30 contacts waiting in it. | The confirm shows the count, and the runs end with a record. | Fails | AF:207-212; runs cascade away silently (M023:97) | Show the count in the confirm; log `cancelled` events before deleting. |
| TC-0251 | The admin deletes a flow that keyword rules point at. | The rules are deleted with it; no FK error. | Survives | automationFlowsRepo remove | - |
| TC-0252 | A flow is deleted while flowRunner is mid-advance on one of its runs. | No crash; the runner gives up cleanly. | Survives | FR:66-76 (catch -> finalize returns null) | - |
| TC-0253 | The admin deletes a flow that another flow's go_to_flow step targets. | Warned; the dependent flow is flagged. | Fails | AF:207-212 (no reference check); FE:561-570 stalls later | Refuse or warn when a go_to_flow references it. |
| TC-0254 | A flow is deleted and its run history disappears from contact timelines. | The history is kept for audit. | Fails | M023 flow_events flow_id cascade | Keep the events (SET NULL plus a flow-name snapshot). |
| TC-0255 | The admin deletes the target step of a timeout edge while a contact waits with a timer. | The timer fires and the run stalls with a reason. | Survives | FE:731-742 | Warn at edit time. |
| TC-0256 | The admin deletes a step twice (double click). | The second call gets 404, not 500. | Survives | AF:260-261 | - |
| TC-0257 | The admin deletes a tag used by an add_tag step in an active flow; a contact reaches that step. | The run stalls with "tag no longer exists". | Survives | FE:226-227 | Warn when deleting the tag. |
| TC-0258 | The admin deletes a sequence used by a "Start follow-ups" step; a contact reaches that step. | The run stalls with a reason. | Survives | FE:283-284 | Warn when deleting the sequence. |

### D. go_to_flow

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0259 | A go_to_flow step targets a flow that is a draft when this flow is activated. | Activation is refused, because the step would stall. | Fails | FV:119-126 (only archived checked); FE:560 (needs active) | Treat a non-active target as blocking. |
| TC-0260 | The go_to_flow target is archived when this flow is activated. | Refused. | Survives | FV:124 | - |
| TC-0261 | The go_to_flow target is deleted after activation, and a contact reaches the step. | Stall with "no longer exists". | Survives | FE:563-566 | - |
| TC-0262 | A WhatsApp flow's go_to_flow targets an Instagram flow. | Refused at activation and at runtime. | Survives | FV:125; FE:559 | - |
| TC-0263 | A go_to_flow step targets its own flow. | Refused. | Survives | FV:121 | - |
| TC-0264 | A go_to_flow is pointed at its own flow by editing config after activation. | Flagged at edit time. | Fails | AF:239-252 (no re-check); the FE:506 cap stops it at runtime | Validate on edit. |
| TC-0265 | Flow A -> B -> A, both with only automatic steps. | The run stops at 50 steps with a loop message. | Survives | FE:506-513 | Also detect the cycle at activation. |
| TC-0266 | A chain A -> B -> C where C starts with a delay. | The run rests in C and its flow becomes C. | Survives | FE:574-577; CFS:157 (coalesce flow_id) | - |
| TC-0267 | A go_to_flow is reached after a delay (runner path). | The run moves into the target flow. | Survives | FE:745; FR:64-65 | - |
| TC-0268 | The go_to_flow target has no first step. | Stall with a reason. | Survives | FE:560-569 | - |
| TC-0269 | The target flow is archived after a contact has jumped into it. | The contact finishes inside it. | Survives | FE:876 | - |
| TC-0270 | The target's first step is a buttons step; the contact jumps, then taps. | The tap is matched against the target flow. | Survives | CFS:157 flow_id; FE:877 | - |
| TC-0271 | The owner looks at flow A's runs after contacts jumped to B. | Shown as "moved to B". | Unclear | FE:571-573 (only a `flow_jumped` event) | Show the jump in the run list. |
| TC-0272 | The first step of a flow is a go_to_flow. | The run is stored under the target flow. | Survives | FE:684 (advance with rest.flowId) | - |
| TC-0273 | A contact jumps into a flow that also has its own keyword rule. | One run, not a second start. | Survives | FE:574 (same row) | - |
| TC-0274 | A chain of 10 flows, each with 5 automatic steps. | Stops at 50 steps in total. | Survives | FE:506 (the counter is shared across jumps) | The message should name the chain. |
| TC-0275 | A go_to_flow holds a flow id from another client account (crafted). | Not found (client-scoped). | Survives | automationFlowsRepo findById (client scoped) | - |

### E. Loops and the 50-step cap

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0276 | A condition's No branch loops back to itself. | Stops at 50 with a loop message and sends nothing. | Survives | FE:506-513 | - |
| TC-0277 | A send_text -> send_text loop (the `always` edge goes back). | Stopped before sending - but 49 texts go out first. | Fails | FE:506 (the cap counts after sends) | Treat cycles of automatic steps as blocking at activation. |
| TC-0278 | A loop through a buttons step ("didn't understand, ask again"). | Waits on each pass; the cap is never hit. | Survives | FE:633-651 | - |
| TC-0279 | A randomizer loops to itself. | Stalls at 50 without sending. | Survives | FE:533-544, 506 | - |
| TC-0280 | A loop of http_request steps against a slow server (10 s each). | Stops long before minutes of blocking. | Fails | FE:546-556; cap 50 x 10 s = 500 s in one webhook or runner pass | Lower the cap for http steps, or forbid http-only cycles. |
| TC-0281 | A loop of add_tag / remove_tag steps. | Stops at 50. | Survives | FE:506 | - |
| TC-0282 | A loop hits the cap in the runner path (after a delay). | The run stalls and the contact is free for other flows. | Survives | FR:64-65; the CFS index excludes stalled | - |
| TC-0283 | A flow with exactly 50 automatic steps by design. | Runs fully (the check is on step 51). | Survives | FE:506 (`++steps > 50`) | - |

### F. One active run per contact; stuck contacts

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0284 | A contact waiting on a buttons step with no timeout sends another flow's keyword. | The new flow starts or the contact is told; not silently ignored. | Fails | FE:680 already_active; AE:112 reports it as handled | Let keyword rules end the old run (an option), or answer. |
| TC-0285 | A contact waits on a buttons step with no timeout and never replies. | The run expires after a maximum age. | Fails | FE:646-650 (due_at null); CFS:176-192 | A default maximum wait (e.g. 7 days), then end. |
| TC-0286 | The client wants to end one contact's stuck run from the inbox. | An "End automation" button. | Fails | No route updates contact_flow_state (grep) | Add `POST /chats/:id/flow/cancel`. |
| TC-0287 | A `*` catch-all rule exists while the contact waits mid-flow. | `*` does not talk into the flow. | Survives | FE:948 allowWildcard | - |
| TC-0288 | A text-reply keyword rule ("agent") fires while the contact is mid-flow. | The rule replies; the flow keeps waiting. | Survives | FE:948; AE:121-124 | - |
| TC-0289 | Two different rules fire at the same moment for one contact (ad click and keyword). | One run only. | Survives | M023 unique partial index; FE:680 | - |
| TC-0290 | A contact whose run stalled sends a keyword again. | A new run can start. | Survives | CFS:116-123 (stalled excluded) | - |
| TC-0291 | A contact whose run completed sends the same keyword again. | It starts again. | Survives | M023 index | - |
| TC-0292 | A contact waits in a flow that is now archived and will never be freed. | The run expires or is cancelled. | Fails | FE:876; FR claim | Expire waiting runs of archived flows after N days. |
| TC-0293 | A contact mid-run receives a campaign (broadcast) template. | The run is untouched and keeps waiting. | Survives | services/broadcastRunner.js never touches contact_flow_state (grep) | - |
| TC-0294 | After a crash, a contact is left resting on a send_text step with no due time. | The run is recovered. | Fails | FE:671-686 (the row exists before the sends); CFS:176-192 never reclaims active rows with null due_at | Sweep `active` rows with null due_at that rest on automatic steps. |
| TC-0295 | An Instagram conversation and its linked WhatsApp contact are each in a run. | Independent runs. | Survives | migration 137 (separate unique index) | - |

### G. Delays, timeouts and timing

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0296 | A delay of 0 minutes. | The next step within about 5 s. | Survives | FE:625-631; FR:14 | - |
| TC-0297 | A delay of 1 minute. | The next step within 60-65 s. | Survives | FE:627; FR (5 s tick) | - |
| TC-0298 | A 30-day delay followed by send_text. | Activation warns that free text can't be sent after 24 h. | Survives (fixed B4) | FV:215-221 (no duration check); MS:184-187 window -> stall | Flag a delay over 23 h before a free-form step. |
| TC-0299 | A 30-day delay followed by send_template. | The template is sent after 30 days. | Survives | MS:189-191 | - |
| TC-0300 | A delay of -10 minutes. | Refused when saved. | Fails | VAL:420 (config is any); FE:627 (fires at once) | Validate 0..max minutes. |
| TC-0301 | A delay of "abc". | Refused when saved. | Fails | FE:627 (NaN silently becomes 0) | Validate that it is a number. |
| TC-0302 | A delay of 1e12 minutes (a typo). | Refused when saved. | Fails | FE:628 toISOString RangeError outside the try -> the run is left active at the first step forever | Validate a maximum; wrap the step. |
| TC-0303 | A delay that crosses midnight IST. | Exact minutes with no drift (IST has no DST). | Survives | FE:628 (millisecond arithmetic) | - |
| TC-0304 | The server process runs in UTC instead of IST. | No effect. | Survives | FE:628; CFS:182 now() | - |
| TC-0305 | The app clock is 2 minutes ahead of the DB clock. | A delay fires at most ~2 min early or late. | Survives (B8: both clocks are synced; a skew moves a wait by that skew, as expected) | FE:628 (app clock) vs CFS:182 (DB now()) | Compute due_at in SQL. |
| TC-0306 | A buttons step with a timeout edge and timeout_minutes 60; no reply. | The timeout branch after ~60 min. | Survives | FE:644-650; FE:731-747 | - |
| TC-0307 | A timeout edge with no timeout_minutes. | Activation flags the mismatch. | Fails | FE:646 (silently no timer); FV has no check | Blocking issue. |
| TC-0308 | timeout_minutes set with no timeout edge. | Flagged. | Fails | FE:646; FV has no check | Blocking issue. |
| TC-0309 | timeout_minutes is 0. | Refused (the customer can't answer in 0 minutes). | Unclear | FE:646 | A 1-minute minimum. |
| TC-0310 | The customer replies 1 s after the timeout fired and moved them on. | The reply is handled at the new step or explained. | Unclear | FE:877-935 | - |
| TC-0311 | A capture_reply step with a timeout; no reply. | The timeout branch runs. | Survives | FE:91; FE:646 | - |
| TC-0312 | A send_form step with a timeout; the form is submitted after the timeout fired. | The run has already moved on; the submission is still saved as a response. | Survives | FE:916-922; MW:358-372 | - |
| TC-0313 | A delay then a buttons step, landing 24 h after the customer's last message. | Validation warns. | Survives (fixed B4) | FV (no check) | Same as TC-0298. |
| TC-0314 | The customer replies during a delay. | The flow ignores it (rules may answer) and continues on time. | Survives | FE:931-935 (a delay has no reply branches) | - |
| TC-0315 | 10,000 runs become due in the same minute (started by one campaign). | Drained at 25 per 5 s, with the lag known. | Survives (fixed B8) | FR:15-16 (25 per tick, ~300/min) | Monitor the lag; raise the batch size. |
| TC-0316 | Two delays back to back (5 min, then 5 min). | The second delay is set when the first ends; total ~10 min. | Survives | FE:625-631 on the runner path; FR:65 (finalize stores the new due_at) | - |
| TC-0317 | An Instagram flow wait longer than 23 h. | Refused. | Survives | FV:89 | - |
| TC-0318 | A delay step whose next step is deleted before the delay ends. | Stall with a reason. | Survives | FE:580-588 | - |

### H. Runner restarts, leases, two instances

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0319 | A deploy restarts the server while a due run is claimed (`processing`) but not finalized. | Reclaimed after 5 minutes. | Survives | CFS:183 | - |
| TC-0320 | The server crashes after the step's WhatsApp message was sent but before finalize. | No duplicate message on reclaim. | Fails | CFS:183 reclaim re-runs FE:745 from the same step | Record the sent step on the run before sending; skip it on replay. |
| TC-0321 | A runner pass takes more than 5 minutes (a long http chain). | Not reclaimed while it is still running. | Fails | CFS:183 (no heartbeat) -> two executions | Heartbeat updated_at, or a longer lease. |
| TC-0322 | Two app instances both run flowRunner. | Each row is processed once. | Survives | CFS:186 SKIP LOCKED | - |
| TC-0323 | Ticks overlap in one process (a tick takes more than 5 s). | No double claim. | Survives | CFS:176-192 | - |
| TC-0324 | A deploy restarts the server during `startFlow`, after the first send. | The run recovers. | Fails | FE:675-686 (active row, null due, never reclaimed) | See TC-0294. |
| TC-0325 | A deploy restarts the server during the webhook's `continueFlow`, after its sends. | The customer's next reply must not re-run the branch. | Unclear | FE:704-709 | An idempotency key per inbound message. |
| TC-0326 | finalizeProcessing finds the row is no longer `processing`. | Returns null and overwrites nothing. | Survives | CFS:207 | - |
| TC-0327 | The runner throws while loading the contact (DB hiccup). | The run is stalled, not left in processing. | Survives | FR:66-76 | Stalled is final; a retry would be kinder. |
| TC-0328 | Meta returns a temporary 5xx on a send after a delay. | Retried later. | Survives (fixed B6) | FE:589-598 (stalls at once; flows never retry) | Retry temporary errors, as sequences do. |
| TC-0329 | The DB connection is lost during the claim. | The tick logs it and the next tick retries. | Survives | FR:79-88 | - |
| TC-0330 | An Instagram run whose conversation was deleted. | Cancelled. | Survives | FR:36-39 | - |
| TC-0331 | flowRunner is not started on one of two instances. | The other instance processes everything. | Survives | FR:91-94 | - |
| TC-0332 | sequenceRunner crashes after a send but before markSend. | Not resent. | Survives | SQ:165-173 claimSend; SR:91-92 | - |

### I. Concurrent inbound and webhook redelivery

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0333 | The customer double-taps "Yes" (two inbound events within 100 ms). | The branch runs once. | Fails | FE:938-947 (both read the same state); the sends happen before the CAS (FE:704-716) | Claim the run (status -> processing) before executing, like the runner does. |
| TC-0334 | The customer taps a button in the same second the timeout fires. | Only one branch runs. | Fails | CFS:116-123 includes processing; FE:704 sends, then the CAS fails -> superseded, after sending | Skip continueActiveFlow while the row is processing. |
| TC-0335 | Meta redelivers the same message id. | Processed once. | Survives | MW:345-354 (`inserted` null skips the block) | - |
| TC-0336 | The customer sends 3 texts quickly at a capture_reply step. | The first is captured; the rest are unmatched. | Unclear | FE:885-892; same race as TC-0333 | Same fix. |
| TC-0337 | A reply arrives while startFlow is still sending the first messages. | Not treated as a reply to the first step. | Fails | FE:675 (the row is `active` at the first step during the sends) | Create the row as processing and flip it at the end. |
| TC-0338 | The same keyword arrives twice at once, with no active run. | One run; the second gets `already_active`. | Survives | M023 index; FE:680 | - |
| TC-0339 | Webhooks arrive out of order: a button reply is processed before an older text. | The button applies to the current step. | Survives | FE:876 (current state) | - |
| TC-0340 | STOP arrives while a run waits on a step with a default branch. | The run ends; STOP is not routed as an answer. | Survives (fixed A1) | MW:391-401 records the opt-out, then the FE evaluate routes STOP to the default edge | Cancel runs on opt-out before evaluating. |

### J. Contact and chat changes mid-run

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0341 | The contact is deleted during a 1-day delay. | The run is removed and nothing is sent. | Survives | M023:97 cascade; FR:56-61 | - |
| TC-0342 | Two contacts are merged, and the dropped duplicate held the active run. | The run moves to the kept contact, or ends with a record. | Survives (fixed B8) | CM:40-48 (contact_flow_state not moved) -> cascade delete, no event | Move it, or cancel it with an event. |
| TC-0343 | Two contacts are merged, and the dropped duplicate was in a follow-up sequence. | The enrolment moves to the kept contact. | Survives (fixed B8) | CM:40-48; M136:50 cascade | Move enrolments (skip clashes). |
| TC-0344 | The contact is blocked during a delay, and then the delay ends. | The run is cancelled with no send attempt. | Survives (fixed A5) | FE:589 (no blocked check; Meta's response unknown) | Check whatsapp_blocked_at and cancel. |
| TC-0345 | The contact sends STOP during a 2-hour delay that leads to a text. | No further messages. | Survives (fixed A1) | MS:184-192 (opt-out only checked for templates); no run cancel | Cancel runs on opt-out; block free-form flow sends to opted-out contacts. |
| TC-0346 | An opted-out contact reaches a Marketing send_template step. | Refused; the run stalls with a reason. | Survives | MS:112-121 | - |
| TC-0347 | A set_opt_in (opted in) step runs on an opted-out contact. | It stalls and the opt-out is kept. | Survives | FE:251-268 | - |
| TC-0348 | An agent resolves the chat while the run waits. | The run ends or pauses. | Survives (fixed A3) | routes/chats.js:139-141 (no run change) | End the run on resolve (an option). |
| TC-0349 | The chat is assigned to an agent while a delay is pending, and the delay then sends. | The bot stays quiet once a person owns the chat. | Survives (fixed A3) | FR:54-65 (no assignment check) | Skip or pause the run on assignment. |
| TC-0350 | An agent replies from the inbox; the customer answers the agent; the text hits a default branch. | The flow doesn't take over the human conversation. | Survives (fixed A3) | FE:181-182 (default edge); no human-activity check | End the run when a person sends. |
| TC-0351 | A hand-off step is followed by more steps. | The steps after the hand-off are flagged or stopped. | Survives (fixed A3) | FE:269-278 (sets a flag; the run continues) | Treat hand-off as an end, or warn. |
| TC-0352 | A hand-off step sets "needs a person". | The flag shows in the inbox. | Survives | FE:273-277 | - |
| TC-0353 | The 24 h window closes while the contact waits on buttons; they reply 30 h later. | The reply reopens the window and the next free-form send works. | Survives | MS:184 (the window counts from the latest inbound) | - |
| TC-0354 | The contact's phone number is corrected (CSV) mid-run. | The run follows the contact. | Survives | FR:63 (chat found by contact) | - |
| TC-0355 | An Instagram run's linked WhatsApp contact changes mid-run. | Later tag steps use the newly linked contact. | Survives | FR:40 (contactFor reloaded) | - |
| TC-0356 | The client account is suspended (402) while runs are due. | Runs are held, not stalled for good. | Survives (fixed A2) | MS:192 assertWithinPlanLimit; FE stall | Hold runs while suspended. |
| TC-0357 | The WhatsApp number is disconnected while runs are due. | Runs are held and resume after reconnecting. | Survives (fixed B7) | FE:589-598 (stall; no resume) | Hold on connection errors. |
| TC-0358 | The contact's name changes mid-run, and the next text uses `{{customer_name}}`. | The new name is used. | Survives | FR:55 (fresh contact) | - |

### K. Sequences joined from flows

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0359 | A flow step joins sequence S, and the flow continues to its next step. | Both run in parallel. | Survives | FE:289; SR is independent | - |
| TC-0360 | A flow joins S for a contact already active in S. | No duplicate enrolment; the flow continues. | Survives | SQ:93 (on conflict do nothing) | - |
| TC-0361 | A flow that joins S is activated while S is a draft. | Activation is refused (the step would stall). | Fails | FV:60-66 (archived only); FE:288 | Flag a non-active sequence. |
| TC-0362 | S is paused when a contact reaches the "join S" step. | The contact joins and waits, or a clear stall. | Fails | FE:288 (stalls the whole flow run) | Allow joining while paused (held). |
| TC-0363 | A contact finished S last week, and the flow joins S again. | A decided rule (re-join or not), shown in the UI. | Unclear | M136:61 (unique only while live) | Add an "only once ever" option. |
| TC-0364 | S's step 1 is due at 02:00 IST with a 9-18 send window. | Sent at 09:00 IST. | Survives | SR:26-35, 88-89 | - |
| TC-0365 | The server is down for 30 hours while an S step was due. | The step is skipped and the next step continues. | Survives | SR:83-87 | - |
| TC-0366 | An S step's template becomes unapproved. | The enrolment pauses and can be resumed. | Survives | SR:103 | - |
| TC-0367 | The owner pauses S for 3 days, then resumes it. | The pending step sends once (not skipped as late). | Survives | SR:73, 83 (due_at moves hourly) | - |
| TC-0368 | The contact sends STOP, and an S step is due in 3 days. | The enrolment shows as stopped at once. | Survives (confirmed by test, A1) | SQ:109 stopForContact is never called; SR:80 stops only when the step is due | Call stopForContact from the opt-out path. |
| TC-0369 | The contact sends STOP, then START, before S's next step. | A clear rule; today the enrolment silently carries on. | Survives (confirmed by test, A1) | SR:80 (checks only when due) | Follows from TC-0368. |
| TC-0370 | The owner inserts a new step 1 while contacts are at step 2. | No one gets the same message twice. | Fails | SQ:67-77 (upsert by position; claimSend by step id) -> the old step-1 text, now at position 2, is sent again | Keep step ids stable on reorder; send-once by content. |
| TC-0371 | The owner shortens S from 5 to 2 steps while contacts are at step 4. | The enrolment completes. | Survives | SR:75-76 | - |
| TC-0372 | S is archived with 100 people enrolled. | The enrolments are stopped. | Survives | SR:72 | - |
| TC-0373 | S is deleted with people enrolled. | The enrolments are removed. | Survives | M136:49 cascade | - |
| TC-0374 | Two sequenceRunner instances run. | Each step is sent once. | Survives | SQ:147-160; SQ:165 | - |
| TC-0375 | A flow's "Stop follow-ups" step runs for a contact not in S. | No-op; the flow continues. | Survives | FE:286; SQ:99-106 | - |
| TC-0376 | An S step's template can't be found by name when sending. | Paused with a reason. | Survives | SR:53, 103 | - |

### L. Hub API toggles

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0377 | A partner CRM PATCHes a flow to archived while contacts are inside. | Same as Pause in the CRM. | Survives | API:97-118 | - |
| TC-0378 | A partner activates a broken flow. | 400 flow_invalid with the issues. | Survives | API:104-112 | - |
| TC-0379 | A partner disables a rule mid-run. | People already running are unaffected. | Survives | AE:206 (rules only start runs) | - |
| TC-0380 | A partner and a CRM user toggle the same flow at the same moment. | The last write wins and both changes are audited. | Unclear | API:116 (only the API side writes an audit row) | Audit CRM toggles too. |
| TC-0381 | A partner PATCHes a flow id that belongs to another client. | 404 not_found. | Survives | API:100-101 (client-scoped lookup) | - |
| TC-0382 | A partner archives a flow and re-activates it 10 minutes later while contacts wait in it. | The waiting runs continue the whole time. | Survives | FE:876 (runs ignore status) | - |
| TC-0383 | A partner PATCHes a flow with status `paused`. | 400 (only draft / active / archived). | Survives | API:35 flowStatusSchema (strict enum) | - |
| TC-0384 | A partner asks "how many people are in this flow" before archiving it via `GET /flows`. | The response includes an active-run count. | Fails | API:37-38 shapeFlow (id, name, status, dates only) | Add `active_runs` to shapeFlow. |

### M. Validation on activation and Pause semantics

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0385 | Activating with a button that has no branch and no default. | Refused. | Survives | FV:196-211; AF:194 | - |
| TC-0386 | Activating with a delay that has no continue branch. | Refused. | Survives | FV:215-221 | - |
| TC-0387 | Activating with a pending (not approved) template. | Refused. | Survives | FV:232-236 | - |
| TC-0388 | Activating with a capture_reply step that has no field selected. | Refused. | Survives | FV:307-312 | - |
| TC-0389 | Activating with a condition missing its No branch. | Refused. | Survives | FV:281-288 | - |
| TC-0390 | Activating with a retired form. | Refused. | Survives | FV:259-261 | - |
| TC-0391 | Activating with a send_media step that has no file URL. | Refused. | Survives | FV:100 (send_media_invalid) | - |
| TC-0392 | Activating with steps that can't be reached from the first step. | Advice shown (not blocking). | Fails | FV:174-322 (no reachability check) | Add reachability advice. |
| TC-0393 | Activating with a template step whose `{{params}}` have no mapping. | Refused. | Survives (fixed A4) | FV:224-237 (name and status only); FE:412-416 | Check that every parameter is mapped. |
| TC-0394 | Activating a flow that nothing starts (no rule points at it). | Advice: "nothing starts this". | Fails | backend map item 14; AF:188-200 | Add an advice issue. |
| TC-0395 | Activating with a buttons step that has no outgoing edges and no timeout. | Warned: "people will wait here forever". | Fails | FV:196-211 (only fires when buttons exist unrouted) | Flag a waiting step with no exit. |
| TC-0396 | Activating a cycle of automatic steps (a send_text loop). | Refused. | Fails | FV (no cycle check) | See TC-0277. |
| TC-0397 | Activation checks the current DB rows, not the editor's stale copy. | Yes. | Survives | AF:189-193 | - |
| TC-0398 | Pause, then Go live again with no edits. | Re-validated (templates may have changed). | Survives | AF:188 | - |
| TC-0399 | Issues are returned on every GET, so the Checks panel stays live. | Yes. | Survives | AF:174 | - |
| TC-0400 | Activating a flow whose go_to_flow target has blocking issues of its own. | Warned that the target will misbehave. | Fails | FV:119-126 (the target is not validated) | Validate the target, or show its status. |

## Summary

Counts (200 cases, all automation only): **Survives 122, Fails 63, Unclear 15.** Seven AI cases from the first draft (AI agent silence, the ai_step timing, Change with AI x4, AI step consent) were replaced with automation-only cases: TC-0293, 0316, 0381-0384, 0391.

Top 10 Fails, ranked by customer harm:

1. **TC-0345 / TC-0340**: STOP does not end a flow run. Follow-up texts still go to the opted-out person, and STOP itself can be routed as an answer. Fix: cancel active runs (and call `stopForContact`) on opt-out, before `evaluate`.
2. **TC-0333 / TC-0334 / TC-0337**: concurrent inbound (a double tap, a tap at the same moment as a timeout, a reply during startFlow) runs a branch twice, because the sends happen before the version check. Fix: claim the run (`processing`) before executing on the webhook path too.
3. **TC-0294 / TC-0324 / TC-0302**: a crash or throw inside `startFlow` leaves an `active` row with no due time. The contact is stuck forever and every other flow is blocked for them. Fix: create the row as `processing`, plus a sweep for stale active rows.
4. **TC-0320 / TC-0321**: a lease reclaim after a crash, or a pass longer than 5 minutes, sends the step again. Fix: heartbeat the lease and record the sent step before sending.
5. **TC-0349 / TC-0350 / TC-0348**: the bot keeps talking after a person replies, takes the chat or resolves it. Fix: end or pause runs on a human reply, an assignment and a resolve.
6. **TC-0285 / TC-0284 / TC-0286**: a contact waiting with no timeout is trapped forever. Keywords can't free them and there is no cancel button. Fix: a default maximum wait, a keyword-override option and "End automation" in the inbox.
7. **TC-0298 / TC-0313**: a delay over 24 h before a free-form text silently stalls. Fix: a validation issue for that pattern.
8. **TC-0218 / TC-0220 / TC-0242**: edits to a live flow apply instantly, so removed buttons or a half-done edit strand waiting people. Fix: draft revisions of live flows, published in one step.
9. **TC-0247 / TC-0246**: a step can't be deleted once any run has ever ended there ("Invalid reference"). Fix: SET NULL on `current_node_id` (or clear it on completion), plus a "N people are waiting here" prompt.
10. **TC-0259 / TC-0361 / TC-0362**: a go_to_flow into a draft flow, and joining a draft or paused sequence, pass validation and then stall at runtime. Fix: treat a non-active target as blocking.
