# Delete contacts

## Purpose
- The CRM had no way to delete a contact. `DELETE /api/contacts/:id` existed (Admin/Manager) but no screen called it.
- Owner asked for it 2026-12-14 while cleaning up a course-student list.

## Architecture
- **Single:** "Delete contact" button at the bottom of the contact detail panel -> confirm dialog -> `DELETE /api/contacts/:id`.
- **Bulk:** "Delete" in the Contacts selection bar -> confirm dialog with the count -> `POST /api/contacts/bulk-delete { contactIds }` (1-20,000, same cap as bulk tags) -> `{ selected, deleted, skippedOptedOut }`.
- Both: Owner/Admin/Manager only (`requireRole('Admin','Manager')`, Owner always passes). Buttons hidden for Agents.
- Repo: `contactsRepo.removeMany(db, clientId, ids)` deletes in one statement, never an opted-out contact, scoped by `client_id`.
- One `audit_log` row per request (`contacts_deleted`, count only, no phone numbers).

## Decisions
- **Opted-out contacts are not deleted.** `consent_events.contact_id` is `ON DELETE CASCADE`, so deleting the contact erases their STOP. If the number is imported again it comes back `unknown`, and with the account consent attestation a Marketing template would reach someone who said STOP. Single delete returns 409 with the reason; bulk skips them and reports the count. Default chosen by Claude, pending owner confirmation (alternative: keep a phone-number suppression list so they can be deleted).
- **Chats and messages are kept.** `chats.contact_id` is `SET NULL`; the conversation stays in the inbox.
- **A returning customer gets their old chat back.** `chatsRepo.findOrCreateByContact` now re-links a chat with the same phone and no contact, instead of opening a second chat for the same number.

## Impact map
| Table / module | Effect of deleting a contact |
|---|---|
| `contact_tags`, `contact_attribute_values`, `contact_list_members` | Deleted (cascade) |
| `consent_events` | Deleted (cascade) - why opted-out contacts are refused |
| `flow_runs`, `flow_events` (023) | Deleted (cascade): any running flow for that contact stops |
| `sequence_enrolments` (136) | Deleted (cascade): drip stops |
| `chats`, `broadcast_recipients`, `whatsapp_flow_responses`, `whatsapp_calls`, lead ads | `contact_id` set to null, rows kept |
| `broadcastRecipientsRepo.claimBatch` | Already fails a recipient whose contact was deleted mid-campaign (no change) |
| `chatsRepo.findOrCreateByContact` (inbound webhook, Hub API, broadcasts, flows, sequences, WooCommerce, new chat) | Changed: re-links an orphaned chat by phone before creating one |

## Edge cases
- Unknown id / another client's id: 404 single; counted as not deleted in bulk.
- Opted-out contact: 409 single, skipped in bulk.
- Duplicate ids in bulk: deduped.
- Empty list or bad uuid: 400.
- Agent: 403.
- Contact open in the detail panel when deleted: panel closes, list refreshes, selection cleared.
- Deleted contact messages again: new contact, same chat as before.

## Acceptance criteria
- AC1: Owner deletes one contact from the detail panel after confirming; it is gone from the list; its tags/fields/list memberships are gone; its chat and messages remain.
- AC2: Bulk delete removes every selected contact and reports the count.
- AC3: Opted-out contacts are refused (409 single) / skipped (bulk) and stay, with their consent history.
- AC4: Agent gets 403 and does not see either button.
- AC5: Other client's contacts cannot be deleted.
- AC6: When a deleted contact's number writes again, the message lands in the old chat (one chat for that number).
- AC7: One audit_log row per delete request.
