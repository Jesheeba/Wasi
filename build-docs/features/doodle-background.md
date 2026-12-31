# Doodle background: login and chat (built 2026-12-30)
- **Purpose:** a clustered line pattern like a chat app's wallpaper, drawn only from our own products (owner, 2026-12-30).
- **Where:** login pages (around the card; on phones on the green panel, see `login-one-page.md`) and chat screen only.
- **In it:** logos of Wasi, Auratel, NUSI, DifAi, Sirah Digital, TNPSC Mentors; chats, automation, calls, nutrition, law, software, exams.

## Architecture
- `img/doodle-tile.svg` (570 x 570, repeats without a seam), drawn by `build-docs/design-concepts/login-dashboard/e-doodles/make-tile.js`. Served by the existing `/img` route and already in the image.
- CSS mask on `.login::before`, `.chat-conversation::before`, `.chat-empty-placeholder::before`, coloured by `--doodle` (light + dark). It hangs on the parent of the scrolling list, so it never moves.

## Impact map
| Touches | Could break |
|---|---|
| `--chat-bubble-out` dark is now solid | public site chat previews (same colour, no longer see-through) |
| `.chat-messages` has no paper of its own | the parent `.chat-conversation` carries it |
| `.login` stacking | card, form |

## Edge cases
- No mask support: the wall is a faint flat tint. Print: no wall. Customer previews keep `--wa-*`.

## Acceptance criteria
1. Shown on login and chat (empty and open), light and dark; not on Home or other pages.
2. Never catches clicks, stays still while messages scroll.
3. Everything with words on the wall has a solid background.
