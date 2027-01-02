# Instagram: "My next post" and "Someone shares my post with me" (approved 2027-01-02; A built, B not)

Two new ways for an automation to start. Built and deployed one after the other.

## A. My next post

**Purpose.** Set up the automation before publishing, so the first comments are answered. Today: pick a post that exists, or "Any post", which also answers the old ones.

**What the client sees**
- Post picker: "My next post, the first one you publish after Go live".
- Until then: "Waiting for your next post". After: the post's picture and name, like any other.

**How it works**
- Meta sends no message when a post is published. Wasi finds it at the first comment: load the newest posts and take the oldest one published after Go live. Opening the Automations page does the same.
- While waiting, `ig_rules.media_id` holds `next:<time of Go live>` instead of a post number. No post has that number, so a waiting rule answers nobody. An empty value would mean "any post", and a mistake there would answer everyone.
- Found: the real number replaces it in the rule, in one update that only works while it is still waiting. A draft made before that gets the number when it is opened or published (`igAutomationDrafts.docOf`).
- Code: `services/igNextPost.js` (`look` at a comment, `settle` when the posts are loaded); `igMatch.isNext` tells a waiting value from a post number. Anything new that reads `media_id` as a post must check it.
- No migration.

**Edge cases**
- Comment on an old post: no answer. The post's date is remembered, so each old post is looked up once.
- Meta does not answer: no guess. The comment is listed under "What happened" with the reason, and "Send to past comments" can answer it.
- Two first comments at once: one post, both answered.
- Published twice before any comment: the first one.
- Post deleted before it was found: the next one.
- Edited after the post was found: keeps that post.
- Paused and switched on while waiting: waits from then.
- Two automations waiting: both take the same post. With the same word Go live says that only one answers; with different words both work.
- A post that is only an ad (not on the profile) never counts. Its comments ask Instagram at most once a minute.
- Two connected accounts: the account of the first comment gives the post.
- A boosted copy counts as the post. Stories and live videos are not posts.
- A collab post published by the other account may not be in the client's own list: check live.

**Acceptance (NP1-NP7)**
1. Comments on old posts are not answered while waiting.
2. First comment on the new post is answered, and the page shows the post.
3. A second new post is not answered.
4. Two comments at the same moment: one post, two answers.
5. Meta error: nobody gets a wrong answer, and the reason is shown.
6. Edit and Go live again keeps the post.
7. Every other reader of `media_id` (old Rules page, past comments, checks, Test window) copes with a waiting rule.

## B. Someone shares my post with me

**Purpose.** People send a post to the shop and mean "I want this". Today it waits for the team, and a shared post reads "Attachment" in the inbox.

**What the client sees**
- Under "Not about a post?": "They send you your post". Any of your posts.
- Inbox: "Shared post" instead of "Attachment".

**How it works**
- New start `share`. The event stays a `dm`; its shared post's number is kept from Meta's `ig_post_media_id`.
- Only the client's own posts count. Someone else's post sent to them starts nothing.
- Order: a running automation first, then a word in the message, then the share, then "any message". Once a day per person, like "any message".
- Migration: `ig_rules.applies_to` gains `share`, next free number.

**What we do not know yet (production, all time)**
| Meta sent | Times | Can we tell it is ours? |
|---|---|---|
| `ig_post` | 8, one account | has a post number; not yet compared with the client's own list |
| `ig_reel` | 10, three accounts | has only a video number, maybe a different one |
| `unsupported_type` | 27, one account | no, Meta says nothing about it |

- **First step, before any code:** compare those 18 with the clients' own posts on the server, reading only.
- Posts match, reels do not: build for posts only, and the screen says so.
- Posts do not match either: only the inbox label is built.

**Acceptance (SH1-SH6)**
1. Own post shared: starts once, not twice the same day.
2. Someone else's post: nothing.
3. Share with "price" in the text: the word rule answers.
4. Share while an automation waits for an answer: no second automation.
5. Inbox label.
6. Opted out, blocked, paused or a person in the chat: silent, as for every start.

## Impact map (both)
| Touched | What could break |
|---|---|
| `igMatch.js` (server and Test window), `igAutomation.js` | which automation answers; every existing start must behave the same |
| `igAutomationDrafts`, `igAutomationChecks`, `igPastComments`, `routes/instagram.js` | saving, warnings, sending to past comments |
| `igInboundMedia.parseAttachments`, `instagramService.parseMessage` (B) | incoming files |
| `igOutcome`, `ig-automations.js`, `app.js`, `help-content.js`, guide page | wording |
