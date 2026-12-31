# Instagram: a button on the first message after a comment (built 2026-12-31)

## Purpose
People tap "Yes, send it" instead of typing YES. Asked for by the owner, 2026-12-31.

## How it works
- The first message can be a `send_interactive_buttons` step with one button (no new step type, no migration). Any answer goes on, as before; "no" and STOP end it.
- Default text: `Hi {name}! Shall I send the details? Tap the button or reply YES.`, button `Yes, send it`. Both can be changed. The button's name is not written under the message; "Choices" stay written out.
- Instagram on a computer does not show the button, so the text must keep the typed way.
- Meta does not document buttons in the one private reply to a comment. If it refuses them, `instagramService.send` sends the text alone (never after a timeout or a dead token).
- Choices as the first message are real buttons too.

## Who has it
Env `IG_FIRST_BUTTON_CLIENTS`: client ids or `*`. Unset = nobody: text only, form unchanged. Production: `*` since 2026-12-31 (owner, before the live test MANUAL_TESTS #123). To close it again, set it to empty and recreate the container.

## Impact map
`igFlowSteps.js` (first send), `socialMeta.firstButtonOpen`, `igAutomationDrafts.list` (`firstButton`), `ig-automations.js` (form, preview, Test). Existing automations change only when edited and published. Switching the button on or off makes a new first step: whoever waits on the old one goes to the team when they answer. WhatsApp and old Instagram flows: unchanged.

## Acceptance criteria (tests "First button" in `igFlowEngine.test.js`, `igAutomationsUI.test.js`)
1. The comment's message carries a real button. 2. A tap or a typed answer goes on; "no" ends it.
3. Refused by Instagram: the text alone, once, and an answer still goes on.
4. Not open for the client: text only.
5. Choices after a comment are real buttons.
6. With "Only after they follow you", the tap is checked first.
7. Held back by a limit, it later goes out with its button.
8. Started by a message: same text and button.
9. Form: on for new comment automations, can be renamed, switched off and on; gone when nothing follows; Test shows it.

## Not built
Rules turned into an automation keep a text first message; the button can be switched on there.
