# Unified flow builder - test cases TC-0801 to TC-1000

Area: **the builder UI, message preview, data safety, security, scale and migration.**
Written 2026-12-23 against `build-docs/features/unified-flow-builder.md` (plan, nothing built) and the current code. Read-only review: no server, tests or database were run.

Legend for "Today":
- **Survives**: current code already behaves as expected.
- **Fails**: current code clearly does the wrong thing (evidence given).
- **Unclear**: needs a run to know.
- **Not built**: depends on the new builder; "Fix needed" says what the build must do.

File shorthand: `AF` = `server/src/routes/automationFlows.js`, `AR` = `server/src/routes/automationRules.js`, `V1` = `server/src/routes/apiV1Automation.js`, `APP` = `flow-editor/src/App.jsx`, `CARD` = `flow-editor/src/FlowNodeCard.jsx`, `API` = `flow-editor/src/api.js`, `CRM` = root `app.js`, `VAL` = `server/src/utils/validate.js`, `FREPO` = `server/src/repositories/flowNodesRepo.js`, `EREPO` = `flowEdgesRepo.js`.

### A. Editing, saving and concurrency

| ID | Scenario (one sentence, concrete) | Expected | Today | Evidence (file:line) | Fix needed (or "-") |
|---|---|---|---|---|---|
| TC-0801 | Type "Hi there" in a Send text body and stop; one PATCH fires after 500 ms. | One save per pause, no lost characters. | Unclear | CARD:46-62 (debounce only on DebouncedInput; body uses own `setBody`) | Confirm body textarea is debounced too; test. |
| TC-0802 | Any single field edit on a node. | Only that node re-renders; canvas keeps zoom/scroll. | Fails | APP:57-59 `load()` sets `status='loading'`, APP:284 unmounts whole canvas | Refetch without unmounting; patch local state. |
| TC-0803 | Every edit triggers a full reload. | One request per save. | Fails | APP:60-61 nine GETs (flow, templates, tags, rules, attrs, forms, flows, team, sequences) per mutation | Split static lists from graph refetch. |
| TC-0804 | User keeps typing in field B while field A's save reload runs. | Field B text kept. | Fails | APP:284 unmount during reload discards local input state | Keep editor mounted; merge server echo. |
| TC-0805 | Two browser tabs edit the same node's body; tab 1 saves "A", tab 2 saves "B". | Second save warned of conflict. | Fails | FREPO:27-33 plain update, no version/updated_at check | Add `updated_at` precondition (409 on stale). |
| TC-0806 | Tab 1 edits node body, tab 2 edits same node's buttons. | Both changes kept. | Fails | CARD:235 sends whole `{...cfg, buttons}`; FREPO update replaces config | Server-side merge or versioned config. |
| TC-0807 | Tab 1 deletes a node tab 2 is editing; tab 2 saves. | Tab 2 told "step was deleted", reloads. | Survives | AF:249-250 404; APP:87 shows error | - |
| TC-0808 | Network drops mid-PATCH of a node config. | Error shown, local text kept, retry offered. | Fails | APP:87 sets error only; next reload resets text to server copy | Keep unsaved draft, show "Not saved - retry". |
| TC-0809 | Node is dragged and network fails on position save. | Error shown, node snaps back or retries. | Survives | APP:275-278 error shown (position stays local only) | - |
| TC-0810 | Session token expires; user edits a node in the iframe. | Redirect to login (or parent login screen). | Fails | API:21-27 throws "Request failed (401)"; no 401 handling | On 401 postMessage parent to show login. |
| TC-0811 | Token expires before the iframe first loads. | Login prompt. | Fails | APP:76,286-292 shows raw "Error: ..." page | Same 401 handling. |
| TC-0812 | Load fails once (502) after an edit. | Editor stays; toast with retry. | Fails | APP:76 sets `status='error'`, editor replaced, no retry button | Keep last graph; add Retry. |
| TC-0813 | Drag connection to empty canvas, pick "Send text"; edge create fails. | Nothing half-made, or orphan node cleaned up. | Fails | APP:250-257 createNode then createEdge, no rollback | One endpoint, or delete node on edge failure. |
| TC-0814 | Drop palette item twice quickly. | Two nodes, both saved. | Unclear | APP:265-273 | Test concurrent creates + reload order. |
| TC-0815 | First node added to an empty flow. | Becomes entry. | Survives | AF:231-233 | - |
| TC-0816 | Click node trash icon once. | Confirm first (deletes its branches too). | Fails | APP:90-91, CARD:206 no confirm | Confirm, or undo toast. |
| TC-0817 | Select a node on canvas and press Backspace. | Node deleted on server with its branches, or nothing. | Fails | APP:280-282 only `onEdgesDelete` wired; React Flow removes node locally and its edges are deleted on server, node stays | Add `onNodesDelete` or set `deleteKeyCode={null}`. |
| TC-0818 | Select an edge, press Delete. | Edge deleted after confirm/undo. | Unclear | APP:280-282 deletes immediately | Decide: undo toast. |
| TC-0819 | Delete a node a contact is standing on. | Clear "a contact is on this step" message. | Survives | APP:96; errorHandler.js:51-53 | - |
| TC-0820 | Any 400 (e.g. bad uuid) on node delete. | Real reason shown. | Fails | APP:96 maps every 400 to "contact is currently on this node" | Check `body.error === 'Invalid reference'`. |
| TC-0821 | Edit a node config on an ACTIVE flow to an invalid state (empty body). | Warned it is live; flow not left broken silently. | Fails | AF:239-252 no revalidation for active flows | Live flows: warn + Checks; or edit as draft copy. |
| TC-0822 | Delete the entry node of an active flow. | Blocked or flow paused with notice. | Fails | AF:254-263; entry_node_id left dangling/null | Block or require new entry. |
| TC-0823 | Set entry to a node id from another flow of the same client. | 400. | Fails | AF:178-205, VAL:406-410 `entry_node_id` not checked against flow | Check node.flow_id === :id. |
| TC-0824 | Rename flow to empty string. | 400. | Survives | VAL:407 `min(1)` | - |
| TC-0825 | Node config of 500 KB JSON (huge body). | Rejected with size message. | Survives | server/src/app.js:148 express.json default 100 KB limit | Show friendly 413 text. |
| TC-0826 | Builder "Saved / Saving / Not saved" indicator. | Always visible state. | Not built | APP has none | Add save status pill. |
| TC-0827 | Go live clicked while a debounced save is pending. | Button disabled until saves done. | Not built | Plan edge case; APP:302 not aware of pending saves | Track pending count. |
| TC-0828 | Close modal within 500 ms of typing. | Last text saved or warned. | Fails | CARD:50-53 timer dies with iframe; no flush on unload | Flush on blur/`pagehide`. |
| TC-0829 | Undo last change (Ctrl+Z). | Undo or clearly not offered. | Not built | none | Optional; at least undo delete. |
| TC-0830 | Duplicate a flow. | Copy as draft, triggers not copied. | Not built | no route in AF | Add duplicate (triggers off). |

