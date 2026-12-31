# Instagram: follow invitation, reminder, ready-made flows (built 2026-12-25)

## Purpose
Grow the page without breaking Meta's rules, win back people who took the file and went quiet, and let any client start an automation without building a flow by hand.

## Decision: "must follow first" removed
> Offered again as each client's own choice since 2026-12-31: `instagram-follow-first.md`.

Meta's spam policy forbids "requiring users to engage (in the form of likes, shares, follows...) to gain access to specific, exclusive content" (read 2026-12-24). The follow requirement shipped in `instagram-file-gates.md` was never switched on by a client and is replaced by an invitation sent after the file. `ig_rules.require_follow` and `follow_text` are unused; drop them in a later migration. `IG_FOLLOW_CHECK_CLIENT_IDS` is no longer read.

## How it works
- **Invitation** (`ig_rules.invite_follow`, `invite_text`): after the file and cards, text plus profile link. Not sent to people Instagram says already follow.
- **Reminder** (`reminder_hours` 1-22, `reminder_text`): once the file is sent, `ig_conversations.remind_at` is set. Any message from the person (`upsertConversation`) or a human reply (`instagramService.send`) clears it. `igAutomation.sendDueReminders` runs on sequenceRunner's 30 s tick, claims rows before sending (at most once), and skips a rule that is off or deleted. Limits and the 24-hour window apply; a skip is recorded with its reason.
- **Ready-made** (Rules tab): "Send a PDF" fills in a new rule. "Fees enquiry" and "Book a demo" open a form; `POST /api/instagram/ready-made` (Owner/Admin/Manager) creates an active Instagram flow in one transaction (`services/igReadyMade.js`): intro, question with 1-3 buttons, the answer for that button (fees), WhatsApp number, thanks, team alert. The rule form then opens with that flow chosen; nothing runs until the rule is saved. The flow can be edited in Automation > Bot Flows.
- Migration 160.

## Impact map
`igAutomation.js`, `instagramService.js`, `sequenceRunner.js`, `routes/instagram.js`, rule form. Flow engine unchanged. Overlaps with the proposed MC-8 gallery, which can reuse `igReadyMade.js` for its Instagram entries.

## Known limit
Every automatic message counts toward the account's hourly limit (default 30, up to 200). A rule with everything on uses up to 7 per person, so busy accounts should raise it in Instagram > Settings.

## Acceptance criteria
1. The file always goes; only people who do not follow (or when Instagram will not say) get the invitation, last.
2. The reminder goes once, when due, to people who went quiet.
3. A message from them, a team reply, or a rule switched off stops it.
4. Outside 24 hours nothing is sent and the reason is recorded.
5. A fees enquiry runs from a comment to the saved number, the thanks and the team alert.
6. A demo works without answers; an unexpected reply still reaches the number question.
7. Missing fees, equal choices, too-long messages and an unknown kind are refused.
8. The screens fill in, save and reload these settings.
