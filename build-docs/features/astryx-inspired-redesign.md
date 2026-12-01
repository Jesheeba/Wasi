# Astryx-inspired visual refresh + dark mode

Requested 2026-11-30: take inspiration from Meta's Astryx design system
(github.com/meta/astryx) without copying it; keep Wasi's identity and brand
colours; clean buttons, neat tables, proper spacing, good typography;
consistent dashboard, list, detail and form pages; add dark mode.

## Purpose
- Wasi had three stacked redesign layers (index.css, breakpoints.css tokens,
  design-system.css). Most colours were tokens, but ~230 hardcoded colours
  and mixed control heights (38/40/42px, pill vs 8px buttons) made pages feel
  assembled rather than designed, and blocked any dark mode.

## What we took from Astryx (principles, not code)
Astryx is React + StyleX; Wasi is vanilla CSS, so nothing is imported.
- **Semantic tokens, light/dark pairs**: surface / body / card / muted,
  text primary / secondary / disabled, translucent borders. A theme is only
  a set of custom-property overrides (its "customize without wrapping").
- **Shape by role** (shape-relationships): inner 6px, element 8px, container
  12px, page/modal 16px.
- **Control rhythm**: one control height family (sm 32, md 36; 40-44 on
  touch widths), shared by buttons and inputs so rows align.
- **Emphasis stays scarce** (color-emphasis DR3): one filled primary per
  group; secondary is a quiet bordered surface; ghost is transparent.
- **Quiet depth** (elevation DR2/DR3): cards use a hairline edge, no shadow;
  only floating layers (menus, modals, toasts) get shadow.
- **Type roles**: 14px body, ~1.2 ratio; tables use sentence-case secondary
  headers (not shouting uppercase), tabular numbers.

## What stays Wasi
- Brand green #4AC959, dark #143518, Inter UI / Poppins wordmark, the
  WhatsApp-native chat bubbles and wallpaper, sidebar layout, all copy.
- Primary fill uses a deeper step of the same green (#1D7F34) so white text
  passes WCAG AA (bright #4AC959 with white text is 2.2:1). Bright green
  stays the accent: active nav, focus, logo, badges, progress.

## Architecture
- `breakpoints.css` (loaded first on every surface): token layer. Adds
  `html[data-theme="dark"]` overrides for every Wasi token plus the legacy
  index.css names (`--text-main`, `--border-light`, ...). Higher specificity
  than `:root`, so it wins over index.css's own `:root` block.
- `design-system.css` (loaded last): component refresh in place. No class
  renamed, so every JS hook and Playwright selector keeps working.
- `index.css`, `admin/admin.css`, inline styles in `index.html`/`app.js`:
  hardcoded surface/text colours replaced with tokens.
- Theme switch: a tiny inline `<head>` script in `index.html` and
  `admin/index.html` applies `localStorage['wasi-theme']` (light | dark |
  system) before first paint (no flash), exposes `window.wasiTheme`, and
  wires any `[data-theme-toggle]` button. The button is one icon in the top
  corner of the sidebar header (sun / moon / monitor = current choice),
  moved there from the sidebar footer at the owner request (2026-12-01).
  Not top-right of the page: every page puts its primary actions there. Default is **light** (no surprise
  for existing users); System follows the OS. Same origin, so the choice is
  shared by CRM and admin.
- Flow editor iframe (same origin) reads the same key.

## Impact map
| Area | Touched | Could break |
|---|---|---|
| breakpoints.css | token values + dark block | every surface's colours |
| design-system.css | buttons, inputs, tables, cards, badges, tabs, modals, sidebar | control sizes, row layout |
| index.css / admin.css | hex -> tokens | contrast on brand buttons |
| index.html / admin/index.html | head script, toggle button, inline colours | first paint, sidebar layout |
| app.js / admin/app.js | inline colours in rendered HTML, Chart.js colours | badges, charts |
| flow-editor | dark tokens | iframe look |
| marketing | not touched (public brand site, Poppins, own palette) | - |
| server / API / DB | none | - |

## Edge cases
- localStorage blocked (privacy mode): script catches, falls back to light.
- Invalid stored value: treated as light.
- System mode + OS switches while open: `matchMedia` change listener re-applies.
- Charts (admin Statistics) read colours at render time; re-render on theme
  change is not needed for correctness, axes use token colours on next draw.
- Printing: no dark print (print uses light via `@media print` reset).
- WhatsApp previews keep WhatsApp's own dark palette in dark mode.

## Acceptance criteria
1. Light mode: every page keeps working; buttons/inputs share 36px height;
   tables have sentence-case headers; cards hairline, no shadow.
2. Primary button text passes 4.5:1 in light and dark.
3. Toggle cycles Light -> Dark -> System, persists across reload, applies
   before first paint, is keyboard reachable and labelled, on CRM and admin.
4. Dark mode: no white surface blocks in the app shell, chat, contacts,
   campaigns, templates, settings, admin dashboard, clients, client detail.
5. No API, DB or auth changes.
