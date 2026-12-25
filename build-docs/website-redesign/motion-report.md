# Motion and 3D report - Wasi public website

Researched 2026-12-25. Evidence tags: **[S]** seen or measured by me today (Chrome at 1044x710, or curl), **[R]** read in the cited source, **[I]** my inference or recommendation. Sizes are my own `curl | gzip -9` of the jsDelivr file unless tagged otherwise; versions are npm `latest` today.

## 0. Verdict

- **Stack:** native CSS motion + about 5 KB of our own vanilla JS. No animation library at launch, no WebGL on phones. [I]
- **3D:** two moments. (1) Hero: real HTML message bubbles in depth, using CSS 3D transforms. (2) One pre-rendered 3D object, shipped as a poster + short video. [I]
- **Fix first:** production sends our CSS and JS uncompressed with `Cache-Control: max-age=0` [S]. The 3 stylesheets are 146 KB on the wire and would be about 33 KB gzipped. No animation choice matters as much on 4G.
- **Brief vs code:** the brief says emerald + antique gold + ivory. The tokens no longer do: `breakpoints.css:244-265` sets white canvas, green `#4AC959`, forest `#143518`, and its comment says "No teal, no gold". Decide this before any 3D asset is rendered, because a render bakes the colours in.

### Current site baseline [S]
| Item | Measured | Action |
|---|---|---|
| CSS over the wire | 85.6 + 15.1 + 45.5 KB, not compressed | nginx: add `text/css application/javascript image/svg+xml` to `gzip_types` |
| Caching | `max-age=0` on CSS | versioned URLs (`?v=`) + `max-age=31536000, immutable` |
| Icons | Lucide full UMD from unpkg, 105 KB gz | inline the few SVGs used; saves more than GSAP + ScrollTrigger + Lenis cost together |
| Fonts | Google Fonts, 2 extra origins | self-host 2 woff2 subsets, preload the headline font |
| Motion | only 0.15-0.2 s hover transitions; reduced-motion rule kills `transition` but not `animation` (marketing.css:431) | rewrite the rule (section 5) |

## 1. What makes those sites feel expensive

| Site | What is there today | Evidence |
|---|---|---|
| Stripe | One WebGL ribbon in the hero, 4 canvases on the page in total, everything else calm. h1 42.6 px / weight 300 / -0.02em. Headline is one long sentence, first part dark, rest muted. ~1.4 MB script transferred | [S] stripe.com/en-in |
| Linear | No canvas, no video. h1 44/44 px, -0.01em, weight 590. Two-tone h2 (white line, grey line). Hero is the real product UI, cropped by the fold. Hairline dividers, one white button | [S] linear.app/homepage |
| Vercel | One canvas: the logo triangle with a light behind it. h1 64/64 px, **-0.06em** | [S] vercel.com/home |
| Raycast | One full-bleed canvas (red light streaks) on near-black. h1 64/64 px, -0.02em, weight 600 | [S] raycast.com |
| Fin (Intercom) | Serif h1 80/76 px, weight 300, -0.046em on ivory; one glossy orange 3D ribbon object, half cropped; 2 videos and **zero canvases**, so the object is most likely pre-rendered | [S] fin.ai; "pre-rendered" is [I] |
| Notion | Sans h1 80/80 px centred, product window in a textured frame, 1 video | [S] notion.com |
| Anthropic | Serif body-size headline (34.6/45 px) on ivory, one large film; almost no motion | [S] anthropic.com |
| Framer | Real editor UI as the hero, black, 2-line h1 | [S] framer.com |
| GitHub | Hero needed over 4 s to appear on my connection; has "Pause animation", "Pause activity", "Play video" buttons | [S] github.com/home |
| Apple | iPhone overview page (India) has a "Play Hero gallery" control; its stylesheets repeat `cubic-bezier(0.4,0,0.6,1)` 194 times. The page had not painted when I captured it, so its look is not assessed | [S] apple.com/in/iphone |
| OpenAI | Only its CSS was read (`cubic-bezier(.4,0,.2,1)`), not viewed | [S] |

