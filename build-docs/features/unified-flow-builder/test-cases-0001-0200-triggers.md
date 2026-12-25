# Test cases TC-0001 to TC-0200: triggers and rule matching

Area: how an inbound message (WhatsApp or Instagram) picks a rule, and what that rule then does. Judged by reading code on master (2026-12-23); nothing was run.
Legend: **Survives** = code handles it correctly today. **Fails** = code clearly does the wrong thing. **Unclear** = cannot tell from reading (depends on Meta payloads, deploy setup or a product decision). "existing" = an existing test in `server/test/` already covers it.
File shorthand: AE = `server/src/services/automationEngine.js`, FE = `services/flowEngine.js`, IGA = `services/igAutomation.js`, ARR = `repositories/automationRulesRepo.js`, CR = `repositories/chatsRepo.js`, MW = `routes/metaWebhook.js`, OOK = `utils/optOutKeywords.js`, AR = `routes/automationRules.js`, V1A = `routes/apiV1Automation.js`.

### Keyword match: whole word (default mode)

| ID | Scenario (one sentence, concrete input) | Expected (correct behaviour) | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0001 | Rule "price", message "PRICE please". | Matches (case-insensitive). | Survives | AE:52 `iu` flag | - |
| TC-0002 | Rule "price", message "price?!". | Matches; punctuation is a boundary. | Survives | AE:52 lookarounds | - |
| TC-0003 | Rule "price", message "prices". | No match (different word). | Survives | AE:52 `(?![\p{L}...])` | - |
| TC-0004 | Rule "price", message "price123". | No match (digit joins the word). | Survives | AE:52 `\p{N}` | - |
| TC-0005 | Rule "500", message "₹500 offer". | Matches (₹ is a symbol, not a letter). | Survives | AE:52 | - |
| TC-0006 | Rule "1", message "10". | No match. | Survives | AE:52 | - |
| TC-0007 | Rule "hi", message "hi👋". | Matches (emoji is a boundary). | Survives | AE:52 | - |
| TC-0008 | Rule "👍", message "👍🏽" (skin tone). | Matches (modifier is Sk, not a mark). | Survives | AE:52 | - |
| TC-0009 | Rule "❤", message "❤️" (with U+FE0F). | Matches (same heart). | Fails | AE:52 FE0F is \p{M}, blocks lookahead | Strip U+FE0E/FE0F from both sides before matching |
| TC-0010 | Rule "❤️", message "❤" (no FE0F). | Matches. | Fails | AE:51 literal FE0F required | Same strip as TC-0009 |
| TC-0011 | Rule "விலை", message "விலை என்ன?". | Matches. | Survives | AE:46 comment, existing mc4 AC4 | - |
| TC-0012 | Rule "விலை", message "விலையை சொல்லுங்க" (suffixed form). | Matches (Tamil adds suffixes to the word). | Fails | AE:52 next char ய is \p{L} | Default Tamil keywords to prefix match, or offer "starts with" |
| TC-0013 | Rule "கொடு" typed NFC (U+0BCA), message same word typed NFD (U+0BC6+U+0BBE). | Matches. | Fails | AE:48-53 whole_word skips `normalize('NFC')` (only `norm` at AE:57 does) | NFC both trigger and text in matchesTrigger |
| TC-0014 | Rule "vanakkam", message "VANAKKAM anna". | Matches. | Survives | AE:52 | - |
| TC-0015 | Rule "vanakkam", message "vanakam" (Tanglish spelling variant). | No match from a keyword rule (meaning rules cover variants). | Survives | AE:52 exact spelling | - |
| TC-0016 | Rule "price", message "pr\u200Bice" (zero-width space inside). | Matches after stripping invisible chars. | Fails | AE:52 no Cf stripping | Remove \p{Cf} before matching |
| TC-0017 | Rule "price", message "price\u200B" (trailing ZWSP). | Matches. | Survives | AE:52 Cf is a boundary | - |
| TC-0018 | Rule "how much", message "how   much" (3 spaces). | Matches. | Survives | AE:51 `\s+` | - |
| TC-0019 | Rule "how much", message "how\nmuch". | Matches. | Survives | AE:51 `\s+` covers newline | - |
| TC-0020 | Rule "how much", message "how\u00A0much" (no-break space). | Matches. | Survives | AE:51 JS `\s` includes U+00A0 | - |
| TC-0021 | Rule "  price  " (padded when saved). | Trimmed; matches "price". | Survives | AE:49 trim, validate.js:329 trim | - |
| TC-0022 | Rule "c++", message "c++ course fees". | Matches; regex chars escaped. | Survives | AE:51 escape | - |
| TC-0023 | Rule "what's", message "what’s the fee" (iPhone curly apostrophe). | Matches. | Fails | AE:51 literal `'` vs U+2019 | Fold ’‘ to ' (and “” to ") on both sides |
| TC-0024 | Rule "price?" (user typed the ?), message "price". | Matches; punctuation in a keyword is ignored. | Fails | AE:51 `\?` must be present | Strip trailing punctuation from the trigger at save |
| TC-0025 | Rule "price", message "*price*" (WhatsApp bold). | Matches. | Survives | AE:52 `*` is a boundary | - |
| TC-0026 | Rule "price", message "_price_" (italic). | Matches. | Survives | AE:52 `_` is Pc | - |
| TC-0027 | Rule "fees", 4,000-char message with "fees" as the last word. | Matches, no slowdown. | Survives | AE:52 linear regex | - |
| TC-0028 | Rule "1", outside any flow, message "1" (menu number). | Matches. | Survives | AE:52 | - |

