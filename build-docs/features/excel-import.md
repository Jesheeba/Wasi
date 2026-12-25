# Excel (.xlsx) contact upload

## Purpose
Clients keep customer lists in Excel. Until now Wasi took only CSV, so every list had to be saved in another format first (and Tamil names were often lost doing it).

## Architecture
- `server/src/utils/spreadsheetText.js` `uploadToCsvText(buffer)`: decides by the file's first bytes, not its name. CSV passes through; `.xlsx` is turned into CSV text, so every import keeps one parser (`csvContacts.js`).
- No new dependency: an .xlsx is a zip of XML, read with node's `zlib`.
- First visible sheet, values only. Dates become `YYYY-MM-DD`, long numbers keep all digits, blank rows keep their place so row numbers in the report match Excel.

## Impact map
- `POST /api/contacts/import/preview`, `POST /api/contacts/import`, `POST /api/contact-lists/:id/import`: same answers, one more file type.
- `middleware/errorHandler.js`: `UploadFileError` is a 400 with the reason.
- Contacts page and New Campaign file pickers; "Import CSV" button is now "Import contacts".

## Edge cases
- Old `.xls`, password-protected, PDF, Word or damaged file: 400 saying what to do.
- Zip bomb: 40 MB per unzipped part, 100,000 rows, 200 columns. Upload limit stays 5 MB.
- Formulas are never run; the saved result is used.
- Phone numbers keep the existing rules (91 is added to 10 digits).

## Acceptance criteria
1. A real Excel file gives the right headers and values (numbers, dates, quotes, line breaks, Tamil, blank rows, hidden first sheet).
2. CSV files behave as before; an empty workbook is "empty".
3. Unreadable files give a clear message, never a 500.
4. A hostile file cannot use unlimited memory or time.
5. All three imports take it, and report the Excel row number.
6. The Contacts window opens with the Excel columns and imports.

## Not built
Choosing a sheet other than the first visible one; Google Sheets (planned separately).
