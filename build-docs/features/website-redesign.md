# Public website redesign (approved 2026-12-25; whole homepage built, look approved, on master)

Research: `build-docs/website-redesign/{product,competitor,motion}-report.md`.
Third-party code stays outside this repo: `Desktop/wasi-website-research/`.

## Purpose
The site is static: 0 animations, one layout repeated (heading + cards), one drawn
inbox, no Instagram section, and about 20 claims the product does not support.
Goal: premium feel by showing the real product working, on Indian phones over 4G.
Out of scope: CRM/admin screens, signup logic, API, database, Wasi's brand colours.

## Version 2 of the homepage (2026-12-25, after "only 30% of my expectations")
Replaces the first hero and the "no live WebGL" rule below. Everything else still holds.
- Opening: hundreds of real-looking customer messages in 7 languages fly in real 3D (`marketing/bubbles.js`, hand-written WebGL2, no library), gather into the Wasi mark as you scroll, then the camera flies through into the product.
- The same 3D returns once, at the end. No other WebGL on the page.
- Whole homepage rebuilt: product demo, statement, flow story with a moving camera, Instagram, 600-tick campaign, feature tiles, keep the app, developers, steps, pricing, FAQ, ending.
- Motion keeps going, so there is a "Pause motion" button (replaces "stops within 5 s" in AC4). The opening is sticky on phones too; flow and Instagram stay unpinned there.
- No WebGL, data saver, low memory, reduced motion or no JS: a still background and the complete page. A slow device drops quality, then stops the motion.
- Page code: home.css + home.js + bubbles.js under 29 KB gzipped (28 before the send buttons, 26 before the Instagram demo; 10 for step 1).
- The "Switching providers" section is off the page until D4 is answered.