### Keyword match: exact mode

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0029 | Exact "Hi", message "hi". | Matches. | Survives | AE:57,62 lowercase | - |
| TC-0030 | Exact "hi", message "  hi  ". | Matches. | Survives | AE:57 trim | - |
| TC-0031 | Exact "hi", message "hi!". | Matches (end punctuation ignored, as STOP already does). | Fails | AE:57 keeps "!" (contrast OOK:56) | Strip trailing `.!?,` in `norm` |
| TC-0032 | Exact "hi there", message "hi\n\nthere". | Matches. | Survives | AE:57 collapses `\s+` | - |
| TC-0033 | Exact Tamil word NFC vs message NFD. | Matches. | Survives | AE:57 `normalize('NFC')` | - |
| TC-0034 | Exact "hi", message "hi\u200B". | Matches. | Fails | AE:57 trim keeps ZWSP | Remove \p{Cf} in `norm` |
| TC-0035 | Exact "👍", message "👍🏽". | Matches (same reaction word). | Fails | AE:62 strict string equality | Drop skin-tone modifiers in `norm` |
| TC-0036 | Exact "hi", message "hi hi". | No match. | Survives | AE:62 | - |
| TC-0037 | Exact "ÉCOLE", message "école". | Matches. | Survives | AE:57 toLowerCase | - |
| TC-0038 | Exact "price", message "price" + trailing no-break space. | Matches. | Survives | AE:57 trim covers U+00A0 | - |
| TC-0039 | Exact "Yes", customer taps a button titled "Yes" (outside a flow). | Matches (button title is the body). | Survives | MW:280 body = button title | - |
| TC-0040 | Rule trigger "*" saved with match_mode exact. | Still the catch-all. | Survives | AE:44 isWildcard ignores mode | - |

### Keyword match: contains mode

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0041 | Contains "hi", message "this is nice". | Matches (substring by design); UI should warn on short triggers. | Survives | AE:63 | - |
| TC-0042 | Contains "விலை", message "விலையை சொல்லுங்க". | Matches (the Tamil workaround). | Survives | AE:63 | - |
| TC-0043 | Contains "Price", message "PRICELIST". | Matches. | Survives | AE:57,63 | - |
| TC-0044 | Contains Tamil NFC trigger, NFD message. | Matches. | Survives | AE:57 | - |
| TC-0045 | Contains "how much", message "how    much is it". | Matches. | Survives | AE:57 collapses | - |
| TC-0046 | Contains "❤", message "❤️". | Matches. | Survives | AE:63 includes | - |
| TC-0047 | Contains "price?", message "what price". | Matches (trigger punctuation ignored). | Fails | AE:63 needs "price?" | Strip trigger punctuation at save |
| TC-0048 | Contains "price", message "pri\u200Bce". | Matches. | Fails | AE:57 no Cf strip | Remove \p{Cf} in `norm` |
| TC-0049 | Contains rule with one-letter trigger "a". | Refused or warned at save (fires on almost every message). | Fails | validate.js:329 no min length | Min 2-3 chars for contains, or a warning |
| TC-0050 | Contains "refund", 4,000-char message. | Matches. | Survives | AE:63 | - |

