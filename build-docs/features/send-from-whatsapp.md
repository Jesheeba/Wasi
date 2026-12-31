# Send from WhatsApp, and phone replies in the inbox (built 2026-12-31, one account first)

> **2026-12-31: the button was removed (owner).** Only the phone replies part is live, for everyone. The button text below is history. Test: `server/test/phoneReplies.test.js`.

## Purpose
Owner: "we can only send template messages to start the conversation". From an API, WhatsApp takes only a template when the customer has not written in 24 hours. Every provider has this rule. Meta lets a number that is also on the WhatsApp Business app (Coexistence) send normal messages from that app at any time, free.

## What it does
- Outside the 24 hours the chat shows **Send from WhatsApp**: the customer's chat opens in WhatsApp Web in a window beside Wasi (the WhatsApp app on a phone) with the typed text. The person presses send there.
- That message, and any other sent from the client's phone, appears in the Wasi chat as "Sent from phone" (webhook field `smb_message_echoes`), stops a running flow, clears "needs a person" and keeps the AI quiet for 15 minutes.
- Plain wording for the 24-hour line.
- `PHONE_CHAT_CLIENT_IDS`: client ids or `*`. Unset = nobody. It also decides whose phone messages are stored, because Meta switches the field on for all clients at once.

## Alternatives looked at
| Way | Decision |
|---|---|
| WhatsApp Web inside the Wasi page | Not possible: WhatsApp does not allow its page inside another site |
| QR-scan "unofficial API" tools | No: breaks WhatsApp's terms; numbers get banned and Wasi's Meta access is at risk |
| Hold the typed message: Wasi sends a short approved template, then sends the held message by itself when the customer answers | Possible next step, no redirect. Costs one template; needs an answer first |

## Impact map
| Touches | What could break |
|---|---|
| `services/phoneChat.js` (new), `routes/chats.js` `GET /phone-send` | must stay above `/:id` |
| `metaWebhook.js` echo branch | an account not listed: phone messages are dropped, as before |
| `chatsRepo.insertEcho` | now clears the AI handover, like an inbox reply |
| `app.js` `renderChatWindowStatus`, `renderPhoneSend`; `index.html`; `index.css` | the composer in open chats is unchanged |

## Edge cases
- Customer hides their number, number not on the phone app, disconnected, or unknown: no button.
- WhatsApp Web logged in to another number would send from that number: the line names the right one.
- The typed text stays in Wasi, because WhatsApp may ask to log in and lose it.
- Pop-up blocked: a tab opens instead.
- A photo or voice note sent from the phone shows as "[image]" or "[audio]" without the file.
- A reaction from the phone (2026-12-31): goes on the message as "You", never clears "needs a person". Its message not in Wasi: skipped and logged.
- Editing or deleting a message on the phone is not applied; it shows as "[edit]" or "[revoke]".
- WhatsApp for Windows is not supported by Meta for these numbers; WhatsApp Web is. At most 4 linked devices. The phone must be used about every 14 days.

## Acceptance criteria
1. Only listed accounts with a connected number that is also on the phone app.
2. Button only after 24 hours, or when the customer never wrote.
3. Opens the right customer with the exact text, on a computer and a phone; draft kept.
4. Phone messages stored for listed accounts only; "needs a person" cleared.

## For everyone, after the test
Set `PHONE_CHAT_CLIENT_IDS=*`. Clients should be told first: staff will see the 1:1 chats answered from the owner's phone.