### B. Iframe, parent, navigation

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0831 | Activate in iframe, then look at parent header badge. | Badge says active. | Fails | CRM:5014-5030 header from `state.currentFlowGraph`, never told | postMessage `wasi-flow-changed`. |
| TC-0832 | Activate in iframe, close modal, view flow list. | Row shows Active. | Fails | CRM close handler does not refresh flows | Refresh on close / on message. |
| TC-0833 | Archive via parent header while on canvas tab. | Iframe shows archived. | Fails | CRM:10858-10872 doesn't reload iframe | Reload iframe or post to it. |
| TC-0834 | Parent toggle clicked after iframe changed status. | Sends the intended direction. | Fails | CRM:10861 uses stale status, may re-archive | Re-fetch before toggling (removed in cut-over). |
| TC-0835 | Delete flow inside iframe. | Modal closes, list refreshes. | Survives | APP:155-159, CRM:5177-5186 | - |
| TC-0836 | A cross-origin page posts `wasi-flow-deleted`. | Ignored. | Survives | CRM:5178 origin check | - |
| TC-0837 | Open flow A, close, open flow B. | Iframe never shows A. | Survives | CRM:4976-4977 clears src | - |
| TC-0838 | Open a flow id that 404s (deleted elsewhere). | Error dialog, list refreshed. | Fails | CRM:4967-4970 no try/catch from row click (CRM:4862) | Wrap with reportError. |
| TC-0839 | Browser Back while editor modal open. | Closes editor, stays on Automation. | Unclear | hash routing is per view only | Push state for editor. |
| TC-0840 | Refresh page with editor open. | Returns to same flow. | Fails | hash holds view only (`#automation`) | Deep link `#automation/flow/<id>`. |
| TC-0841 | Paste deep link to a flow of another account. | 404 "not found", no data. | Survives | AF:170-171 client-scoped | - |
| TC-0842 | Open `/flow-editor/` with no `?flow=`. | Clear message. | Survives | APP:58, 290 | - |
| TC-0843 | Open `/flow-editor/?flow=<id>` in its own tab and delete. | "Deleted" state. | Survives | APP:160-161 | - |
| TC-0844 | Theme switched to dark in CRM with editor open. | Iframe follows. | Fails | APP:346 reads theme once; flow-editor/index.html:17-19 at load | Listen to `storage` event. |
| TC-0845 | Rename a flow from the builder top bar. | Inline rename, saved, list row updates. | Not built | APP:300 name is static text | Inline rename via PATCH name. |
| TC-0846 | "Start follow-ups" step opens sequence in parent. | Opens Follow-ups tab. | Not built | plan: `wasi-open-sequence` | Implement. |
| TC-0847 | Parent sends iframe a message from unexpected origin. | Ignored by iframe. | Not built | APP has no listener yet | Origin check in every new listener. |
| TC-0848 | Two CRM tabs; flow deleted in tab 1, tab 2 edits. | Tab 2 sees 404, not a blank crash. | Survives | AF:249-250 | - |
| TC-0849 | Escape key in editor modal while typing in iframe input. | Does not close and lose edits. | Unclear | CRM:15977 global Escape | Test focus inside iframe. |
| TC-0850 | Flow editor modal close button reachable at 375px. | Visible. | Unclear | index.html:3740 | Screenshot test. |

