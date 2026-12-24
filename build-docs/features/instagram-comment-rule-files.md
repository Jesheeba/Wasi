# Files on Instagram comment rules (built 2026-12-24)

## Purpose
"Comment SYLLABUS and get the PDF" needed two rules (a comment rule asking for a word, a DM rule with the file). One comment rule now does it.

## How it works
- Instagram allows one private reply per comment, text, within 7 days; anything more only after the person writes by DM.
- A comment rule that replies by DM can carry a file (`ig_rules.file_id`, no migration). `igAutomation.fileOffer` adds a quick-reply button "Send me the PDF" (payload `wasi_file:<rule id>`) and the line `Tap the button or reply "PDF" to get it.`; the line is left out when the client's own text already has the word. Words: PDF, photo, video, audio.
- A tap sends the rule's current file, before flows, rules and AI. A typed word counts for the latest offer in that conversation, for 7 days, until the file was sent; an active flow takes the DM first.
- Meta does not document buttons in a private reply. If Meta refuses, `instagramService.send` sends the text alone once (never after a timeout or a dead token).
- The 10-minute per-person limit is not applied to the file (it answers our offer); pause, hourly and daily limits are.

## Opening the PDF (2026-12-24)
- Seen live: the button works in a private reply, but Instagram opens a raw PDF through a facebook.com "leaving Facebook" page and only downloads it, under a random name. The file itself was intact.
- So a PDF now goes as a link to `/f/<file id>.<signature>` (`routes/publicFile.js`): no login, noindex, PDF only, Wasi logo, the account name, a Download button that keeps the file name, tappable links inside the PDF. Drawn with pdf.js 4.10.38 (`marketing/pdfjs`, Apache-2.0) because in-app browsers cannot show PDFs. The browser reads the file from storage with a 6-hour signed link.
- A tap gets a card with "Open PDF"; a typed "PDF" gets title + link (cards don't show on a computer). If Meta refuses, the PDF itself is sent. Photos, video and audio, DM rules and inbox files are unchanged.
- The link has no expiry: anyone holding it can open the PDF, as with a forwarded file.

## Impact map
`igAutomation.js` (automate order, runRule), `instagramService.js` (`send`, `refusal`: buttons allowed on a private reply), `routes/instagram.js` (rule checks), `app.js` rule form. Flows, DM rules, AI, WhatsApp: unchanged.

## Edge cases
File cannot be sent, replies paused or a limit reached, or rule deleted after the offer: the person is flagged "Needs a person". Public-only reply with a file: refused. DM plus the added line over 1000 bytes: refused with the fix.

## Acceptance criteria
1. A comment gets the DM text with the button.
2. A tap sends the file.
3. Typing the word sends it once; other messages do not.
4. If Meta refuses the button, the text goes alone and the word still works.
5. Failed file, paused replies and removed rule flag the person.
6. Text too long for the added line is refused.
7. The form shows the File field for comment rules with a DM and hides it for a public-only reply.
8. If Meta refuses the card, the PDF itself is sent.
9. The page opens without login; a wrong signature, unknown file or photo is 404.
10. The page draws every page on a phone; a broken PDF points to Download.
