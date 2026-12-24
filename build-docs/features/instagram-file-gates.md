# Instagram: follow us / share your number before the file (built 2026-12-24)

> The follow step was removed 2026-12-25 (Meta's spam policy); see `instagram-ready-made.md`. The number step and buttons below still apply.

## Purpose
A comment rule's file can grow the page (follow first) and bring leads (WhatsApp number), then offer a next step (buttons), without building a bot flow.

## How it works
- Order: comment -> DM with the "Send me the PDF" button -> tap -> follow step -> number step -> file -> cards with up to 3 buttons each (the existing `cards`, now allowed on a comment rule with a file).
- Follow: Graph `/{IGSID}?fields=is_user_follow_business`; Instagram answers only after the person has sent a DM, so it cannot be checked on the comment. Checked live for @auratel.official 2026-12-24. Not following: text, profile link and an "I've followed" button (`wasi_follow:<rule id>`; "done" typed works too).
- Number: whatever they type next is the answer; `igFlowSteps.captureWhatsappNumber` saves and links it as in MC-6b. Skipped when the chat already has a number or contact. Opt-in stays `unknown`.
- Each step asks at most twice, then the file goes anyway (owner, 2026-12-24). If Instagram will not say whether they follow, the file goes.
- State: `ig_conversations.pending_offer` `{ruleId, step, asks, at}`, valid 24 h, cleared when the file is sent. Migration 159.

## Who has it
The follow step only for `IG_FOLLOW_CHECK_CLIENT_IDS` (unset = nobody; Auratel first) until Meta's rules on "follow to get something" are checked. Number and buttons: every Instagram account.

## Impact map
`igAutomation.js` (`askFirst`, `sendOfferedFile`, `sendRuleCards`, `automate` order), `instagramService.isFollower`, `routes/instagram.js`, rule form. A waiting bot flow still takes the DM first. While the number is awaited, rules and AI do not answer that person's next DM (at most two).

## Acceptance criteria
1. Not following: asked with a button; after following, the file goes.
2. After two asks, or when Instagram will not say, the file goes. Other DMs meanwhile are handled normally.
3. A number is saved as a contact with opt-in unknown, then the file goes; known people are not asked.
4. An answer that is not a number is asked once more, then the file goes.
5. All steps together run in order and end with the buttons.
6. Without a file these settings are refused; the follow step is refused for accounts not opened.
7. The form shows the settings only with a file, and the follow step only where opened.

## Not built
A "Follows us?" step in the flow editor, follow-up messages, open counts.
