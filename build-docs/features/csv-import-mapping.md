# CSV import window (choose what each column is)

Built 2026-12-14. Replaces a 6-step proposal the owner found too complicated; this is the
one-window version, modelled on AiSensy, Wati and Interakt (map columns at import, existing
contacts take the file's values, a tag for the whole upload).

## Purpose
Import read only columns named exactly `name`, `phone`, `tags`, `opt_in` and kept existing
names unless a hidden option was ticked. Owner (Fortune Innovatives lead files, 16 columns):
the import must ask which column is the name, the phone and the tags, and what to keep.

## Flow (Contacts > Import CSV)
1. Pick a file. `POST /api/contacts/import/preview` (nothing saved) returns the row count
   and each column with up to 3 examples and a guess.
2. One window: a row per column, "Use as": Don't import / Name / Phone number / Tags /
   Opt-in / an existing contact field / New contact field (name editable, default from the
   header). Below: "Add a tag to everyone in this file" (pick or type), "Update contacts
   already in Wasi with this file's names and field values" (ticked; empty cells never
   erase), the opt-in section unchanged.
3. Import. Result: "Imported N contacts (X new, Y already in Wasi), Z rejected", names
   updated, tag, new fields, field values saved; the popup lists rejected rows and values
   that did not fit their field.
4. Choices are remembered in the browser per set of headers (localStorage
   `wasi-import-map:<headers>`).

## Guesses (`csvContacts.previewCsv`)
- Phone: phone / mobile / number / "mobile number" / "whatsapp no"...; else the first column
  whose examples are all valid numbers.
- Name: any "... name" except company, course, father, last, user... names.
- Tags: tags. Opt-in: opt in. Each of these is used once (first match).
- New field: email, city, course, company, address, qualification... (named after the
  header, parentheses dropped, e.g. "Course (as entered)" -> `course`).
- An existing field with the same name -> that field. Links, values over 60 characters and
  serial numbers -> Don't import. Anything else -> Don't import.

## Server (`POST /api/contacts/import`)
- `mapping` (JSON, `contactImportMappingSchema`): `{ phone, name?, tags?, optIn?, fields:
  [{col, attributeId} | {col, newName}] }`. Without it the old fixed column names still
  work (API callers, scripts).
- Checked before any write (the tenant transaction commits even on a 4xx): a missing field
  -> 400; a new field from an Agent -> 403 (a "new" name matching an existing field uses
  it). New fields are created as Text.
- `tagAll`: found or created, added to every imported contact.
- `updateExisting` (also accepted as the old `replaceNames`): names and field values replace
  existing ones; off keeps existing values and only fills empty ones. Empty cells never
  erase.
- A value that does not fit its field type (e.g. "five thousand" for a Number) is skipped
  and listed (`type: 'field_value'`), the contact still imports.
- Response adds `added`, `updated`, `fieldsCreated`, `fieldValuesSet`.

## Impact map
- `server/src/utils/csvContacts.js` (`previewCsv`, `parseContactsCsv` mapping),
  `utils/validate.js`, `routes/contacts.js`, `contactAttributeValuesRepo.upsert`
  (`keepExisting`), `contactsRepo.importFromRows` (`added` per contact).
- `index.html` `#modal-import-contacts-csv`, `app.js` import block + `appendImportNotes`,
  `index.css` `.import-map-*`.
- Campaign list import (`routes/contactLists.js`) unchanged.

## Edge cases
- No phone column chosen, two Phone/Name/Tags/Opt-in columns, two columns on one field,
  a blank new-field name: refused in the window, nothing sent.
- Opt-in column chosen but opt-in not confirmed: ignored (same as before).
- Preview fails (empty file, network): error dialog, window not opened.
- Headers and examples come from the file: rendered as text (DOM nodes), never HTML.

## Unreadable names (follow-up, 2026-12-14)
- Fortune's lead files were saved without UTF-8, so 15 Tamil names arrived as "???? ?????"
  (9 imported from the Video file). The file itself holds the "?"; nothing can recover them.
- `csvContacts.readableName`: runs of 2+ "?" are dropped; no letter left -> the name is not
  used (existing contact keeps its name, a new one gets its number); letters left
  ("Ravi ????") -> "Ravi". A lone "?" ("What?") is kept. Each case is listed in the popup
  (`type: 'unreadable_name'`, "N names could not be read", tells them to save as UTF-8);
  not a rejected row. Campaign list import counts it the same way.
- The 9 production contacts were reset to their phone numbers (audit
  `contacts_names_reset`).

## Acceptance criteria (tests: `server/test/csvImportMapping.test.js`)
1. Guesses as above (unit).
2. Preview points a column at an existing field.
3. Renamed columns, new field created, values saved, empty cell not saved, tag for everyone.
4. Update existing off keeps name and value; on replaces; empty cell never erases.
5. A value that does not fit is reported, the contact imports.
6. Missing field / no phone / bad JSON: 400, nothing written.
7. Agent: new field 403 and nothing written; existing field works.
8. UI: guesses shown, two phones refused, import with new fields and a tag, choices
   remembered.
9. An unreadable "????" name keeps the existing name, is listed, is not a rejected row.
10. UI: the popup lists unreadable names.
