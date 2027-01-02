# Instagram: link click count (built 2027-01-02, not deployed)

**Purpose.** A client sends a link by DM and cannot see whether anyone opened it. Show how many people did.

**What the client sees**
- Automation results: new tile "Opened your link", people, last 30 days, beside how many got a link that can be counted.
- Inbox: "Opened the link, 2 Jan, 10:15" under the message.
- Nothing to set up. Automations that are already live count from the day of the deploy.

**How it works**
- New table `ig_links`: id (random uuid), client, url, created_at, first_opened_at. One row per link per message, written just before the send.
- The "Open link" button gets `https://<APP_URL>/l/<id>` instead of the real address. `GET /l/:id` sets `first_opened_at` once and answers 302 to the stored url.
- The ids are kept in `ig_sends.extra.links`, so `igOutcome.results` counts them for the right automation.
- Counted: links in a button, from automations, rules, the AI and the team. The tile shows only the automation's own.
- Not counted: buttons on cards and in the menu, a link that stays text (Meta refused the button, `http://`, over 640 letters, `plainLink`) and "Open our profile".

**Main risk: links that open another app.** A `wa.me`, `chat.whatsapp.com`, `instagram.com` or Play Store link can open its app directly. Through a redirect, Instagram's own browser may show a web page instead. Clients do use such links (the Brainlit one opens a WhatsApp group).
- Until tested on a real iPhone and Android (D1, approved), these links go out as they are: WhatsApp, Instagram, Messenger, Telegram, Play Store, App Store (`countable` in `igLinkButtons.js`, copied by `appLink` in `ig-automations.js`). The results say they are not counted.

**Impact map**
| Touched | What could break |
|---|---|
| `igLinkButtons.linkMessage`, `instagramService.send` | every message with a link; the fallback to text must keep the real address |
| `services/igLinks.js`, mounted at `/l` in `server/src/app.js`, public | must not need a login |
| `igOutcome.results` | the other tiles |
| `ig-automations.js`, `app.js` inbox, preview | the preview and the inbox show the real address, never `/l/...` |
| privacy page, `help-content.js`, guide page | one sentence each |
| Migration 181 | table, read-only for the tenant role, RLS |

**Edge cases**
- Saving the row fails: the real link is sent, not counted. A count never costs anyone their answer.
- Counting fails at the click: still redirects.
- Meta refuses the button: plain text with the real address, the row is removed.
- Meta has trouble or does not answer: the message may be out, so the row stays and the link works.
- Same person taps five times: one person.
- Link checkers: HEAD requests, prefetch and known bot names (`facebookexternalhit` and similar) are redirected, not counted. A rare unknown bot can still count.
- Someone forwards the button address: counts for the person it was sent to.
- Open redirect: the address comes only from the table, never from the web address. Unknown id: a plain "link not found" page, 404.
- Only https links, as today. `Cache-Control: no-store`, `noindex`. No Referrer-Policy on the redirect, so the client's own website statistics still see Instagram.
- Wasi down: counted links do not open. Accepted, and the reason no link is counted without need.
- Client deleted: rows go with it, and old links stop.

**Acceptance (`igFlowEngine.test.js` "Link CL", screens in `igWhatHappenedUI.test.js` "Link clicks")**
1. An automation with a link sends a `/l/` button; the inbox shows the real address.
2. Opening it goes to the exact address, with its `?utm=` parts, and the tile goes up by one.
3. Opened again: still one.
4. HEAD and a known bot are not counted.
5. Row cannot be saved: the real link is sent.
6. Refused button: text with the real link, nothing counted.
7. Unknown id 404; no way to send people to another address.
8. WhatsApp and Instagram links go out unchanged; another client's clicks are never shown.

**Out of scope:** clicks per day, a follow-up to people who did not open it, WhatsApp links.
