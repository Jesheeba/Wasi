# SEO + AEO for the public site (2026-12-11)

## Purpose
Owner: "none of the search engines show Wasi". Live check: `/robots.txt` and
`/sitemap.xml` were 404, no canonical, no Open Graph, no structured data,
never submitted to any search engine. AEO = being quotable by AI answer
engines (ChatGPT search, Perplexity, Copilot, Gemini, Claude).

## Architecture
- `marketing/seo/`: `robots.txt`, `sitemap.xml`, `llms.txt`,
  `indexnow-key.txt`; served at root paths by `server/src/app.js`
  (`/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/<key>.txt`). Dockerfile
  already copies `marketing/`.
- `marketing/index.html` head: canonical, robots, OG/Twitter, one JSON-LD
  `@graph` (Organization, WebSite, SoftwareApplication with 3 INR offers,
  FAQPage copied from the visible FAQ).
- Other public pages: canonical + OG. Private pages, `/app`, `/admin`,
  the old `landing.html` redirect: `noindex`.
- `img/og-wasi.png` 1200x630 share image (rendered with Playwright).
- IndexNow (Bing, Yandex, Seznam, Naver; Bing also feeds ChatGPT search,
  Copilot, DuckDuckGo): key file is public by design.

## Impact map
- `app.js` route order: SEO routes sit before static mounts; no auth.
- Theme script untouched (marketingBrand test enforces identical copy).
- Prices in JSON-LD and llms.txt must follow `marketing/plans.js`; the
  JSON-LD price check is test-enforced, llms.txt is by hand.
- FAQ edits: JSON-LD must be updated in the same change (test-enforced).

## Edge cases
- `/marketing/index.html` duplicates `/`: canonical points to `/`.
- robots.txt does not block `/app` (noindex meta needs to be crawlable).
- Brand collision: "WASI" = WebAssembly System Interface dominates the bare
  query. Target "Wasi WhatsApp CRM"; llms.txt states the difference.

## Not done in code (owner / account actions)
- Google Search Console: verify the property, submit the sitemap. Google has
  no anonymous ping since 2023.
- Bing Webmaster Tools: optional once IndexNow has been sent (import from GSC).
- Backlinks: link wasi.sirahagents.com from sirahdigital.in, LinkedIn, the npm
  packages, Play listing. A new subdomain with no inbound links ranks slowly.

## Acceptance criteria
AC1 robots.txt served, allows site, lists sitemap, keeps /api /admin out.
AC2 sitemap lists public pages, each 200. AC3 llms.txt served with product,
pricing, disambiguation. AC4 IndexNow key file matches. AC5 canonical/OG/
Twitter on landing, OG image served. AC6 JSON-LD parses, 4 types, prices =
plans.js. AC7 FAQPage = visible FAQ. AC8 public pages canonical, private
pages noindex. Tests: `server/test/seoAeo.test.js`.
