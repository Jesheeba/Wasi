# Notes: whatsapp-keyword-auto-reply

## (a) Wasi claims and where verified
- Match modes, exact UI labels ("The whole word or phrase appears...", "The message is exactly this keyword", "The keyword appears anywhere, even inside a word"), "When" option "A message matches a keyword", "Keyword", "Match", "What happens when this matches", "Send a text reply" / "Start a flow", "Reply text", "Rule title", Enabled switch, "Save Rule", "Open flow", "New Rule": index.html #modal-create-rule (l.3525-3645), #open-create-rule-modal (l.1006).
- Case-insensitive, whitespace runs collapsed, NFC normalisation (Tamil typed on two keyboards), Tamil vowel signs (\p{M}) count as word characters: server/src/services/automationEngine.js matchesTrigger / norm / matchesRule.
- Exact mode does not strip punctuation ("fees?" != "fees"): norm() only trims/collapses/lowercases.
- Whole word: "fee" vs "fees" are different; "feesstructure" no match: regex lookbehind/lookahead on letters/marks/digits.
- Order: source triggers (ad, QR, new chat) first, keyword rules, then `*`; first match wins, one reply per message: automationEngine.evaluate.
- Same keyword on two enabled rules -> newest replies: automationRulesRepo.list `order by created_at desc` + enabled.find; UI warning text app.js updateRuleTriggerWarning ("Only the newer of the two rules will ever reply").
- Short keyword warning in anywhere mode, quoted "will match almost every message": app.js updateRuleTriggerWarning (<= 2 chars).
- `*` at most once per conversation per 24h: wildcardStep / chatsRepo.claimAutoReply; UI hint in #new-rule-trigger-hint.
- Mid-flow: flow step takes recognised input (buttons, Capture Reply, Send Form submission) -> no rule; unrecognised input -> keyword rules still run, `*` and source triggers never: flowEngine.js evaluate l.946-953 (allowWildcard: !flowState; allowSource defaults to allowWildcard), continueActiveFlow. NOTE: the brief said "rules don't fire mid-flow"; code says keyword rules CAN fire on unrecognised input mid-flow (comment: "global override, e.g. agent"). Post describes the code behaviour.
- Disabled rule kept, never replies: index.html form hint "A disabled rule is kept but never replies."; engine filters status 'Enabled'.
- Flow warning text "Flow is draft - this rule does nothing until it is activated": app.js ruleFlowWarning.
- Owners/Admins/Managers only: routes/automationRules.js requireRole('Admin','Manager') (Owner always passes).
- Opt-out/opt-in whole-message words (stop, cancel, unsubscribe..., Tamil/Tanglish; start, yes...) and that rules still run after: server/src/utils/optOutKeywords.js, routes/metaWebhook.js l.388-436.
- Rule text reply is a free-form send right after an inbound message: automationEngine.runRule comment + messagingService.sendChatMessage.
- Rows open drawer + per-row switch: CLAUDE.md feature row "Automation rules: view, edit, enable/disable"; product-notes Topic 8.
- Status: core keyword rules Live; match modes / new chat / ad / QR triggers deployed 2026-12-14, live check pending (product-notes Topic 8). Post makes no results claims.
- AI "A message means something (AI)" rules not mentioned (allowlisted only).

## (b) Platform facts NOT in facts.md
- Business app automation = greeting message ("the first thing new customers see when they reach out"), away message ("lets customers know you got their message and when they can expect to hear back"; "You can send it all the time, on a custom schedule, or outside of your business hours"), quick replies ("Save your most common responses once, then send them in seconds by typing "/" in any chat"). Source: https://whatsappbusiness.com/resources/resource-library/automation-101-whatsapp-business-app/ (official WhatsApp Business site, read via summarising fetch 2026-12-21). The page does not mention keyword-triggered replies; the post says only that none of the three picks a reply from the customer's words.
- Greeting/away messages not available through the API under Coexistence: already in facts.md section 9.
- Everything else (24h window, Service category, 1,000 free, ₹0.115, escalation paths, opt-in) is from facts.md.

