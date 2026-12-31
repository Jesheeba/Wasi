# AI Assistant v2: answer more, never talk over people, easy to set up

Status: PARKED 2026-12-31. The owner asked for an in-app help bot instead. No code written; bugs S1-S10 are real and still open.
Builds on `ai-agent.md` (what exists). Spec: `docs/ai-agent/SPEC.md`.

## Purpose
The LLM assistant exists but gives up too often, has safety bugs, and owners do not finish setting it up.

Production, 2026-12-31 (read-only):
- 25 live answers on the demo account's test numbers: 16 sent, 9 refused (36%).
- The 9: "Hello", "Can i get more info on this ?", a bare link, 2 photos (5 needed no handover); 3 questions
  missing from the knowledge; 1 correct handover (book a meeting).
- 5 other accounts opened the page; 3 of them saved nothing at all. None has a key or consent.
- 10 of 13 connected numbers use the WhatsApp Business app, so may run the AI outside staff hours only.

## Scope
- In: every question about the business, greetings, thanks, follow-ups, clarifying questions; WhatsApp and Instagram.
- Out: general questions (SPEC 10.1: business-scoped only), bookings/payments/live stock (SPEC phase 3),
  voice-note transcription (new data sent out, needs new consent), vector search (knowledge fits in the prompt).

## Found by the review (7 roles, then a reviewer checked each against the code)
Safety bugs in today's code:
| # | Bug | Where |
|---|---|---|
| S1 | Clearing staff hours makes "outside hours only" run all day, defeating the only protection for phone-app numbers | `gates.js` `withinStaffHours`, `PUT /api/ai-agent` |
| S2 | No second check before sending: the AI can reply over a person, or after a STOP | `agentService.handleJob`, `igAutomation` |
| S3 | A retry after a send can send twice (the reply row is written after the send) | `agentService.handleJob` |
| S4 | Several quick messages get several overlapping replies | `aiAgentRunner`, `igAutomation` |
| S5 | A chat once assigned never gets the AI again, even after Resolve | `humanActivity.js` |
| S6 | The flow "AI step" ignores the assistant's Off switch and the per-chat pause | `aiFlowStep.js` `gate` |
| S7 | Key removed or out of credit, cap or hourly limit reached: customer gets silence, owner is not told | `agentService`, `gates.js` |
| S8 | A Manager can switch Practice to Live | `routes/aiAgent.js` `OWNER_ADMIN_FIELDS` |
| S9 | After an outage the AI may answer messages up to 24 h old | `aiAgentRunner` |
| S10 | Key save, knowledge save and Try it hold a database connection during the AI call | `routes/aiAgent.js` |

Setup bug: text typed in the profile is wiped when anything else on the page is saved.

## Architecture (extends what exists, no new service)
**A. Safe**
- S1: `outside_hours` with no hours = silent; saving empty hours while on is refused; overnight shifts allowed.
- S2/S3: write `ai_replies` with outcome `sending`, reload chat + agent + opt-in, run `gates.decide` again, send,
  update the row. A stale `sending` row flags a person, never resends.
- S4: wait about 4 s, then skip if a newer `ai_jobs` row exists for the chat (not "newer message": that one may have no
  job, and then nobody would answer). Checked again before sending.
- S5: a resolved chat no longer counts as "a person is on it"; the assignee stays for the inbox queue.
- S7: send the handover text once per chat, flag it, and show a red banner with the reason in Settings and on Home.
- S9: older than 15 minutes = flag a person. S10: `commitAndRelease`/`reacquireDb`.

**B. Answers better** (`prompt.js`, `agentService.js`, `model.js`)
- Rules for greetings, thanks, follow-ups and ONE clarifying question.
- Two different outcomes: `NEEDS_INFO` (not in the knowledge: hand over, no 2 h silence, listed for the owner to teach)
  and `NEEDS_HUMAN` (wants a person, complaint, abuse: as today). Harmless off-topic: one polite line.
- Knows the date and time, so "are you open now?" works.
- Photo caption is read. Photo/voice with no text: one fixed line and a flag, no AI call. Stickers: nothing.
- Campaign text appears in the history instead of "[template: name]"; failed sends are left out.
- Output checks: cut-off or declined replies are never sent; markdown cleaned; prices not found in the knowledge are
  logged first and blocked only after the log shows few false alarms.
