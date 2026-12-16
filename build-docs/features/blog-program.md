# Blog program - overview (proposed 2026-12-16)

## Purpose
Owner wants 1,000+ blog posts, at least 10 a day. First asked for 100 a day; agreed
instead (2026-12-16) on a paced, human-reviewed program, because 100 a day would trigger Google's "scaled
content abuse" policy, hit the whole `wasi.sirahagents.com` domain (signup, app,
developer docs), and could not be reviewed or kept factually right.

Readers: owners and marketers of Indian small and mid-size businesses that sell or
support on WhatsApp; developers for the integration cluster.

## Out of scope
- 100 posts a day, unreviewed posts, posts not checked for near-duplicates.
- Customer names, customer data or client results in any post unless the client
  agreed in writing.
- Invented statistics, fake testimonials, fake reviews.
- Tamil posts in v1 (owner decision D3).

## Pieces (each its own feature doc)
1. Content groundwork (docs, no code): topic map, style guide, facts sheet.
2. `blog-site.md`: `/blog` pages, date-gated release, sitemap, tests.
3. `blog-drafting.md`: Claude draft script plus the publish checks.
4. `blog-data-pages.md`: pages built from data we already hold
   (Meta error codes, Template Library).

## Content groundwork (B1)
- `build-docs/blog/topic-map.csv`: one row per post: id, cluster, title,
  primary keyword, search intent, reader, Wasi feature it links to, sources, status.
  Rule: one primary keyword per post; two rows with the same intent are merged.
  Target 300 rows before the pilot, 1,000+ by week 6 (needed for 10 a day).
  Clusters 6 (8 industries x use cases) and 3 (template types x industries) give
  the most distinct topics.
- Clusters (first draft):
  1. WhatsApp Business API basics (API vs app, Coexistence, getting started)
  2. Costs in India (Meta message pricing - only verified figures)
  3. Templates (categories, approval, rejections, examples)
  4. Campaigns (opt-in, messaging limits, 131049, timing)
  5. Automation (flows, keyword rules, AI assistant, handover)
  6. Industry playbooks (coaching, clinics, e-commerce, real estate, travel,
     events, finance, automobile)
  7. Integrations and developers (Hub API, webhooks, n8n, Zapier, MCP)
  8. Compliance (consent, opt-out, India DPDP Act, Meta policy)
  9. Instagram DM automation
  10. Comparisons (only factual, sourced and dated)
- `build-docs/blog/style-guide.md`: answer the question in the first paragraph
  (gets quoted by AI answer engines), plain words, one call to action, length set by
  the question (800-2,000 words), no filler intros, Indian context (INR, IST).
- `build-docs/blog/facts.md`: the only allowed source for product facts and prices
  (`marketing/plans.js`) and for Meta figures, each with a link and a checked date.
  The Meta India service-message fee stays out until Meta confirms it
  (SPEC decision 27).

## Quality bar (every post)
- Answers one specific question.
- Has something only Wasi can add: a real screenshot, a worked example, real data
  (template, error code). Never customer data.
- Every factual claim has a source in front matter; `claims_to_check` empty.
- A real person reviewed it (name and date stored); a real byline (D2).

## Pace (owner, 2026-12-16: "at least 10 blogs a day")
- Target: 10 a day. 1,000 posts in about 100 publishing days.
- Ramp, so the first posts set the standard:
  - Week 1 (pilot): 10 posts, 2 a day. Measure review minutes and model cost per post.
  - Weeks 2-3: 5 a day.
  - Week 4 on: 10 a day, once the pilot shows review keeps up.
- What 10 a day needs (if missing, the pace drops, not the review):
  - Review capacity: at 30-45 min a post, 5-8 hours of review a day, so about
    2 reviewers (D2).
  - Topics: 10 a day uses about 200 topics a month, so the topic map must reach
    1,000+ distinct rows, not 200. Data pages (error codes, templates, about 60)
    count toward the daily 10 in their first weeks.
  - Batching: a week's 50-70 posts are deployed at once and released by date.
- Gate at day 60: if under half the published posts are indexed in Search Console,
  pause new posts and fix or merge weak ones first. This matters more at 10 a day:
  a young site may not get that many pages indexed.
- Updating an old post counts as output; stale posts hurt more than missing ones.

## Measuring
- Google Search Console: indexed share, impressions, clicks per cluster.
  Not verified yet (owner action from `seo-aeo.md`), so it blocks the pilot.
- Signups from the blog: needs a referrer/UTM field on signup (not built; D5).

## Owner decisions
- D1 Goal ranking: leads/signups, Google traffic, AI-answer citations. Default:
  signups first, which favours clusters 3, 4, 6.
- D2 Byline and reviewers: who, and how many posts a day they can review.
  10 a day needs about 2 reviewers. Nothing publishes without a reviewer.
- D3 Tamil: later phase or never. Default: later, after the English pilot.
- D4 Markdown library: add `marked` as a dev dependency (no markdown parser in the
  repo today). Default: yes.
- D5 Track signups from the blog (small change to signup). Default: yes, after pilot.
- D6 Comparison posts naming AiSensy/Wati/Interakt: allowed if factual and dated.
  Default: allowed, extra review.

## Build order
B0 owner: verify Search Console, answer D1-D2 -> B1 groundwork (2 days) ->
B2 blog site (2-3 days) -> B3 drafting + checks (1 day) -> B4 pilot + ramp (3 weeks) ->
B5 steady pace -> B6 data pages (2 days) -> B7 optional Tamil, daily IndexNow ping.

## Status (2026-12-16)
- B1 groundwork done: style guide, competitor analysis, SERP analysis, topic map (163 rows),
  facts sheet (`build-docs/blog/facts.md`), product-truth sheet (`product-notes.md`).
- B2 blog site and B3 checks built and tested; B6 template pages built (error-code pages not yet).
- First 10 posts published: writer agent + separate reviewer agent each (owner chose agent review).
- D2 answered: byline "Wasi Team", review by agents. D4: yes (`marked`, loaded lazily).
- Next: grow the topic map toward 1,000, daily batches on the ramp, Search Console tracking.