### Rule ordering, overlaps, duplicates, on/off

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0051 | Two keyword rules "price" both match. | One fires, predictably (newest). | Survives | ARR:7 `order by created_at desc`, AE:218 find | - |
| TC-0052 | Newer rule "hi", older rule "hi there", message "hi there". | The more specific "hi there" fires. | Fails | AE:218 first match by date | Rank by trigger length/mode, or an explicit priority |
| TC-0053 | Newer whole_word "price", older exact "price list", message "price list". | Exact rule fires. | Fails | AE:218 ignores mode | Exact > whole word > contains, then priority |
| TC-0054 | Two rules with identical keyword "offer". | Allowed with a warning; newest fires. | Survives | existing automationRuleViewEdit D+G+I | - |
| TC-0055 | Two rules created in the same transaction (same created_at), both match. | Deterministic winner. | Unclear | ARR:7 no tiebreak column | Add `, id` to the order by |
| TC-0056 | Disabled rule "price". | Never fires. | Survives | AE:206, existing AC4 | - |
| TC-0057 | Newer disabled "price" and older enabled "price". | Older enabled fires. | Survives | AE:206 filter first | - |
| TC-0058 | Rule disabled while a message is mid-evaluation. | At most this one message uses the old list. | Survives | AE:205 one snapshot | - |
| TC-0059 | Legacy row with status "Active" (not "Enabled"). | Treated as on, or migrated. | Unclear | AE:206 exact 'Enabled'; DB check not read | Confirm a CHECK constraint exists |
| TC-0060 | Rule keyword edited from "price" to "fees"; next message "price". | Old word no longer fires; "fees" does. | Survives | AE:205 rules re-read per message | - |
| TC-0061 | Ad click message also contains a keyword. | Ad rule wins. | Survives | AE:209-216, existing mc4 AC1 | - |
| TC-0062 | Customer's first message is "price"; account has a new-chat rule and a "price" rule. | Price question still answered (welcome + answer, or answer first). | Fails | AE:209-215 source rule returns before keywords | Run the keyword rule after a text welcome, or let welcome flows hand over |
| TC-0063 | Two "*" rules enabled. | One fires (newest). | Survives | AE:137 find | - |
| TC-0064 | Keyword rule matches but its flow is draft; account also has "*". | Falls through to "*". | Fails | AE:219 returns runRule outcome directly | On handled:false continue to the next rule and "*" |
| TC-0065 | Newer keyword rule (draft flow) and older keyword rule (text) both match. | Older text rule replies. | Fails | AE:218-219 only first match tried | Try matches in order until one handles |
| TC-0066 | Disabled source rule (new chat) plus "*". | "*" stays last, disabled rule never runs. | Survives | existing mc4 "disabled source rule" | - |

### What a rule points at

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0067 | Rule starts an active WhatsApp flow. | Flow starts. | Survives | AE:107-113 | - |
| TC-0068 | Rule points at a draft flow. | Nothing sent by the rule; claim released. | Survives | AE:116-119 release + handled:false | - |
| TC-0069 | Rule points at an archived flow. | Skipped, and the skip is visible somewhere (log/flag). | Survives (fixed B3) | AE:116-119 silent, no record | Record a skipped-rule event the Automation page can show |
| TC-0070 | Flow deleted while a rule starts it. | Rule deleted with the flow. | Survives | automationFlowsRepo.js:44, existing | - |
| TC-0071 | Save a WhatsApp rule pointing at an Instagram flow. | 400 with reason. | Survives | AR:58 | - |
| TC-0072 | Rule points at an active flow with no entry node. | Nothing runs, claim released. | Survives | FE:672, AE:112-119 | - |
| TC-0073 | Text rule "Our fees are ₹500". | Sends that text. | Survives | AE:124 | - |
| TC-0074 | Text rule send throws (WABA disconnected). | Logged; counted as handled; no crash. | Survives | AE:126-131 | - |
| TC-0075 | Text rule "Hi {{customer_name}}, welcome". | Name filled in, like flow text steps. | Survives (fixed A4) | AE:124 sends `rule.action` raw (FE:164 renderBody unused) | Run renderBody on rule.action |
| TC-0076 | Text rule action of 5,000 chars. | Refused at save (WhatsApp cap 4,096). | Fails | validate.js:353 no max | `.max(4096)` on action |
| TC-0077 | Rule with another client's flow_id. | 400. | Survives | AR:56-57, existing AC6 | - |
| TC-0078 | Switch a rule from text to flow. | action cleared, flow set. | Survives | ARR update case, existing AC5 | - |