**Principles to copy**
1. **One signature moment, then restraint.** Every hero viewed has exactly one unusual visual. The rest is type, hairlines and product.
2. **Big, tight, few words.** Desktop h1 64-80 px, line-height 0.95-1.0, tracking -0.02 to -0.05em. For Instrument Serif use `clamp(2.75rem, 7vw, 5.25rem)`, line-height 1.0, -0.02em. [I]
3. **Two-tone headline**: claim in ink, consequence in muted ink (Stripe, Linear). Free, and works with our tokens.
4. **Product UI is the hero image**, cropped by the fold so people scroll (Linear, Notion, Framer).
5. **Space**: 120-160 px between sections on desktop, 72-88 px on phones; one idea per section. [I]
6. **One primary button per screen**, the second is quiet.
7. **Edges, not shadows**: 1 px hairlines and one deep shadow for the product window only. We already have `--shadow-window`.
8. **Scroll tells the product's story**, not decoration: Linear lays out Intake > Plan > Build > Review as connected steps [S].
9. **One easing family.** Seen in their CSS: Stripe `(.25,1,.5,1)`, Vercel `(.16,1,.3,1)`, Fin `(.33,0,.25,1)`, GitHub `(.22,1,.36,1)`, Apple `(.4,0,.6,1)`. All fast start, long settle, no bounce on layout.

**Motion tokens to add** (we have `--ease`, `--dur-fast: 120ms`, `--dur-med: 220ms`) [I]
| Token | Value | Use |
|---|---|---|
| `--ease-out-expo` | `cubic-bezier(.16,1,.3,1)` | entrances, hero |
| `--ease-in-out` | `cubic-bezier(.4,0,.6,1)` | things moving A to B |
| `--ease-spring` | short `linear()` curve, max 4% overshoot | bubble pop and ticks only |
| `--dur-slow` / `--dur-scene` | 480 ms / 900 ms | reveals / hero layers |
| stagger | 60 ms, max 6 items | lists |
| travel | 12-24 px, never more | reveals |

## 2. Techniques menu

Mobile browsers in India, Nov 2026: Chrome 90.7%, Opera 4.2%, Safari 2.9%, UC 1.1%, Samsung 0.7%, Firefox 0.2% [R: StatCounter]. Chromium-first features reach nearly everyone, but Opera's share may include Opera Mini, which would only see the static page [I].

