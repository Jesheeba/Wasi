# MC-3 More flow steps: media, list, randomizer, go to flow, notify team, webhook

## Purpose
Close the rest of ManyChat's step palette so a client can build a full journey without
leaving the flow.

## Architecture
| Node | Config | Engine |
|---|---|---|
| `send_media` | type image/video/document, asset (upload once via `mediaHeaderService.uploadOnce`), caption, filename | `sendChatMessage` media path (Hub API already uses it) |
| `send_list` | body, button label, sections/rows (Meta limits: 10 rows, 24-char titles) | waits like buttons; edges on `list_row_id` (new condition type) |
| `randomizer` | `[{label, weight}]` 2-5 paths, weights sum to 100 | picks with `crypto.randomInt`, stores pick on the flow event |
| `go_to_flow` | target flow id | ends current run, `startFlow(target)`; target must be active |
| `notify_team` | message, who (all Owner/Admin, or one team member) | in-app notification + existing alert channel; no customer send |
| `http_request` | method GET/POST, https URL, headers, JSON body with `{{vars}}`, response map `{json_path -> attribute_id}` | `utils/publicUrl.js` SSRF guard, 10s timeout, 64 KB cap, success/failure edges |
- `human_handoff` stops being a no-op: sets the chat's needs-a-person state (same flag
  the AI handover uses, `ai_handover_reason`) so it shows in the inbox.

## Impact map
- Migration: widen node type, condition_type (`list_row_id`, `success`, `failure`,
  `path`), event types. Media asset table reuse or a small `flow_media` table (decide at
  build after reading `mediaHeaderService`).
- `flowEngine.js`, `flowValidation.js`, `messagingService` (media path), both editors,
  `aiFlowBuilder.js` legality, inbox (handoff flag), `metaWebhook.js` (list reply id
  must reach flow evaluate - already parsed as `listReply`).
- Notifications: need a store if none exists (check `alertNotifier` / support panel).

## Edge cases
- Media outside 24h window: refused by sendChatMessage -> stall with reason.
- go_to_flow cycles (A->B->A): limit hops per inbound event (e.g. 5), then stall.
- go_to_flow target archived/draft: validation blocks; at runtime stall.
- http_request: private IP, redirect to private IP, non-JSON, timeout, 5xx -> failure
  edge with reason; secrets in headers stored encrypted (`encryption.js`), never
  returned to the browser in full; never logs bodies.
- Randomizer weights not summing to 100 -> validation error.
- notify_team when no team members -> notifies owner.

## Acceptance criteria
1. Each node runs end to end against stubbed Meta / a local HTTP target.
2. SSRF test: localhost, 169.254.x, private ranges and redirects are refused.
3. Randomizer distribution within tolerance over 1,000 runs (seeded test).
4. A go_to_flow loop stops and logs, never spins.
5. Handoff shows "needs a person" in the inbox and clears on human reply.
6. Both editors support all six nodes.
