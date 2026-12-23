# Customers who hide their phone number

## Purpose
WhatsApp users can take a username and hide their number. Meta then leaves out `from` / `wa_id` and sends only a business-scoped user ID ("IN.1349..."). `contacts.phone` is NOT NULL, so Wasi failed on these messages and lost them: production's webhook log has 44 failed deliveries for one client, 17 to 23 Oct 2026 (retries included).

Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids

## Architecture
- Migration 151: `contacts.wa_user_id`, unique per client when set. Meta sends the ID on every message, so Wasi learns it while the number is still visible.
- While the number is hidden, `contacts.phone` and `chats.phone` hold the ID itself. They stay "the address to send to", so inbox, flows, campaigns, sequences and AI need no change.
- `utils/waAddress.js`: `recipientFields(address)` gives Meta `recipient` for an ID and `to` for a number; used by every sender in `metaClient`. Blocking uses `user_id`, call permission `recipient`.
- `services/whatsappContact.js` `resolve(clientId, { phone, userId, name })`, used by inbound messages, phone replies (echoes), calls and the Hub API:
  - number visible: as before, and the ID is saved. If the contact was hidden until now it gets the number; if another contact already has that number the two are merged (`contactMerge`, the saved name wins).
  - number hidden: the contact with that ID, so a known customer stays in the same chat with their number; otherwise a new contact.
- WhatsApp's "changed number" message (`system.previous_user_id`): a contact reached by ID follows the new ID.
- Webhook to client apps: `contact.wa_id` is null while hidden, `contact.user_id` is added when Meta sends one. Hub API `to` (send) and `phone` (consent, contact search) accept the ID.
- The app shows "Phone number hidden". The ID is never put into a campaign variable, flow webhook, export or team email as a phone number.

## Impact map
- `metaWebhook.js` (messages, echoes, calls), `metaClient.js` (all sends), `contactMerge.js` (now also moves running flows and sequences), `apiV1Messages`/`apiV1Contacts`, `messagingService` (one-time codes), `flowEngine`, `flowHttp`, `templateParamMapping`, `whatsappFlows` CSV, `app.js`.
- Partner apps (Zeedra) must accept `contact.wa_id` = null.
- Migration 151 must be on production before the code.

## Edge cases
- Neither number nor ID: the message is skipped with a log line; the rest of the delivery is saved.
- One-time code (Authentication) templates cannot go to an ID (Meta 131062): refused before sending, `phone_number_hidden`.
- A customer Wasi knew only by number, whose ID we never saw, comes back hidden: a new contact, merged when the number is visible again. They cannot be matched earlier.
- The same person has a different ID for each business, so IDs are looked up per client.
- Two first messages at once: the unique keys decide, no error.

## Not built
- "Ask for phone number" button (`request_contact_info`).
- Messages lost before this fix cannot be recovered; Meta has no history API.

## Acceptance criteria
- AC1 A message without a number is stored in a new chat and forwarded with `wa_id: null` and `user_id`.
- AC2 A reply to that chat goes to Meta as `recipient`, without `to`; numbers still use `to`, in every sender.
- AC3 A known customer whose number becomes hidden stays in the same chat, and keeps their number.
- AC4 When the number becomes visible the contact gets it; if a contact with that number exists the two merge and nothing is lost.
- AC5 A message with neither does not fail the delivery.
- AC6 Phone replies and calls to or from a hidden customer land in their chat.
- AC7 The Hub API can send to and record consent for an ID; one-time codes are refused clearly; bad numbers are still refused.
- AC8 A changed ID keeps the same contact and chat.
- AC9 The same ID in two accounts stays separate.
- AC10 The app shows "Phone number hidden", never the ID.
- AC11 The ID is never used as a phone number in variables or exports.