| Technique | Good for | Version, gzip | Licence | Support | No bundler? | Mobile risk | For us |
|---|---|---|---|---|---|---|---|
| **CSS scroll-driven animations** (`animation-timeline: view()`) | reveals, line drawing, progress | 0 KB | platform | Chrome 115, Safari 26, Firefox 159 (Oct 2026), Samsung 23 [R: MDN data 8.1.14] | yes | low: can run off the main thread [R: Chrome docs] if only transform/opacity | **Use** inside `@supports` |
| **View Transitions** | landing to pricing to signup | 0 KB | platform | same page: Chrome 111, Safari 18, Firefox 144. Between pages: Chrome 126, Safari 18.2, Firefox 162 | yes, one CSS rule | low | **Use** |
| **CSS 3D transforms** | hero depth, tilts, layered UI | 0 KB | platform | all | yes | medium: every layer costs GPU memory; keep 8 or fewer | **Use** (moment 1) |
| **Web Animations API + IntersectionObserver** | sequencing, pause, start in view | 0 KB + our code | platform | all | yes | low | **Use** |
| **Pre-rendered video** | one glossy 3D object | 0 KB JS, 300-900 KB media | ours | all | yes | low CPU, costs data | **Use** (moment 2) |
| Image sequence scrubbed by scroll | Apple-style turn | several MB (estimate) | ours | all | yes | high: data, decode memory | Avoid |
| **GSAP + ScrollTrigger** | pinned, long timelines | 3.15.1; 28.4 + 18.0 KB (DrawSVG +2.2) | "Standard" no-charge licence: commercial use free, all plugins included; barred only in no-code animation builders that compete with Webflow [R] | all | yes, UMD | medium: main thread, pinning on phones | **Maybe**: only if a pinned chapter cannot be done in CSS |
| Lenis | smooth wheel scroll | 1.3.32; 7.0 KB | MIT | all | yes | overrides native scrolling | **Avoid**: hurts low-end scrolling and expectations [I] |
| Motion | JS animation, springs | 15.0.3; 72 KB full UMD; mini `animate()` 3.2 KB [R: vendor] | MIT | all | yes, global `Motion` | low | Maybe (mini only); WAAPI covers our needs |
| Anime.js | same | 5.1.0; 45.6 KB UMD | MIT | all | yes | low | Avoid, no added value here |
| three.js | full 3D scenes | 0.188.0; 91.5 + 106.4 = **198 KB** minified, not tree-shaken | MIT | WebGL2 | yes, ES modules + import map | high: JS parse, GPU, battery | **Avoid** |
| OGL | one small WebGL scene or shader | 1.0.11; 39 KB whole library | Unlicense | WebGL | yes, ES module | medium | Maybe: phase 2, desktop only |
| Paper Shaders | ready-made gradients | 0.0.84 (pre-1.0); 66 KB whole library | Apache-2.0 | WebGL2 | yes | medium: constant GPU use | Avoid; a raw shader is 2-3 KB [I] |
| Spline | designer-made 3D | viewer 2.0.259; **1.14 MB** gz | npm shows no licence; watermark on Free, removed from Hobby $12-15/mo [R] | WebGPU, falls back to WebGL [R] | yes, one tag | very high | **Avoid** live; fine as a design tool to render moment 2 |
| Rive | interactive illustration with states | canvas-lite 2.61.0; 125 KB JS + 388 KB wasm | MIT runtime; editor $9/seat/mo to export without a splash screen [R] | all | yes | medium: about 0.5 MB before art | Avoid |
| Lottie | small icon loops | lottie-web 5.13.0, light 46 KB; dotLottie 0.85.0, 33 KB JS + 491 KB wasm | MIT | all | yes | medium | Avoid; SVG + CSS does our icons |
| WebGL shader gradient | moving light background | 2-5 KB hand-written [I] | ours | WebGL | yes | medium: full-screen fragment work every frame | Avoid at launch; use a static gradient image |

## 3. 3D budget: 2 moments, 1 per screen, 0 WebGL at launch

| | Moment 1: "Every chat, one line" (hero) | Moment 2: "The counter that never closes" (before the final call to action) |
|---|---|---|
| What | 6-8 real message bubbles float at 3 depths, then settle into the Wasi inbox window as one ordered list | one rendered object: a small shop counter with a phone, a chat bubble and a "delivered" tick in brand material, slow 15-degree turn |
| How | `perspective: 1200px`, `translate3d` + `rotateY` up to 12 degrees; text stays text | made in Blender or Spline, exported as AVIF poster + 5 s silent MP4/WebM |
| Cost | under 3 KB CSS/JS | poster 60 KB or less, video 450 KB (phone) / 900 KB (desktop) |
| Phone | 4 bubbles, no tilt, one 900 ms settle, then still | poster; video only if checks below pass |
| Reduced motion | final settled layout from the first frame | poster only |
| No WebGL | not needed | not needed |
| Data saver | same (no download) | `navigator.connection.saveData` (Chromium only [R]) = poster |
| Low-end | `deviceMemory <= 4` (Chromium only [R]) or `hardwareConcurrency <= 4` = phone version | poster |
| No JS | static final state (never start hidden without JS) | poster |

Optional phase 2: an OGL version of moment 1 for desktop pointers only, and only if real-user LCP and INP stay in budget. Why this restraint is safe: Fin's glossy object is on a page with no canvas [S], and Linear has neither canvas nor video [S].

