# Hub API: edit and delete templates

## Purpose
Zeedra tenants manage templates from Zeedra only (owner, 2026-12-21, option 1).
The Hub API could create and list templates but not edit or delete them; the
API-only partner plan blocks Wasi's own Templates page. Adds
`PUT /api/v1/templates/{id}` and `DELETE /api/v1/templates/{id}`.

## Architecture
- Same rules and Meta calls as the CRM routes (`routes/templates.js` PUT/DELETE):
  `metaClient.updateMessageTemplate` / `deleteMessageTemplate`,
  `messageTemplatesRepo.updateContent` / `remove`. `validateStandardTemplateFields`
  is exported from `routes/templates.js` and reused, not copied.
- Hub API shape: `pool` scoped by `req.clientId`, `sendApiError` codes.
- Edit body = `messageTemplateUpdateSchema` (body, bodyParamExamples, header,
  footer, buttons; Authentication: codeExpirationMinutes, addSecurityDisclaimer).
  Name, category, language cannot change. Media header: file or
  `headerMediaUrl` again on every edit (Meta needs a fresh upload handle).
- No migration.

## Impact map
- `routes/apiV1Templates.js` (new routes), `routes/templates.js` (one export).
- Public docs `marketing/developers.html` and `crm-integration-guide.md`
  (drift test `publicApiDocs.test.js` fails on an undocumented endpoint/code).
- MCP server / Zapier / n8n: unchanged (no new tool in this step).
- Edit puts the template back to `pending` (Meta behaviour); sends keep the
  old approved content meanwhile (`approved_at`, migration 110).

## Edge cases
- Template of another client: 404 (scoped query).
- Orphaned (Meta lost it): edit 409 `template_not_on_meta`; delete removes the local row only.
- WhatsApp disconnected: 409 `whatsapp_not_connected`, nothing changed.
- Meta refuses: 502 `meta_template_rejected` / `meta_template_delete_failed`, local row unchanged.
- Meta says already deleted: local row deleted, 204.
- Authentication template with body/header/footer/buttons: 400.

## Acceptance criteria
1. PUT changes body/footer on Meta and locally, status becomes `pending`.
2. PUT with invalid body (variable at the end, missing sample) is 400 before any Meta call.
3. PUT on a media header without a file is 400 `header_media_required`.
4. PUT/DELETE on another client's template is 404.
5. DELETE calls Meta with name + hsm_id, then the row is gone (204).
6. DELETE when Meta refuses keeps the row (502); when Meta says it is gone, deletes (204).
7. Both endpoints documented; `publicApiDocs.test.js` passes.
