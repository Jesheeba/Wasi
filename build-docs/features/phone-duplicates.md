# One contact per WhatsApp number

## Purpose
- A number typed without the country code (`9876543210`, CSV or Add Contact) and the same
  number arriving from WhatsApp (`919876543210`) became two contacts. Production 2026-12-14:
  14 pairs in 6 clients, 11 with a chat on both. Owner approved the fix 2026-12-14.
- Sends to the 10-digit copies were delivered (Meta adds the code), so this is about split
  contacts and chats, not failed sends.

## Facts that shaped it (production, read-only, 2026-12-14)
- 22 ten-digit contacts are real Singapore numbers (`65` + 8 digits, with inbound
  messages); 11-digit ones are real Oman/Qatar/US/Kuwait numbers. So "10 digits = Indian
  number missing 91" is wrong for existing data. Existing lone numbers are never rewritten.

## Architecture
1. **Typed numbers** (`csvContacts.withIndiaCode`): `9876543210` or `09876543210` -> `919876543210`.
   Anything typed with `+` or `00` keeps its own code. Anything else is unchanged.
   Used by the contacts CSV import, the contact-list CSV import, Add Contact and Edit contact.
   The import reports how many numbers had 91 added. Hub API (`to`, `phone`) is unchanged:
   that is an external contract and callers send full numbers.
2. **Adopt** (`contactsRepo.upsertByPhone`, every caller: WhatsApp, Lead Ads, WooCommerce,
   Hub API): a full `91XXXXXXXXXX` with no exact contact reuses a contact **typed** as
   `XXXXXXXXXX` (`wa_id` null) and corrects its phone (and its chats' phone). A contact that
   came from WhatsApp (`wa_id` set), like +65 9123 0000 saved as `6591230000`, is a different
   person and is never adopted. Production: all 14 short copies typed, all 22 `65...` from WhatsApp.
3. **Merge existing pairs** (`services/contactMerge.js`, script
   `server/scripts/merge-phone-duplicates.js`, dry run by default, `--apply` to write). Only
   typed short copies (`wa_id` null). Per
   pair, in one transaction, the `91` contact is kept:
   - name: the saved name from the short copy, unless it is only digits;
   - primary tag: kept, else the short copy's;
   - tags, list memberships, field values: copied, the kept contact's own values win;
   - consent: events moved; status opted_out > opted_in > unknown;
   - campaign recipients, form responses, calls, lead ads: re-pointed;
   - chats: the short chat's messages, notes and other rows move into the kept contact's chat
     (or the short chat is re-pointed if the kept contact has none); the empty chat is deleted;
   - the short contact is deleted. Running flows / sequences on it stop (cascade).

## Impact map
| Area | Change | Could break |
|---|---|---|
| CSV import (contacts, lists), Add/Edit contact | numbers normalised; Add/Edit refuses a number with no digits (length is still not checked there, as before: many tests create 16-19 digit numbers; tightening to 10-15 is a follow-up) | a deliberate 10-digit foreign number typed without `+` gets 91 (reported) |
| Inbound webhook, Lead Ads, WooCommerce, Hub API (all via upsertByPhone) | adopt a typed short twin | a typed foreign number without + (e.g. typed 6591230000) is taken as Indian |
| chats/messages/notes/AI tables | merge re-points rows | unique-constraint conflict -> that pair rolls back, reported |
| consent | events moved before delete | none (opt-out always wins) |

## Edge cases
- Both copies opted out / one opted out: kept contact is opted out.
- Pair where the short copy has no chat: only contact data moves.
- Concurrent inbound during adopt: unique violation -> falls back to normal lookup.
- `+65...` typed: unchanged. `0` + 10 digits not starting 6-9: unchanged, validated as is.
- Script re-run: finds no pairs, does nothing.

## Acceptance criteria
- AC1: CSV rows `9876543210`, `09876543210`, `+6591234567` import as `919876543210` (one row, duplicate in file), `6591234567`; report counts numbers that had 91 added (rows kept after dedupe).
- AC2: Add Contact `98765 43210` saves `919876543210`; `abc` is 400.
- AC3: `919876543210` from any caller with a contact typed as `9876543210` reuses it (phone fixed, no second contact); a WhatsApp-created contact `6591234567` is never touched by `91...`.
- AC4: Merge moves tags, fields, lists, consent, messages and notes into the 91 contact, keeps the saved name, deletes the short copy and its empty chat; opt-out wins.
- AC5: Dry run writes nothing; re-run after apply finds nothing.

## Follow-up fixes (2026-12-14, found on Fortune Innovatives' real import)
- CSV rows with a quoted multi-line cell (a message pasted into Excel) were split into one
  "row" per line: a 4-person file reported "44 rejected" (each extra line = "Missing phone").
  `splitCsvRecords` now splits on line breaks outside quotes only; error row numbers count a
  multi-line cell as one row, like a spreadsheet.
- Contacts search now also matches a phone typed with spaces, dashes, brackets or `+`
  ("73054 26819" finds 917305426819).
- Import messages showed only the first 3 notes, cut off on one line. Both imports (Contacts,
  Campaign list) now show the summary plus "See N notes", which opens the full list.
- Owner feedback (same day): "2 rejected" with the reasons behind a small link was still not
  enough. Every rejected row is now listed right under the summary (row, name, phone,
  reason; first 20, "See all N" opens the rest), skipped columns on one line. Reasons name
  the person: `Missing phone number (Priya).`, `"12" (Priya) is not a valid phone number`,
  `Duplicate: "98..." (Priya) is already on an earlier row of this file`.
- Owner asked for a popup: after an import with rejected rows, a popup opens by itself
  ("N rows were not imported", one line per row with the reason); the page keeps the skipped
  columns and a "See why N rows were not imported" link that reopens it. No popup when
  nothing was rejected (skipped columns alone are not a rejection).

## Names from the import file (2026-12-14)
- Found on Fortune Innovatives: 1,381 contacts named only by their number (1,157 first created
  by their CRM's API template sends, which carry no name; 88 by WhatsApp messages with no
  profile name). Import never changed an existing name, so the file's names were ignored.
- Now: a contact whose name is only its number (or blank) takes the file's name on Contacts
  import and on Campaign list import. New checkbox "Replace existing names with the names in
  this file" (off by default, Contacts import only) replaces any existing name, including
  WhatsApp names. A row with no name never changes a name. Summary: "N names updated".
- Not changed: an incoming WhatsApp message still does not rename a number-only contact
  (offered to the owner as a follow-up); Hub API sends still carry no name.
