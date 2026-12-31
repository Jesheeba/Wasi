# Instagram: links as buttons (2026-12-31)

**Purpose.** Links in Instagram messages could not be tapped. Production check: every link sent so far was in the first private message after a comment, as plain text. For people who do not follow the account that lands under "Message requests".

**How it works**
- `utils/igLinkButtons.js` `linkMessage`: a text with a link goes as Meta's button template (`web_url`, up to 3), from every sender (automations, rules, AI, team). What a button says is left out of the text (owner, 2026-12-31, after the live test): the link when it ends a line, and the reply names written under it. A link inside a sentence, or one of several, stays. The inbox and the plain-text fallback keep the full text.
- Links: `https://...` and `www....`. `http://` stays text (Meta takes https only).
- Quick replies in the same message become postback buttons with payload `qr:<payload>`; `tapOf(event)` reads a tap from either kind. Use it, never `quick_reply.payload`.
- Meta refuses the button: the plain text goes. Not after token, permission, limit or Meta's own errors (`NOT_THE_BUTTON`).
- `ig_sends.extra.linkButton` = it went as a button.
- A PDF link for someone on a computer stays text (`plainLink`).
- The preview shows the button. Go live advice: `link_first`, `link_long`, `link_http`.

**Impact:** instagramService.send, flowEngine.evaluateInstagram, igAutomation (offers, STOP, AI offer), igWaitingLine, igAutomationChecks, ig-automations.js preview, help bot `ig-link`. No migration.

**Limits**
- Meta: 640 letters, 3 buttons. Meta says the buttons do not show on a computer, but they did in Chrome on 2026-12-31.
- Whether the button opens inside "Message requests" before accepting is not documented: confirm live.

**Acceptance (igFlowEngine.test.js "Link AC1-6")**
1. A link in the first message to a comment is a button, not written twice.
2. Refused button: the text goes, one row.
3. Any other refusal is not tried again.
4. The follow step shows "Open our profile" and its own button; the tap counts.
5. What counts as a link; over 640 letters or 3 buttons stays text.
6. Go live advice.
