# Hub API: list and switch automation rules and flows

Status: approved and built (2026-11-30); Sirah Digital only

## Purpose
Sirah Digital wants its own CRM ("Riyazlivechat") to see the NUSI rules and
flows, existing and future ones, and turn them on and off from outside Wasi.
Today the on/off switch only exists behind a logged-in CRM session
(`/api/automation-rules`, `/api/automation-flows`). The Hub API has no
automation endpoints.

## Findings (read-only, 2026-11-30)
- No API key named "Riyazlivechat". Sirah Digital (client
  `6ce697ed-...0593`) has active keys: CRM Integration, Selling_Agent_007,
  LEX_DRAFT, NUSI, testing-n8n, Auratel.
- Rules: "NUSI - Ad enquiry" (Disabled, starts flow "NUSI ad reply", which is
  **archived**) and "NUSI - New contact auto-reply" (Disabled, text reply,
  trigger `*`).
- An enabled rule whose flow is not `active` does nothing.

## Architecture
New router `server/src/routes/apiV1Automation.js`, mounted at
`/api/v1/automation` with `apiLimiter`, before the v1 404/error handlers.
Same shape as the other v1 routers: `requireApiKey` (sets `req.clientId`),
privileged `pool`, every query scoped by `client_id`, errors via
`sendApiError` / `apiV1ErrorHandler`.

| Method | Path | Body | Does |
|---|---|---|---|
| GET | `/rules` | - | All rules, newest first. New rules appear automatically |
| PATCH | `/rules/:id` | `{ "status": "Enabled" \| "Disabled" }` | Switch one rule |
| GET | `/flows` | - | All flows (id, name, status) |
| PATCH | `/flows/:id` | `{ "status": "active" \| "draft" \| "archived" }` | Switch one flow; `active` runs the same `validateFlow` check as the CRM |

Rule response: `id, title, trigger, responds_with ('flow'|'text'), status,
flow {id,name,status}|null, will_run, created_at, updated_at`.
`will_run` = Enabled and (text reply, or its flow is active).
Enabling a rule whose flow is not active succeeds but returns a `warning`.

Reuses: `automationRulesRepo.list/update`, `automationFlowsRepo.list/findById/update`,
`validateFlow`, `flowNodesRepo`/`flowEdgesRepo`, existing Zod enums.
Every switch writes an `audit_log` row naming the API key's app.

## Impact map
- `server/src/app.js`: one mount line. Risk: mounted after the 404 handler = dead route.
- `automationEngine` / `flowEngine`: read `status` only; no change. Turning a
  rule off stops new matches; flows already running for a chat continue.
- CRM Automation page: reads the same rows, shows the change on next load.
- `api_rejections` log: refusals on these routes are logged like other v1 routes.
- Docs: `crm-integration-guide.md`, admin API Guide view, `CLAUDE.md` inventory.
- No migration, no DB change.

## Edge cases
- Account not in env `AUTOMATION_API_CLIENT_IDS` (comma-separated client
  ids, unset = nobody) -> 403 `feature_not_enabled` on every route. Owner
  decision 2026-11-30: Sirah Digital only.
- Rule/flow id of another client -> 404 (`not_found`), never revealed.
- Bad uuid / bad status -> 400 `validation_failed`.
- Activating an invalid flow -> 400 `flow_invalid` with `issues`.
- Revoked/deleted key -> 401 (existing `requireApiKey`).
- Any active key of the client can switch automation (no per-key scopes exist
  in Wasi). Owner should know this before approving.

## Deliberately not built
- A plain clickable GET link that toggles. The API key would sit in the URL
  (server logs, browser history), and WhatsApp/Slack/email link previewers
  fetch GET links on their own, which would flip the switch without anyone
  clicking.
- Creating/editing rules or flows via API. Push notification to the CRM when a
  rule is created (the CRM polls `GET /rules`).

## Acceptance criteria
1. `GET /rules` with a Sirah Digital key returns both NUSI rules with
   status, flow and `will_run`.
2. `PATCH /rules/:id` Enabled/Disabled changes the row; the CRM page shows it.
3. Enabling a rule with an archived flow returns `warning`, `will_run: false`.
4. `PATCH /flows/:id {"status":"active"}` on an invalid flow returns 400 with issues.
5. Another client's rule id returns 404; no key returns 401.
6. Each switch leaves an `audit_log` row.
7. An account not in `AUTOMATION_API_CLIENT_IDS` gets 403 on all four routes;
   unset means no account can use it.