### C. Triggers card in the builder

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0851 | Flow started by 3 keyword rules. | All 3 shown and editable. | Fails | APP:71 uses `rules[0]` only | Triggers card lists all rules. |
| TC-0852 | Set keyword on a DRAFT flow from the editor. | Trigger saved off until Go live. | Fails | APP:123 createRule; AR:118 default `Enabled` | Send `status:'Disabled'`; enable in go-live. |
| TC-0853 | Flow's only rule is a QR rule; open editor. | Shows "QR code: <msg>". | Fails | APP:73,327 puts label "QR code" in keyword box, says "message contains QR code" | Render per trigger type. |
| TC-0854 | Edit the "keyword" of a QR-triggered rule in editor. | Not possible as keyword. | Fails | APP:122 `updateRule({trigger})` on any type | Type-aware form. |
| TC-0855 | Add a second "new chat" trigger when another rule has it. | 409 shown inline under the trigger. | Not built | AR:76-80 409 exists; APP:126 shows top toast | Inline error in card. |
| TC-0856 | Two simultaneous saves of same QR trigger. | One 409, no duplicate. | Survives | AR:85-89 unique index fallback | - |
| TC-0857 | Add an "ad 123" trigger when another rule starts on "Any ad". | Saved, with advice on which one wins. | Unclear | AR:76-80 clash only on equal ad_id, so both save | Clash advice for specific vs any ad. |
| TC-0858 | Change a trigger from keyword "price" to New chat. | Keyword text cleared, label "New chat". | Survives | AR:18-32, 145 | - |
| TC-0859 | Save a rule with both a reply text and a flow. | 400 "exactly one of". | Survives | VAL:357-360 | - |
| TC-0860 | QR code deleted after trigger set. | Trigger card shows "QR code deleted". | Survives (list) | CRM:4605-4608 | Same badge in builder card. |
| TC-0861 | QR id of another client posted. | 400 "QR code not found". | Survives | AR:72-75 | - |
| TC-0862 | Keyword `*` (anything else) set from builder. | Shown as "Any message". | Not built | CRM:4609 list only | Card copy. |
| TC-0863 | Same keyword on two flows. | Advice: which wins. | Not built | AR allows duplicates (no check) | flowChecks clash advice. |
| TC-0864 | Instagram rule linked to an IG flow. | Read-only with link (Q5). | Not built | plan | Read-only card. |
| TC-0865 | Point WhatsApp trigger at an Instagram flow. | Refused. | Survives | AR:58 | - |
| TC-0866 | Trigger keyword with leading/trailing spaces. | Trimmed. | Survives | APP:118 trims | - |
| TC-0867 | Keyword of 500 characters. | Length limit. | Unclear | `ruleTriggerSchema` in VAL | Check max; add if absent. |
| TC-0868 | Delete the last trigger of a live flow. | Advice "nothing starts this". | Not built | - | flowChecks. |
| TC-0869 | Remove trigger inline. | Rule row deleted, Hub API list updates. | Not built | APP has no delete-trigger | Add, via `DELETE /automation-rules/:id`. |
| TC-0870 | Change match mode (whole word/exact/anywhere). | Saved. | Not built | APP only sends trigger text | Card offers match mode. |
| TC-0871 | Ad trigger picker lists ads seen in chats. | Up to 100 ads. | Survives | AR:97-110 | - |
| TC-0872 | Enabled keyword rule on draft flow and a `*` rule. | Plan says it swallows `*`; builder warns. | Not built | CRM:4618-4620 warning exists in list only | Warn in card. |
| TC-0873 | Trigger saved but flow later archived. | Row shows "does nothing" warning. | Survives | CRM:4618-4621 | - |
| TC-0874 | Trigger save fails with 400 zod details. | Detail list shown. | Fails | APP:126 shows only `err.message` ("Validation failed") | Show `body.details`. |
| TC-0875 | Hub API GET rules lists a trigger made in builder. | Yes, same table. | Survives | V1:71-74 | - |

