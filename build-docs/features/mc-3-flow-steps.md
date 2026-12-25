# MC-3 More flow steps: media, list, randomizer, go to flow, notify team, webhook

Status: MC-3a built 2026-12-14 (send_media, send_list, randomizer, go_to_flow,
notify_team, human_handoff flag), migration 134 (tests in TESTING.md). MC-3b built
2026-12-14: http_request ("Webhook"), no new migration (its types are in 134). MC-3b
rules: https only, no credentials in the URL, private/loopback/link-local addresses
refused before the call AND during the call's own DNS lookup (blocks DNS rebinding),
redirects never followed, 10 s timeout, 64 KB cap (`server/src/utils/flowHttp.js`, not
`publicUrl.js`, which only checks before the call). Header values are encrypted at rest
and never returned to the browser (`{name, saved}`); a header sent back without a value
keeps its saved secret. A non-2xx, error, timeout, or non-JSON answer when values are
mapped takes the Failed branch; the event log holds method, host, status and saved/
skipped counts, never bodies or secrets. Change with AI refuses flows with it.
Changes from the draft:
- List rows reuse `button_id` branches (a row tap is normalised to a button tap), not a
  new `list_row_id` type; one section per list.
- Media is sent from a public https link through the Hub API media path (fetched once
  per file and number); no new media table, upload added 2026-12-25, see flow-media-upload.md.
- Notify team = an internal chat note (member @mentioned) + an email to that member or
  the owner; there is no in-app notification store. Email failure never stops the flow.
- go_to_flow moves `contact_flow_state.flow_id` in the same row; loops are stopped by
  the 50-step cap (MC-2). Activation refuses a missing, self or archived target, not a
  draft one (two flows going to each other could never be activated); a draft target
  stalls at run time with the reason.
- Randomizer branches are `path` edges, one per path, refused twice by the API.
- "Change with AI" refuses flows containing MC-3 steps (AI builder support later).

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
