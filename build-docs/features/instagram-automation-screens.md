# Instagram automations: list, quick setup, preview, Test, Go live

Step 3 of the new Instagram flow builder (approved by the owner 2026-12-25). It uses the engine from step 2 ([instagram-automation-engine](instagram-automation-engine.md)). The Rules tab stays until the new screens can do everything it does.

## Purpose
A shop owner turns a comment into an answer in a few clicks, sees what the customer will see, tries it, and can include people who already commented.

## Architecture
- Instagram > **Automations** tab: `ig-automations.js` (served file, listed in the Dockerfile) draws the list, the post picker, the form, the phone preview, Test and the Go live window. Helpers come from `app.js`; nothing is copied.
- The stored automation document is the only truth. The form shows it when it fits; when an automation has grown past the form, the rest is one card and no step is lost.
- Saves by itself. A change made somewhere else (409) or a lost connection is said on the page, and Go live stays off until it is saved.
- **Test** runs in the browser with the server's own matching (`utils/igMatch.js`, `utils/optOutKeywords.js`, served raw: no internal remarks in them). Nothing is sent or stored.
- **Old rules** open as an automation without being copied. The first change makes a draft; going live turns the same `ig_rules` row into the start, so history and once-a-day counting go on. Cards, reminders, several messages in turn and quick replies keep the old form.
- **Past comments:** `sendToPast` on publish queues in the same transaction: both or neither. Progress, Stop and who was not reached (with the reason) show on the automation.
- `middleware/tenantContext.js`: when the browser disconnects before the answer, the request finishes and commits or rolls back as one. Before, the connection was released under it and the rest was saved piece by piece.

## Refusals worth knowing
| Code | Means |
|---|---|
| `rule_changed` | The old rule changed after the draft was made. Publish again with the `ruleVersion` from the answer, after the person has seen it |
| `is_automation` | An old Rules tab tries to change a rule that became an automation |
| `past_busy`, `past_blocked` | Nothing went live; the screen offers going live without past comments |

## Impact map
| Touches | What could break | Guard |
|---|---|---|
| `igMatch` used by rules, choices, phone numbers, WhatsApp keywords | Who gets an answer | Compared with the replaced code on 150,000 random inputs; all rule suites |
| `tenantContext` | Every logged-in page | `tenantDisconnect`, tenant suites, full regression |
| `routes/instagram.js` rules | Rules tab | `instagramUI`, `igAutomationScreensApi` |
| `igPastComments` | Past comments on old rules | Past comments suites |

## Acceptance
Comment to PDF in at most 8 clicks (6 measured); works at 375 px, by keyboard, light and dark, no axe findings; team members with the Agent role can look and test only. Suites: `igAutomationsUI`, `igAutomationScreensApi`, `tenantDisconnect`.
