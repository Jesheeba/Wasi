---
{
  "title": "Import contacts from CSV or Excel into a WhatsApp CRM",
  "description": "How to import contacts from a CSV or Excel file into a WhatsApp CRM: fix the phone column, map each column, tag the batch and record opt-in.",
  "slug": "import-contacts-csv-whatsapp",
  "cluster": "campaigns",
  "primary_keyword": "import contacts csv whatsapp",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    { "title": "Microsoft: Import or export text (.txt or .csv) files", "url": "https://support.microsoft.com/en-us/excel/get-started/import-or-export-text-txt-or-csv-files" },
    { "title": "Microsoft: File formats that are supported in Excel", "url": "https://support.microsoft.com/en-us/office/file-formats-that-are-supported-in-excel-0943ff2c-6014-4e8d-aaea-b83d51d46247" },
    { "title": "Microsoft: File formats supported in Excel for Mac", "url": "https://support.microsoft.com/en-us/excel/file-formats-supported-in-excel-for-mac" },
    { "title": "Google: Download a file (Docs Editors Help)", "url": "https://support.google.com/docs/answer/49114" },
    { "title": "WhatsApp Business Messaging Policy", "url": "https://whatsappbusiness.com/policy/" },
    { "title": "Meta: Get opt-in for WhatsApp", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in" },
    { "title": "Meta: Templates overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview" },
    { "title": "Meta: Send messages (message quality)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages" },
    { "title": "Meta: Per-user marketing template limits", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits" },
    { "title": "Digital Personal Data Protection Act, 2023 (Gazette of India)", "url": "https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf" }
  ],
  "claims_to_check": [],
  "faq": [
    { "q": "Can I upload an Excel file directly to a WhatsApp CRM?", "a": "It depends on the CRM. Wasi reads .csv files only, so in Excel use File > Save As and choose a CSV format. Only the active sheet is saved, so save each sheet as its own file." },
    { "q": "What phone number format should a WhatsApp contact list use?", "a": "The full international number: country code and number, digits only, for example 919842212345. A tool may add 91 to a 10-digit Indian number for you, but numbers from other countries need their code." },
    { "q": "Does importing contacts mean I can message them on WhatsApp?", "a": "No. Meta's policy lets a business message only people who gave their number and agreed to receive its messages. An import stores the contacts; permission has to come from the people themselves." },
    { "q": "Why do Tamil or Hindi names turn into question marks after import?", "a": "Usually the file was not saved as UTF-8, and the letters were turned into '?' before the upload, so the CRM cannot recover them. Save the sheet again as a UTF-8 CSV and import that file." }
  ]
}
---
To import contacts from Excel or a CSV into a WhatsApp CRM, save the sheet as a CSV in UTF-8, keep one row per person with a phone column that carries the country code, then upload it and tell the CRM which column is the name, the phone, the tags and any extra details. Before you message anyone on the list, make sure each person agreed to hear from you on WhatsApp; an import stores contacts, it does not give you permission.

> **Key takeaways**
> - Save as CSV, not .xlsx, and use UTF-8 so Tamil, Hindi and other non-English names survive.
> - The phone column decides everything. Write every non-Indian number with + and its country code.
> - Map extra columns (city, course, enquiry date) into contact fields so you can filter on them later.
> - Record how and when each batch agreed to messages. Under India's DPDP Act, consent must be specific and easy to withdraw.

## Why convert the spreadsheet to CSV first?

A **CSV** (comma-separated values) file is plain text: one line per row, with commas between the cells. Almost every CRM reads it, which is why it is the standard way to move a contact list between tools.

In Excel, go to **File > Save As**, click **Browse**, open the **Save as type** list and choose a CSV format. If your Excel offers **CSV UTF-8 (Comma delimited)**, pick that one: Microsoft's Excel for Mac page describes it as a text file that complies with UTF-8 Unicode encoding standards. Two things Microsoft points out:

- **Only the active sheet is saved.** If your leads are spread across tabs, save each tab as its own file.
- **Formatting is lost.** Formulas, graphics and cell formatting do not carry over, which is fine for a contact list.

In Google Sheets, Google's help says to use **File > Download** and choose a file type; for an import, the one you want is the comma-separated (.csv) type.

**Why UTF-8 matters in India.** A CSV that is not saved as UTF-8 can turn Tamil, Hindi or other Indian-script letters into question marks before the file ever reaches your CRM, and no import can bring those names back. Open the CSV in a text editor before uploading; if "Priya" looks right but "ப்ரியா" shows as "?????", save it again as UTF-8. If one gets through, Wasi drops the question marks, lists the affected names after the import, and keeps the contact's existing name (or its number, for a new contact) when nothing readable is left.

## How should the phone column look?

WhatsApp identifies people by their full international number. The safest format is digits only, country code first: `919842212345`. Tools differ in how much they clean up. The table shows how Wasi treats common entries: it strips spaces, dashes and brackets, and adds India's 91 to a 10-digit mobile number.

| Typed in the file | Saved as | What happened |
| --- | --- | --- |
| `98422 12345` | `919842212345` | 10-digit Indian mobile, 91 added |
| `098422 12345` | `919842212345` | Leading 0 dropped, 91 added |
| `+91 98422-12345` | `919842212345` | Spaces, dashes and + removed |
| `+65 9123 4567` | `6591234567` | The + kept Singapore's code |
| `6591234567` | `916591234567` | No +, so it was read as an Indian mobile (wrong) |
| `98422` | Rejected | Fewer than 10 digits |

The second-last row is the trap. A foreign number typed without + can look exactly like an Indian mobile number. If your list has NRI customers or overseas students, write their numbers with + and the country code.

Other things to fix before upload:

- **One person per row.** If the same number appears twice, the second row is skipped as a duplicate.
- **Tags in one cell, separated by semicolons**, such as `Enquiry;Batch-Jan`. Commas would split the cell.
- **An opt-in column**, if you track it, with `yes` for people who agreed. Wasi treats yes, y, true and 1 as opted in and anything else as not.

## Importing a list is not permission to message it

Meta's WhatsApp Business Messaging Policy allows you to contact someone only if they gave you their number **and** agreed to receive messages from your business. Since November 2024 that agreement can be general rather than WhatsApp-specific, as long as it names your business, makes clear the person is opting in, and follows local law. It can be collected on a website, by SMS, by phone or on paper.

Local law here means the Digital Personal Data Protection Act, 2023. It requires consent to be free, specific, informed, unconditional and unambiguous, given by a clear affirmative action, and it lets people withdraw consent as easily as they gave it.

For every file you import, keep a short note: where the numbers came from (enquiry form, billing counter, event registration), the date, and the exact wording people agreed to. A list bought from a vendor or scraped from a directory fails this test, and messaging it also hurts your number's quality rating through blocks and reports.

## Worked example: a coaching institute in Madurai

A coaching institute in Madurai, call it Meenakshi Academy (an invented name), collects enquiries through a web form and exports them to Excel each month. The form says: "I agree to receive course updates from Meenakshi Academy on WhatsApp." The January export has 412 rows and these columns:

`S.No`, `Student Name`, `Mobile Number`, `Course (as entered)`, `City`, `Enquiry Message`

The office manager saves it as CSV UTF-8 and opens Contacts in Wasi. In the import window, Wasi's guesses look like this:

- `S.No`: **Don't import** (a serial number).
- `Student Name`: **Name**.
- `Mobile Number`: **Phone number**.
- `Course (as entered)`: a **New contact field** called `course`.
- `City`: a new field called `city`, or the existing City field if one is already set up.
- `Enquiry Message`: **Don't import** (long free-text answers are left out by default).

She types `Enquiry Jan` as the tag for everyone, ticks the opt-in option, confirms the statement, chooses **Website sign-up form** as the method, and marks every row as opted in because the form's consent line covered all of them. After import, the summary reads like "Imported 405 contacts (380 new, 25 already in Wasi), 7 rejected", and a popup lists the 7 rows by name with the reason, such as a missing number.

None of these students has written to the institute on WhatsApp yet, so the first message has to be an approved template: free-form text only works inside the [24-hour customer service window](/blog/whatsapp-24-hour-window). A batch announcement like this one is promotional, so it would be submitted as Marketing:

```
Hi {{student_name}}, thank you for your enquiry about {{course}} at Meenakshi Academy. Our new weekend batch in Madurai starts on 3 February, and seats are limited to 40. Reply to this message with your preferred timing and our counsellor will call you back.
```

Because `course` is now a contact field, she can fill that variable from the import. For the rest of the enquiry-to-admission journey, see [WhatsApp for coaching institutes](/blog/whatsapp-for-coaching-institutes).

## Step by step: Contacts > Import CSV in Wasi

Wasi's import is one window that shows every column in your file and asks what to do with it.

### 1. Choose the file

Open **Contacts** and press **Import CSV**. Pick a comma-separated `.csv` file up to 5 MB. Nothing is saved at this point; Wasi only reads the file to build the window.

### 2. Check each column

The **Import Contacts** window has three columns: **Column in your file**, **Example** (up to three values from your file) and **Use as**. For each row choose **Don't import**, **Name**, **Phone number**, **Tags**, **Opt-in (yes / no)**, one of your existing contact fields, or **New contact field…** with a name you can edit. Wasi guesses from the column names, so you mostly correct rather than choose. Exactly one column must be the phone number.

### 3. Tag the batch and decide on updates

Under **Add a tag to everyone in this file (optional)**, type a tag such as the source and month. The box **Update contacts already in Wasi with this file's names and field values** is ticked by default; empty cells never erase anything. Untick it if the people already in Wasi have better details than the file.

### 4. Record opt-in, if you have it

Tick **Mark contacts as opted in from this import**, read and confirm the statement, choose how permission was collected (**Website sign-up form**, **In-store / in-person**, **Existing customer agreement** or **Other**), and either mark every row or only rows whose opt-in column says yes. Team members with the Agent role can import contacts but cannot mark them opted in or create new fields.

### 5. Import and read the result

Press **Import**. Wasi reports how many contacts were new, how many were already in Wasi, how many numbers had 91 added, and how many rows were rejected, with a popup listing each rejected row and the reason. Your column choices are remembered in that browser, so next month's export with the same headers maps itself.

You can [create a Wasi account](/marketing/signup.html) and run your first import from the Contacts page.

## After the import: send to the right people first

A fresh import is the audience you know least about. Blocks and reports count against your number's message quality, and Meta also limits how many marketing messages each person receives from all businesses, based partly on how they have read recent ones. Start with the contacts who engaged most recently, watch read rates, then widen. If part of a campaign comes back undelivered, [error 131049](/blog/whatsapp-error-131049) explains why and what to change.
