# Instagram guide page (built 2026-12-31)

- **Purpose:** one public link clients can read: how to set up Instagram automation, and the rules.
- **Where:** `/guides/instagram`, file `marketing/instagram-guide.html`, styles `.ig-demo`/`.guide-*` in `marketing/pages.css`, route in `server/src/app.js`, listed in `sitemap.xml` and `llms.txt`.
- **Impact:** static page, no API, database or login. Shares the site header, footer and theme script (test-enforced copies).
- **Keep in step** with: `igMatch.js` (words), `igAutomation.js` (24 h, 10 min, hourly and daily limits), `routes/instagram.js` (most a client can set), `instagramService.js` (file sizes, 7 days, 24 h), button names in `ig-automations.js`.
- **Done when:** the page is served, is the same brand in light and dark, passes axe, does not scroll sideways from 320 px, and is in the sitemap.
- **Pictures:** `img/guide/*.png`, taken from the real screen with a made-up shop by `cd server && node --test scripts/guide-shots.js` (throwaway database, Meta faked). Take them again when the Automations screen changes, and raise `?v=`.
