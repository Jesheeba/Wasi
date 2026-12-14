# MC-1 Flow actions: tags and fields

Status: built 2026-12-14 (tests in TESTING.md).

## Purpose
Flows can't keep contact data tidy. "Assign tag" overwrites the contact's primary tag
(`contactsRepo.update({tag_id})`) and never writes `contact_tags`, so a flow-tagged
contact is invisible to segments/bulk tags that read `contact_tags`, and loses its old
primary tag. There is no way to remove a tag or set a field except Capture Reply.

## Architecture
- `flowEngine.executeAction` gains kinds: `add_tag` (contactTagsRepo.add, sets primary
  only if none), `remove_tag` (contactTagsRepo.remove; clears primary if it was that tag,
  same as bulk-tags remove), `set_field` (value from config, `{{customer_name}}`
  rendered, type-checked with Capture Reply's existing check), `clear_field`.
- Existing `assign_tag` kept as an alias of `add_tag` (stored flows keep working).
- Config: `{kind, tag_id}` / `{kind, attribute_id, value}`.
- Validation: tag/attribute must exist and belong to the client.
- UI: action-kind select in both editors.
- Migration: none (`flow_nodes.config` is free jsonb, verified).

## Impact map
- `flowEngine.js` executeAction; `contactTagsRepo`, `contactAttributeValuesRepo`.
- `flowValidation.js`; `app.js` Add Node modal; `flow-editor/src/FlowNodeCard.jsx`,
  `AddNodeMenu.jsx`, `constants.js`.
- Segments/broadcast audiences now see flow tags (intended change in behaviour).
- AI flow builder (`aiFlowBuilder.js`) node legality list - add the new kinds or it will
  reject drafts using them.

## Edge cases
- Tag or attribute deleted after the flow was activated -> action fails, flow stalls
  with the reason (existing generic catch), never silently skipped.
- Adding a tag the contact already has: no-op, no error.
- set_field value doesn't fit the type (text into number) -> stall with reason.
- Contact row missing (chat with no contact): action stalls with reason.

## Acceptance criteria
1. add_tag adds a `contact_tags` row and keeps the existing primary tag.
2. remove_tag removes the row and clears the primary tag when it matches.
3. set_field stores a typed value; a mismatch stalls with a readable reason.
4. An old flow with `assign_tag` still runs and now writes `contact_tags`.
5. Both editors create, show and validate all four kinds identically.