### "*" catch-all

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0079 | No keyword matches; "*" exists. | "*" replies once. | Survives | AE:136-143, existing B | - |
| TC-0080 | Second unmatched message 1h later. | No second "*" reply. | Survives | CR:622-628 | - |
| TC-0081 | Unmatched message 25h after the last "*". | "*" replies again. | Survives | CR:626 `< now() - 24h` | - |
| TC-0082 | Two unmatched messages arrive in parallel webhook requests. | Exactly one "*" reply. | Survives | CR:622 single conditional UPDATE | - |
| TC-0083 | "*" text send fails. | Claim released; next message can try. | Survives | AE:142, CR:635, existing B | - |
| TC-0084 | "*" points at a draft flow. | Released; nothing sent. | Survives | AE:116-119 | - |
| TC-0085 | "*" flow start throws. | Released; counted as handled. | Survives | AE:126-131 | - |
| TC-0086 | Contact is inside an active flow. | "*" never fires. | Survives | FE:948 allowWildcard false, existing | - |
| TC-0087 | A keyword rule already handled the message. | "*" not run. | Survives | AE:219 | - |
| TC-0088 | Customer just opens the chat (request_welcome, no new-chat rule). | No "*" reply before the customer types. | Unclear | MW:273 body "Opened the chat" reaches AE:226 | Decide; likely skip "*" for request_welcome |
| TC-0089 | Customer shares a location, no rule matches. | "*" replies (it is a real message). | Survives | MW:280 `[location]` | - |
| TC-0090 | Staff replied from the inbox 5 min ago; customer writes again (first unmatched in 24h). | "*" stays silent while a person is active. | Survives (fixed A3) | AE:136-143 no human-activity check | Skip "*" when `last_agent_reply_at` < 15 min |
| TC-0091 | Chat is assigned to a team member; customer writes. | "*" stays silent. | Survives (fixed A3) | AE:136-143 ignores `assigned_team_member_id` | Skip "*" for assigned chats |
| TC-0092 | "*" rule switched off and on again within 24h of its last reply in a chat. | 24h limit is per chat, so no second reply (by design). | Survives | CR:622-628 claim on chats.auto_reply_at | - |
| TC-0093 | Release after a failed claim when an older claim existed. | Null is safe (older claim was >24h). | Survives | CR:632-636 | - |
| TC-0094 | Whitespace-only message "   ", "*" exists. | Treated as a message; "*" replies once. | Survives | MW:280 body kept, AE:52 no match, AE:226 | - |

### New chat / request_welcome

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0095 | request_welcome arrives, new-chat rule on. | Rule fires once. | Survives | AE:88, existing mc4 AC3 | - |
| TC-0096 | No request_welcome; first typed message. | Rule fires. | Survives | CR:612-620 | - |
| TC-0097 | request_welcome, then the first typed message. | Welcome not repeated. | Survives | ARR:63 claimRun once per chat | - |
| TC-0098 | First ever inbound is a reply to a campaign (chat had only outbound). | Product decision: greet or not. | Unclear | CR:612 counts inbound only | Decide; maybe require no outbound in 24h |
| TC-0099 | Chat with inbound history from before MC-4. | Not treated as new. | Survives | CR:612 history count | - |
| TC-0100 | New-chat rule's flow is draft on the first message. | Welcome fires on the next message once the flow is active. | Fails | AE:212 releases, but CR:612 is false from the 2nd message on | Treat "new" as "no claim yet" rather than "first inbound" |
| TC-0101 | Contact was put in a flow by API before ever writing. | Welcome still considered, or deliberately dropped with a record. | Fails | FE:948 allowSource false; first message lost forever | Record the skip, or run welcome after the flow ends |
| TC-0102 | Customer sends two messages that land in parallel webhook calls. | Welcome fires once. | Unclear | CR:612 both may see 2 inbound -> neither fires | Claim run first, then check count |
| TC-0103 | request_welcome with a keyword rule "chat". | Keyword must not fire on the system text "Opened the chat". | Fails | MW:273 body, AE:218 matches "chat" | Skip keyword/"*" matching for request_welcome |
| TC-0104 | Save a second new-chat rule. | 409. | Survives | AR:76-80 | - |

