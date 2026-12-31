# Share new chats out automatically (PLAN, not approved, nothing built)

## Purpose
When an account has several people answering, each chat that needs a person goes to one of them, in turn. Today someone must assign every chat by hand.

## Is it worth building now? (production, read-only, 2026-12-25)
- 2 live accounts have a team member who has set a password. Each has exactly **one**.
- 1 of 7,856 open WhatsApp chats is assigned to anyone.
- So **no client would use this today**. It is a selling point against other platforms, not a fix for a current problem.
- Recommendation: build it when a client with 2 or more agents asks or signs up. Do Google Sheets first.

## How it works
1. Settings > Team: switch "Share new chats with the team" (Owner, Admin). Off by default.
2. Each team member has "Gets new chats" (on by default; Owner/Admin change anyone's, a person changes their own when away).
3. A chat is shared when a person is needed:
   - the AI assistant or a bot flow hands over, or
   - a customer writes and no flow, rule or AI assistant is going to answer.
4. Taking turns: the person who has waited longest since their last shared chat. Not "fewest open chats": clients rarely mark chats resolved, so that count means nothing.
5. The person gets the pop-up, sound and desktop notice the "needs a person" alert already uses. Admins and the owner still see everything.

## The main risk: the AI assistant going silent
An assigned chat counts as "a person is on it" (`humanActivity.isHumanActive`), which silences the AI assistant and the `*` rule. Assigning in the usual way would switch them off, chat by chat, for good.
- `chats.assigned_by` = `person` or `auto`. An `auto` chat does not count as "a person is on it" until that person replies; it then becomes `person`, as today.
- Sharing does not end a running flow and does not clear the "needs a person" flag. Both still end when a person replies.

## Architecture
- Migration (next free number when built): table `chat_sharing` (`client_id` primary key, `enabled`), `team_members.gets_new_chats`, `team_members.last_shared_at`, `chats.assigned_by`; grants and RLS as migration 013.
- `services/chatSharing.js` `share(clientId, chatId)`: one transaction, locks the account's `chat_sharing` row so two messages at once never pick the same turn or share one chat twice. Never throws to its caller.
- Called from the webhook after flow, rules and AI have decided, and from the two places that set `chats.ai_handover_reason` (`agentService`, `flowEngine`).

## Impact map
| Touches | What could break |
|---|---|
| `humanActivity.js` (AI gate 4, `*` rule) | AI silent for good, or talking over a person |
| `metaWebhook.js` | a sharing error must never stop the message being stored or forwarded |
| `routes/chats.js` assign / unassign / resolve | must set or clear `assigned_by` |
| `chatsRepo` person-replied paths (inbox, own phone) | must turn `auto` into `person` |
| `teamMembersRepo` | removing a person: their chats become unassigned (exists already) |
| Needs-a-person alert | shows whose chat it is; still appears if nobody was available |

## Edge cases
- Nobody available: the chat stays unassigned with today's alert to everyone.
- Invited people who have not set a password get nothing.
- Customer returns: stays with the same person while that person is active and gets chats; otherwise shared again.
- STOP messages, blocked contacts, suspended and API-only accounts: never shared.
- The existing 7,855 open chats are not shared when the switch goes on, only when the customer writes again.
- The owner is not a team member, so gets no shared chats.

## Acceptance criteria
1. Off by default; with it off nothing changes.
2. Four chats, two people: two each, in turn; also when messages arrive at the same moment.
3. Away, invited and removed people get none; nobody available leaves it unassigned.
4. A chat a flow, rule or the AI answers is not shared until a handover.
5. A shared chat the person has not answered: AI, `*` rule and running flow work as before. After their reply they stay quiet, as today.
6. A failure in sharing never loses the message or its forwarding.
7. Only Owner/Admin switch it; each person can set only their own availability.
8. Only the chosen person gets the pop-up; Owner, Admin and Manager see all.

## Decisions for the owner
- D1. Build now, or wait for a client with 2+ agents? Recommended: wait.
- D2. When a shared chat is resolved, forget the person? Recommended: yes, so the AI can answer next time.
- D3. Which roles take turns? Recommended: Agents and Managers; Admins only if switched on for them.
- D4. Instagram chats too? Recommended: later; they cannot be assigned at all today.

## Not in this plan
Working hours per person, skills or languages, moving a chat on after no reply, reports per person.

## Update 2026-12-31 (owner asked again, with 4-5 people on one number)
Read with [team-logins](team-logins.md), which comes first: people must be able to log in.

### How it works today (checked by running it)
- 8 new customers wrote in: 0 were assigned. Everyone sees every chat, Agents included.
- Owner, Admin and Manager assign to anyone; an Agent only to themselves. Customer returns after resolve: same person keeps the chat.
- Gaps: replying to a free chat does not claim it; an Agent can reply in, or take, a colleague's chat with no warning; a chat can be assigned to someone who has never logged in; the assigned person is not told.
- Production: 1 of 8,336 chats is assigned.

### What others do
| Product | Who gets the chat | Away people | No reply | Agents see |
|---|---|---|---|---|
| Wati (Business plan and up) | in turn, or fewest open | can be skipped | moves to the next person | own chats only, optional |
| respond.io | in turn, or fewest open | online only | not stated | not stated |
| Intercom | fewest open, tie = waited longest | skipped, chat waits | not stated | not stated |
| Interakt | rules, then shared evenly | not stated | not stated | not stated |
| AiSensy | by tag or field; no auto-share found | not stated | not stated | matching chats only |

### Changes to the plan above
- Order stays "in turn". New: skip a person who already has 10 customers waiting for a reply (`last_inbound_at` newer than `last_agent_reply_at`, last 24 hours). This does not depend on chats being resolved.
- The first person to reply to a free chat gets it.
- The assigned person gets the pop-up and sound, for manual assignment too.
- Taking a colleague's chat asks first and is noted in the chat.
- Setting "Agents see only their own and unassigned chats", off by default, enforced on the server for every chat route, alert and export.
- No reply in 10 minutes (setting) during sharing hours: move to the next person, each person at most once, then unassigned with the alert to everyone. Manual assignments never move.
- Outside sharing hours nothing is shared; waiting chats are shared when hours start.
- Only people who have logged in can be assigned.

### Build order
1. team-logins. 2. Claim on reply, tell the person, ask before taking, own-chats setting. 3. Sharing in turn. 4. Move on after no reply, sharing hours.

### More acceptance criteria
9. 8 customers, 4 available people: 2 each, also when they write at the same moment.
10. A person with 10 waiting customers is skipped; if everyone is full the chat stays unassigned with the alert.
11. With "own chats" on, an Agent gets 404 for a colleague's chat on every route.
12. An unanswered shared chat moves once per person and never moves after a reply.

### Decision change
- D1: was "wait for a client with 2+ agents". Now recommended: steps 1 and 2 now, step 3 straight after. D2 changes to "keep the person, and set `assigned_by` back to `auto` on resolve": returning customers get the same person, and the AI may answer again until that person replies.