### D. Checks panel and Go live

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0876 | Go live with a blocking issue. | Refused, list shown. | Survives | AF:188-199 | - |
| TC-0877 | Go live disabled while issues exist. | Disabled + reason. | Survives | APP:295,302 | - |
| TC-0878 | Issues fixed in another tab; this tab still disables button. | Stale state refreshed. | Fails | APP:295 uses loaded graph; no refetch on focus | Refetch checks on focus / before click. |
| TC-0879 | "Show step" on an issue focuses the node. | Canvas pans to node. | Not built | APP:25-33 banner has no links | ChecksPanel with focus. |
| TC-0880 | Issue not tied to a node (no entry). | Shown at top. | Survives | APP:29 count; CRM:5040-5046 lists | Builder lists text too. |
| TC-0881 | Go live is one transaction (validate, activate, enable triggers). | All or nothing. | Not built | AF:178-205 activates only; triggers separate | `POST /:id/go-live` in one tx. |
| TC-0882 | Go live where one trigger clashes. | Flow live, clashing trigger skipped and said. | Not built | - | Report skipped. |
| TC-0883 | Go live while a "Go to another flow" step points at a draft flow. | Advice: target is not live. | Not built | - | flowChecks advice. |
| TC-0884 | Activate race: node deleted between validate and update. | Validation inside same tx. | Survives | req.db one tx (tenantContext) | - |
| TC-0885 | Advice: template with unmapped `{{var}}`. | Shown as advice. | Not built | plan bug 2 | flowChecks. |
| TC-0886 | Advice: path that waits >24h then sends text. | Warned. | Not built | - | flowChecks 24h. |
| TC-0887 | Advice: loop in graph for 24h check. | Terminates. | Not built | plan "visit once per minute value" | Unit test loops. |
| TC-0888 | Advice: unreachable step. | Warned. | Not built | - | flowChecks. |
| TC-0889 | Advice: template paused/rejected by Meta. | Warned. | Not built | CARD:323 just hides non-approved | flowChecks + bubble note. |
| TC-0890 | Advice never blocks Go live. | Can still go live. | Not built | - | Keep validateFlow as only blocker. |
| TC-0891 | Hub API activation uses same blocking set. | Same result as builder. | Survives | V1:100-110 | Keep validateFlow unchanged. |
| TC-0892 | Pause a live flow. | No new starts, people inside finish. | Survives (archived) | plan; engine starts active only | Label "Paused". |
| TC-0893 | Pause leaves triggers' own status (Q2). | Rule status unchanged. | Survives | AF:202 updates flow only | - |
| TC-0894 | Resume a paused flow with new issues. | Refused like Go live. | Survives | AF:188 | - |
| TC-0895 | Status names Draft/Live/Paused everywhere. | Consistent. | Not built | APP:301 raw `draft/active/archived` | Map labels. |
| TC-0896 | Checks endpoint for 200-node flow. | < 1 s. | Not built | - | Measure. |
| TC-0897 | Checks for Instagram flow skip WhatsApp-only advice. | Yes. | Not built | - | Channel-aware. |
| TC-0898 | Check text is plain words, no internal names. | Yes. | Unclear | flowValidation messages | Review copy. |
| TC-0899 | Go live audit log row. | Written like Hub API switch. | Fails | AF:178-205 no audit; V1:68 audits | Audit CRM activation too. |
| TC-0900 | Go live button double click. | One request. | Not built | APP:302 not disabled while pending | Disable while in flight. |