If WebGL is ever added, copy Stripe's globe practice [R]: set a 60 fps bar with a static-image fallback, switch `antialias` off (their decisive fix), pause during scroll. Also cap `devicePixelRatio` at 1.5 and handle `webglcontextlost`.

## 4. Performance budget and loading

Test device: Galaxy A24 / A16 4G class at 9 Mbps down, 100 ms RTT, the 2026 p75 baseline [R: Alex Russell]. His 3-second budget for a JS-light page is 2.0 MiB in total and 0.3 MiB JS, or about 1.5 MiB with four connections. Ours is far tighter on purpose.

| Metric | "Good" limit [R: web.dev] | Our target (phone, p75) [I] |
|---|---|---|
| LCP | 2.5 s | **1.8 s**, and the LCP element is the h1 text or hero HTML, never a video |
| INP | 200 ms | **100 ms** |
| CLS | 0.1 | **0.02** (sizes reserved for all media, font fallback with `size-adjust`) |
| JS on landing page | - | **30 KB gz** total, motion part 5 KB |
| CSS | - | 40 KB gz |
| Fonts | - | 2 files, 70 KB |
| First view, all bytes | - | 250 KB phone, 450 KB desktop |
| Full page scrolled | - | 1.0 MB phone, 2.0 MB desktop |
| Frame rate | - | 60 fps on the test phone; if frames stay over 24 ms for 1 s, drop to the static version |
| GPU | - | 8 or fewer promoted layers in view; no animated `filter`, `backdrop-filter` or `box-shadow` |
| Long tasks | - | none over 50 ms caused by motion |

**Loading order**
1. HTML paints the finished layout: h1 never fades in from 0 opacity (that delays LCP).
2. Inline critical CSS, preload the headline font, `defer` one motion file.
3. Hero settle starts after `document.fonts.ready` or 600 ms, whichever is first.
4. Everything else starts from one shared IntersectionObserver (threshold about 0.35).
5. Video: `<video muted playsinline preload="none" poster>`; source attached 400 px before view, only if data saver is off, motion is allowed and `effectiveType` is `4g`.
6. Pause offscreen (observer) and on `visibilitychange`. Nothing loops outside the viewport.
7. Animate only `transform`, `opacity`, `clip-path` and `stroke-dashoffset` (small SVGs; this one repaints).

## 5. Accessibility rules

| Rule | Basis | What we do |
|---|---|---|
| Pause, stop, hide | WCAG 2.2.2 (A): motion that starts by itself, lasts over 5 s and runs beside other content needs a way to pause, stop or hide it [R] | **Everything automatic ends within 5 s and does not loop.** Any exception gets a visible Pause button, at least 24x24 px, `aria-pressed`, like GitHub [S] |
| Flashing | WCAG 2.3.1 (A): no more than 3 flashes in a second [R] | no flashes; ticks change colour once |
| Motion from interaction | WCAG 2.3.3 (AAA): interaction-triggered motion can be turned off unless essential; parallax is the named example [R] | meet it anyway; no parallax over 24 px |
| Reduced motion | sufficient technique C39 [R] | write motion **inside** `@media (prefers-reduced-motion: no-preference)`, so still is the default. JS checks `matchMedia` and listens for changes |
| Meaning | - | the story reads from the static page; the visual is `role="img"` with a label, or real text with decoration `aria-hidden` |
| Focus | 2.4.11 | no focusable element inside a moving layer; tabbing into a scene finishes it |
| Scrolling | - | no scroll-jacking; a pinned chapter lasts at most 1.5 screens and never on phones |
| Contrast | 1.4.3 | axe runs on the final state **and** mid-animation; text over video needs a solid panel |
| Autoplay sound | 1.4.2 | none, ever |

Tests to add: (a) with reduced motion emulated, `document.getAnimations()` has nothing running; (b) with JS off, all content is visible; (c) after 6 s idle, nothing is still running unless a Pause button is in view.

