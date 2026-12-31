# Login and Home: dark green, no leaves (2026-12-30)

**Login part replaced on 2026-12-31 by `login-one-page.md` (approved and built). The Home part below still stands.**

**Status:** built and tested locally on branch `login-home-dark-green`. Waiting for the owner's yes before it goes to master or live. Replaces the look in `calm-theme.md`; other pages are unchanged.

**Why:** the owner's team did not like the leaves; the owner wanted dark green matching the design system and the website. The first version (signup-style split login, flat panel) was "basic", so version 2 uses the website's own 3D scene and a richer Home header.

## Design
- **Login:** the website's opening scene (`marketing/bubbles.js`, reused, new `speed` option at 0.45) over the whole page, headline on the left, form on a raised card. Phone: headline above the card.
  - Pause button (WCAG 2.2.2), choice kept in `wasi-login-motion`. Still under reduced motion. Sleeps after sign-in.
  - Data saver, under 2 GB memory or no WebGL2: no scene, the doodle wall shows instead.
  - Messages are masked away from the logo and headline.
- **Home header:** greeting, one number tile per queue, "Next in line" (up to four real chats, who needs a person first, then newest; a click opens the chat), then a row per other job. Empty state: a tick. On phones it reaches the screen edges.
- **Below it:** Get set up (six-part bar) beside the Android app card.
- The logo keeps its two leaves; it is the brand mark.
- Tokens `--night*` in `breakpoints.css`. No colours in the login or Home rules.

## Impact
- Removed: `login-meadow.js`, its route and Dockerfile entry, `--leaf-*`, `--now-bg`.
- `marketing/bubbles.js`: `speed` defaults to 1, so the website is unchanged.
- Same ids for forms and Home sections; `#home-setup-sprig` is now `#home-setup-steps`.
- Chat doodles unchanged. No API or database change; "Next in line" uses chats already loaded.

## Acceptance (`server/test/calmTheme.test.js`, `doodleBackground`, `homeDashboard`)
- AC1 login: scene behind the form, nothing over logo, headline or fields, pause remembered, still under reduced motion, doodles without WebGL, no sideways scroll from 320px, Log in on the first phone screen.
- AC2 Home: each chat counted once, tiles open their queue, next in line order and click, empty state.
- AC3 Home never scrolls sideways. AC4 only shared tokens.

## Login round 3 (2026-12-31): HTML designs, waiting for the owner's choice
- The full-screen 3D message scene on the login was rejected (congested, disturbing behind a form). It must not ship.
- Three HTML designs in `build-docs/design-concepts/login-premium/` (open `index.html`; brief in `BRIEF.md`): 1 Good evening (recommended), 2 One message, 3 Lines. Wasi tokens and typefaces only, one idea each.
- Nothing is built into the app until the owner chooses.

## Login round 4 (2026-12-31): one page for every login, waiting for approval
- Round 3's three designs were rejected. The owner wants one page for all logins, in the family of the sister products.
- Studied about 25 live login pages. NUSI (`nusi.in/auth`) and DifAi (`difai.in/auth`) share one pattern: a card, brand panel left, form right; NUSI switches client/nutritionist with tabs cut into the panel.
- Design: `build-docs/design-concepts/login-one-page/` (`preview.html` to review, `index.html` the page). Same card for owner, team, forgot password and Wasi admin (admin keeps its own address and its own login check; no tab for it on the public page). Artwork is layered message shapes in Wasi greens. Existing tokens, fonts, buttons and fields.
- If approved, build order: `/app` login, then admin login, reset password and team invite pages.