### E. Message preview

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0901 | Send text step shows a WhatsApp bubble. | Bubble with sample values. | Not built | CARD shows a textarea only | MessagePreview. |
| TC-0902 | `*bold*`, `_italic_`, `~strike~`, ``` ```mono``` ``` render as WhatsApp does. | Formatted. | Fails | CRM:2876 bubble prints raw text | waPreview formatting (escape first). |
| TC-0903 | `{{customer_name}}` shown as "Priya". | Sample value. | Not built | - | Sample values. |
| TC-0904 | Unknown `{{city}}` in text step. | Warned on bubble (bug 3). | Not built | plan bug 3 | Warn + engine fix. |
| TC-0905 | Template step preview uses the real template. | Header/body/footer/buttons. | Not built (flow) / Survives (Templates page) | CRM:2857-2890 | Reuse via waPreview. |
| TC-0906 | Template deleted after step built. | "Template missing" bubble. | Fails | CARD:320-325 select falls back to "Choose a template..." silently | Missing state. |
| TC-0907 | Same template name in two languages. | Language shown/chosen. | Fails | CARD:324 `value={t.name}`, duplicate names ambiguous | Store id+language. |
| TC-0908 | Template with `{{1}}`-style or named vars mapped in panel. | Mapping UI. | Not built | plan bug 2 | TemplateParamsField. |
| TC-0909 | Template media header in preview. | Placeholder image. | Not built | CRM:2873-2875 text label only | Image placeholder. |
| TC-0910 | Buttons step: 3 buttons rendered under bubble. | Yes. | Not built | - | - |
| TC-0911 | 4th button attempt. | Blocked (Meta max 3). | Unclear | CARD ButtonsField | Confirm cap. |
| TC-0912 | Button title 21 chars. | Blocked at 20. | Survives | CARD:567 `maxLength={titleMax}` | - |
| TC-0913 | Interactive body >1024 chars. | Blocked/warned. | Fails | CARD:217-219 counter only, no maxLength | maxLength + red counter. |
| TC-0914 | Plain text body >4096 chars. | Warned. | Fails | CARD:218 shows "/1024" for send_text too (wrong limit) | Per-type limits. |
| TC-0915 | List: 11 rows. | Blocked at 10. | Unclear | CARD:254 rows field | Confirm cap. |
| TC-0916 | List button text 21 chars. | Blocked at 20. | Survives | CARD:246 | - |
| TC-0917 | Media caption 1025 chars. | Blocked at 1024. | Survives | CARD:416 | - |
| TC-0918 | Media URL not https. | Warned. | Unclear | CARD:414 `type="url"` only | Require https. |
| TC-0919 | Form step preview with CTA. | Bubble + CTA button. | Not built | - | - |
| TC-0920 | Product message preview. | Product card. | Not built | - | - |
| TC-0921 | Tamil text "வணக்கம் {{customer_name}}" in bubble. | Renders, counts characters not bytes. | Unclear | JS `.length` counts UTF-16 units | Test Tamil counts vs Meta. |
| TC-0922 | Emoji "🙏🏽" counts. | Counted as Meta counts. | Unclear | `.length` = 4 for this emoji | Use same counting as server. |
| TC-0923 | Arabic/Urdu RTL text. | `dir="auto"` bubble. | Not built | - | Set `dir="auto"`. |
| TC-0924 | Customer reply shown as grey bubble. | Yes. | Not built | plan | - |
| TC-0925 | Instagram flow bubble style. | Instagram limits (1000 bytes). | Not built | - | Channel-aware preview. |
| TC-0926 | Dark mode bubble contrast. | 4.5:1. | Not built | - | axe both modes. |
| TC-0927 | waPreview golden test vs current Templates bubble. | Identical HTML. | Not built | plan | Golden test first. |
| TC-0928 | Campaign review preview unchanged after move. | Same output. | Not built | CRM campaignExampleMessage | Golden test. |
| TC-0929 | Long URL in body wraps. | No overflow. | Not built | - | `overflow-wrap:anywhere`. |
| TC-0930 | Newlines in body shown. | Line breaks. | Survives (Templates) | CRM bubble CSS | Keep `white-space:pre-wrap`. |
| TC-0931 | Empty body bubble. | "Write a message" placeholder, not blank. | Not built | - | - |
| TC-0932 | Auth template preview. | Code + expiry text. | Survives | CRM:2866 | - |
| TC-0933 | Carousel template preview. | Cards. | Survives | CRM:2887-2891 | - |
| TC-0934 | Notify team message preview (internal). | Not shown as customer bubble. | Not built | - | Distinct style. |
| TC-0935 | Preview sample value from real contact field. | Uses field name, never real customer data. | Not built | - | Use fixed samples. |