## Version 3 (2026-12-25, "make this bit better, connect to the users")
Four agents: WhatsApp providers (AiSensy, Interakt, Wati, Gallabox, DoubleTick, Zoko), Instagram providers (Chatfuel, LinkDM, respond.io, SleekFlow, Superchat, Kommo; Manychat blocked reading), a content writer (four shop-owner readers) and a design critic (7.8/10 before). Ideas used, no wording or artwork copied:
- Pick your business (coaching, clinic, saree shop, salon): customer, messages and answers change. All sample data.
- "You know these chats": three missed chats before the promise.
- Hero says who it is for and the lowest price. Developers moved below the FAQ.
- Instagram story is a saree seller; says Wasi never asks for the password.
- Campaigns: who is Likely / Unsure / Unlikely before, and the reason after.
- Steps show pieces of the product; pricing rows line up; "Two bills, both clear"; 8 FAQs from owners' real worries (number blocked, Instagram safety, robot replies, leaving).
- One page width and one heading scale everywhere.
- `Inter Fallback` font (Arial at Inter's width) and a scrim sized from the screen stop the loading jump.
Not built, needs the owner: "Ask us on WhatsApp" button (number and hours), what happens to a number after leaving, refund rule, D1 to D4.

## Demo, second pass (2026-12-25, "looks clustered", "add Instagram comment reply DM")
- One control: WhatsApp | Instagram, plus a menu for the business. The two rows of buttons are gone.
- What the customer can send sits at the foot of the phone; only what makes sense next is offered; locked while the bot answers.
- Instagram: comment on the post, public reply, one text-only DM, the customer answers, then buttons. Wasi shows the rule, the comment and the DM. No field is saved, because Instagram flows need a linked contact for that.
- Laptops: the phone stands beside the heading, so buttons, chat and inbox are on screen together.

## Instagram look, and no payment claims (2026-12-25, owner questions)
- The demo phone and the Instagram section now look like the Instagram app: post with icons, comments panel, message pop-up, DM. No Instagram logo.
- Every hint that a shop collects money is gone (UPI, COD, "paid"). Reason: `razorpayClient.createPaymentLink` uses Wasi's own Razorpay keys, so a customer's money reaches Wasi, not the shop. Tested. Put payment content back only once shops connect their own Razorpay account.

## Inner pages (2026-12-25, homepage look approved by the owner)
- Pages: signup, API reference, blog (index, topics, posts), templates (index, pages), privacy, terms, delete account, and the four account pages (reset, verify, invite, partner link).
- Files: `site.css` (shared look, split out of `home.css`), `pages.css`, `pages.js`, `signup-side.js`. `signup.js` is unchanged: the new side panel only reads the form.
- One header and footer: blog and template pages take theirs from `marketing/index.html` when built, so run `node server/scripts/blog/build.js` after changing either.
- Signup side panel: business name in a sample chat, then the monthly bill with GST and coupon, then what to keep ready. Plans can be picked from the keyboard. Partner signups keep the chat (their plan is not in `plans.js`).
- API reference: sample request with Send (sends nothing), find box over the contents, code blocks with language and Copy.
- Blog and template cards are drawn as messages; no stock pictures.
- Legal wording unchanged; only section ids and a contents list were added.
- About 390 lines of the old landing page's CSS removed from `marketing.css` (classes used nowhere).
- Edge cases: no JavaScript (content complete, no dead buttons), 320 px phones, very long names, reduced motion, a business name containing HTML (shown as text).
- Tests: `server/test/innerPages.test.js`.

## What we include (ranked)
| # | Item | Where | 3D? |
|---|---|---|---|
| 1 | WhatsApp + Instagram bubbles float at 3 depths, settle into the Wasi inbox | hero | yes, CSS 3D |
| 2 | Try it: tap a sample message, the phone, flow and inbox react (sample data, sends nothing) | hero, after 1 | no |
| 3 | Flow draws itself: keyword > buttons > saved answer > hand off to a person | pinned scroll story, desktop only | no |
| 4 | Campaign ticks turn blue, outcome bar fills, one failure opens its plain reason | campaigns | no |
| 5 | Comment > public reply + text DM > person replies > buttons | Instagram | no |
| 6 | Product window tilts flat on scroll | section openers | light tilt |
| 7 | Template variables drop into the finished message; live rule check | feature grid | no |
| 8 | Price card morphs into the signup summary; double-tick on success | pricing, buttons | no |
| 9 | "The counter that never closes": small 3D shop, pre-rendered poster + 5 s video | before final CTA | yes, video |

Not included: live WebGL/three.js/Spline, smooth-scroll libraries, blobs, globes, glass
cards, AI gradients, fake counters/logos/testimonials, AI-reply scenes (allowlisted),
Meta partner badges, auto-opening pop-ups.

MapAnything: photos to 3D geometry, Python + GPU; not a web tool. Not in the stack.
Optional for item 9 only, one time-boxed try from real shop photos, Apache weights only.

## Design system changes
- Keep: forest #143518, leaf greens, Inter + Instrument Serif, light/dark, no gold (owner 2026-12-01).
- Add motion tokens: `--ease-out-expo`, `--ease-in-out`, `--ease-spring`, `--dur-slow` 480ms, `--dur-scene` 900ms.
- Add display type step (h1 44-84px, line-height 1), two-tone headlines, 120-160px section spacing.
- Add dark forest "scene" band, product window, phone, bubble, tick and flow-node components.
- Replace equal card grids with a mixed-size grid; hairlines instead of shadows.
- Self-host fonts; inline the few icons used (drops Lucide, 105 KB).

## Homepage order
Hero > facts strip > flow story > Instagram > campaigns > mixed grid > keep your WhatsApp
Business app > developers > how it works > pricing > FAQ > final CTA.

## Architecture
- Same stack: static HTML/CSS/vanilla JS, no build step, no animation library.
- `marketing/index.html` rebuilt; `marketing/marketing.css` extended; new `marketing/home.css` and `marketing/home.js` (under 10 KB gzipped together).
- One IntersectionObserver starts scenes; CSS scroll timelines inside `@supports`.
- HTML ships the finished state, so no-JS, reduced motion and old browsers see a complete page.
- Fallback only if the flow story cannot be done in CSS: GSAP ScrollTrigger (46 KB gz, free commercially).

## Impact map
| Touches | Could break |
|---|---|
| `marketing.css` (shared by 10 pages + blog) | signup, legal, developers, blog, template pages layout |
| `breakpoints.css`/`design-system.css` (motion tokens only) | CRM/admin; additive names only |
| `plans.js` wording | signup plan picker, `instagramPlansUI.test.js` |
| FAQ, JSON-LD, `seo/llms.txt` | `seoAeo.test.js` (must match word for word) |
| Theme head script | must stay identical to the CRM copy (`marketingBrand.test.js`) |
| nginx gzip + cache | needs version numbers on every CSS/JS URL first, or visitors keep old files |

## Edge cases
Reduced motion; no JS; data saver; low-memory phone (static hero); tab hidden (pause);
theme switch mid-scene; keyboard focus into a scene; 375px width; Tamil/Hindi text length;
visitor scrolls past before a scene starts; video fails (poster stays).

## Acceptance criteria
1. Every claim on the site is backed by the product report; all wrong rows of its section 3 fixed.
2. LCP <= 1.8 s, INP <= 100 ms, CLS <= 0.02 on a throttled mid-range phone profile; JS <= 30 KB gz; first view <= 250 KB on phones.
3. Reduced motion: nothing animates, all content visible. No JS: all content visible.
4. Automatic motion stops within 5 s; no scroll-jacking; pinned scene never on phones.
5. axe: zero A/AA violations, light + dark, including mid-animation.
6. No horizontal overflow at 375, 768, 1440.
7. Mock UI uses real labels, invented people, and a "Sample data" note; its numbers add up.
8. Existing marketing, SEO, signup, partner and accessibility tests pass.

## Team
Lead (plan, design decisions, review), one developer (one hand keeps the style consistent),
design reviewer (screenshots against this doc), QA (tests, phone speed, accessibility, claims).

## Build order (each: tests > commit + push; deploy only on owner request)
0. Truth + speed: correct the wrong claims, compression, caching, fonts, icons.
1. Look preview: design tokens, hero (1, 2) and flow story (3), shown locally. **Owner approves the look here.**
2. Rest of the homepage.
3. Pages: Pricing, Instagram, Inbox, Automation, Campaigns; new nav; restyle signup, blog, docs shells.
4. 3D shop (9), industry pages, cost calculator (only once Meta's India rates are confirmed).

## Owner decisions
- D1 Trial: change the words to "Get started" (recommended now), or offer a real trial (separate feature; all six rivals opened have one).
- D2 Say "3,000 outgoing messages" instead of "conversations" (what the code counts).
- D3 Is GST included in Rs 2,999, or added?
- D4 Is moving a client from another provider a real manual service? If not, the section goes.
