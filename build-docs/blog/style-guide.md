# Wasi blog style guide

Readers: owners, marketers and support leads at Indian small and mid-size businesses
that sell or support customers on WhatsApp; developers for integration posts.
Goal of every post: answer one question better than any page now ranking for it, and
leave the reader able to act today.

## Structure (in this order)
1. **Answer first.** The first paragraph (2-3 sentences) answers the title's question
   directly. AI answer engines and Google snippets quote this paragraph.
2. **Key takeaways** as a short blockquote (3-4 bullets) right after the opening.
3. **Body sections** (`##`), each a question the reader would ask next. Use `###` for
   steps inside a section. 4-8 sections.
4. **Something only Wasi can show:** a worked example with Indian context (a coaching
   institute, a clinic in Coimbatore, a D2C brand), a real template text, a
   step-by-step that matches the actual Wasi screens, or a decision table.
5. **One table** where a comparison or a set of options exists.
6. **One mention of Wasi** where it genuinely solves the step being described, with a
   link to `/marketing/signup.html` or a relevant `/whatsapp-templates/...` page. No
   sales pitch elsewhere; the page ends with a fixed call-to-action box already.
7. **FAQ** in front matter (3-5 questions people actually search, answered in 1-3
   sentences each). Shown on the page and marked up for Google.
8. **Sources** in front matter: official pages (Meta developer docs, WhatsApp Business
   policy, government sites) for every platform fact.

## Voice
- Plain, direct, confident. Short sentences. Second person ("you").
- Indian context: INR (₹), IST, Indian business types and cities; Indian English
  spelling (organise, colour). No Hinglish in the body.
- Explain jargon the first time (e.g. "template message: a pre-approved message
  WhatsApp lets you send first").
- Bold sparingly: the one phrase per section a skimmer needs.

## Accuracy
- Platform facts, prices and limits only from `build-docs/blog/facts.md`; cite them.
- Never invent statistics, case studies, customers, quotes or results.
- Say "Meta" for the company, "WhatsApp Business Platform" / "WhatsApp Cloud API" for
  the product. Wasi is a tech provider on that platform, not Meta.
- Competitors may be named only with facts from their own public pages, dated.
- Write "at the time of writing (Month YYYY)" before anything that changes often.

## Length and format
- 1,200-2,000 words for guides; 900-1,300 for narrow how-tos. Never pad.
- Title <= 65 characters, contains the primary search phrase near the start.
- Description 120-155 characters, a complete sentence with the phrase.
- Slug: the primary phrase, lowercase, hyphenated, no dates or stop words.
- Internal links: 2-4 to other posts or template pages, descriptive anchor text.
- No emoji, no exclamation marks, no "#" heading in the body.

## Banned
"In today's fast-paced world", "in the digital age", "game-changer", "unlock the
power", "look no further", "delve into", "revolutionize", "in conclusion",
"it is important to note", "without further ado", "elevate your". (The build
refuses posts that contain them.)