### F. Escaping and XSS

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0936 | Flow name `<img src=x onerror=alert(1)>` in flow list. | Text. | Survives | CRM:4847 `esc(f.name)` | - |
| TC-0937 | Same flow name in iframe topbar. | Text. | Survives | APP:300 JSX | - |
| TC-0938 | Same name in delete confirm. | Text. | Survives | APP:151 `window.confirm` (text) | - |
| TC-0939 | Template body with `<script>`. | Text in bubble. | Survives | CRM:2876 escapeHtml | waPreview must escape before formatting. |
| TC-0940 | Button title with `"><svg onload>`. | Text. | Survives | CRM:4910 escapeHtml | - |
| TC-0941 | Rule trigger with HTML. | Text. | Survives | CRM:4610 esc | - |
| TC-0942 | Delay node `duration_minutes:"<img onerror>"` sent via API (config is any). | Escaped in list summary. | Survives (fixed A5) | CRM:4912 `${c.duration_minutes ?? '?'}` unescaped; VAL:420 config any | escapeHtml; validate number. |
| TC-0943 | Randomizer path weight as HTML string. | Escaped. | Survives (fixed A5) | CRM:4934 `${p.weight}` unescaped | escapeHtml / number check. |
| TC-0944 | Unknown node type label fallback. | Escaped. | Survives | CRM:5084 type from enum VAL:413 | - |
| TC-0945 | Issue message containing node text. | Escaped. | Survives | CRM:5044 escapeHtml | - |
| TC-0946 | Contact field name with HTML in condition summary. | Escaped. | Survives | CRM:4930 escapeHtml(joined) | - |
| TC-0947 | `*<b>x</b>*` in new formatter. | `<b>` shown as text, x bold. | Not built | - | Escape then format. |
| TC-0948 | Error text from server containing HTML in reportError. | Text. | Unclear | CRM reportError dialog | Confirm textContent. |
| TC-0949 | Notify-team text with HTML typed in the builder panel. | Shown as text. | Survives | CARD:452 JSX value | - |
| TC-0950 | Team member name with HTML in notify summary. | Escaped. | Survives | CRM:4944 | - |

