# Design brief: login screen + Home dashboard (2026-12-30)

## Goal
The owner wants a new theme and UI design for the login screen and the dashboard people land on.
Three designers each make one distinct, working HTML concept. The owner picks one; only then is app code changed.

## Product and people
Wasi is a WhatsApp Business CRM for Indian small businesses (coaching institutes, shops, clinics).
Owners and staff open it daily, often on mid-range phones. Plain English, simple words.

## What is wrong today (see `current/*.png`)
- Login: two unrelated halves, generic megaphone art with a pink play button, "Welcome Back to Smart
  Conversations", "Forget Password ?", "Login"/"Log In" mixed. The pale panel does not match the deep green app.
- Home: same-weight sections stacked in a column, no focal point, "Needs you now" does not stand out,
  long heavy sidebar.
- `current/home-*` has no account data, so its cards look empty. That is the capture, not a design fault.

## Deliver, in your own folder
- `login.html`, `home.html`, `theme.css` (tokens first), optional small inline JS. Nothing else needed to open them.
- `NOTES.md`, at most 40 lines: the idea, token table, fonts, what changes in the real app, risks.
- `?theme=light|dark` must set `html[data-theme]`; also a working theme button.
- Both themes, at 1440x900 and 375x812.

## Must keep (function)
- Login: logo, Continue with Google (Google draws its own button: reserve a 40px slot, it can be hidden), email,
  password with show/hide, forgot password, Log in, sign up link, team member login (adds an "Organization ID"
  field) and back, an error state, a loading state.
- Home, in the app shell: sidebar with every nav item and group in `index.html` (`#sidebar`), badges (count, Locked,
  Soon), help and theme buttons, account item; greeting; Needs you now; setup checklist; 7/30/90 day switch;
  number tiles; messages-sent chart; did-they-arrive chart; message costs; daily sending limit; recent campaigns.
  Read `#view-home` in `index.html` and the Home render code in `app.js` (search `home-`) for the real content.
- Sample data only, believable, marked "Sample data" in a small corner tag. No real client names.

## Rules
- Keep the Wasi logo (two leaves) and green as the recognisable brand colour. The rest of the theme may change.
- Owner has rejected: gold accents, and anything that "looks exactly like WhatsApp" (teal).
- No fake testimonials, customer counts, partner badges, AI-gradient blobs or stock 3D art. No product claims
  you cannot find in the code.
- WCAG 2.2 AA: 4.5:1 text, visible focus, labelled fields, 24px minimum targets (44px on phone), reduced motion.
- Charts: zero baseline, no second axis, no colour-only meaning.
- Must be buildable in plain CSS + vanilla JS on the existing token names in `breakpoints.css`. No framework.
  Google Fonts allowed, at most two families.

## Working rules
- Write only inside your own folder. Do not edit app files, other concepts, git, or any database. Do not start the app server.
- Check with `node build-docs/design-concepts/login-dashboard/shoot.js <your folder>` (runs all 8 combinations at once).
  Look at the images yourself, fix, repeat. Finish with overflowPx 0, no errors, no axe violations.
- Keep commands fast: run independent ones at the same time and keep any checking script to about a minute, but never
  skip a check to save time. Stop only processes you started.
