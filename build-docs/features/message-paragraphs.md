# Message text keeps its paragraphs (2026-12-25)

**Purpose:** the owner pasted a three-paragraph caption into Send Media and the customer got one block of text. Single-line inputs turn line breaks into spaces; the server and Meta always kept them.

## Changes (no migration)
- Visual Editor: Caption, "ask again with" and "Message for your team" are multi-line. Message boxes grow up to 260px, wrap instead of stretching the card, and scroll with the wheel.
- Inbox reply box is multi-line: Enter sends, Shift + Enter starts a line. Quick replies keep their paragraphs.
- Chat bubbles, captions, the List view and the campaign example show line breaks; the Notify team email too.
- Unchanged on purpose: template values (Meta refuses new lines there), carousel card text, QR code texts.

## Acceptance criteria
- AC1 a pasted multi-paragraph caption is saved and sent exactly.
- AC2 the boxes grow; a long line does not stretch the card.
- AC3 inbox: Shift + Enter, Enter, one line when empty, bubble shows the spacing.
