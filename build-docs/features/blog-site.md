# Blog site (proposed 2026-12-16)

Part of `blog-program.md`.

## Purpose
There is no blog today (`marketing/` has none). Posts need fast, crawlable pages on
the brand, released a few a day without a deploy each day.

## Architecture
- Source: `blog/posts/<slug>.md` with front matter: title, description (<=160
  chars), slug, cluster, primary_keyword, author, reviewer, reviewed_on,
  publish_date (IST date), updated_on, sources (>=1), claims_to_check (must be
  empty), status (draft | ready), redirect_from (optional). Images in
  `blog/posts/img/` (webp, <=300 KB).
- Build: `node server/scripts/blog/build.js` (local, output committed; no build
  step on deploy, same as today). Markdown -> HTML with `marked`, raw HTML in
  markdown escaped. Writes `blog/dist/<slug>.html`, `blog/dist/manifest.json`
  (slug, title, description, cluster, publish_date, updated_on), copies images.
  Only `status: ready` is built.
- Page shell: same head as other public pages (theme script copy, Signature
  brand, canonical, OG/Twitter, `img/og-wasi.png` unless the post has its own),
  Article + BreadcrumbList JSON-LD, related posts from the same cluster, one
  call to action to signup. Styles in `marketing.css` with existing tokens.
- Serving (`server/src/app.js`, next to the SEO routes, before static mounts):
  - `GET /blog` and `/blog/page/:n`: index, newest first, 20 a page, from the
    manifest, only posts with publish_date <= today in Asia/Kolkata.
  - `GET /blog/:slug`: slug must match `^[a-z0-9-]+$`, must be in the manifest
    and released, else 404. `redirect_from` -> 301.
  - `/sitemap.xml` becomes the static list plus released posts (lastmod =
    updated_on or publish_date). Today it is a static file.
- `blog/dist` is outside `marketing/`, so `express.static('/marketing')` can never
  serve an unreleased post. Needs `COPY blog/dist ./blog/dist` in the Dockerfile.
- A week of posts is committed and deployed once; the date gate releases them day
  by day.

## Impact map
- `server/src/app.js`: new routes; sitemap route changes from sendFile to a merge.
- `marketing/seo/sitemap.xml`: stays the static part. `seoAeo.test.js` AC2 must be
  updated to read the merged output.
- `marketing/seo/llms.txt`: add `/blog`. `robots.txt`: no change.
- `marketing/index.html`: footer and nav link to `/blog`.
- `Dockerfile`: new COPY line (missing COPY broke `/design-system.css` on
  production on 2026-10-03; test-enforced here).
- `server/test/accessibility.test.js`, `marketingBrand.test.js`: add the blog index
  and one post to their page lists.
- `server/package.json`: `marked` dev dependency (D4).
- No database, no API, no auth change.

## Edge cases and failure modes
- Future publish_date: 404, not in index or sitemap. Date compared in IST, so a
  post dated today is live from 00:00 IST.
- Draft or missing manifest entry: 404. Manifest missing or broken at boot: `/blog`
  answers 503 with a plain page, rest of the site unaffected, error logged.
- Path tricks (`/blog/..%2f`, uppercase, dots): rejected by the slug pattern.
- Slug renamed: old slug in `redirect_from`, 301 to the new one.
- Post removed: 404 (no 410 handling in v1).
- Script or HTML inside a post (for example pasted from a model draft): escaped,
  never run.
- Very many posts: manifest is read once at boot (about 1,000 rows, small).

## Acceptance criteria
- AC1 `/blog` lists released posts newest first, 20 a page, page 2 works.
- AC2 `/blog/<slug>` has title, description, canonical, OG, Article JSON-LD with
  author, datePublished, dateModified, and BreadcrumbList.
- AC3 Future-dated post: 404 on its URL, absent from `/blog` and `/sitemap.xml`.
- AC4 Draft never appears in `blog/dist`.
- AC5 Bad slugs and traversal attempts: 404.
- AC6 `/sitemap.xml` has every old static URL plus released posts.
- AC7 Blog index and a post: zero axe A/AA violations, light and dark; theme
  script identical to the other pages.
- AC8 Dockerfile copies `blog/dist`.
- AC9 Raw `<script>` in a post's markdown is escaped in the output.
- AC10 `redirect_from` slug answers 301.
Tests: `server/test/blogSite.test.js` (+ updates to the three tests above).
