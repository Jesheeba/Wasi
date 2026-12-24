# Instagram rules: replies that take turns (built 2026-12-24)

## Purpose
The same public reply under every comment looks automatic. A rule can hold up to 10 public replies and 10 DMs; person 1 gets the first, person 2 the second, then it starts again.

## Architecture
- Migration 158: `ig_rules.reply_variants`, `dm_variants` (text[], the extra ones; `reply_text` / `dm_text` stay first) and `reply_turn` (counter).
- `igAutomation.withTurn` adds 1 to the counter in one update (two comments at once get different replies) and picks by turn, separately for the public reply and the DM. A held-back reply (paused, limit, same person within 10 minutes) uses no turn.
- DM, story and mention rules rotate their reply the same way. Editing a rule keeps the counter. A rule with a file adds the offer line to whichever DM goes out.

## Impact map
`igAutomation.runRule`, `routes/instagram.js` rule checks and SQL, rule form and list in `app.js` / `index.html`. Migration must run before the code.

## Acceptance criteria
1. Public replies and DMs each rotate in order and start again.
2. A held-back reply uses no turn.
3. Extra replies get the same length checks as the first; at most 10; a first reply is required.
4. The form adds, edits and removes them; the list says "N replies take turns".