### Ad click (Click-to-WhatsApp)

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0105 | Rule for ad 123, click from ad 123. | Exact-ad rule wins over any-ad. | Survives | AE:81-83, existing AC1 | - |
| TC-0106 | Click from ad 999 with only an any-ad rule. | Any-ad fires. | Survives | AE:82 | - |
| TC-0107 | referral.source_type "post" (boosted post). | Treated as ad. | Survives | AE:71 | - |
| TC-0108 | referral with no source_id. | No ad rule; keywords run. | Survives | AE:71, existing | - |
| TC-0109 | referral.source_type "unknown". | Not an ad. | Survives | AE:71 | - |
| TC-0110 | Exact-ad rule's flow is draft. | Falls back to the any-ad rule. | Survives | AE:210-215 loop continues on handled:false | - |
| TC-0111 | Ad click arrives while the contact is in a flow. | Ad rule queued or skip recorded. | Fails | FE:948 allowSource false; referral only on that message, lost | Record the skipped ad trigger |
| TC-0112 | Same customer clicks the same ad a week later. | Once per chat: no re-fire. | Survives | ARR:63 | - |
| TC-0113 | Customer clicks ad A then ad B (each has its own rule). | B's rule fires. | Survives | AE:81, separate rule ids | - |
| TC-0114 | Two rules saved concurrently for the same ad. | One saved, other 409. | Survives | AR:85-89 unique index | - |

### QR code prefilled message

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0115 | Message exactly the QR's prefilled text. | QR rule fires. | Survives | AE:85, existing AC2 | - |
| TC-0116 | Same text, different case and extra spaces. | Fires. | Survives | AE:57,85 | - |
| TC-0117 | Customer edits the prefilled text before sending. | No QR rule; keywords run. | Survives | AE:85 exact | - |
| TC-0118 | QR deleted. | Its rule turned off. | Survives | whatsappTools.js:95 | - |
| TC-0119 | Same QR scanned twice in one day. | Fires each time (by design). | Survives | AE:86 once:false | - |
| TC-0120 | QR prefilled text equals a keyword. | QR rule wins. | Survives | AE:209 source first | - |
| TC-0121 | Prefilled text changed in WhatsApp Manager, not in Wasi. | Wasi copy updated or mismatch shown. | Survives (fixed B8) | ARR:3 joins local `prefilled_message` | Re-sync QR text from Meta |
| TC-0122 | Prefilled text with an emoji "Hi 👋 offer". | Fires. | Survives | AE:57 | - |

### Rule lifecycle, sources and edge input

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0123 | Whole-word rule "email", message "e-mail id?". | No match (different spelling, by design). | Survives | AE:52 literal | - |
| TC-0124 | Whole-word rule "follow", message "follow-up please". | Matches (hyphen is a boundary). | Survives | AE:52 | - |
| TC-0125 | Rule "hi", message in full-width letters "ｈｉ". | Matches (same letters). | Fails | AE:52 no NFKC folding | NFKC-normalise text and trigger |
| TC-0126 | Exact rule saved as "how  much" (2 spaces), message "how much". | Matches. | Survives | AE:57 norm collapses the trigger too | - |
| TC-0127 | Keyword rule deleted. | Never fires again. | Survives | AR:169-173 | - |
| TC-0128 | Ad click arrives in a months-old chat with an any-ad rule never used there. | Ad rule fires (first ad click in that chat). | Survives | AE:79-83 no chat-age check | - |
| TC-0129 | Ad rule saved with ad_id " 120211 " (pasted with spaces). | Trimmed; matches ad 120211. | Fails | validate.js:332 no trim, AE:81 strict === | Trim ad_id in ruleTriggerSchema |
| TC-0130 | QR rule whose QR code has an empty prefilled message. | Never matches (no accidental match on empty text). | Survives | AE:85 requires qr_message | - |
| TC-0131 | QR rule switched off. | Exact prefilled message no longer starts it. | Survives | AE:206 | - |
| TC-0132 | New-chat rule switched on after the customer has already written. | Does not fire for that chat (by design). | Survives | CR:612 not first inbound | - |
| TC-0133 | Text rule fires for a contact who opted out earlier. | Free-form reply allowed (customer wrote first). | Survives | AE:124 text send; consent check is template-only | - |
| TC-0134 | Save a keyword rule with a title but no keyword. | 400 "Enter the keyword". | Survives | validate.js:336-337 | - |
| TC-0135 | PATCH an ad rule to trigger_type keyword without a keyword. | 400; the "Any ad" label is never reused as a keyword. | Survives | AR:145 | - |
| TC-0136 | Save a second rule for the same QR code. | 409. | Survives | AR:76-80 | - |
| TC-0137 | Customer taps Meta's marketing "Stop promotions" template button. | Marketing opt-out recorded. | Unclear | MW:268 body "Stop promotions" is not in OOK list; Meta user_preferences not handled | Handle user_preferences / that button |
| TC-0138 | Rule keyword "a\|b" (regex characters). | Literal "a\|b" only. | Survives | AE:51 escape | - |

