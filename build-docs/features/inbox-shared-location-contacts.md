# Inbox: shared locations and contact cards

**Purpose:** a customer who shares a map location or a contact showed only as `[location]` / `[contacts]`. The team could not see where, or whose number.

## Architecture
- `messages.shared` (jsonb, nullable, migration 163), built by `utils/sharedMessage.js` from Meta's webhook:
  - `{kind:'location', latitude, longitude, name, address}`
  - `{kind:'contacts', contacts:[{name, company, phones, emails}], more}` (20 contacts, 10 numbers/emails each; `more` = how many were left out)
- `body` stays `[location]` / `[contacts]`.
- Written by `chatsRepo.insertInbound`, `fillUnsupported` (second copy) and `insertEcho` (sent from the business phone).
- Inbox: `app.js` `sharedHtml` / `messageText`. A Google Maps link, no embedded map (no key, no third-party script).

## Impact
- Rules, flows, AI, `message.received` webhook: read `body`, unchanged. `shared` is excluded in `enqueueForwards`.
- Hub API conversation messages return raw rows: `shared` is stripped in `apiV1Conversations.js`.
- Deploy order: migration 163 first; the code inserts the column on every incoming message.

## Edge cases
- Missing or out-of-range coordinates, or a malformed card: message kept with its old label.
- Names and addresses are customer text: always escaped.
- Messages received before this keep the label; their details were never stored.

## Acceptance criteria
- AC1 a location is stored and returned to the inbox.
- AC2 contact cards are stored with name, company, numbers, emails.
- AC3 rules, flows, connected apps and the Hub API get exactly what they got before.
- AC4 bad details never lose the message; the 20-contact cap reports `more`.
- AC5 a second copy fills an unsupported message; a location sent from the business phone is kept.
- AC6 the inbox shows name, address and Maps link, also in quotes; old messages keep the label.
- AC7 contact cards show as plain text.

Meta's payload shapes are from its docs, not yet confirmed with a live message.
