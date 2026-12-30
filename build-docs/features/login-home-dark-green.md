# Login and Home: dark green, no leaves (2026-12-30)

**Status:** built and tested locally on branch `login-home-dark-green`. Waiting for the owner's yes before it goes to master or live. Replaces the look in `calm-theme.md`; other pages are unchanged.

**Why:** the owner's team did not like the leaves and wanted a professional look that matches the design system and the website, in dark green.

## Design
- **Login** is the twin of the signup page: dark green panel (website headline, faint doodles, a labelled sample inbox) beside a plain form. Phone: short panel on top, form as a sheet. Nothing moves, so no pause button.
- **Home "Needs you now"**: solid dark green panel (the menu's green), one number tile per queue. "Need a person" is bright green when above zero. Other jobs are rows below. Empty state: a tick.
- **Get set up**: six-part progress bar.
- The logo keeps its two leaves; it is the brand mark.
- Tokens `--night*` in `breakpoints.css`, same values as `marketing/site.css`. No colours in the login or Home rules.

## Impact
- Removed: `login-meadow.js`, its route and Dockerfile entry, `--leaf-*`, `--now-bg`.
- Same ids for forms and Home sections; `#home-setup-sprig` is now `#home-setup-steps`.
- Chat doodles unchanged. No API or database change.

## Acceptance (`server/test/calmTheme.test.js`, `doodleBackground`, `homeDashboard`)
- AC1 login: panel beside the form on a computer, above on a phone, both themes, no movement, no sideways scroll from 320px, Log in on the first phone screen.
- AC2 Home: each chat counted once, each tile opens its queue, zero is quiet, empty state.
- AC3 Home never scrolls sideways. AC4 only shared tokens.