### Triggers while the contact is in a flow

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0139 | Mid-flow, keyword text rule "agent". | Text reply sent (global override). | Survives | FE:948, existing mc4 | - |
| TC-0140 | Mid-flow, keyword rule that starts a different flow ("menu"). | Old flow ends, new flow starts. | Fails | FE:680 already_active -> AE:112 reports handled; nothing sent | Exit the active run first (or a "restart" option on the rule) |
| TC-0141 | Mid-flow, keyword rule that restarts the same flow. | Flow restarts from the top. | Fails | Same unique index, migration 023:117 | Same as TC-0140 |
| TC-0142 | Mid-flow, tap on the flow's own button. | Flow takes it; no rule runs. | Survives | FE:940-943 | - |
| TC-0143 | Mid-flow (waiting on buttons), customer sends "stop" and a keyword rule "stop" exists. | Keyword rule still replies. | Survives | FE:948 keywords allowed mid-flow | - |
| TC-0144 | Mid-flow on a delay step, text rule "agent" matches. | Text reply sent; delay continues. | Survives | FE:941-949 | - |
| TC-0145 | Two flow-starting rules fire at the same instant. | First flow wins, second ignored. | Survives | FE:680 | - |
| TC-0146 | Mid-flow message matches both a flow branch and a keyword. | Flow branch wins. | Survives | FE:941-943 before rules | - |

### Non-text inbound

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0147 | Customer reacts 👍 to a message. | No rule runs. | Survives | MW:245-249 continue | - |
| TC-0148 | Photo with no caption, "*" exists. | "*" may reply. | Survives | MW:280 `[image]` | - |
| TC-0149 | Photo with caption "price?" and a "price" rule. | Rule fires on the caption. | Fails | MW:280 body ignores caption | Use caption as body when present |
| TC-0150 | Any image, keyword rule "image". | Rule must not fire on the placeholder. | Fails | MW:280 `[image]`, AE:52 brackets are boundaries | Don't match keywords against `[type]` placeholders |
| TC-0151 | Customer shares location, rule "location" (meant for "send location"). | Rule must not fire on the share itself. | Fails | MW:280 `[location]` | Same as TC-0150 |
| TC-0152 | Interactive button tap outside a flow, rule matches the title. | Rule fires. | Survives | MW:280 | - |
| TC-0153 | Template quick-reply tap "Received", rule "received". | Rule fires. | Survives | MW:268, MW:280 | - |
| TC-0154 | List row tap, rule matches the row title. | Rule fires. | Survives | MW:280 listReply.title | - |
| TC-0155 | Catalog cart (type order). | Cart shown; rules on product names: decide. | Unclear | MW:276 describeOrder as body | Decide whether carts go to keyword rules |
| TC-0156 | Form submitted outside a flow; an answer contains "price". | No keyword rule or "*" on a form submission. | Fails | MW:186 body includes answers, MW:439 rules run | Skip rule matching for nfm_reply |
| TC-0157 | Call-permission reply. | No rule or flow. | Survives | MW:337 continue | - |
| TC-0158 | Incoming WhatsApp call. | No rule. | Survives | calls handled outside handleInboundMessages | - |
| TC-0159 | System message (customer changed number, type system). | No "*" reply to a system notice. | Fails | MW:280 `[system]` reaches AE:226 | Skip rules for type system/unsupported |
| TC-0160 | Echo of a reply sent from the business's own phone. | Never triggers rules. | Survives | MW echo branch is separate from inbound | - |

