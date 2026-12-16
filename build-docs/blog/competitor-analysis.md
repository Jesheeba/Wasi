# Competitor blog audit (for the Wasi /blog launch)

- Researched: 2026-12-16, live web (WebFetch + WebSearch + raw-HTML check for JSON-LD).
- Scope: AiSensy, Wati, Interakt, Gallabox, DoubleTick, Gupshup; HubSpot and Intercom as craft benchmarks.
- Word counts are estimates of the article body (nav/footer excluded). Counts and dates are as shown on the page on the research date.
- Competitor figures (prices, rates) are what they printed, not verified by us. Meta's India rate card must be checked at the source before we publish any number (see `docs/ai-agent/SPEC.md` decision 27: Meta's service-message fee is still unconfirmed).

---

## 1. Per-competitor findings

### 1.1 AiSensy
- Blog: https://m.aisensy.com/blog (aisensy.com/blog 301s here). Listing page rendered no post cards to our fetcher (JS-rendered); size not visible. Also a wiki (https://wiki.aisensy.com) and tutorials pages.
- Clusters: WhatsApp API pricing, template messages, broadcasts/bulk sending, industry guides (education, e-commerce), product features (AI assistant, template generator), competitor comparisons, Indonesian/Spanish/Portuguese localisations.
- Style: long (3,000-4,000 words), "Too Long? Read This First" summary box, India rupee figures, animated product GIFs, big FAQ, very heavy internal linking and CTAs; "Summarise with ChatGPT/Claude" buttons at top.
- Schema: BlogPosting + FAQPage (checked raw HTML of the pricing post).
- Posts reviewed:
  - https://m.aisensy.com/blog/whatsapp-business-pricing/ "WhatsApp Business Pricing Guide 2026"
    - ~3,000 words; byline only (no bio/photo); published 18 Jun 2026, no updated date; no TOC; 3 tables; 8-question FAQ; 8-10 CTAs.
    - Strong: app vs API split, rupee rate table (₹1.09 marketing, ₹0.145 utility/auth/service after 1,000 free), plan prices, one worked example.
    - Weak: events after the publish date written in past tense; unclear whether its per-message rates include a markup over Meta (Meta's India marketing rate is ~₹0.8631 per other sources); only one worked bill; no Meta source links; duplicate FAQ questions; typos.
  - https://m.aisensy.com/blog/what-is-a-whatsapp-template-message/ "What is a WhatsApp Template Message (2026)"
    - ~3,800 words; no author box; published 14 May 2026; 9-item TOC; 4 tables; ~10 captioned real product GIFs; 20+ FAQs.
    - Strong: India specifics (₹ rates, Hinglish rule, +91 format), decision tables, 9 rejection causes, real UI captures.
    - Weak: unsourced claims ("98% open rate", "150x ROI"); trial terms contradict each other; thin on sample values, reclassification, quality rating and template pausing; repetitive FAQ.
  - https://m.aisensy.com/blog/whatsapp-for-coaching-institute-or-tuition-center/ "WhatsApp for Coaching Institutes & Tuitions"
    - ~3,000 words; no author; published 23 Jan 2026; no TOC; 1 table; GIFs; 8 FAQs.
    - Strong: Indian exam context (JEE/NEET/CAT), worked flows (ad to bot to demo booking, fee reminder with pay button).
    - Weak: English only; unsourced stats; no author/updated date; generic, not city/state specific.
- Also seen: https://m.aisensy.com/blog/whatsapp-api-new-pricing/, https://m.aisensy.com/blog/whatsapp-broadcast-best-practices/, https://m.aisensy.com/blog/bulk-whatsapp-messages-guide/, https://aisensy.com/whatsapp-business-api-pricing-calculator (calculator page as a lead magnet).

### 1.2 Wati
- Blog: https://www.wati.io/en/blog/ ; listing shows "Page 1 of 71" (~15 cards a page, so roughly 1,000 posts).
- Categories: Features & Setup, Product Updates, WhatsApp Business API, Marketing, AI Agent, E-Commerce. December 2026 output is dominated by AI voice agent posts (several a day).
- Also runs "geo" answer pages aimed at AI answer engines, e.g. https://www.wati.io/geo/run-the-whatsapp-business-app-and-api-on-one-number
- Style: the most "top company" of the Indian set: named author + named fact-checker + link to Editorial Policies, stated read time, TOC, "Too Long? Read This First" box, comparison tables, real dashboard screenshots, 6-12 FAQs, year in every title (often next year: "2027").
- Schema: Article, BreadcrumbList, FAQPage, Person, Organization, WebSite/SearchAction (raw HTML check).
- Posts reviewed:
  - https://www.wati.io/en/blog/send-bulk-whatsapp-messages/ (H1 "How to Send Bulk Messages on WhatsApp Without Getting Blocked")
    - ~4,000 words; 16 min; author + fact-checker; published 3 Dec 2026, no updated date; 14-entry TOC; 4 tables; real product screenshots + example mockups + YouTube embed; 10 FAQs; 12+ CTAs.
    - Strong: compliance framing, before/after message rewrite, messaging-limit tiers (250 to 100,000), India cost (₹0.8631 marketing before GST), links to Meta policy.
    - Weak: title tag and H1 differ; unsourced specifics ("2-3 campaigns a week"); thin healthcare/education sections; typos; compares against free tools, not other providers.
  - https://www.wati.io/en/blog/difference-between-whatsapp-and-whatsapp-business/ "WhatsApp vs WhatsApp Business vs WhatsApp Business API (2027)"
    - ~2,500 words; 11 min; author + fact-checker; 14-entry TOC; 10x4 comparison table; ~8 screenshots; 12 FAQs.
    - Strong: at-a-glance table, honest "downsides of the API" section, 3-question decision tree, switching section.
    - Weak: "2027" title on a Dec 2026 article; no API cost worked example; coexistence point repeated 4+ times; ~30 self-mentions.
  - https://www.wati.io/en/blog/best-whatsapp-marketing-software/ "12 Best WhatsApp Marketing Software in 2027"
    - ~3,500-4,000 words; 15 min; 20-entry TOC; ~17 images (mostly competitor homepages); 7 FAQs; no comparison table.
    - Weak: vendor ranks itself #1 with no methodology; prices in USD/INR/EUR with no "as of" date; selection criteria mirror its own features; no cons per tool.
  - https://www.wati.io/en/blog/whatsapp-error-131049/ "WhatsApp Error 131049 ... (2026 Guide + Fix)"
    - ~2,000-2,500 words; author + fact-checker; 2 tables (cap exposure by category; error comparison); 6 FAQs.
    - Weak: no link to Meta's per-user-limit doc; no request/code example; no engagement-based audience method; no way to measure the 131049 rate; editing debris.
- Also seen: https://www.wati.io/en/blog/whatsapp-coexistence-solution/

### 1.3 Interakt
- Blog: https://www.interakt.shop/blog/ (listing very long and partly truncated in fetch; size not visible). Tabs: Solo, WhatsApp Business API Solutions, WhatsApp Notification Templates, Interakt Updates, WhatsApp Academy, Facebook Business Manager.
- Recent output is mostly product marketing for its "SOLO" AI teammates; strongest SEO assets live outside /blog, under /whatsapp-business-api/.
- Schema: Article + Person + SpeakableSpecification on the pricing page (no FAQPage despite a visible FAQ).
- Posts reviewed:
  - https://www.interakt.shop/whatsapp-business-api/whatsapp-business-api-pricing/ "WhatsApp API Pricing in 2027: Meta Rate Cards, Paid Replies & INR Billing Rules"
    - ~1,000 words; no author box; published 10 Dec 2026, no updated date; TOC heading with no entries (shown twice); rate table + full monthly bill table; 5 FAQs.
    - Strong: the best worked bill in the set (20,000 marketing + 15,000 utility + 2,000 auth + 4,000 service = ₹23,083 incl. 18% GST, arithmetic checks); "what stays free" list; INR-billing deadline checklist.
    - Weak: no source links to Meta; provider fees deferred to another page; no screenshots; footer "© 2025".
  - https://www.interakt.shop/blog/solo/when-does-your-brand-need-ai-marketing-teammates/ "When Does Your Brand Need AI Marketing Teammates?"
    - ~550 words; no author; empty TOC; no tables/FAQ/screenshots; no India content. Thin product post.
  - https://www.interakt.shop/blog/solo/meet-tara-ai-marketing-teammate/ (listed, not analysed in depth; same SOLO product cluster).

### 1.4 Gallabox
- Blog: https://gallabox.com/blog (~15 posts per page, multiple pages; no dates on listing). Webflow site.
- Clusters: WhatsApp tools/listicles, chatbots and AI voice agents, pricing/news reactions, UAE/Dubai industry guides, competitor comparisons.
- Schema: BlogPosting + FAQPage (FAQPage holds only 1 Q&A on the service-pricing post despite 12 visible).
- Systemic craft bugs: unpopulated TOC template ("Example H2/H3"), "This is some text inside of a div block" residue, duplicated signup blocks, "© 2025" footer, read times understated.
- Posts reviewed:
  - https://gallabox.com/blog/whatsapp-service-message-pricing "Meta is charging for service messages from October 2026..."
    - ~2,800-3,000 words; author + illustrator credit; published 24 Sep 2026; 1 table; ~8 uncaptioned images; 12 FAQs.
    - Strong: candid angle ("it's hardly ever about the pricing"), concrete volume scenarios, October checklist.
    - Weak: zero rupee figures in a pricing post; no Meta citations; its own allowance arithmetic is inconsistent; template debris.
  - https://gallabox.com/blog/whatsapp-chatbot (ranks for "WhatsApp chatbot" but is a ~1,000-word product landing page: no author, date, TOC, tables; no flow diagrams; unsourced "90%+ reply rates").
  - https://gallabox.com/blog/interakt-vs-aisensy "Interakt vs AiSensy: Deep dive analysis and guide"
    - ~1,000 words; published 22 Jun 2025, never updated; the AiSensy half is missing; "Pricing" heading is empty; no table/FAQ.
- Also seen: https://gallabox.com/blog/whatsapp-flow, https://gallabox.com/blog/ai-voice-agents-indian-businesses

### 1.5 DoubleTick
- Blog: https://doubletick.io/blog ; 14 pages x ~10 = ~130-140 posts.
- Clusters: "X alternatives" comparison posts (refreshed 10 Dec 2026), WhatsApp CRM/tools, how-to posts (blast, WhatsApp Web, greeting messages).
- Style: founder-authored (CEO byline + bio), published + updated dates, "pricing checked on" date, sticky + inline TOC (duplicated), comparison tables, 5-9 FAQs.
- Schema: Person, Organization, BreadcrumbList; FAQ markup present as Question/Answer without a FAQPage wrapper.
- Posts reviewed:
  - https://doubletick.io/blog/top-wati-alternatives-and-competitors/ "10 Best Wati Alternatives for Sales and Support Teams (2027)"
    - ~3,000 words; 10 min; updated 11 Dec 2026, pricing checked 10 Dec 2026; 10-vendor table + 9-row utility rate table; 5 FAQs.
    - Strong: discloses it lists itself first; "when to stay on Wati" section adds trust; pricing date-stamped; arithmetic checks out.
    - Weak: "up to 63% cheaper" compares unlike tiers; vendors 5-10 get ~100 words each; no hands-on testing; raw HTML in an FAQ answer; mixed INR/USD.
  - https://doubletick.io/blog/whatsapp-business-greeting-message/ "60+ WhatsApp Business Greeting and Introduction Message Samples (2027)"
    - ~3,000 words; published Nov 2024, updated 15 Dec 2026; 12-entry TOC; 4 images; 9 FAQs; no tables.
    - Strong: big template library grouped by use case; Diwali/Eid/Independence Day lines.
    - Weak: English only (no Hindi/Tamil/Tanglish samples); placeholders without example values; no opt-out wording; samples contradict its own opt-in advice.
  - https://doubletick.io/blog/top-aisensy-alternatives-and-competitors/ and https://doubletick.io/blog/top-interakt-alternatives-and-competitors/ (same template as above; listed, not analysed separately).

### 1.6 Gupshup
- Blog: https://www.gupshup.ai/resources/blog (gupshup.io 301s here); 42 pages, likely several hundred posts.
- Clusters: Voice AI / call centre automation (dominant), WhatsApp and RCS, Shopify retention, BFSI, company news/analyst badges, podcasts. Enterprise-facing, little SMB how-to.
- Style: shorter (1,100-1,400 words), author box with short bio, Yoast-style schema (BlogPosting, BreadcrumbList); read time widget broken ("0 Minutes Read") on every post checked; empty first TOC anchor.
- Posts reviewed:
  - https://www.gupshup.ai/resources/blog/making-the-most-of-the-24-hour-service-window-in-whatsapp/
    - ~1,300 words; 1 Apr 2026; no tables/FAQ; industry journey examples.
    - Weak: no Click-to-WhatsApp ads 72-hour free window; recommends upsell lines inside utility templates without warning they get reclassified as Marketing; no figures.
  - https://www.gupshup.ai/resources/blog/ai-voice-agent-cost/ "AI Voice Agent Cost: What the Per-Minute Rate Doesn't Tell You"
    - ~1,100 words; 10 Sep 2026; one worked comparison.
    - Strong: "cost per resolved call" reframing, vendor checklist.
    - Weak: its stated formula contradicts its own worked example; no table; H1 and title tag differ.
  - https://www.gupshup.ai/resources/blog/abandoned-cart-solution/ (listed, not analysed in depth).

### 1.7 Benchmarks (non-Indian)
- HubSpot: https://blog.hubspot.com/marketing/whatsapp-marketing "WhatsApp marketing: How to use the messaging app to grow your business"
  - ~3,500-4,000 words; "Updated" 25 Nov 2026 (no published date shown); 6-item TOC; 2 comparison tables (Business app vs Platform; WhatsApp vs email vs SMS); FAQ (6); takeaway line closing each section; consent checklist; free downloadable template offered ~4 times (content-offer CTA, not "book a demo").
  - Schema: Article, FAQPage, BreadcrumbList, Person, Organization, WebSite.
  - Weak: undated third-party stats; examples without results; no original screenshots.
- Intercom: https://www.intercom.com/blog/what-is-customer-service
  - ~2,000 words; 10 min; definition first, then why/how; scenario-led second-person voice; pull-quotes; inline "Pro tip" product box rather than banner CTAs; dense internal links to glossary posts (topic cluster).
  - Weak: no TOC; stats from 2016-2021; published 2023 with no update.

---

## 2. Recurring weaknesses we can beat
- **Dates that contradict themselves.** "2027" titles on Dec 2026 posts, future events written in past tense (AiSensy), "© 2025" footers (Gallabox, Interakt, Gupshup), no "last updated" date on almost every pricing post.
- **Pricing without sources or full bills.** Nobody links Meta's rate card. Most give one rate table and at most one worked example; markup over Meta's rate is rarely separated; GST often omitted; Gallabox's pricing post has no numbers at all.
- **Unsourced vanity stats.** "98% open rate", "150x ROI", "90%+ reply rates", "5x engagement" appear across AiSensy, Gallabox and Wati.
- **Vendor-ranked listicles with no method.** Wati, DoubleTick, Gallabox rank themselves first; no hands-on testing; competitor sections are homepage screenshots.
- **English only.** No Hindi, Tamil or Tanglish template samples anywhere, despite India-first positioning.
- **Generic India.** "India" means rupee prices and Diwali; no state/city context, no DPDP Act depth, no regional exam or local-business examples.
- **No real flows.** Chatbot posts show no flow diagrams, branch logic or the message text at each step.
- **Broken craft.** Empty TOCs (Gallabox, Interakt, Gupshup), template residue, read time "0 minutes", title tag vs H1 mismatches, FAQ schema that does not match the visible FAQ.
- **CTA overload.** 8-12+ CTAs on educational posts (AiSensy, Wati); HubSpot and Intercom show that one content offer or one inline "pro tip" box converts without eroding trust.
- **Policy nuance missing.** Utility vs marketing reclassification, per-user marketing caps (131049), quality rating, template pausing, coexistence echo limits, messaging-limit tiers are covered thinly or not linked to Meta docs.
- **Thin "fix" posts.** Error guides lack code/request examples and a way to measure the problem.

---

## 3. The "top company blog post" anatomy to copy (in this order)
1. **Breadcrumb** (Blog > Category > Post) with BreadcrumbList schema.
2. **H1 that matches the title tag** (one primary search phrase, no future year; add the current year only if the content is genuinely time-bound).
3. **Byline row**: real author name + role + photo, "Reviewed by" (named fact-checker, Wati-style), published date, **last updated date**, read time (computed, never "0 min").
4. **Answer-first summary box** (3-6 bullets, the full answer for someone who reads nothing else; written so an AI answer engine can quote it).
5. **Sticky table of contents** (generated from H2s, never a placeholder; once, not twice).
6. **Body H2s phrased as the questions people search**, each opening with a one-sentence direct answer, then detail.
7. **At least one original table** (comparison, rate card, decision matrix) with an "as of <date>" note and a link to the primary source (Meta docs, Meta rate card).
8. **Worked example with real numbers** (a full monthly bill incl. GST, a real template that was rejected and the fixed version, a real flow diagram with the message at each step).
9. **Real Wasi screenshots** with captions and descriptive alt text (no stock images, no competitor homepage screenshots).
10. **"Common mistakes" or "What Meta rejects" section** (where competitors are weakest).
11. **One inline "How Wasi handles this" box** mid-article (Intercom "Pro tip" pattern), honest and specific; not a banner.
12. **Takeaway line at the end of each major section** (HubSpot pattern).
13. **FAQ block** (5-8 non-duplicate questions) with FAQPage schema that matches the visible text exactly.
14. **Sources section**: every external claim linked (Meta developer docs first).
15. **Single end CTA** matched to intent (free trial for buyers, downloadable template/calculator for researchers).
16. **Author bio box** (expertise, other posts) + 3 related posts from the same topic cluster.
17. **Schema**: Article/BlogPosting + Person (author) + Organization + BreadcrumbList + FAQPage; dateModified kept honest.
18. **Change log line** for pricing/policy posts ("Updated 16 Dec 2026: service-message rate added").

---

## 4. 15 content gaps where Wasi can publish a clearly better page

| # | Target search phrase | Gap in current results | Why Wasi can win |
|---|---|---|---|
| 1 | whatsapp business api pricing india (calculator) | Rates without Meta source links; markup not separated; at most one worked bill (Interakt is best, still no sources); AiSensy's post has timeline errors | Publish Meta rate vs Wasi fee separately, GST included, 4 worked bills by business type (coaching institute, D2C store, clinic, real estate), "as of" date + change log. Wasi already shows message costs on Home, so screenshots are real. Verify Meta's India rates at source first (SPEC decision 27) |
| 2 | whatsapp service message charges 1000 free | Gallabox's post has no rupee figures; others state rules without Meta links | Exact rule + worked arithmetic + what stays free (customer service window, CTWA 72h entry point). Must be verified against Meta before publishing |
| 3 | whatsapp template rejected incorrect_category / utility vs marketing template examples | Mostly provider help-centre snippets; no real rejected-then-approved examples | Wasi has a real OTP-under-Utility rejection pattern and a live validator that warns before submit; show 10 before/after pairs and the reclassification rule (mixed content = Marketing) with Meta's categorization doc linked |
| 4 | whatsapp error 131049 | Wati's guide has no Meta link, no code, no measurement, no audience method | Wasi's "Replied in last 7/30/90 days" segment and campaign recipient review (Likely/Unsure/Unlikely) are a concrete prevention method; add API request example, how to measure the rate, link Meta's per-user-limit doc |
| 5 | whatsapp messaging limit 250 2000 10000 (how to increase) | Mentioned in passing inside bulk-messaging posts | Dedicated explainer: what the tier is, where to see it (Wasi limit card), what counts as "used", how upgrades happen, what happens when a campaign exceeds it; notes Meta's move to a portfolio-level limit |
| 6 | whatsapp coexistence india (use business app and api on same number) | Wati/SleekFlow/respond.io guides are generic; India detail is vendor-reported | Step-by-step with real screenshots, honest limits (older chat history, companion devices unlinked, phone replies arrive as echoes only once subscribed, calling eligibility), what Wasi does about each |
| 7 | whatsapp template messages in tamil / hindi (regional language templates) | No result offers actual Tamil/Hindi/Tanglish template copy | Publish 40+ approved-style templates in Tamil, Tanglish, Hindi and English per use case (fee reminder, order update, appointment), with language-code notes; Wasi already handles Tamil/Tanglish STOP/START keywords |
| 8 | whatsapp for coaching institutes tamil nadu (or: whatsapp for tnpsc / neet coaching) | AiSensy's generic national guide, English only, unsourced stats | State/exam-specific playbook: enquiry at 11pm to AI answer from the fee sheet, batch reminders, fee reminders, parent updates; real flow diagram from Wasi's flow builder. No client names without consent |
| 9 | woocommerce whatsapp order notification | Results are plugin docs and generic tutorials | Native WooCommerce integration walk-through: one Utility template per order status, variable mapping to order fields, once-per-order-and-status rule, opted-out contacts skipped, event log |
| 10 | whatsapp chatbot flow examples (lead qualification flow) | Chatbot "posts" are landing pages with no diagrams | 8 complete flows as diagrams with the message at each node: Capture Reply, Condition, Randomizer, webhook, drip sequence; downloadable as a gallery |
| 11 | whatsapp ai chatbot cost per reply / whatsapp ai assistant pricing | Nobody publishes what an AI reply costs; Gupshup's cost post has a formula error | Transparent method: model tokens + Meta message fee per reply, bring-your-own-key, cap and handover; aligns with Wasi's "show the client the bill" position. Publish method and ranges only, since the add-on price is still open (SPEC decision 3) |
| 12 | whatsapp api n8n integration / whatsapp mcp server claude | Competitors have no developer content of this kind | Wasi ships `@sirahdigital/n8n-nodes-wasi` and `@sirahdigital/wasi-mcp-server` on npm; tutorial with real workflow JSON, plus the public API reference at /developers |
| 13 | whatsapp flows form builder (whatsapp lead form / booking form) | Gallabox's WhatsApp Flows post is shallow | Build a booking form live: 9 question types, preview, send outside 24h via a FLOW template, answers saved to contact fields, CSV export, live slot booking |
| 14 | whatsapp business calling api india | Competitors pivot to AI voice agents; no plain guide to Meta's calling for SMBs | Explain answer-in-browser and call-the-customer (permission request limits), eligibility (Cloud API number, limit 2,000+; Coexistence numbers refused by Meta), per-6-second pulse billing, with real screenshots |
| 15 | whatsapp opt-in consent india dpdp (whatsapp marketing compliance) | Only brief vendor notes; "not legal advice" depth | Practical guide: what opt-in record to keep, STOP/START handling, Marketing vs Utility consent, account attestation; Wasi's consent tooling as the example. Needs legal review before publishing |

Also worth a post (backlog): Click-to-WhatsApp ad lead tracking and Conversions API (Wasi's Ad Leads + "Mark as lead/sale"); WhatsApp display name change approval; honest "Wasi vs AiSensy / Wati / Interakt" pages with a published method and date-stamped prices.

---

## 5. Things to avoid
- Future years in titles ("2027") on content written in 2026; Google and readers notice the mismatch.
- Any statistic without a primary source; drop "98% open rate"-style claims entirely.
- Publishing Meta prices we have not checked against Meta's own rate card; always add "as of" + source link + updated date.
- Ranking ourselves #1 in a listicle with no method; if we compare, publish the criteria, the date prices were checked, and where a competitor is the better choice.
- Screenshots of competitors' homepages as "reviews"; use our own product screenshots only.
- More than one mid-article product box and one end CTA; no pop-up walls on educational posts.
- Template residue: empty TOCs, "Example H2", broken read times, duplicated blocks; add a pre-publish checklist.
- FAQ schema that does not match the visible FAQ (Gallabox marks up 1 of 12).
- H1 and title tag that target different phrases.
- Thin posts (~500-1,000 words) on head terms; product announcements dressed as blog posts.
- Naming real clients, client numbers or internal incidents without written consent.
- Long verbatim copying from competitors or Meta docs; summarise and link.
- Legal or compliance claims (DPDP, Meta Tech Provider terms) without review; the Wasi privacy policy and consent wording are still pending legal review.
- Promising features that are not live (e.g. Instagram is "Coming soon" pending Meta review; Shopify not built).

---

## 6. URLs looked at
- AiSensy: https://m.aisensy.com/blog/ ; https://m.aisensy.com/blog/whatsapp-business-pricing/ ; https://m.aisensy.com/blog/what-is-a-whatsapp-template-message/ ; https://m.aisensy.com/blog/whatsapp-for-coaching-institute-or-tuition-center/ ; https://aisensy.com/pricing ; https://aisensy.com/whatsapp-business-api-pricing-calculator ; https://m.aisensy.com/blog/whatsapp-api-new-pricing/ ; https://m.aisensy.com/blog/whatsapp-broadcast-best-practices/ (search result)
- Wati: https://www.wati.io/blog/ ; https://www.wati.io/en/blog/send-bulk-whatsapp-messages/ ; https://www.wati.io/en/blog/difference-between-whatsapp-and-whatsapp-business/ ; https://www.wati.io/en/blog/best-whatsapp-marketing-software/ ; https://www.wati.io/en/blog/whatsapp-error-131049/ ; https://www.wati.io/en/blog/whatsapp-coexistence-solution/ (search result) ; https://www.wati.io/geo/run-the-whatsapp-business-app-and-api-on-one-number (search result) ; https://support.wati.io/en/articles/15932488-best-practices-to-reduce-whatsapp-utility-to-marketing-template-reclassification (search result)
- Interakt: https://www.interakt.shop/blog/ ; https://www.interakt.shop/whatsapp-business-api/whatsapp-business-api-pricing/ ; https://www.interakt.shop/blog/solo/when-does-your-brand-need-ai-marketing-teammates/
- Gallabox: https://gallabox.com/blog ; https://gallabox.com/blog/whatsapp-service-message-pricing ; https://gallabox.com/blog/whatsapp-chatbot ; https://gallabox.com/blog/interakt-vs-aisensy
- DoubleTick: https://doubletick.io/blog ; https://doubletick.io/blog/top-wati-alternatives-and-competitors/ ; https://doubletick.io/blog/whatsapp-business-greeting-message/
- Gupshup: https://www.gupshup.ai/resources/blog ; https://www.gupshup.ai/resources/blog/making-the-most-of-the-24-hour-service-window-in-whatsapp/ ; https://www.gupshup.ai/resources/blog/ai-voice-agent-cost/
- Benchmarks: https://blog.hubspot.com/marketing/whatsapp-marketing ; https://www.intercom.com/blog/what-is-customer-service
- Meta / gap checks (search results): https://developers.facebook.com/docs/whatsapp/pricing ; https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits/ ; https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization ; https://myoperator.com/blog/whatsapp-business-api-pricing-india-2026 ; https://respond.io/blog/how-to-use-whatsapp-business-app-and-api-at-the-same-time ; https://developer.8x8.com/connect/docs/whatsapp/whatsapp-business-app-coexistence ; https://woocommerce.com/document/notifications-with-whatsapp/order-notifications/ ; https://developers.secure.facebook.com/docs/whatsapp/api/messages/message-templates
