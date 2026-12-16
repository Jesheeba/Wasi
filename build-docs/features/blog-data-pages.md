# Pages from real data: error codes and templates (proposed 2026-12-16)

Part of `blog-program.md`. Depends on `blog-site.md` (page shell, sitemap merge).

## Purpose
The legitimate way to publish many pages at once: each page is built from data we
already hold and adds something a reader needs. Not thin keyword pages.

## Architecture
- Meta error codes: `/whatsapp-error-codes` (list) and
  `/whatsapp-error-codes/<code>` for the 24 codes in
  `server/src/utils/metaMessageErrorMessages.js`. Each page: the plain-language
  meaning (from that file, so the app and the page never disagree), common causes,
  how to fix, Meta's reference link, checked date. Causes and fixes are written
  and reviewed per code in `blog/data/error-codes.md`.
- Templates: `/whatsapp-templates` (by industry) and
  `/whatsapp-templates/<industry>/<use-case>` for the 36 entries in
  `server/src/db/templateLibraryContent.js`. Each page: WhatsApp bubble preview,
  category and why, what each variable is for, approval tips, "Use this template in
  Wasi" to signup. Grows automatically when the 5 remaining industries are added.
- Built by the same `build.js`; added to the manifest and sitemap with their own
  type; no date gate (released on build).

## Impact map
- Reads two server files at build time only; no runtime coupling.
- If an error message in `metaMessageErrorMessages.js` changes, the page changes on
  the next build (test checks they match).
- Sitemap, accessibility and brand tests gain these page types.

## Edge cases and failure modes
- A code without reviewed causes/fixes: page not built (build lists the missing
  ones), never a meaning-only stub.
- Template removed from the library: its page 404s on next build; add
  `redirect_from` to its industry list.
- Template text with `{{variables}}`: shown as labelled placeholders, never filled
  with made-up customer names.

## Acceptance criteria
- AC1 One page per code with reviewed content; meaning equals the app's text.
- AC2 One page per library template with preview, category, variables, CTA.
- AC3 Missing reviewed content blocks that page only, with a clear build message.
- AC4 All pages in the sitemap; zero axe A/AA violations.
Tests: `server/test/blogDataPages.test.js`.