### STOP / START keywords

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0161 | Customer sends "STOP"; account has "*". | Opt-out recorded; no catch-all promo reply. | Survives (fixed A1) | MW:391 records, then MW:439 rules run | Skip "*" for opt-out messages |
| TC-0162 | "STOP" while in a flow with a later delay step. | Flow ends; nothing more is sent. | Survives (fixed A1) | consentRepo stops sequences only; FE keeps contact_flow_state | End active flow runs on opt-out |
| TC-0163 | "stop" with a rule "stop" that confirms the opt-out. | Confirmation sent. | Survives | AE:218 | - |
| TC-0164 | "Stop." | Opt-out recorded. | Survives | OOK:56 | - |
| TC-0165 | "please stop the delivery". | Not an opt-out. | Survives | OOK:61 whole message | - |
| TC-0166 | "START" after STOP. | Opt-in, sticky opt-out lifted. | Survives | MW:411, existing optInKeywordPhase4 | - |
| TC-0167 | "yes" to a question. | Not an opt-in. | Survives | OOK:45 list | - |
| TC-0168 | "stop 🙏" / "STOP\u200B". | Opt-out recorded. | Survives (fixed A1) | OOK:56 strips only `.!?,` | Strip emoji and \p{Cf} before compare |
| TC-0169 | "STOP" while enrolled in a sequence. | Sequence stopped at once. | Survives | consentRepo opt-out stops sequence_enrolments | - |

### Contact, redelivery, concurrency

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0170 | Unknown number writes "price". | Contact + chat created, rule runs. | Survives | MW:323-324 | - |
| TC-0171 | Meta redelivers the same wamid. | No second rule run. | Survives | MW `if (inserted)` | - |
| TC-0172 | Ad click delivered twice in parallel. | Ad rule once. | Survives | ARR:63 on conflict do nothing | - |
| TC-0173 | Payload with 3 messages from one customer. | Processed in order; "*" at most once. | Survives | MW loop sequential, CR:622 | - |
| TC-0174 | Contact deleted, then writes again. | Old chat relinked; "*" 24h state kept. | Survives | chats kept on delete (CLAUDE.md) | - |
| TC-0175 | Rules query throws (DB blip). | Forwarding continues; logged as flow_error. | Survives | FE:980-989 | - |
| TC-0176 | Another client's rule with the same keyword. | Never matched. | Survives | ARR:9 client_id filter | - |
| TC-0177 | Suspended client receives "price". | Rule either skipped or send refused cleanly. | Survives (fixed A2) | AE:124 relies on sendChatMessage gating | Skip rule evaluation for blocked accounts |
| TC-0178 | Keyword arrives on a resolved chat. | Rule still fires. | Survives | AE:204 no status check | - |

### Hub API rule switches

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0179 | PATCH rule Disabled via API key. | Next message skips it. | Survives | V1A:78-90, existing AC2 | - |
| TC-0180 | Enable a rule whose flow is archived. | Warning, will_run false. | Survives | V1A:86-87, existing AC3 | - |
| TC-0181 | Hub API PATCH a rule with status "enabled" (lowercase). | 400, rule unchanged. | Survives | V1A:34 strict enum | - |
| TC-0182 | Enable a QR rule whose QR code was deleted. | will_run false with reason. | Fails | V1A:57 ignores missing qr_code_id | Add source-rule readiness to will_run |
| TC-0183 | Account not in AUTOMATION_API_CLIENT_IDS. | 403. | Survives | V1A:28-32, existing AC7 | - |
| TC-0184 | Toggle while a message is mid-evaluation. | No crash; next message sees it. | Survives | AE:205 snapshot | - |
| TC-0185 | Partner wants to toggle Instagram rules by API. | Exposed or documented as not. | Unclear | V1A lists automation_rules only | Decide scope |

### Instagram rules

