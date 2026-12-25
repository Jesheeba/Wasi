# Wasi product report for the website redesign

Checked 2026-12-25 against the working tree (code read only; server not run, no live Meta check, database not queried).

**Status words**
- **Live**: recorded in the docs as working with real traffic.
- **Built, live check pending**: code and tests against a faked Meta exist; the owner's real check in `build-docs/MANUAL_TESTS.md` is not marked passed. Fine to describe, never "proven".
- **Allowlisted / Soon / not built**: do not sell.
- Whether the 2026-12-23/24 commits (Instagram plans, inbox files) are deployed: **unverified**.

---

## 1. Most sellable capabilities, ranked

| # | Capability and one-line benefit | Status | Evidence | What moves on screen (animate this) |
|---|---|---|---|---|
| 1 | **Shared team inbox.** Your whole team answers one WhatsApp number, and nothing is missed. | Live. Opening customer photos/files: built, check pending (#79) | `index.html:470-600`; product-notes §2 | Message lands in the list, row jumps to top, a teammate is picked under "Assign to", reply bubble goes Sent > Delivered > Read, "Resolve" moves it to the Resolved tab |
| 2 | **Bot flows without code.** Draw the conversation once; it answers day and night. | Core steps live; newer steps (Condition, List, Media, Webhook...) built, check pending (#52-#56) | `flow-editor/src/constants.js:112-137`; product-notes §8 | Keyword arrives, "Send Buttons" card lights up, tap travels along the green edge, "Capture Reply" saves a contact field, "Hand Off to Human" raises "Needs a person" in the inbox. **Best scroll story** |
| 3 | **Instagram comment-to-DM.** Someone comments "price"; they get a public reply and a DM. | Built and on sale; Meta permissions approved 2026-12-11; checks pending (#48-#51, #58) | `index.html:1217-1330`; MEMORY 2026-12-11; `marketing/plans.js:19-23` | Comment pops on a post, public reply appears under it, **text** DM slides in, person replies, then the buttons arrive. See the accuracy warning below |
| 4 | **Campaigns that show who saw it, and why not.** | Live. Likely/Unsure/Unlikely review: built, check pending (#41) | `app.js:4205-4322`; product-notes §6 | One template fans out to many phones; the outcome bar fills: Saw it / Delivered, not seen yet / On the way / Did not reach; one failed row opens its plain-English reason |
| 5 | **Pre-send check.** See who is likely to receive it before you spend. | Built, check pending (#41, #34) | `index.html` campaign Recipients block; product-notes §6 | List sorts into green / amber / red; red rows untick themselves; "Sending to X of N" counts down |
| 6 | **Templates checked while you type.** Catch common rejection mistakes before Meta does. | Live | `server/src/utils/templateParams.js`; product-notes §4 | Typing `{{1}}` turns the field red with the reason; corrected to `{{customer_name}}`, the bubble preview fills in, status Pending > Approved |
| 7 | **Keep your WhatsApp Business app.** Connect the number you already use. | Onboarding live; phone replies do **not** show in Wasi | product-notes §1; facts §9 | Phone with the app stays on; the same number also lights up in Wasi; both stay connected. Do not animate synced replies or history |
| 8 | **Contacts, tags, segments, CSV import.** Choose exactly who to message. | Live; the column-mapping window: check pending (#64) | product-notes §8; `index.html` contacts header | CSV columns snap to Name / Phone / Tags / field; rows become contacts; a segment filter narrows the count live |
| 9 | **Forms inside WhatsApp.** Leads, bookings and feedback without leaving the chat. | Built, check pending (#1, #13, #14, #18) | product-notes §8-9 | Bubble with "Open form", form sheet rises, answers land in the contact's fields; second person picks a taken slot and is sent back to free ones |
| 10 | **Sequences.** Day 1 welcome, day 3 tips, day 7 offer. | Built, check pending (#57) | `index.html:1036+` Sequences tab; product-notes §8 | Timeline with approved templates dropping on days; STOP arrives, remaining steps go grey |
| 11 | **Store and ad leads.** WooCommerce order updates; Facebook/Instagram lead forms into the CRM. | WooCommerce built, **never tried with a real store** (#2). Lead Ads on for every account (`partnerPlan.js:32-34`), live check state unverified | CLAUDE.md table; `features/lead-ads.md` | Order status flips to Shipped, WhatsApp bubble appears. Lead form submitted, new contact card with "Lead Ads" tag |
| 12 | **Developer API, webhooks, n8n node, MCP server.** Plug WhatsApp into your own tools. | API, webhooks live; n8n + MCP on npm; Zapier private beta | product-notes §10; `/developers` | Terminal request > `202`/`200` > bubble on a phone > `message.status` webhook returns |

**Accuracy warning, comment-to-DM:** the DM sent because of a comment is one, text only, within 7 days (`features/mc-6-instagram-flows.md:83`). Buttons, cards and files are blocked on comment rules (`app.js:13496-13498`, `routes/instagram.js:400`). Buttons can only follow after the person replies to that DM. So "comment > DM with buttons" is wrong; animate **comment > text DM > person replies > buttons**.

**Supporting details that feel premium and are true**
- 24-hour window countdown: "Session window open - closes in 3h 12m" (`app.js:1873`).
- "~142 of 250 people left today" sending-limit card (`app.js:7760`; label it an estimate).
- "Needs a person" pop-up with sound (check pending, #66).
- STOP ends running flows and sequences; opted-out people never get Marketing.
- 36 ready templates, 3 groups (E-commerce, Healthcare, General); free public pages.
- Dark mode, phone-friendly web app, zero axe-core A/AA violations in tests (say "built for accessibility", not "certified").

---

## 2. What the current site misses or undersells

- **Instagram**: a paid plan (`plans.js:19-29`) with no feature card, visual or hero mention; only pricing and one step sentence (`marketing/index.html:430,479`).
- **The flow builder**: the most visual product feature is one sentence with an icon (`:395-398`).
- **Campaign outcome and failure reasons**: reduced to "track delivered and read rates" (`:392`).
- **Coexistence**: a top objection for SMBs, and the FAQ says the opposite of the truth (section 3, row 3).
- **Not mentioned at all**: Forms, Sequences, QR codes, WooCommerce, Lead Ads, consent and opt-out handling, sending-limit card, team notes.
- **Developers, blog and 36 template pages**: footer links only (blog is also in the nav).
- **Honesty as a selling point**: reasons for failures, estimates labelled as estimates, no markup on Meta charges.
- **No real proof of product**: one static mock with generic labels, no motion.
- No contact path for people who want to talk: only an email address in the footer.

---

## 3. Claims that are wrong, unprovable or contradictory

Line numbers are `marketing/index.html` unless noted.

| # | Current claim | Reality | Verdict / replacement |
|---|---|---|---|
| 1 | "Start Free Trial" `:272,:289,:589`; `plans.js:49` (Growth card) | Trial works only through a registered partner app: `routes/billing.js:77-82` returns `trial_not_available`. Unpaid accounts are blocked: `services/serviceAccess.js:4-10` | **False.** "Get started" |
| 2 | "No credit card to start" `:292` | Signup step 2 is Razorpay payment; Next appears only after payment (`marketing/signup.js:573,649`; `signup.html:187`) | **Misleading** (an account can be created, not used). Remove |
| 3 | FAQ: number "isn't already active on the regular WhatsApp Business App" `:141,:532` | The connect flow supports app numbers (`embeddedSignup.js`; in-app text quoted in product-notes §1) | **Wrong.** "Use the number already on your WhatsApp Business app, or a new one" |
| 4 | "Meta charges per-conversation fees" `:149,:480,:483,:504,:536` | Per delivered message since 2025-07-01 (`blog/facts.md:17`) | **Outdated.** "Meta charges per message" |
| 5 | "passes through at cost" vs "Meta charges directly" (same sentence, `:536`) | Meta bills the business's own WhatsApp account; Wasi never handles it | **Contradictory.** "Meta bills you directly. We add nothing." |
| 6 | "3,000 conversations / month" `:430`, `plans.js:15-17` | Code counts **outbound messages** in the calendar month and then refuses sends (`usageRepo.js:18-31`, `messagingService.js:133-144,458`). Campaign messages count too (`broadcastRunner.js:175` sends through the same function), so one campaign to 3,000 people uses the month | **Misleading.** "3,000 outgoing messages / month", after the owner agrees |
| 7 | "Create, **schedule** and track campaigns" `:305` | No date field exists. Wizard step "Schedule" holds only pace and Smart Sending and says "Campaigns start sending as soon as you launch." (`index.html:2783-2806`). The API accepts a date; the UI never offers it | **False for users.** "Create, pace and track" |
| 8 | "Upgrade or downgrade... changes apply from your next billing cycle" `:173,:548` | Choosing a plan charges the full price now; the newest paid plan applies at once (`billing.js:101-160`, `partnerPlan.js:11-23`); paid time is extended (`subscriptionPayment.js:19-28`). Growth to Instagram-only is refused while a number is connected (`billing.js:109-115`). No higher WhatsApp plan is sold | **Wrong.** "Switch plans in Settings. The new plan starts when you pay, and days you already paid for are kept" |
| 9 | "Export your data or close your account at any time" `:157,:365,:540` | Contacts CSV has 6 basic columns, no custom fields, one tag (`app.js:11912-11928`). Also form responses, ad leads, failed recipients. **No chat or template export found.** Closing = email request, up to 30 days (`delete-account.html:111-116`) | **Overstated.** "Export your contacts as CSV. Ask us to delete your account any time" |
| 10 | Switching: "chat history, contacts and templates carry over cleanly" `:452` | No history import exists (product-notes §1). No migration code found | **False for history, unproven for the rest.** Remove |
| 11 | Switching: "We handle the release... on us, not you" `:452,:462-463` | The app tells users: "If another provider manages this number, release it there first." (`app.js:15908`) | **Contradicts the product.** Owner to confirm whether this manual service exists |
| 12 | Flows "route conversations to the right agent" `:397` | Flow step is Hand Off to Human (flags the chat); assignment is manual (`chats/:id/assign`), no auto-assign | **False.** "...and call in a person when needed" |
| 13 | Analytics: "flow completion" `:407` | Tabs are Message, Tags, Campaign, Team / SLA, WhatsApp cost, Template performance (`index.html:1547+`); no flow report found | **False.** Use the real tab list |
| 14 | WhatsApp Business App card: "One phone, one person logged in at a time", "No API access - can't connect to a CRM", "No automation" `:357,:510-515` | Coexistence connects it; app has linked devices, greeting and away messages (facts §9) | **Wrong; contradicts capability 7.** Replace the section with "Keep the app, add a team" |
| 15 | "No agency in the middle", "no human", "~2 minutes", "in minutes, not weeks" `:361,:418,:434,:544` | Self-serve is real; time is unmeasured, and Meta checks can take days (the FAQ itself says so) | **Unprovable as a number.** "Connect it yourself, in one sitting" |
| 16 | "All prices in INR per month" `:480`; Growth has no GST line, Instagram does (`plans.js:12-29`) | GST on Growth is undefined | **Ask the owner**; show one clear total per plan |
| 17 | JSON-LD "Web, Android" `:68` | The Play Store release is not finished (CLAUDE.md Android row) | Remove "Android" |
| 18 | "campaigns that convert", "never lose track" `:305,:382` | No evidence | Rewrite as features |
| 19 | `seo/llms.txt`: AI assistant "rolling out to accounts gradually"; "Wasi coordinates the release" | AI is allowlisted; see rows 10-11 | Correct with the site |
| 20 | Hero mock: "All / Unread / Mine" chips, "Auto-reply:" text `:330,:340` | Real tabs: Unassigned, Mine, All, Needs a person, Resolved | Fix in new mocks (section 6) |

**Build rule:** visible FAQ must equal FAQPage JSON-LD word for word, and prices must match `plans.js` (`server/test/seoAeo.test.js:86-106`). Change FAQ, JSON-LD and `llms.txt` together.

---

## 4. Must NOT be claimed

- **AI that answers customers** (inbox, Instagram, AI step, "A message means something"): off unless listed in `AI_LIVE_ALLOWLIST` / `AI_IG_LIVE_CLIENTS` (`aiAgent/config.js:1-52`). `privacy.html:147` says customer messages are not sent to any AI provider. The AI flow builder and setup assistant are allowlisted too. Production env values: not checked. Do not add an AI hero, even as a teaser, without the owner and the legal text.
- **Testimonials, logos, customer counts, uptime, ROI, delivery-rate or time-saved figures.** None exist in approved sources.
- **"Official Meta partner" / "Meta Business Partner" / Meta badges.** Allowed: "Built on Meta's official WhatsApp Cloud API". `privacy.html:112` says "Meta Tech Provider"; confirm with the owner before promoting it.
- **Free trial**, and the partner trial or any coupon code (not public offers).
- **Two-way sync with the phone app**, imported history, or "every reply in one place".
- **WhatsApp calling** as a headline: check pending (#36, #40), not for Coexistence numbers.
- **Free green or blue tick**, guaranteed template approval, guaranteed delivery, bypassing Meta's limits.
- **Shopify, abandoned cart, click-to-WhatsApp ad reporting**: marked Coming soon in the app (`index.html:1185-1186,1437`). Zapier directory listing: private beta.
- **Telegram, Messenger, email channels**: design docs only.
- **Attaching a file from the WhatsApp inbox**: the button is disabled, "coming soon" (`index.html`, `#chat-attachment-btn`). Instagram inbox can attach.
- **Appointment reminders from booking forms, calendar sync, payment/LMS integrations, HIPAA/ISO/SOC claims.**
- **Rupee rates for Meta messages**: link Meta's page.
- **Education or real-estate template packs**: only 3 groups exist.
- **Android app on the Play Store.**

---

## 5. Pages and homepage story

**Pages**

| Page | Why |
|---|---|
| `/` home | One story, one action |
| Product: Inbox / Automation / Campaigns / Instagram (4 short pages, or one page with anchors for v1) | Distinct search intent; Instagram has its own buyer and price |
| Pricing (section on `/` plus own URL) | Three plans, Meta charges and GST need room |
| `/developers`, `/blog`, `/whatsapp-templates` | Exist and are test-guarded; restyle the shell only |
| `/marketing/signup.html` | Keep logic and ids; restyle only |
| Legal pages | Keep; must stay reachable |

**Homepage order** (one strong 3D or scroll moment at 1 and 3; light motion elsewhere)

| # | Section | Reason |
|---|---|---|
| 1 | Hero: WhatsApp and Instagram messages flow into one team inbox. "Get started" + "See how it works" | Says what it is in 3 seconds; shows the product, not an abstract object |
| 2 | Facts strip: Meta's official Cloud API / keep your WhatsApp Business app / no markup on Meta charges | Trust without invented numbers |
| 3 | Pinned scroll story: one customer, from "admission" keyword to buttons, saved answer, human handoff | Explains flows + inbox + contacts together; most distinctive visual |
| 4 | Instagram: comment > public reply + text DM > buttons after they answer | Paid plan, currently invisible, easy to grasp |
| 5 | Campaigns: Likely/Unsure/Unlikely, send, outcome bar, plain-English reason | Strongest difference from "bulk sender" tools |
| 6 | Bento grid: templates check, forms, sequences, contacts/CSV, QR codes, analytics | Breadth without ten sections |
| 7 | Keep your app: Coexistence, with its limit stated | Removes the main objection; replaces the wrong "vs App" section |
| 8 | Developers strip: API call > bubble > webhook; n8n, MCP | Second audience, small space |
| 9 | How it works: account > plan and payment > connect > first message | Sets the payment expectation honestly |
| 10 | Pricing | After value; plans rendered from `plans.js` |
| 11 | FAQ (corrected) | Objections, search and AI answers |
| 12 | Closing call to action + footer | |

Drop "Switching providers" unless the owner confirms the service.

---

## 6. Real UI to reproduce in mocks

Use invented people, obviously fake numbers, and the label "Sample data".

**Sidebar** (`index.html:283-365`), dark green: Home · INBOX Chat, Instagram · AUDIENCE Contacts · ENGAGE Campaigns, Templates, Template Library, Automation, Forms, Ads · BUSINESS Payments, Ecommerce, Analytics, Support, Integrations · SETTINGS. A red-style count can sit on Chat / Instagram.

**Inbox** (3 columns)
- List: title "Conversations", Filters, "+", "Search by name or number"; tabs **Unassigned / Mine / All / Needs a person / Resolved**.
- Header: avatar, name, "WhatsApp Business", tag badge, status badge, **Resolve**, "..." menu (Assign to, Internal notes, Send form, ...).
- Banner: "Session window open - closes in 5h 40m. Free-form text and templates both work."
- Composer: "Type a message or '/' for templates..."; no working attach button.
- Drawer "Contact details": Tags, Attributes, Internal Notes ("type @ to mention a teammate").
- Bubble states: Sent, Delivered, Read, or "Retry" with a reason. Avoid the "Assistant" label (AI).

**Automation**: tabs **Rules / Flows / Sequences**. Rules table: Rule, Trigger, Responds with, Status (switch), Created. Sequences table: Sequence, Steps, In progress, Completed, Status.

**Flow builder** (`flow-editor/src/App.jsx:296-335`, `constants.js`)
- Top bar: flow name, status badge (draft/active), **Activate Flow** / Archive Flow, Delete Flow.
- Trigger bar: "Trigger keyword", then 'Starts this flow when a message contains "admission"'.
- Left palette "Add a node": Send Text, Send Buttons, Send Template, Delay, Add Tag, Set Contact Field, Hand Off to Human, Add to Sequence, Capture Reply, Send Form, Condition, Send Media, Send List, Randomizer, Go to Flow, Notify Team, Webhook, End. Leave out "AI step".
- Flow runs **left to right**: target handle left, source handles right, one per button.
- Edge labels: Always, Button tapped, Keyword match, Default (fallback), Timeout, Yes, No, Path, Succeeded, Failed.

**Campaigns**: tiles Total campaigns / Completed / Sending / Paused / scheduled. Table: Campaign, Status, Audience, Sent, Delivered, Read rate, Skipped, Date.
- Wizard steps: 1 Audience (By Tag / By Contact List / By Segment; "Replied in last 30 days") > 2 Template > 3 Content > 4 Schedule (pace, Smart Sending) > 5 Review ("Sending to X of N contacts"; Likely / Unsure / Unlikely) > **Launch Campaign**.

**Campaign report** (`app.js:4205-4322`)
- Meta row: Template, Audience, Status, Created.
- Answer line, e.g. "62% people saw it." Bar parts: Saw it / Delivered, not seen yet / On the way / Did not reach.
- Blocks with % and count: Sent, Delivered, Read, Failed, Skipped (each person counted once, at the furthest stage; numbers in the mock must add up).
- Table: Name, Phone, Status, When, Reason. Button "Export failed (CSV)".
- Real reason text: "This number can't receive WhatsApp messages (not on WhatsApp, or has an outdated app)."

**Instagram**: tabs Conversations / Rules / Settings. Rule form: "When someone" (comments on a post / sends a DM / replies to your story / mentions you in their story), "Then" (Send a reply / Start a bot flow), "On which post", "Keywords", "Reply" (Publicly and by DM / Publicly only / By DM only).

**Brand assets**: default brand "Signature" (deep emerald, antique gold, ivory; Instrument Serif display, Inter body) from `breakpoints.css` brand blocks; logo `/img/wasi-mark.svg`. `marketingBrand.test.js` enforces the shared theme script and tokens on public pages.

---

## 7. Owner decisions needed before copy is final

1. Rename "3,000 conversations" to outgoing messages? The code counts every message sent, campaigns included, and stops at the limit.
2. Is GST added to or included in ₹2,999?
3. Is provider switching a real manual service?
4. May the site say "Meta Tech Provider"?
5. Is Instagram confirmed working on a normal paying account (checks #48-#51, #58, #81)?

## 8. Not verified

- Production deployment state, production env values, and any live Meta behaviour.
- Actual connection time, and Lead Ads with a real lead from a self-serve account.
- Screens were read as code, not viewed in a browser.