## 6. Ideas for this product, ranked (impact / effort, 1-5)

All demo content must be labelled as sample data, as the current mock already is.

| # | Idea | What the visitor understands | Technique | Impact | Effort |
|---|---|---|---|---|---|
| 1 | **Messages settle into one inbox** (3D moment 1): loose bubbles in English, Tamil and Hindi line up inside the Wasi window | "my chaos becomes one list" | CSS 3D + WAAPI | 5 | 3 |
| 2 | **Ticks turn blue.** A campaign grid of 60 small bubbles: one tick, two ticks, then blue spreads unevenly; counters follow; a few stay grey and one is marked "opted out, skipped" | sent, delivered, read, and honest reporting | SVG symbols + CSS stagger | 5 | 2 |
| 3 | **The flow draws itself** while scrolling: keyword > question > condition > Yes/No, and a message dot travels the finished path as the phone beside it shows the same chat | automation without reading | SVG `stroke-dashoffset` + `offset-path` + `view()` | 5 | 3 |
| 4 | **11:47 pm.** A clock and warm-to-night tint; a customer asks the fee; the assistant answers from the shop's own information, then hands a harder question to a person with "needs a person" | what the AI does and where it stops | `view()` + our bubble component | 5 | 3 |
| 5 | **Try it yourself**: visitor taps one of 3 replies in the phone and the inbox beside it reacts live (tag added, stage moved). Scripted, sends nothing | product feel with no signup | 2-3 KB vanilla JS | 5 | 4 |
| 6 | **Product window opens on scroll**: starts tilted 10 degrees and cropped, lands flat and sharp | premium first scroll | CSS `view()`, 10 lines | 4 | 1 |
| 7 | **The counter that never closes** (3D moment 2) | warmth, India, small business | poster + video | 4 | 4 |
| 8 | **Template to phone**: `{{name}}` and `{{amount}}` lift out of the template and drop into the finished message | personalised templates | FLIP with WAAPI | 4 | 2 |
| 9 | **Morph to signup**: the chosen price card becomes the plan summary on the signup page | continuity, trust near payment | cross-page View Transition | 3 | 1 |
| 10 | **Paper to inbox**: visiting card, notebook line and CSV row fold into contact rows; duplicates merge into one | import and one contact per number | CSS 3D fold | 3 | 3 |
| 11 | **Call bar**: a WhatsApp call rings in the corner of the browser mock and is answered with one click | calling in the browser | CSS + JS | 3 | 2 |
| 12 | **Tick as micro-feedback**: buttons and form success draw the double tick once (240 ms) | brand detail everywhere | SVG | 3 | 1 |

**Build order:** 6, 2, 12, 9 (cheap, visible), then 1, 3, 4, then 5, 8; 7 when the colour decision is made; 10 and 11 optional.

**Limits per page:** one signature scene, 3-4 story scenes, micro-feedback. If two scenes are visible together, one must be still.

**Avoid:** floating blobs, spinning globes and dotted world maps, generic frosted-glass cards, purple-blue AI gradients and sparkles, 3D robots, a particle field that forms a logo, endless logo marquees, typewriter headlines, counters running up to unproven numbers, cursor trails, scroll-jacking, the same fade-up on every block, a green phone floating at 30 degrees, and any use of WhatsApp's logo as a 3D ornament (Meta brand rules not checked, treat as not allowed).

## 7. facebookresearch/map-anything: honest assessment

**What it is** [R: README, model card, paper]: a PyTorch model that turns photos of a real place into a metric 3D point map with camera positions. It is a computer-vision research tool. It is **not** a website, animation or UI library, and nothing in it runs in a browser.

