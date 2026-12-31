# Instagram: answer a comment by DM, with a file

Status: built 2026-12-31, approved by the owner (D1 = a). No migration. Live check: MANUAL_TESTS #120.

## Purpose
Seen with the owner on 2026-12-31: the chat shows a big closed box ("more than 24 hours") although their comment can still be answered by DM, and that DM takes no file.

## What Instagram allows
- One DM per comment, within 7 days. Meta documents text only. More only after the person writes, for 24 hours.
- Buttons in that DM are not documented but worked live in comment rules; when Meta refuses them, the text goes alone.

## Part 1: the closed box shows the way
- Box closed, and a comment of the last 7 days has had no DM: instead of the grey box, `You can still answer their comment "Link".` and the button **Reply in DM**. The newest such comment is used.
- Nothing left to answer: `You can write again when they comment or send you a message.` No grey box, no dead Send button.
- **Reply in DM** in Comments opens the chat with the box already open for that comment (today it must be pressed twice).
- `GET /conversations/:id` gains `dmComment: { eventId, text } | null` (null while the box is open), worked out with the checks of `instagramService.refusal`, so the screen never offers what the send refuses.

## Part 2: a file in "Reply in DM"
- The box for a comment gets **Attach file** (same types and sizes as the inbox). With a file chosen: `They get your message with a button "Send me the PDF". The file goes when they tap it.`
- Wasi stores the file, sends the text with the button and the line `Tap the button or reply "PDF" to get it.` (buttons do not show on a computer). Empty text: `Here is the file for you.`
- They tap, or type the word: the file goes at once; a PDF as the same card and page as in comment rules.
- In the chat: `PDF offered. Goes when they tap the button or reply "PDF".`, then `PDF sent.`

## Architecture (reuse, nothing parallel)
- The offer is the sent row itself: `ig_sends` with channel `private`, source `human` and `file_id`. No new table.
- `igAutomation.fileOffer` makes the text and the button. New payload form `wasi_file:c:<comment id>`: one DM per comment, so the comment names the offer.
- `tappedOffer`, `typedOffer` and `sendOfferedFile` also know these offers. The newest offer in the chat wins, from a rule or a person.
- The delivery is the team's own message: pausing automations and automatic limits do not hold it back. It is not a new action of a person: it does not pause the AI, stop a running flow, or count as an answer to their other comments (`igEngage.js`: a human DM with an event is such a delivery).

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `typedOffer`, `sendOfferedFile` | Files of comment rules; the wrong file when two offers are open | igAutomation, igFlowEngine, instagramSafety suites; new test with both |
| `instagramService.refusal` / `send` | A file sent straight into a comment DM, which Meta may refuse | Test on the exact message to Meta |
| `POST /conversations/:id/reply` | Inbox files, captions | instagramFiles, instagramRich |
| Chat screen, Comments page | Wrong comment chosen; focus | instagramUI, igCommentsUI, axe |
| "To answer", What happened | An offer counts as answered (right), a private row with a file shown as delivered (wrong) | igEngage, igWhatHappened |

## Edge cases
Tapped twice: one file. Comment got a DM meanwhile, turned 7 days old or was deleted: refused before the file is stored, text and file stay in the box. Text over 1,000 bytes with the added line: refused with the reason. They answer something else: nothing is sent by itself; the box is open and the team can attach. They write STOP: no file. File gone or refused on delivery: "Needs a person". Mention: no DM possible, no button. Live video: only while it runs. Another client's comment or file: 404.

## Acceptance criteria
1. A closed box with an answerable comment offers it; pressing opens the box for that comment and the DM goes out.
2. With nothing to answer, the chat says when writing is possible again.
3. "Reply in DM" from Comments needs one press.
4. A file with "Reply in DM" sends text and button, never the file itself.
5. A tap, or the word, sends that file once; other answers do not.
6. If Meta refuses the button, the text goes alone and the word still works.
7. Files of comment rules work as before; with two offers each button brings its own file.
8. The chat shows offered, then sent. A failed delivery flags the person.
9. Keyboard, 375 px, light and dark, zero axe findings.

## Build order
1. Part 1 (small, helps at once), its own commit. 2. Part 2 server and tests. 3. Part 2 screen and tests. 4. Regression, docs, manual test on our own account.

## Decision
- D1, owner 2026-12-31: (a). When does the file go? (a) on the button or the word, as in comment rules (recommended: a "who are you?" does not trigger a file); (b) on any answer.

## Not planned
Sending the file directly in the first DM (undocumented; needs a live test first), several files at once, sending to many people by hand (Automations does it).
