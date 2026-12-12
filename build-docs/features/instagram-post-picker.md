# Instagram post picker: all posts + search (2026-12-12)

## Purpose
TNPSC Mentors has 100+ reels but the rule "On which post" and inbox "Share a post" pickers
showed only ~20. `GET /api/instagram/media` asked Instagram for one page (`limit=25`) and
never followed `paging.next`; Instagram may return fewer than `limit` per page.

## Architecture
- `routes/instagram.js` `GET /media`: `socialMeta.graphAll` (already used for assigned
  accounts) with `limit=100` per page, IG Graph version, cap `MEDIA_MAX` = 500. Same
  response shape; no schema change.
- `app.js`: `igLoadMedia` (fetch once, cached in `igRules.media`), `igPostLabel`
  ("Reel · 5 Jan 2026 · caption"), `igFillPostPicker(sel, search, {any, keep})`.
  A search box (`#ig-rule-media-search`, `#ig-share-search`) narrows the select by caption
  or link; the first match is selected; clearing keeps the choice.

## Impact map
- Rule form and inbox share panel only. Rule matching (`ig_rules.media_id`) unchanged;
  "Any post" still matches every post.
- A rule whose post is past the cap still shows as "Post <id>".
- More Graph calls per picker open: up to 5 sequential requests (~1-3 s), once per page load.

## Edge cases
- No connected account: `{ media: [] }`, no Instagram call.
- Instagram error on any page: 502 "Could not load your Instagram posts" (as before).
- No posts / no match: "No posts found" / "No posts match" (share picker).
- Accounts with more than 500 posts: newest 500 listed; older ones need "Any post".

## Acceptance criteria
- 150 posts over two pages -> API returns all 150 in order, 2 Graph calls.
- Rule picker lists "Any post" + every post; searching "group 4" leaves one match, selected;
  clearing the search keeps it selected.
- Existing Instagram UI tests (share a post, rule with a post) still pass.
