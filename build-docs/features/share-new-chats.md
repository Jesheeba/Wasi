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
