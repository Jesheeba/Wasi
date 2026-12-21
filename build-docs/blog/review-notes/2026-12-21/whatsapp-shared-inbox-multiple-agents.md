# Notes: whatsapp-shared-inbox-multiple-agents

## (a) Wasi product claims and where verified
- Queues Unassigned / Mine / All / Needs a person / Resolved: index.html 465-469 (.queue-tab-btn, data-queue-filter); filtering logic app.js matchesQueueFilter (~3130).
- Owner login has no "Mine" (assigned_team_member_id never matches the owner's actorId): server/src/routes/chats.js GET / comment; app.js matchesQueueFilter.
- Assign: "Assign to" menu (index.html ~546-552); Agents may assign only to themselves, unassign only their own: chats.js POST /:id/assign, /:id/unassign (403 messages).
- Resolve / Reopen buttons (index.html 528-532) are Admin/Manager/Owner only: chats.js requireRole('Admin','Manager') on /resolve and /reopen; app.js disables both for Agents (~1803).
- A new inbound message reopens a resolved chat and keeps the assignee: chatsRepo.js insertInbound (status case when resolved then open) and comment ~358-369.
- Internal notes, "Internal notes" menu item, placeholder "type @ to mention a teammate", never sent to the customer: index.html 558, 657-665; chats.js /:id/notes comments. Mentions stored and shown as @Name on the note: app.js ~1942. No notification for mentions: CLAUDE.md Shared Team Inbox row ("an @mention in a note doesn't notify the mentioned team member anywhere").
- Canned Responses: Settings > Canned Responses, shortcut field ("What your team types after / to find it"): index.html 1718-1720, 3354-3379. "/" picker shows canned responses and approved templates, canned inserts text into composer: app.js ~2655-2729. Agents cannot add/delete: cannedResponses.js requireRole('Admin','Manager') on POST/DELETE; app.js hides add button for agents (~797).
- Roles and wording: Settings > Team "Invite Member" button, "Roles at a glance", invited people get an email then "Log in as a team member": index.html 1876-1891, 131. Role cards incl. Manager "Same access as Admin today." and Agent "Chats and contacts only. Can't run campaigns, edit automation, see analytics or change settings.": index.html 3414-3416. Owner always passes requireRole: server/src/middleware/requireRole.js. Team invite routes Admin/Manager: teamMembers.js.
- Needs a person: flow step "Hand Off to a Human" (app.js 5215, flow-editor/src/constants.js 122) sets ai_handover_reason (flowEngine.js ~269-276); queue tab; Chat menu count, pop-up with Open, cleared on reply/assign/resolve: build-docs/features/needs-person-alert.md, chats.js assign/resolve clear it, chatsRepo.js ~497. Status: deployed, live check pending (MANUAL_TESTS #54, #66). Described without results claims. AI handover deliberately not mentioned (allowlisted).
- Analytics > Team / SLA columns "Avg. first response", "Avg. resolution time": index.html 1515, 1579-1583. No live check found (in claims_to_check).
- No lock while typing: no presence/collision code found in app.js or chats.js (grep "is viewing|collision|presence").
- No auto-assignment: CLAUDE.md Shared Team Inbox row; docs/ai-agent/SPEC.md section 15.
- Coexistence phone replies not in Wasi: product-notes.md Topic 1 (b).
- Meta charges per delivered message (facts.md section 1); no seat count claimed (none in marketing/plans.js).

## (b) Platform facts NOT in facts.md
- https://faq.whatsapp.com/378279804439436 ("About linked devices"): "You can stay connected by linking up to four devices at a time to your account." -> "four devices" sentences in opening, takeaways, section 1 and FAQ 1.

## (c) Unsure (also in claims_to_check)
- The linked-devices FAQ does not mention the WhatsApp Business app specifically; assumed the same limit applies.
- Team / SLA analytics has no recorded live check.
- FAQ 2 ("WhatsApp's device limit does not apply to an API inbox") is reasoning from how API inboxes work (agents log in to the provider's software), not a quoted Meta sentence.
- Worked example (Madurai institute, 23 overnight chats, names Kavya/Arun) is illustrative.

## Review (agent review: fact, product, SEO), 2026-12-21

### Changes made
- Status set to ready; reviewed_by/reviewed_on filled; claims_to_check emptied.
- "Four linked devices" fixed. The cited page (faq 378279804439436, "About linked devices") is the personal WhatsApp page and does not mention the Business app. Replaced with the Business-app page faq 647349420360876 ("You can use up to four linked devices and one phone at a time"). Also found faq 395911122612120 ("About multi-agent"): paid multi-agent through Meta Verified or Meta One allows "up to 10 devices" and "Assign chats to agents", with "The premium version of this feature may not be available to you yet". The draft's claims that the Business app "shows every chat to everyone" with "no way to say who owns a chat" were therefore wrong or unverifiable and are removed; opening, takeaway 1, section 1 and FAQ 1 rewritten accordingly. "five people already means someone shares a screen" removed (phone + 4 devices = 5).
- Opening no longer says the API is required "because" of the device limit; it says the usual way is connecting the number to the API through a provider.
- "Most Indian small businesses start with one phone" -> "Many small businesses" (unsupported generalisation).
- Takeaway 3: "Agents should see chats and contacts" -> "Front-line agents need chats and contacts".
- Policy quote corrected to the policy's own phrasing ("must also have available prompt, clear, and direct escalation paths"; path named "human-agent transfer").
- Roles intro: "Each person picks up one of four roles" -> invited people get Admin, Manager or Agent; the Owner is the account itself (Invite Member drawer offers only three roles, index.html 3414-3416).
- Owner/Mine wording: "the Owner login itself has no 'Mine' queue" -> "has no chats of its own in the Mine queue" (the tab exists but is always empty for the owner: chats.js GET / comment; app.js matchesQueueFilter).
- Pop-up: "anyone logged in gets a pop-up" -> "people who are logged in get a pop-up" (first poll after login records pending handovers without alerting; needs-person-alert.md). Status deployed, live check pending (#66): described without results.
- Worked example labelled "not a real customer"; "first in Needs a person" -> "waiting under Needs a person"; Team / SLA described as what the tab lists (columns in index.html 1579-1583), no result claim.
- Cost paragraph: removed "five people answering the same chats cost the same as one" (could mislead if they double-reply); now "what you pay Meta depends on how many messages you send, not on how many people send them".
- FAQ 2 reworded so it no longer asserts as a WhatsApp rule that the device limit "does not apply"; it explains logins are set by the provider. FAQ 3 "Technically yes" -> "Yes, nothing technically stops it". FAQ 4 scoped to Wasi ("Not in Wasi"): no agent signature exists in the code.
- Sources: replaced 378279804439436 with 647349420360876; added 395911122612120.

### Product checks (code)
- Queues Unassigned/Mine/All/Needs a person/Resolved: index.html 465-469; filters app.js 3130-3136.
- Assign to / Unassign / Internal notes menu: index.html 546-558. Agent self-assign only, unassign own only: chats.js 104-137.
- Resolve/Reopen Admin+Manager (+Owner via requireRole): chats.js 139-168, middleware/requireRole.js.
- Reopen on inbound keeps assignee: chatsRepo.js insertInbound (status case) and comment.
- Canned responses POST/DELETE Admin/Manager only: routes/cannedResponses.js 13/19.
- Notes POST open to Agent; mentions validated and stored, no notification (only the flow Notify Team step emails): chats.js 177-204, flowEngine.js 330.
- Hand Off to a Human (list view label, app.js 5215; visual editor says "Hand Off to Human"), sets ai_handover_reason with the configured reason: flowEngine.js 269-277; cleared on assign/resolve: chats.js.
- Role cards text: index.html 3414-3416; "Roles at a glance" and team login line: index.html 1885-1891.
- Team / SLA tab Admin/Manager only: index.html 1512-1515.
- No reply signature / agent name sent to customers: grep app.js.

### Platform facts used that are NOT in facts.md (add to the fact sheet)
- https://faq.whatsapp.com/647349420360876 (About linked devices on WhatsApp Business): "You can use up to four linked devices and one phone at a time." "Linking multiple devices to your business account enables more employees to respond to customer messages." (read 2026-12-21)
- https://faq.whatsapp.com/395911122612120 (About multi-agent): with multi-agent "Connect up to 10 devices to your account" vs "Connect up to four devices"; features include "Assign chats to agents"; device limit "determined by the benefits included in your Meta Verified or Meta One subscription"; "The premium version of this feature may not be available to you yet." (read 2026-12-21). Meta One is not yet in facts.md.
- Note for facts.md: faq 378279804439436 ("About linked devices", personal WhatsApp) says "up to four devices at a time"; do not cite it for the Business app.