## (c) Unsure / for reviewer
- Statement that the Business app's built-in automations "do not pick a reply from the customer's words" rests on WhatsApp's automation guide not listing such a feature; Meta's newer "Business AI" in the app (about.fb.com, May 2026, not read) may answer questions. Reviewer may want to confirm or add a line.
- Tamil/Tanglish opt-out list is best-effort in code (not native-speaker verified); post says "common Tamil and Tanglish forms" without listing them.
- Madurai example and reply texts are illustrative, not a real client.

## Review (agent review: fact, product, SEO; 2026-12-21)

Status set to ready; checker: 0 issues (1,748 words).

Changes:
- Opening, key takeaway 1, section 1 and FAQ 1: removed the claim that the Business app's automations "don't pick a reply from the customer's words". The official Automation 101 page (re-read 2026-12-21) now also lists broadcasts and "Meta Business Agent" ("An AI agent that can help answer customers in your voice"). Post now says, dated, that the guide covers greeting/away messages, quick replies, broadcasts and an AI agent, and does not describe a rule that sends a reply you wrote when a customer types a particular word. No claim about what the AI agent does or where it is available.
- Removed "Wasi normalises text before comparing it, so a Tamil word typed on two keyboards still matches": WRONG for whole-word mode. automationEngine.matchesTrigger (whole word) uses the raw trigger/text with no NFC normalisation; only exact and anywhere (norm()) normalise. The Tamil example uses whole-word mode. Replaced with the true statement that in whole-word mode Tamil vowel signs count as part of a word (\p{M}), so a Tamil keyword is not matched inside a longer Tamil word.
- Opt-out bullet: removed the printed word lists (stop/cancel/unsubscribe/start/yes, Tamil/Tanglish). Now: a message consisting only of an opt-out word such as STOP is recorded as an opt-out from marketing (optOutKeywords.js whole-message match + metaWebhook recordOptOutDurable), so don't use such words as keywords.
- Coexistence: "not available through the API" -> "not supported through the API" (Meta table wording "Not supported."), and quoted "sometimes referred to as 'Coexistence'".
- Policy line now quotes "prompt, clear, and direct escalation paths" verbatim.
- Table "Best for" (anywhere): "where typos add letters" -> "often type with extra letters" (contains mode does not catch misspellings inside the word).
- Rule title: "only your team sees it" -> "not sent to the customer" (UI hint: "Shown in the Automation list - not sent to the customer.").
- Trimmed: duplicate "short keywords in anywhere" mistake (already in table notes), the buttons-message sentence, intro waffle.

Product checks (all confirmed in code): three match modes and labels (index.html #modal-create-rule); case-insensitive in all modes, whitespace runs = one space (regex \s+ / norm()); exact does not strip punctuation; fee vs fees different words; source triggers (ad, QR, new chat) before keyword rules, then `*` last (automationEngine.evaluate; intent rules sit between but are allowlisted, not mentioned); newest rule wins on duplicate keyword (repo order by created_at desc) + UI warning; short-keyword warning text "will match almost every message"; `*` once per chat per 24h (chatsRepo.claimAutoReply); mid-flow: recognised input (buttons, capture reply, this step's form) taken by the flow, unrecognised input still lets keyword rules reply, `*` and source rules never (flowEngine.evaluate allowWildcard: !flowState, allowSource defaults to it); "Flow is draft - this rule does nothing until it is activated" (app.js ruleFlowWarning); Owner/Admin/Manager only (requireRole('Admin','Manager')). AI "A message means something (AI)" not mentioned.

Platform facts not in facts.md (with URL):
- WhatsApp Business app automation guide lists greeting message ("Welcomes new customers automatically when they message you"), away message (always / custom schedule / outside business hours), quick replies (typed with "/"), business broadcasts, and Meta Business Agent ("An AI agent that can help answer customers in your voice"); no keyword-triggered replies described. https://whatsappbusiness.com/resources/resource-library/automation-101-whatsapp-business-app/ (read 2026-12-21; page undated)
- Coexistence feature table: "Messaging tools (for example, marketing messages, greeting message, away message, quick replies, labels) | No change. | Not supported." https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users (consistent with facts.md section 9)
- All source URLs returned HTTP 200 on 2026-12-21.
