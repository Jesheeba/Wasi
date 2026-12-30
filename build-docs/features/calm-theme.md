# Calm theme: login, Home and app shell (built 2026-12-30)

Sample: `build-docs/design-concepts/login-dashboard/d-calm-leaves/`. Reviews and other concepts sit beside it.
Home design is final (owner, 2026-12-30). Login motion: owner asked twice for slower; one sway is now about 22 s.

## Purpose
Login looks dated and does not match the app; on Home, "Needs you now" does not stand out.
Owner's pick (2026-12-30): concept A "Calm", with the "Needs you now" leaf panel from concept C "Warm".

## Scope
- In: login (owner and team), Home, sidebar, and the shared colours, type and lines every CRM page uses.
- Out: login logic, API, database, page layouts other than Home, admin panel, public site, flow editor.

## Architecture
- New brand block `html[data-brand="calm"]` (light + dark) in `breakpoints.css`; Signature stays as is.
  Only `index.html`'s default changes, so going back is one line. The head script is shared word for word with
  admin and the site (test-enforced), so the CRM default is set outside the shared copy.
- `design-system.css`: calm sidebar, headings, hairlines, leaf marker, `.now-*` panel. `index.css`: login.
- `index.html`: login markup (same ids), Home order. `app.js` `renderHomeAttention`: draws the panel.
- Login plants sway slowly as if under water, the ground line moves like a water surface, plants bend away from
  the mouse or finger, and a click or tap sends a ripple (owner, 2026-12-30): our own small script, no library.
  Still when the device asks for less motion; pause button (WCAG 2.2.2), remembered per browser; stops in a
  hidden tab and once the person is logged in. MapAnything (photos to 3D) does not apply.
- Google Play link (owner, 2026-12-30): a card on Home under "Get set up", not on login, opens
  `https://play.google.com/store/apps/details?id=in.sirahdigital.wasi` in a new tab (live, checked 2026-12-30).
  Hidden inside the Android app (existing Android check at the top of `app.js`). Plain button, not Google's badge.
- `charts.js`: tokens only.
- Fonts: Inter (already loaded) and Newsreader.

## Decisions for the owner
- D1 (built as proposed): a chat that needs a person and is unassigned is counted today in both numbers.
  Proposed: count it once, under "needs a person".
- D2 (built as proposed): admin panel and public site keep today's look for now. Proposed: yes.

## Impact map
| Touches | Could break |
|---|---|
| `breakpoints.css`, `design-system.css` | every CRM page in both themes; admin and site must not change |
| Login markup | Google login, team login, show password, forgot password, every UI test that logs in |
| `renderHomeAttention` | Agent view, undelivered login codes, needs-a-person alert counts |
| Light sidebar | badges, Locked/Soon tags, phone menu |
| Head script | `marketingBrand`, `themeAndVisualRefresh`, `designSystemPhase1` tests |

## Edge cases
- One leaf at 0: pale leaf showing 0. Both 0 with other items: list only. Nothing waiting: "all caught up".
- Counts of 100 or more; more login codes than fit; Agents, Instagram-only and API-only accounts.
- Tour invite, setup assistant, renewal banner, failed numbers, slow fonts, 320px phones, reduced motion.

## Acceptance criteria
1. Login: every current function works in both themes at 320, 375, 768, 1366 and 1440px.
1a. Google Play card shows on Home in a browser, not on login, and never inside the Android app.
2. Home shows the leaf panel first; no chat is counted twice (the Unassigned queue still lists chats that need a person).
3. Every CRM page and dialog: zero axe A/AA violations, no sideways scroll, both themes.
4. Admin and public site look the same before and after (screenshot comparison).
5. Existing tests pass; a test changes only where it asserts the old look, with the reason recorded.

## Build order (each: tests, docs, commit, push)
1. Theme tokens and sidebar, checked on every CRM page. 2. Login. 3. Home and leaf panel. 4. Fix-ups, full regression.
Deploy only when the owner asks.