### G. Roles, tenant isolation, Hub API, secrets

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0951 | Owner edits flows and rules. | Allowed. | Survives | requireRole.js:10 | - |
| TC-0952 | Admin edits. | Allowed. | Survives | AF:25 | - |
| TC-0953 | Manager edits. | Allowed. | Survives | AF:25 | - |
| TC-0954 | Agent opens Automations read-only (plan). | Sees, cannot change. | Not built | AF:25 blocks all GETs; CRM:791-795 hides nav | Decide; if read-only, GETs for Agent + UI disabled. |
| TC-0955 | Agent calls PATCH flow directly. | 403. | Survives | AF:25 | - |
| TC-0956 | Agent calls POST rule directly. | 403. | Survives | AR:112 | - |
| TC-0957 | GET flow id of another client. | 404. | Survives | AF:170 | - |
| TC-0958 | PATCH node under own flow URL with another flow's node id (same client). | 404 (scoped to flow). | Fails | AF:239-251, FREPO:27-33 filter by client only (bug 4) | Add `flow_id = $3`. |
| TC-0959 | DELETE node via wrong flow URL. | 404. | Fails | AF:254-261, FREPO:37-40 | Scope by flow. |
| TC-0960 | PATCH/DELETE edge via wrong flow URL. | 404. | Fails | AF:313-328, EREPO:51-62 | Scope by flow. |
| TC-0961 | Node id of another client in URL. | 404. | Survives | FREPO:3 client filter | - |
| TC-0962 | Edge between nodes of two flows. | 400. | Survives | AF:269-276 | - |
| TC-0963 | go_to_flow config pointing at another client's flow id. | Refused. | Unclear | VAL:420 any config; validateFlow at activation | Confirm validateFlow checks client. |
| TC-0964 | Webhook step GET returns header values. | Never; only `saved:true`. | Survives | flowHttp.js:95-99, AF:175 | - |
| TC-0965 | Node PATCH response for webhook step. | Masked. | Survives | AF:251 | - |
| TC-0966 | `GET /automation-rules?flow_id=<other client's flow>`. | Empty list, no leak. | Survives | AR:91-93 client-scoped | - |
| TC-0967 | New `/overview` and `/:id/stats` never return headers. | Masked. | Not built | - | Use maskNode / no config. |
| TC-0968 | Hub API archives a flow while contacts are mid-flow. | New starts stop, contacts finish. | Survives | V1:96-117 status only | - |
| TC-0969 | Hub API account not on allowlist. | 403 feature_not_enabled. | Survives | V1:28-31 | - |
| TC-0970 | Flow deleted in UI; Hub API rule ids vanish. | Documented; rules deleted with flow. | Survives | automationFlowsRepo.js:42-49 | Warn in delete confirm that rules go too. |

### H. Recipes and flow lifecycle

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0971 | Install "price list" recipe. | Draft, triggers off, no send. | Not built | plan | - |
| TC-0972 | Install same recipe twice. | Second named "(2)". | Not built | plan | - |
| TC-0973 | Recipe needs tag that doesn't exist. | Created or left unset with Check. | Not built | - | Decide; never fail mid-install. |
| TC-0974 | Recipe keyword clashes with existing rule. | Trigger saved off with advice. | Not built | - | - |
| TC-0975 | Recipe install fails half-way. | Nothing saved (tx). | Not built | - | One transaction. |
| TC-0976 | Recipe for Instagram account. | Only WhatsApp recipes or IG-safe. | Not built | - | Channel filter. |
| TC-0977 | Rename a flow whose trigger was set from the editor. | Rule title follows, or triggers shown without a stale title. | Fails | APP:123 title = flow name at creation; AF:178-205 rename never touches rules | Derive title from flow, or update rules on rename. |
| TC-0978 | Delete a flow that has triggers. | Confirm says its triggers are deleted too. | Fails | APP:151 text omits rules; automationFlowsRepo.js:42-49 deletes them | Name the triggers in the confirm. |
| TC-0979 | Rule on/off switch fails (network). | Switch reverts, error shown. | Survives | CRM:4624-4635 | Same in sentence rows. |
| TC-0980 | "Start follow-ups" step whose sequence was deleted. | Blocking or advice in Checks. | Unclear | CRM:4923 shows "a sequence"; flowValidation not confirmed | Check validateFlow; add advice. |

