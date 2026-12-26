# Google Sheets (built 2026-12-26, off until the Google secret is on the server)

## Purpose
A client's Google Sheet fills itself: each new enquiry, Facebook/Instagram lead and form answer becomes a row. Today they download files by hand or pay for Zapier.

## Is it worth building now? (production, read-only, 2026-12-25)
| Row source | Real use |
|---|---|
| New people who wrote to the client | about 1,740 in 30 days, 12 accounts; 5 accounts had 60 or more |
| Form answers | 5 ever, 2 accounts |
| Facebook/Instagram leads | 1 ever |
| Zapier connections | 0 |

- New enquiries are the reason to build it. Leads and forms alone would not be.
- No client request is recorded, so demand is likely, not proven. Asking two of the busy clients first costs nothing.

## How it works
1. Integrations > Google Sheets > **Connect Google** (Owner, Admin). The client signs in and allows access.
2. Wasi **creates a new sheet** in their Drive, "Wasi - <business name>", with tabs New enquiries, Leads and Form answers. Wasi shows an "Open sheet" link.
3. New rows arrive within about a minute. A switch per tab.
4. Only new items from the moment of connecting. Older ones: the existing exports.
5. Disconnect stops it. The sheet stays; it belongs to the client.

Columns:
- New enquiries: Date (India time), Name, Phone, First message, Came from (ad or direct), Wasi ID.
- Leads: Date, Name, Phone, Email, Form, Page, Other answers, Wasi ID.
- Form answers: Date, Form, Name, Phone, Answers, Wasi ID.

"New enquiry" = a contact whose first message arrived after connecting. People added by file import are not enquiries and are left out.

## Which Google permission
| Choice | Google's class | Result |
|---|---|---|
| **`drive.file` (chosen)** | Non-sensitive | Wasi sees only files it made or the client picked. Basic app verification only |
| `spreadsheets` | Sensitive | Wasi could open every sheet they own. Extra review: demo video and justification |
| Client shares the sheet with a Wasi "robot" email | none asked | Rejected: one client could type another client's sheet address and write to it |

Wasi creating the sheet, instead of the client choosing one, also removes Google's file picker, a public API key and mistakes with unknown column layouts. Choosing an existing sheet can come later under the same permission.

Google's published facts used here:
- The Sheets API is free. Limits: 300 writes a minute for all of Wasi, 60 a minute per user.
- While the Google app is in "Testing", access ends after 7 days, so it must be "In production".
- Access also ends if the client removes it or it is unused for 6 months.
- Until verified, an app has a 100-user cap and may show a warning screen.

