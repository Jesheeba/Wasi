# Instagram: ask for email (approved and built 2027-01-02)

**Purpose.** Coaches, shops and creators want an email address before they send the guide. Wasi can only ask for a WhatsApp number.

**What the client sees**
- Automations: a switch "Ask for their email first", with own text. Order: first message, follow check, email, then the file or message. ManyChat and CreatorFlow ask before the link too; asking after it (the first plan) gives people no reason to answer.
- Wrong answer: asked once more ("That doesn't look like an email address. Please send it like name@example.com."), then it goes on. "No" or "skip" goes on at once.
- Results tile "Gave their email" and "Download all emails" (one CSV for the account: email, Instagram name, date, automation).
- Inbox: the email in the chat's details.

**How it works**
- The same step as the WhatsApp question (`ask_whatsapp_number`) with `config.collect = 'email'`. Asking, asking again and waiting are the same code; only reading and saving the answer differ. A new step type would need the same change in about 25 places.
- Saved on `ig_conversations.email` and `email_at` (new columns). Most Instagram people have no WhatsApp contact, so a contact field cannot hold it.
- The run event `reply_captured` gets `detail.email`, as the number does, for the results.
- The address is taken out of a sentence ("it's anu@example.com").

**Impact map**
| Touched | What could break |
|---|---|
| `igFlowSteps.js`, `flowEngine.js` | the WhatsApp question: same step, must stay as it is |
| every place that reads `ask_whatsapp_number` as "a number" (`ig-automations.js`, `igReadyMade`, `igAutomationChecks`, `igPastComments`, `app.js` list view) | an email step shown as a number step |
| `flow-editor` | must keep `collect` when saving |
| `has_whatsapp_number` condition | an email must not count as a number |
| `igOutcome.results`, inbox, CSV route | new tile |
| privacy page, `help-content.js`, guide page | text |
| Migration | two columns, next free number |

**Edge cases**
- Already gave an email: not asked again, they get the rest. Exception: when the question is the first message after a comment, it still goes out.
- As the first message after a comment, "no" ends the automation, like every first message.
- No answer, or a wrong one twice: the automation goes on without it. Nobody is trapped.
- "stop" and "talk to a person" win over the question, as today.
- Photo or voice note as the answer: not an answer.
- New email later: the last one is kept.
- Spelling mistakes (`gmial.com`) are accepted. We do not check that the mailbox exists.
- CSV: text that starts with `=`, `+`, `-` or `@` is made harmless for Excel (`csvExport.js` does not do this today). Owner, Admin and Manager only, written to the audit log.
- An email is not a yes to newsletters. The screen says so.

**Acceptance (EM1-EM8)**
1. Ask, answer, saved, next message goes out.
2. Address inside a sentence is found; capital letters are saved small.
3. Wrong once: asked again. Wrong twice: goes on.
4. STOP and "talk to a person" still work at the question.
5. WhatsApp question unchanged, its tile does not count emails, and the other way round.
6. Saving from the visual editor keeps it an email question.
7. CSV has this client's emails only, and no formulas; an Agent gets 403.
8. The Test window shows it as it runs live.

**Out of scope:** sending emails, Mailchimp or Google Sheets, checking that an address exists.
