# Notes: import-contacts-csv-whatsapp

## (a) Wasi product claims and where they were verified
- Status: CLAUDE.md feature table "CSV import window (choose columns)": complete + verified locally 2026-12-14, live check pending (MANUAL_TESTS #64).
- "Import CSV" button on Contacts: index.html:684. File input accept=".csv" only (no .xlsx): index.html:683.
- 5 MB limit: server/src/routes/contacts.js:39-42 (multer fileSize 5 MB).
- Preview saves nothing: routes/contacts.js:112-125 (/import/preview), build-docs/features/csv-import-mapping.md.
- Window title "Import Contacts", columns "Column in your file" / "Example" / "Use as": index.html:4063-4070. Up to 3 examples: csvContacts.previewCsv (samples slice(0,3)).
- "Use as" options "Don't import", "Name", "Phone number", "Tags", "Opt-in (yes / no)", existing contact fields, "New contact field…": app.js importChoiceOptions (~11529-11550).
- Exactly one phone column; two of the same refused: app.js readImportMapping ("Choose which column has the phone number.", "Only one column can be ...").
- Guesses for the worked example: csvContacts.js GUESSES (S.No -> skip regex; "student name" -> name; "mobile number" -> phone; "course (as entered)" -> new, fieldNameFor -> "course"; "city" -> new; long values >60 chars -> skip); existing field with same name -> that field: routes/contacts.js:118-122.
- "Add a tag to everyone in this file (optional)", "Update contacts already in Wasi with this file's names and field values. Empty cells never erase anything." (ticked by default): index.html:4074-4080, app.js (update-existing checked = true).
- Opt-in: "Mark contacts as opted in from this import", "I confirm the statement above.", methods Website sign-up form / In-store / in-person / Existing customer agreement / Other, "Every row in this file is opted in (otherwise, only rows with an "opt_in" column value of yes/true/1...)": index.html:4081-4101.
- Opt-in truthy values yes/y/true/1: csvContacts.js:130 TRUTHY_OPT_IN_VALUES.
- Agents cannot mark opted in (403) or create new fields (403): routes/contacts.js:138 and :175.
- Tags semicolon-separated: csvContacts.parseTagNames (split(';')).
- Duplicate number in file skipped: csvContacts.parseContactsCsv ("Duplicate: ... already on an earlier row").
- Phone table: csvContacts.withIndiaCode (10-digit starting 6-9 -> 91; 0 + 10 digits -> 91; + / 00 kept; spaces, dashes, brackets, dots, + stripped by normalizePhone) and isValidPhone (10-15 digits). Foreign 10-digit number without + gets 91: build-docs/features/phone-duplicates.md impact map.
- Result summary "Imported N contacts (X new, Y already in Wasi), Z rejected." + "N numbers had 91 added": app.js runContactsImport, codeAddedNote (app.js:569). Popup "N rows were not imported" listing rows with reasons: app.js appendImportNotes (~538-566).
- Choices remembered per set of headers in the browser: app.js importMapKey / localStorage `wasi-import-map:`.
- Unreadable names: "?" from non-UTF-8 files cannot be recovered: csv-import-mapping.md "Unreadable names" + csvContacts.js reason text ("The file was not saved as UTF-8, which turns Tamil letters into "?"").
- Comma-delimited only, no custom delimiters: csvContacts.js header comment (lines 9-14). (Not stated in the post beyond "comma-separated".)

## (b) Platform facts NOT in facts.md, with official URLs
- https://support.microsoft.com/en-us/excel/get-started/import-or-export-text-txt-or-csv-files (read 2026-12-21): Save As steps "Go to File > Save As. In Office 2016, click Browse first." then Save as type "CSV (Comma delimited)"; "A dialog box appears, reminding you that only the current worksheet will be saved to the new file."
- https://support.microsoft.com/en-us/excel/file-formats-supported-in-excel-for-mac (read 2026-12-21): "CSV UTF-8 (Comma delimited) (.csv)" - "Exports the data on the active sheet to a text file that complies with UTF-8 Unicode encoding standards." "Cell properties, formulas, graphics, and other formatting are not preserved."
- https://support.microsoft.com/en-US/Excel/file-formats-that-are-supported-in-excel (read 2026-12-21): CSV "Saves only the active sheet."; "If you save a workbook in any text format, all formatting is lost." (Not cited in sources; same facts as the two above.)
- https://support.google.com/docs/answer/49114 (read 2026-12-21): general download steps "File > Download" then "Choose a file type." The exact CSV menu label was not read on an official page.
- Facts already in facts.md used: opt-in rule and methods (section 7), DPDP section 6 consent and withdrawal (section 15), template only outside 24h window (section 3), quality signals blocks/reports (section 5), per-user marketing limits (section 8).

## (c) Unsure / for reviewers
- Whether Excel for Windows lists "CSV UTF-8 (Comma delimited)": the only official row found is on the Mac page; post says "If your Excel offers ...".
- Worked example numbers (412 rows, 405 imported, 380 new, 25 existing, 7 rejected) are illustrative, not real results; "Meenakshi Academy" is invented, not a client.
- The example Marketing template body has not been submitted to Meta.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; checker reports zero issues.

Changes made:
- Excel steps aligned to Microsoft's "Import or export text" page (newer versions: File > Save As, click Browse, Save as type). The CSV UTF-8 option is attributed to Microsoft's Excel for Mac page (the Windows-applicable pages list only "CSV (Comma delimited)"), still worded "If your Excel offers ...".
- "Colours, formulas and merged cells do not carry over" changed to "Formulas, graphics and cell formatting" (Microsoft: "Cell properties, formulas, graphics, and other formatting are not preserved"; "all formatting is lost"). Merged cells not stated by Microsoft.
- Google Sheets: Google's page confirms only File > Download and "Choose a file type"; no CSV label on an official page. Now: "Google's help says to use File > Download and choose a file type; for an import, the one you want is the comma-separated (.csv) type."
- UTF-8 paragraph and FAQ softened ("can turn ... into question marks", "Usually the file was not saved as UTF-8"); the general claim that an older encoding always replaces letters is not on an official page. Added Wasi's real behaviour from csvContacts.readableName / contactsRepo.importFromRows (drops "??" runs, lists affected names, keeps existing name or number when nothing readable is left).
- Removed "This is where most bulk-import guides go quiet" (unverifiable claim about others).
- FAQ "Many CRMs, Wasi included, read CSV" changed to "It depends on the CRM. Wasi reads .csv files only".
- "riskiest audience ... more likely to ignore, block or report" replaced with facts.md-backed wording (blocks and reports count in message quality; per-user marketing limits based partly on read rate).
- Worked example: brand marked "(an invented name)"; added "confirms the statement" to the opt-in step; Enquiry Message reason now matches the code (long values are skipped by default).
- Sources added: Microsoft "File formats that are supported in Excel", Meta send-messages (message quality), Meta per-user marketing limits. claims_to_check emptied.

Product checks (all matched code): Import CSV button and accept=".csv" (index.html 683-684); 5 MB multer limit (contacts.js); preview saves nothing; window title "Import Contacts" and column headers; up to 3 examples; Use as options incl. "New contact field…" (app.js importChoiceOptions); exactly one phone column (readImportMapping); worked-example guesses re-derived from csvContacts GUESSES (S.No skip, Student Name name, Mobile Number phone, Course (as entered) new "course", City new or existing field, Enquiry Message skip); tag-all label; update-existing ticked by default; opt-in labels and 4 methods; yes/y/true/1; Agents cannot opt in or create fields (403); semicolon tags; duplicate rows skipped; phone table re-derived from withIndiaCode/isValidPhone (10-digit 6-9 gets 91, 0+10 gets 91, +/00 kept, 10-15 digits valid; 6591234567 -> 916591234567); summary format and "had 91 added" note; rejected-rows popup; mapping remembered per header set in localStorage.

Platform facts used that are NOT in facts.md (all read 2026-12-21):
- https://support.microsoft.com/en-us/excel/get-started/import-or-export-text-txt-or-csv-files : "Go to File > Save As." "Click Browse." Save as type, e.g. "CSV (Comma delimited)"; Office 2016 dialog: "only the current worksheet will be saved to the new file." No CSV UTF-8 mention.
- https://support.microsoft.com/en-us/office/file-formats-that-are-supported-in-excel-0943ff2c-6014-4e8d-aaea-b83d51d46247 : CSV (comma delimited) "Saves only the active sheet."; "If you save a workbook in any text format, all formatting is lost." No CSV UTF-8 row.
- https://support.microsoft.com/en-us/excel/file-formats-supported-in-excel-for-mac : "CSV UTF-8 (Comma delimited) (.csv)" - "Exports the data on the active sheet to a text file that complies with UTF-8 Unicode encoding standards."; "Cell properties, formulas, graphics, and other formatting are not preserved."
- https://support.google.com/docs/answer/49114 : "File > Download", "Choose a file type." (CSV label not on this page; also not on https://support.google.com/docs/answer/40608, which covers import only.)