| ID | Scenario | Expected | Today | Evidence | Fix needed |
|---|---|---|---|---|---|
| TC-0186 | DM "price", DM rule "price". | DM reply. | Survives | IGA:48, existing AC4 | - |
| TC-0187 | Comment with keyword. | Public + private reply once. | Survives | IGA:47, existing AC3 | - |
| TC-0188 | Comment on another post, rule limited to one post. | Ignored. | Survives | IGA:45, existing | - |
| TC-0189 | Comment "*" rule at higher priority than a keyword rule. | "*" wins by priority (by design). | Survives | IGA:47 | - |
| TC-0190 | Two DMs arrive together, DM "*" rule. | One "*" reply. | Survives | IGA:58-64 | - |
| TC-0191 | DM "*" claimed, then hourly cap skips the send. | Claim released so a later DM can use it. | Fails | IGA:317 claim, IGA:141 skip, no release | Release auto_reply_at when nothing was sent |
| TC-0192 | Story mention with a story-mention rule. | Rule fires. | Unclear | IGA:289 returns when no conversation | Confirm mentions always carry a conversation |
| TC-0193 | DM containing a blocked word. | No rule runs; flagged for a person. | Survives | IGA:291-292, existing | - |
| TC-0194 | Two IG rules, equal priority, both match. | Same tie rule as WhatsApp (newest). | Fails | IGA:312 oldest first vs ARR:7 newest | One ordering rule for both channels |
| TC-0195 | DM rule starts a flow while the person is in one. | Skip recorded with reason. | Survives | IGA:116-118 | - |
| TC-0196 | IG rule points at a WhatsApp flow. | Skip recorded with reason. | Survives | IGA:110 | - |
| TC-0197 | Quick-reply tap during an IG flow. | Flow takes the payload. | Survives | FE:964-966 | - |
| TC-0198 | Instagram DM rule switched off. | Never matches. | Survives | IGA:312 `and enabled` | - |
| TC-0199 | Person DMs "price" then "address" 3 min apart (two different rules). | Both answered. | Fails | IGA:83-88 10-min per-person cap blocks rule 2 (existing AC5 asserts it) | Cool down per rule, not per person |
| TC-0200 | Hourly cap reached; a DM matches a rule. | Conversation flagged for a person. | Fails | IGA:141 records skipped only; no flagForHuman | Flag the conversation when a rule is skipped |

## Summary

Counts: **Survives 145 · Fails 44 · Unclear 11** (200 total). Scope: automation only; the AI assistant and meaning (intent) rules are excluded by owner decision.

Top 10 Fails by customer harm:

1. **TC-0162** STOP mid-flow: the flow keeps running and later steps still message the customer after they opted out. Fix: end active flow runs on opt-out, in the same transaction that stops sequences.
2. **TC-0140 / TC-0141** A keyword such as "menu" or "restart" sent mid-flow cannot start or restart a flow. It reports success and sends nothing. Fix: exit the active run before starting the new one.
3. **TC-0161** STOP gets the "*" catch-all auto-reply. Fix: skip "*" when the message is an opt-out.
4. **TC-0090 / TC-0091** "*" talks over staff who are working the chat, whether they just replied or have it assigned. Fix: apply gate 4's human-active check to "*".
5. **TC-0064 / TC-0065** A matching rule whose flow is draft or archived blocks every other matching rule and "*". Fix: when a rule does not handle the message, go on to the next match.
6. **TC-0062** On a customer's first message, the new-chat welcome swallows their real question, such as "price". Fix: run the keyword rule after a text welcome.
7. **TC-0075** A text rule sends "Hi {{customer_name}}" with the placeholder left unfilled. Fix: run renderBody on rule.action, as flow text steps already do.
8. **TC-0012 / TC-0013** Whole-word Tamil keywords miss suffixed words and NFD input. Fix: NFC-normalise text and offer prefix matching for Tamil.
9. **TC-0149 / TC-0150 / TC-0151** Image captions are ignored, and the `[image]`/`[location]` placeholders fire keyword rules. Fix: match keywords on the caption and never on placeholders.
10. **TC-0199 / TC-0191** On Instagram, the 10-minute per-person cap drops a second, different rule's answer. A skipped "*" stays claimed for 24 hours. Fix: apply the cooldown per rule and release the claim when nothing is sent.