### I. Scale, mobile, accessibility

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0981 | Flow with 200 nodes: one edit. | < 1 s, no full remount. | Fails | APP:57-61,175-199 full reload and rebuild per edit; `otherNodes` per node = O(n²) | Incremental update; memo. |
| TC-0982 | 200-node flow load. | Usable; minimap ok. | Unclear | APP:345-363 | Measure. |
| TC-0983 | Overview for 500 flows / 2,000 rules. | One query, fast. | Not built | CRM:4842 per-flow filter in browser | `GET /overview` single query. |
| TC-0984 | Flow name 300 chars, no spaces. | Truncated with ellipsis everywhere. | Unclear | CRM list fixed; APP:300 topbar no truncation | CSS ellipsis in topbar. |
| TC-0985 | 375px: side panel as full-screen sheet. | Yes. | Not built | plan | - |
| TC-0986 | Keyboard-only: add a step. | Possible without mouse. | Fails | APP:333-341 palette is draggable divs only | Buttons that add at selection. |
| TC-0987 | Screen reader: node star/trash buttons. | Named. | Fails | CARD:205-206 `title` only, emoji text | `aria-label`. |
| TC-0988 | Flow list rows keyboard-open. | Enter opens. | Survives | CRM:4863-4865 | - |
| TC-0989 | axe on new builder, light and dark. | Zero A/AA. | Not built | plan AC7 | Add to accessibility.test.js. |
| TC-0990 | Delete-flow confirm accessible, themed. | App confirm dialog. | Fails | APP:151 `window.confirm` (blocks page, unstyled) | Use in-app dialog. |

### J. Existing data, cut-over, errors

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0991 | Text-only rule (no flow) on day one. | One-step row "quick reply". | Not built | Q1 | Keep `reply_text` for Hub API. |
| TC-0992 | Flow with no rule. | Row "No trigger" + advice. | Survives (list) | CRM:4843-4844 | Sentence row. |
| TC-0993 | Rule pointing at missing flow. | Warning row. | Survives | CRM:4618 | - |
| TC-0994 | Archived flows appear as Paused. | Yes, no data rewrite. | Not built | - | Label map only. |
| TC-0995 | Sequences shown in Follow-ups tab. | Same data. | Not built | - | - |
| TC-0996 | Instagram rules shown. | Read-only with link. | Not built | Q5 | - |
| TC-0997 | List view removed: grep clean of its ids. | No `bot-flow-editor-nodes`, `.flow-view-btn`, `add-flow-edge-btn`. | Not built | 9 test files reference them | Migrate the 9 tests in the same commit. |
| TC-0998 | After cut-over, "Create flow" opens the builder canvas directly. | Canvas, no List tab. | Not built | CRM:4979 always starts on List | Open canvas; remove view toggle. |
| TC-0999 | Editor errors with `details` array. | reportError dialog list. | Fails | APP:87 etc. inline toast with `err.message` only | Post to parent `reportError` or show details. |
| TC-1000 | Error toast in iframe is announced. | `role="alert"`. | Fails | APP:308 plain span | Add role/aria-live. |

## Summary

Counts (200): **Survives 66 · Fails 49 · Unclear 19 · Not built 66.** Automation only: 13 AI cases (0845, 0857-0859, 0883, 0949, 0966, 0968, 0977-0980, 0998) were replaced 2026-12-23 with new automation cases. (TC-0905 is counted as Not built; "Survives (list/API)" rows are counted as Survives.)

Top 10 Fails, ranked by harm:
1. TC-0817 - Backspace on a selected node deletes its branches on the server but leaves the node: wire `onNodesDelete` or disable the delete key.
2. TC-0852 - Setting a keyword on a draft flow creates an **Enabled** rule (can swallow `*`): send `Disabled`, enable on Go live.
3. TC-0821/0822 - Editing or deleting steps of a live flow is unchecked, so a live flow can be broken silently: warn and run Checks on live edits; block deleting the entry.
4. TC-0958-0960 - Node/edge PATCH/DELETE not scoped to the flow in the URL: add `flow_id` to the repo filters.
5. TC-0805/0806 - Two tabs overwrite each other (whole-config writes, no version): add an `updated_at` precondition (409 on stale).
6. TC-0802/0804/0981 - Every edit unmounts the canvas and fires 9 GETs: data gets lost and 200-node flows are slow. Refetch only the graph and keep the editor mounted.
7. TC-0810/0811 - An expired session inside the iframe shows a raw "Request failed (401)": tell the parent to show the login screen.
8. TC-0823 - `entry_node_id` can point at another flow's node: check that the node belongs to this flow.
9. TC-0942/0943 - Unescaped `duration_minutes`/`weight` in the List summary (stored XSS via the API): escape them and validate as numbers.
10. TC-0816 - One click on the trash icon deletes a node and its branches with no confirm: add a confirm or an undo.
