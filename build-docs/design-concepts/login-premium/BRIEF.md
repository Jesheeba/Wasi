# Wasi login page: premium, minimal (HTML design only)

Reader of the result: the owner (not technical). They must open it and feel "how elegant".

## What was rejected, and why
1. Leaves and plants: not professional.
2. Split panel with a plain form: "basic".
3. 25 floating 3D chat bubbles behind the form: congested, disturbing, the form had to fight for attention.

## Reference: the sister products (screenshots in `ref/sheet.png` of the scratchpad, path given to you)
DifAi, NUSI, Auratel, Sirah Digital all do the same thing: a lot of empty space, one strong headline, exactly ONE
beautifully made object (a coin, flowing fine lines, a dotted S). Take the restraint and the craft, not their colours.

## Rules
- The page is only a login page. Nothing sells, no feature lists, no statistics, no testimonials, no invented facts.
- One idea, made extremely well. If an element can go, it goes. No congestion at any size. Nothing overlaps the form.
- Wasi design system only: link the REAL files, do not copy or change them:
  `../../../../breakpoints.css`, `../../../../index.css`, `../../../../design-system.css` (order as in `index.html`).
  Colours only through existing tokens (`var(--...)`), including the existing `--night*` ones; mix with `color-mix` when
  a tint is needed. No new hue: no gold, no blue, no purple. Fonts: Instrument Serif for display (`--font-display`), Inter for the rest.
  Use `.btn-primary`, `.form-input`, `.form-label`, `.theme-icon-btn` as they are; you may size them for this page.
- The feel is Wasi's deep dark green. Light and dark theme must both look finished (`<html data-theme="light|dark">`).
- No leaf, plant or flower. The small logo stays as it is (copy the svg from `#auth-view` in `index.html`); do not enlarge the logo into decoration, it reads as leaves.
- Does not look like WhatsApp itself.
- Motion: at most one thing moves, slowly, in a way you notice only after a few seconds. It never sits behind text or fields.
  Still under `prefers-reduced-motion`. A small "Pause motion" control if it loops.
- Plain simple English, short. No em dashes. No "AI-powered" type phrases.

## Must contain (same ids and features as `#auth-view` in `index.html`)
Logo, theme button, greeting, "Continue with Google" (draw a realistic stand-in, 40px high, pill), "or", email, password with
show/hide, Forgot password?, Log in, "New to Wasi? Sign up", "Log in as a team member" (switches to Organization ID + email +
password + "Back to owner login", in place, page does not jump), an error state ("Email or password is not correct.") in the
form, footer Privacy / Terms / Help.

## Quality bar
- Works with no scroll at 1440x900 and 1366x768; good at 1920x1080, 1024x768, 390x844, 320x640. No sideways scroll.
- Phone: form visible without scrolling at 390x844, the object becomes a small quiet part of the top or goes away.
- Text contrast 4.5:1 or more; visible focus; labels real; 44px touch targets on phones; fields 16px on phones.
- One self-contained `index.html` in your folder (inline style and script, no libraries, no network except nothing).
- URL switches for review: `?theme=dark`, `?form=team`, `?error=1`, `?still=1` (motion frozen at its best frame).