Sources: [Sheets permissions](https://developers.google.com/workspace/sheets/api/scopes), [Drive permissions](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [limits](https://developers.google.com/workspace/sheets/api/limits), [access expiry](https://developers.google.com/identity/protocols/oauth2), [verification](https://support.google.com/cloud/answer/13464323).

## Architecture
- Migration 168:
  - `google_sheets_connections`: `client_id` primary key, encrypted refresh token, spreadsheet id, one "on since" time per tab (empty = off), `status` (`active` / `needs_reconnect`), `last_error`, `last_row_at`, `failures`, `next_attempt_at`. Who connected is in the audit log.
  - `google_sheet_rows`: `client_id`, `kind`, `source_id`, `status` (`sending` / `sent`), `claimed_at`; unique on the first three.
  - Grants and RLS as migration 013. The token is never granted to the client role or returned.
- `services/googleSheetsRunner.js`, every 30 s: for each active connection, find items newer than `connected_at` with no `google_sheet_rows` row, claim them, append them in **one** call per tab, mark them sent. At most 200 rows per account per pass.
- **No change to message handling.** The runner reads what is already stored, so a Google problem can never delay or lose a WhatsApp message.
- `utils/googleSheets.js`: exchange code, refresh, create sheet, append, revoke. Plain `fetch`, no new package. Wasi chooses the tab ids (1, 2, 3), so renaming a tab is safe.
- `routes/googleSheets.js`: status, connect, finish, switches, disconnect. Google returns to a public address that only passes the code back to the Wasi page; `finish` runs **logged in** and requires the signed state to match that account. Otherwise someone could send a client a link that ties the client's Google to their own Wasi account.

## Impact map
| Touches | What could break |
|---|---|
| Integrations page and `routes/integrations.js` | new card; existing cards unchanged |
| `routes/ads.js` signed state | reused, not changed |
| Google login | same Google project, new client secret; login must keep working without it |
| `contacts`, `chats`, `messages`, `leads`, `whatsapp_flow_responses` | read only |
| `index.js` | one more background job on a shared connection pool: no database connection held during a Google call |
| `partnerPlan` / API-only accounts | not offered (the CRM is closed to them) |
| Privacy policy | must name Google Sheets and what is sent |

## Edge cases
- **Formulas:** a customer can write `=IMPORTXML(...)`. Every value is sent as plain text, never as a formula. Phones stay text, so no `9.19E+11`. The date is a real date, so it can be sorted and filtered.
- **Same row twice:** if Google does not answer, the row may or may not be there. Before sending it again, the runner looks for its Wasi ID in the sheet.
- Sheet or tab deleted, access removed: stop, set `needs_reconnect`, show it on Integrations and Home. Rows wait; reconnecting sends those from the last 30 days.
- Client sorts, or adds columns to the right: fine. Moving Wasi's own columns: new rows keep the old order; the tab's heading note says so.
- Google limit (429) or outage: wait and try again, longer each time.
- Hidden phone numbers: Phone is empty.
- Contact deleted in Wasi: the row stays in the client's sheet; the connect screen says so.
- STOP and blocked contacts still get a row: it is a record, not a message.
- Suspended or unpaid account: paused, then continues.
- Instagram-only plan: not offered; that plan has no Integrations page.
- Importing past leads after connecting adds no old leads: Meta's own lead time is used.
- A tab switched off and on again starts from that moment.
- Permission box left unticked on Google's page: nothing is saved, and the client is told to tick it.

## Acceptance criteria
1. Not configured on the server: the card is hidden and nothing else changes.
2. Only Owner/Admin can connect, switch or disconnect; each is in the audit log.
3. A state from another account, expired or altered is refused, and nothing is saved.
4. A new person writing gives exactly one row; their second message and a file import give none.
5. Leads and form answers give one row each; a tab switched off gives none.
6. `=1+1` as a name or message arrives as text; phone numbers are complete.
7. Google times out after saving the row: still one row.
8. 500 new items at once: all arrive, within Google's limits.
9. Access removed or sheet deleted: status changes, the client sees it, reconnecting continues without repeats.
10. One client's rows never reach another client's sheet.
11. The token never appears in any answer or log; disconnect removes it at Google and in Wasi.
12. WhatsApp messages arrive and forward normally while Google is failing.

To check with a real Google account while building, as Google's pages do not say: appending to a sheet that is in the bin, and that removing access does not disturb "Continue with Google".

## Owner actions (Google Cloud, project used for Google login)
1. APIs & Services > Library: enable **Google Sheets API**.
2. Credentials > the existing web client > Authorised redirect URIs: add `https://wasi.sirahagents.com/api/google-sheets/callback`.
3. Same page: add a client secret. Put it on the server as `GOOGLE_CLIENT_SECRET`, not in chat. `GOOGLE_CLIENT_ID` stays as it is.
4. Data access: add the permission `.../auth/drive.file`. Audience: "In production".
5. Branding: home page, privacy policy `https://wasi.sirahagents.com/marketing/privacy.html`, verified domain; send for verification.

Until step 3 is done the card is hidden and the job does nothing.

## Decisions (owner approved all recommendations, 2026-12-26)
- Build now, for new enquiries. Wasi makes the sheet; choosing an existing one later. The first message is included. Every plan with the Integrations page.

## Not in this plan
- Importing contacts **from** a Google Sheet: File > Download > Excel, then the Excel import, already does it.
- Sending a WhatsApp message when a row is added. Google only says "the file changed", not which row, so Wasi would have to read and compare the whole sheet. An edit or a paste could message hundreds of people by mistake. Zapier and the Hub API cover it.
- Two-way updates, campaign reports, and every message as a row.
