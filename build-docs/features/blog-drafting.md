# Blog drafting and publish checks (proposed 2026-12-16)

Part of `blog-program.md`. Depends on `blog-site.md`.

## Purpose
Make a first draft fast and stop weak, duplicate or unchecked posts from being
published. A model writes the first draft; a person decides.

## Architecture
- `node server/scripts/blog/draft.js <topic-id>`: reads the topic row
  (`build-docs/blog/topic-map.csv`), the style guide and the facts sheet, calls
  Claude through the installed `@anthropic-ai/sdk` (model `claude-opus-5-5`,
  `ANTHROPIC_API_KEY` from the local environment, never committed), writes
  `blog/posts/<slug>.md` with `status: draft`, empty reviewer, and a filled
  `claims_to_check` list (every number, date, price or policy claim the model made).
- The prompt forbids invented statistics, customer names and prices not in the
  facts sheet. No customer or client data is ever sent to the model.
- Reviewer workflow: edit the post, verify each claim against a source, add it to
  `sources`, empty `claims_to_check`, set reviewer + reviewed_on + publish_date,
  set `status: ready`.
- Checks run inside `build.js` (so nothing unchecked can be built) and in
  `server/test/blogChecks.test.js` (so CI-style runs catch it):
  - required front matter present; description <= 160 chars;
  - `status: ready` needs reviewer, reviewed_on, >=1 source, empty
    `claims_to_check`;
  - slug and primary_keyword unique across all posts;
  - near-duplicate check: 5-word shingle overlap (Jaccard) with every other post
    under 0.25 (tune on the pilot);
  - internal links (`/blog/...`) point to existing posts;
  - images exist and are <= 300 KB;
  - banned phrases from the style guide (for example "In today's fast-paced
    world") absent.
- Cost per draft recorded by the script (tokens in/out printed and appended to
  `build-docs/blog/draft-log.csv`) so the pilot measures it instead of guessing.

## Impact map
- `server/scripts/blog/` (new), `blog/posts/` (new).
- Uses the existing SDK dependency; no server runtime change.
- Topic map and facts sheet become inputs: a wrong fact there spreads to every
  draft, so the facts sheet carries a checked date per item.

## Edge cases and failure modes
- No API key: script exits with a clear message, writes nothing.
- Model error or timeout: no file written, error printed; rerun is safe.
- Slug already exists: script refuses unless `--overwrite-draft` and the existing
  file is still a draft (never overwrites a ready post).
- Model output not valid front matter: saved as `<slug>.rejected.md` for a look,
  never built.
- Two reviewers editing one post: plain git; conflicts resolved in review.
- Model invents a figure without listing it: reviewer checklist still requires a
  source for every number; the build cannot detect an unlisted claim, which is why
  human review stays mandatory.

## Acceptance criteria
- AC1 Draft script writes a draft with all fields and a non-empty
  `claims_to_check` for a post with figures (model stubbed in tests).
- AC2 Build refuses a ready post with empty reviewer, no source or non-empty
  `claims_to_check`.
- AC3 Build refuses duplicate slug and duplicate primary keyword.
- AC4 Build refuses a post whose shingle overlap with another is >= threshold.
- AC5 Build refuses a broken internal link and an oversized image.
- AC6 Script never overwrites a ready post.
- AC7 No API key: clear error, no file.
Tests: `server/test/blogChecks.test.js`, `server/test/blogDraft.test.js`
(SDK stubbed, no real model call).