| Fact | Finding | Evidence |
|---|---|---|
| Code licence | Apache-2.0 | [R] README |
| `facebook/map-anything` | CC-BY-NC 4.0: **not usable** on a commercial site | [R] README |
| `facebook/map-anything-apache` | Apache-2.0, commercial use allowed, released 20 Jan 2026 | [R] Hugging Face |
| Quality of the Apache version | trained on 6 datasets instead of 13; authors "observe a decrease in performance"; exact figure only in a chart, not read | [R] paper |
| Size | about 1B parameters, weights file 4.91 GB | [S] HF file list |
| Hardware | authors profiled on an H200 140 GB GPU; "up to 2000 views on 140 GB". No small-GPU figure given in text. Expect a rented NVIDIA GPU for 10-40 photos; VRAM need **unverified** | [R] / [I] |
| Output | point maps, GLB export, COLMAP export (then usable for Gaussian splats with gsplat 1.3.0) | [R] README |
| Detail | trained at a longest side of 518 px, one 3D point per pixel | [R] paper |
| Known limits | no moving scenes; no handling of noisy geometry input | [R] paper |

**The one worthwhile use:** an offline point cloud of a real shop counter in Coimbatore or Chennai, drawn in brand green on the forest colour, as moment 2. It is real and Indian, not stock art.
- Output size (arithmetic): 20 photos at 518x518 give about 5.4 million points, far too heavy. Cut to 80,000 points at 6 bytes position + 3 bytes colour = about 0.7 MB raw, plus a WebGL viewer (39 KB with OGL). **Better: render the turn to the same 450 KB video and ship no 3D at all.**
- Quality risk, high [I]: glass counters, steel, plastic packets, mirrors and tube lights are hard cases for photo reconstruction; expect holes and floating specks. A sparse "dots" style hides some of it, a realistic style does not.
- Work [I]: 1-2 days for photos, GPU rental, clean-up and render, with a real chance it is thrown away.
- Consent: written permission from the shop owner; no faces, phone numbers or third-party brands in the photos.

**Recommendation:** do not make it part of the site's stack. The redesign does not need it. If the owner wants to use it, run one time-boxed experiment with the **Apache weights only**, output a video, and use it only if it beats a Blender or Spline render side by side. Plain photogrammetry, a phone LiDAR scan or a simple modelled counter are safer routes to the same picture.

## 8. Not verified

- Real frame rates on a mid-range Android phone: nothing was built or profiled.
- GitHub and Apple heroes had not painted at capture; I only have their markup and CSS.
- Media sizes in sections 3-4 are targets, not encoded files.
- Whether Fin's object is video, and whether Meta's brand rules restrict chat-bubble or tick artwork.
- Safari's rendering of our intended scroll timelines (data table only, no test).

## Sources

- Sites viewed: https://stripe.com/en-in, https://linear.app/homepage, https://vercel.com/home, https://www.raycast.com, https://fin.ai, https://www.notion.com, https://www.anthropic.com, https://www.framer.com, https://github.com/home, https://www.apple.com/in/iphone/ (CSS only: https://openai.com, https://www.apple.com/iphone/)
- Stripe globe: https://stripe.com/blog/globe
- Browser data: https://github.com/mdn/browser-compat-data (npm 8.1.14); https://developer.chrome.com/docs/css-ui/scroll-driven-animations
- India browsers: https://gs.statcounter.com/browser-market-share/mobile/india
- Vitals: https://web.dev/articles/vitals; device baseline: https://infrequently.org/2025/11/performance-inequality-gap-2026/
- WCAG: https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html, .../three-flashes-or-below-threshold.html, .../animation-from-interactions.html
- Licences and prices: https://gsap.com/community/standard-license/, https://motion.dev/docs/quick-start, https://spline.design/pricing, https://docs.spline.design/exporting-your-scene/web/exporting-as-code, https://rive.app/pricing
- Versions and sizes: https://registry.npmjs.org/, https://cdn.jsdelivr.net/npm/
- MapAnything: https://github.com/facebookresearch/map-anything, https://huggingface.co/facebook/map-anything-apache, https://arxiv.org/html/2509.13414
