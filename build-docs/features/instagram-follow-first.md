# Instagram: only after they follow you (built 2026-12-31)

## Purpose
A client can choose that the details or the file go only to people who follow the account.

## Decision (owner, 2026-12-31)
Brings back, as each client's own choice, what `instagram-ready-made.md` removed on 2026-12-25. Meta's spam policy forbids "requiring users to engage (likes, shares, follows...) to gain access to specific, exclusive content". The owner was told and wants clients to decide. So: off by default, a warning beside the switch, and the same advice in the Go live checks. The invitation after the file stays the recommended way.

## How it works
- A `send_interactive_buttons` step with `must_follow: true`, one button and `retry_body`. No new step type, no migration.
- Order: comment, first message, their answer, follow check, details. The check is Graph `is_user_follow_business` (`instagramService.isFollower`).
- Follows already: the step is skipped. Does not: the text, the profile link (added by Wasi) and the button.
- Any answer checks again. Still not: Wasi waits 2 seconds after a tap (4 after typed text), checks once more (a new follow can take a moment), then asks again. Up to 3 times, then the team is told and the run ends.
- Instagram gives no answer (error, no consent): the person is let through. Only a clear "does not follow" holds someone back.
- As the first message to a comment everyone is asked, because Instagram only says who follows once they have written.
- "No" ends it, STOP opts out, another automation's word is answered by that automation.
- Screen: Automations > "Only after they follow you", for a file or a message. It replaces the invitation while on (they follow already). Test asks the tester who follows.

## Impact map
`igFlowSteps.js` (execute, ask again), `flowEngine.js` (`runSteps` goOn, `continueActiveFlow`, `notUnderstood`), `igAutomationChecks.js` (length with link, loops and waits, advice), `igMatch.js` `refuses`, `ig-automations.js`. WhatsApp flows unchanged.

## Not built
- The switch for "Choices" (each choice its own answer).
- The old builder shows the step as buttons and does not name the follow check.

## Acceptance criteria (tests "Follow AC1-7" in `igFlowEngine.test.js`, screen in `igAutomationsUI.test.js`)
1. After a comment only followers get the details, others once they followed.
2. A follow noticed a moment later counts without asking again.
3. When Instagram does not say, nobody is held back.
4. Three repeats, then the team is told.
5. "No", STOP and another automation's word work as elsewhere.
6. As first message: everyone asked, then checked.
7. A full hourly limit lets nobody through and keeps the count.
9. A tap without following is answered in about 2 seconds plus sending (was 7 to 9: 4 s of waiting, then the runner's next 5 s look; `flowRunner.wakeIn`, 2026-12-31).
8. The screen warns, saves the step between the first message and the content, and Test plays it.
