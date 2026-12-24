# Files on Instagram comment rules (built 2026-12-24)

## Purpose
"Comment SYLLABUS and get the PDF" needed two rules (a comment rule asking for a word, a DM rule with the file). One comment rule now does it.

## How it works
- Instagram allows one private reply per comment, text, within 7 days; anything more only after the person writes by DM.
- A comment rule that replies by DM can carry a file (`ig_rules.file_id`, no migration). `igAutomation.fileOffer` adds a quick-reply button "Send me the PDF" (payload `wasi_file:<rule id>`) and the line `Tap the button or reply "PDF" to get it.`; the line is left out when the client's own text already has the word. Words: PDF, photo, video, audio.
- A tap sends the rule's current file, before flows, rules and AI. A typed word counts for the latest offer in that conversation, for 7 days, until the file was sent; an active flow takes the DM first.
- Meta does not document buttons in a private reply. If Meta refuses, `instagramService.send` sends the text alone once (never after a timeout or a dead token).
- The 10-minute per-person limit is not applied to the file (it answers our offer); pause, hourly and daily limits are.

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
