# Help bot: answers questions about using Wasi (no AI)

Status: BUILT 2026-12-31 (approved by the owner the same day). Not deployed. No migration.

## Purpose
People using Wasi ask "How do I send a campaign?" and get a tested answer at once, without waiting for the team.

## Owner decisions (2026-12-31)
- Keyword matching against answers we write. No AI, no key, no cost per question.
- For every logged-in client and their team members. Not on the public website.
- Separate from the AI Assistant, which answers clients' customers on WhatsApp.

## Today
The Help and support panel has a search box over 16 page guides. It needs every typed word to appear in one guide, so
"how do i send a campaign" can find nothing. It lists articles; it does not answer.

## Architecture (browser only: no server, database or migration)
- `help-content.js` (already served and in the Dockerfile): add `ANSWERS`, about 100 entries:
  `{ id, q, ask: [other ways to ask], keys: [keywords], a: [steps], go: [view, section], who }`.
- Same file: `findAnswers(text)`, a pure function that Node tests can call. It lowercases, drops filler words (how, do, i, the...),
  joins word forms (campaigns/campaign, sending/send), maps synonyms (broadcast = campaign, blue tick = verified,
  recharge = wallet), forgives one wrong letter in words of 5+ letters, and scores each answer; rare words count more.
- `app.js`/`index.html`: the search box in the Help and support panel becomes a chat:
  1. Greeting and 4 common questions for the page the person is on.
  2. Clear match: the answer as short steps, with an "Open Campaigns" button.
  3. Several close matches: "Did you mean" with up to 3 buttons.
  4. No match: says so, and offers "Message the Wasi team" with the question already filled in, or WhatsApp.
  5. After an answer: "Did this help?" Yes / No. No leads to step 4.
- Greetings and thanks get a short reply. Tanglish wording ("campaign epdi anupuradhu") goes in `ask`/`keys`.

## Answers cover
WhatsApp connection, 24-hour rule, templates and rejections, campaigns and failed messages, contacts and import, opt-in/STOP,
automation and flows, forms, Instagram, Lead Ads, team and roles, billing and plans, API keys and webhooks, AI Assistant,
analytics, account and login. Each answer is checked against the current screens and code before it goes in.

## Impact map
| Touches | What could break |
|---|---|
| `help-content.js` | "?" page help and the tour read the same file |
| Support panel in `app.js`/`index.html` | tickets, WhatsApp link, `supportPanel.test.js` (its search test changes: search becomes chat) |
| Navigation (`goToSetupStep`) | an answer must not open a page the plan or role hides |
| `design-system.css` | accessibility test (light and dark), phone layout |

## Edge cases
- Empty, one letter, emoji, very long text, HTML typed in (shown as text only).
- Agent asks about billing: the answer says who can do it, with no button to a screen they cannot open.
- Account without WhatsApp or Instagram: no button to a locked page.
- Two questions in one message: best match first, the other under "Did you mean".
- Chat is kept while the page is open and cleared on logout or refresh; nothing is stored on the server.

## Acceptance criteria
1. A test list of at least 150 real wordings (English, spelling mistakes, Tanglish), written before tuning: at least 90%
   show the right answer first or under "Did you mean", and at most 3% show a wrong answer as a clear match.
2. Questions not about Wasi never get an answer, and at least 9 in 10 get "I don't know that one" (was: all of 20; the
   built bot shows a "Did you mean" for 3 of 50, such as "how to file gst return").
3. Every answer's button opens a page that exists; a test checks all of them.
4. No match -> ticket form opens with the question in it.
5. Works by keyboard and screen reader, and at 375 px, light and dark.
6. No request leaves the browser when a question is asked.

## Build order
1. Matcher + answers + wording tests. 2. Chat in the panel + UI tests. 3. Full regression, docs, push.

## Limit
It knows only what we wrote: a new feature needs its answers added with it. "LLM when no answer matches" can be added
later at step 4 without changing the rest.

## As built
- 109 answers. "None of these" is offered under "Did you mean". The ticket holds the person's own words and never replaces text they typed.
- Score on 210 wordings from a tester who had not seen the answers: 90.0% found, 1.4% plainly wrong, 24 of 25 off-topic refused.
  Later corrections from the review moved it to 91.0% / 1.4% / 24 of 25.
- Scores and word lists are set on the `tuning` wordings in `server/test/helpBot.wordings.json`; never tune on `blind`.
- To add an answer: add it to `ANSWERS` in `help-content.js` with 5 or more ways people ask it, then run `helpBot.test.js`.
- 31 answers with the most risk were checked twice against the code; the rest once, by their writer.