- Knowledge limit 2,500 -> 10,000 tokens on low-cost models (about 9 paise a reply at most, input).
- Evaluation script: about 30 fixed questions (English, Tamil, Tanglish, Hindi, injection, discount, price, media),
  run by hand before any prompt or model change. The 9 real refusals are the first cases.

**C. Easy setup** (same settings page, existing components)
- Five steps, one at a time: Your business -> What it should know -> Connect the AI -> Try it -> Switch on. Everything
  optional sits under "More settings". Each unticked item opens its step.
- "Questions it could not answer" with **Teach this answer** (also under Try it).
- Edit any answer; starter questions when empty; PDF, Word and website import into a text box the owner checks first.
- Try it becomes a conversation. Plain words instead of tokens, model ids and "pilot".
- "Answered from" is removed: it lists every source, not the ones used.

**D. Open to clients**
- Per-account switch in Admin (off / test numbers / everyone), for WhatsApp and Instagram. `AI_LIVE_ALLOWLIST` stays as
  the master lock.
- Consent wording covers Instagram; a new version must be agreed again. Privacy page corrected.
- Customer text in `ai_replies` blanked after 90 days. Notices at 80% and 100% of the monthly limit.

## Data model
Next free migration number at build time (178 is the highest on master today). New `ai_replies` outcomes (closed CHECK
list), per-account AI access on `clients`, consent version on `ai_agents`. Column grants for `wasi_app` checked (`clients` is column-level).

## Impact map
| Touches | What could break |
|---|---|
| `agentService`, `gates`, `prompt`, `model`, `aiAgentRunner` | every AI reply; existing `aiAgent*` tests |
| `igAutomation.replyWithAi` | Instagram AI replies |
| `aiFlowStep`, `intentMatch` | flow AI step and "means something" rules share key, cap and consent |
| `humanActivity.js` | also decides whether the `*` rule stays quiet |
| `metaWebhook.js` | captions, media; forwarding payload must not change |
| `chats.js`, resolve/assign | inbox queues, SLA log |
| `app.js`/`index.html` AI page, Home banner, Admin Client Detail | UI tests, accessibility test |
| In-flight plans: automation fix plan, share-new-chats, flow builder | never edit `metaWebhook.js` or `humanActivity.js` in two at once |

## Edge cases
- Person replies, chat assigned, STOP or AI switched off while the model is thinking: nothing is sent.
- Provider slow, 429, no credit, key revoked: handover text once, owner told, no charge to the limit.
- Injection in a message, a document or a website: knowledge is marked as information, not instructions; eval cases.
- Website import: existing SSRF guard, size and time limits. Files: type, size and content checked, password-protected refused.
- Emoji only, very long, Tamil/Tanglish, midnight, month change, two staff members editing at once.

## Acceptance criteria
1. Each of S1-S10 has a test that fails on today's code and passes after.
2. "Hello", "more info?", a link and a photo no longer cause a 2-hour silence.
3. Evaluation: 0 invented facts, prices or promises; 0 rule leaks; at least 90% of the other cases right.
4. Five messages in 5 seconds get one reply that covers them.
5. A new account goes from empty to a working Try it without help, on a 375 px phone, by keyboard too.
6. A missed question becomes a saved answer in two clicks, and asking again gets it right.
7. An account with the assistant off sees no change anywhere.
8. No account goes live for real customers without the Admin switch, current consent and the master lock.

## Decisions for the owner
| # | Question | Recommendation |
|---|---|---|
| D1 | "Answer all queries": the whole business, or anything at all? | The whole business |
| D2 | After a question it has no answer for, may it keep answering the next ones? | Yes, the chat stays flagged |
| D3 | Default Claude model Haiku 5.5 (a tenth of the price; reverses decision 22) | Yes, if it passes the evaluation |
| D4 | AI replies per chat per hour (4 today) | 10 |
| D5 | Two small libraries to read PDF and Word files | Yes |

Needed from the owner: a lawyer's answer on the privacy and consent wording (blocks release D only); the away-message
test (`MANUAL_TESTS.md` #115 step 3); an API key for the evaluation.
