# "Needs a person" alert inside Wasi

Status: built 2026-12-14 (owner chose "In Wasi" over WhatsApp/email alerts).

## Purpose
- A chat gets "Needs a person" (AI assistant handover, a flow's Hand off step,
  an Instagram handover) and nobody notices unless they open the inbox.

## Architecture
- `GET /api/chats/needs-person` (every role): open WhatsApp chats and Instagram
  conversations with `ai_handover_reason` set, newest first, max 50:
  `{channel, id, name, reason, at}`. Read-only, tenant `req.db`, no migration.
- `app.js`: every logged-in tab polls it every 15 s (`needsPersonPoll`), on all
  pages, like the call poll. First poll after login only records what is
  already pending (no alert storm on login); after that, any new
  `channel:id:at` shows:
  - a pop-up that stays until closed, with Open (opens the chat / Instagram
    conversation) and Close;
  - a short two-tone sound (Web Audio; browsers allow it after the first click);
  - a desktop notification when the browser allows it (permission asked once,
    on the first click after login; not in the Android app's WebView);
  - a count badge on the Chat and Instagram menu items.
- **Mark done** (2026-12-31): a line under the chat header shows the reason and the button, `POST /api/chats/:id/needs-person-done`, every role.
  Clears the tag, keeps the chat open, and like Resolve ends a running flow and an "until my team replies" AI pause.
  Needed when the person phones the customer: after 24 hours no reply can be typed.
- A handover that is cleared (reply, assign, resolve, mark done) drops out of the list and
  the badge on the next poll.

## Impact map
| Touches | Risk |
|---|---|
| `routes/chats.js` (route before `/:id`) | A `/:id` route declared first would catch it |
| `app.js` enterApp / showAuthView | Poll must stop on logout |
| `index.html` nav items | Badge hidden when 0 |

## Edge cases
- Poll fails: silent, next tick retries. 401/402 handled by `authFetch`.
- Same chat handed over again later: new `at`, alerts again.
- Many at once: one pop-up per chat, at most 3 shown; the badge has the count.
- Notification permission denied/unsupported: pop-up, sound and badge still work.

## Acceptance criteria
1. The endpoint returns only open handover chats of the caller's own account
   (WhatsApp + Instagram), with name and reason.
2. A handover raised while Wasi is open shows a pop-up within 15 s on any page,
   and Open goes to that chat.
3. Chats already pending at login do not pop up; the badge shows their count.
4. After the chat is replied to/assigned/resolved the badge drops.
