# One login page (approved by the owner 2026-12-31)

**Status:** built and tested locally on branch `login-home-dark-green`. Not live until the owner says so. Replaces the login part of `calm-theme.md` and `login-home-dark-green.md`; the Home part of that doc still stands.

**Purpose:** every login looks like one page, in the family of the sister products (NUSI, DifAi). Three earlier rounds were rejected: leaves, a 3D scene (congested), three concepts.

## Design
- A card: green brand panel left, form right. Artwork is four layered message shapes in the brand greens. No leaf or plant decoration; the logo stays.
- **Owner / Team tabs** are cut into the panel and flow into the form. **Forgot password** is on the same card, not a pop-up.
- **Wasi admin** uses the same card with no tabs, at its own address with its own login check. The public page never mentions it.
- **Reset password** and **team invite** pages use the same card.
- **Doodles** (`img/doodle-tile.svg`) are on the dark green around the card. On phones, where the card fills the screen, they are on the green panel only. Never behind the form.
- Wrong details show as red text on the card, next to the fields, and clear on typing.

## Architecture
- Markup `.login > .login-card > .login-panel + .login-side`, styles in the "One login page" section of `design-system.css` (loaded by CRM, admin and marketing).
- `#auth-view[data-form="owner|team|forgot"]`; `showLogin(kind)` and `sayLogin(kind, text, bad)` in `app.js`.
- No server, API or database change.

## Impact
| Touches | Could break |
| --- | --- |
| `index.html`, `app.js` login handlers | owner, team, Google login, forgot password, logout screen |
| `admin/index.html`, `admin/app.js` | admin login |
| `marketing/reset-password.html`, `accept-team-invite.html` | links in emails (ids and scripts kept) |
| `marketing/bubbles.js` | nothing: back to the website's own version |

## Edge cases
- 320px wide, 633px tall laptops, dark mode, keyboard only, reduced motion (the tab jumps instead of sliding).
- Google button missing or refused: the "or" line hides with it.
- Server unreachable: message on the card, what was typed stays.

## Acceptance (`server/test/calmTheme.test.js` L1 to L6, `doodleBackground`, `googleButtonFits`, `accessibility`)
1. No sideways scroll and the form fits at every tested size.
2. Tabs switch the form by click and keyboard.
3. Errors show on the card.
4. Forgot password works on the card, also when the server is unreachable.
5. Admin login has no tabs and is separate.
6. Doodles are around the card, never behind the form.
