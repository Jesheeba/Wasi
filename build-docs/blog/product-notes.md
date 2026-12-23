# Product notes for blog writers

Internal reference. Checked against the code and build-docs on 2026-12-16. Describe Wasi only as written here. If a post needs a claim that is not here, check the code or ask; do not round up.

Status words used below (use the same wording in reviews):
- **Live**: deployed and confirmed working with real Meta traffic.
- **Deployed, live check pending**: on production, but the real Meta round trip has not been confirmed (`build-docs/MANUAL_TESTS.md` item still PENDING). Writers may describe it, without "proven", "tested with thousands of businesses" or results claims.
- **Faked-Meta only**: tested only against a stubbed Meta API. Same rule as above.
- **Coming soon / hidden**: visible as "Soon" or hidden behind a flag. Do not describe as available.
- **Allowlisted only**: switched on only for named accounts (usually Wasi's own demo account). Do not describe as available to customers.

General rules for every post:
- Never quote a Meta price, free allowance or rate in rupees as a Wasi fact. Meta's India service-message fee is unverified internally (`docs/ai-agent/SPEC.md` decision 27). Link Meta's own pricing page instead.
- Never name Wasi clients (Fortune Innovatives, Leaders Connect, etc.) from internal docs.
- Never say "AI chatbot answers your customers" (see Topic 8).
- Never promise a free trial (see Company facts).

---

## Company facts

- Product: **Wasi**, a WhatsApp Business CRM on Meta's official WhatsApp Cloud API.
- Company: **Sirah Digital**, India.
- Site: https://wasi.sirahagents.com
- Plan and price (source of truth: `marketing/plans.js`, landing JSON-LD in `marketing/index.html`):
  - **Growth, ₹2,999 / month** (INR). Since 2026-12-23 also Instagram (₹800 + GST = ₹944) and Growth + Instagram (₹3,943 with GST). Card note: "1 WABA number · 3,000 conversations/mo".
  - Card features, exact: "1 WhatsApp number", "3,000 conversations / month", "Shared chat inbox", "Contacts & CRM", "Keyword automation", "Broadcast campaigns", "Message templates & tags", "Analytics dashboard".
  - Starter and Scale are no longer sold (owner, 2026-12-14). Do not mention them.
  - Landing copy: "All prices in INR per month. WhatsApp conversation charges from Meta are billed separately and pass through at cost."
- What "3,000 conversations" means in code: Wasi counts **outbound messages sent this calendar month** (`usageRepo.monthToDateSent`), not Meta conversations. At the limit, sends are refused with `plan_limit_reached` ("Monthly conversation limit reached for the Growth plan (3000/mo). Upgrade to send more."). Do not explain it as "3,000 Meta conversations".
- Meta charges: billed by Meta to the business's own WhatsApp account payment method (error 131042 text: "Add or fix the payment method in WhatsApp Manager"). Wasi adds no markup and holds no prepaid balance (wallet top-ups removed 2026-11-23).
- **Free trial: do not promise one.** The landing page buttons say "Start Free Trial", but self-serve signup requires payment before the account can be used (`build-docs/features/unpaid-signup-block.md`: unpaid accounts see "Complete your payment"). Use "Sign up" / "Get started" wording and link `/marketing/signup.html`.
- Landing FAQ inconsistency: it says you need "a phone number that isn't already active on the regular WhatsApp Business App". That is out of date: Wasi's connect flow supports Coexistence (Topic 1). Do not quote that FAQ line.
- Onboarding uses Meta's Embedded Signup (Settings > WhatsApp > **Connect WhatsApp**). Landing claim is "no back-and-forth required"; do not promise a time beyond the in-app text "It usually takes under a minute" (Meta business verification can take longer, as the FAQ says).

### Internal URLs that can be linked

- `/` (landing page)
- `/developers` (public API reference; `/docs` and `/docs/api` serve the same page, `/api` redirects to it)
- `/marketing/signup.html` (signup; `?plan=Growth` also works)
- `/marketing/privacy.html`, `/marketing/terms.html` (terms is still placeholder text: do not cite it)
- `/blog`, `/blog/<slug>`, `/blog/category/<cluster>`, `/blog/rss.xml`
- `/whatsapp-templates` (template library index)
- Template pages (36), built from `server/src/db/templateLibraryContent.js` by `server/src/utils/blogTemplatePages.js` (industry "General/Other" uses the slug `general`):

E-commerce
- `/whatsapp-templates/e-commerce/abandoned-cart` (Marketing)
- `/whatsapp-templates/e-commerce/order-confirmation` (Utility)
- `/whatsapp-templates/e-commerce/shipping-update` (Utility)
- `/whatsapp-templates/e-commerce/delivery-confirmation` (Utility)
- `/whatsapp-templates/e-commerce/review-request` (Marketing)
- `/whatsapp-templates/e-commerce/restock-alert` (Marketing)
- `/whatsapp-templates/e-commerce/promotional-offer` (Marketing)
- `/whatsapp-templates/e-commerce/cod-confirmation` (Utility)
- `/whatsapp-templates/e-commerce/refund-processed` (Utility)
- `/whatsapp-templates/e-commerce/order-cancelled` (Utility)
- `/whatsapp-templates/e-commerce/price-drop-alert` (Marketing)
- `/whatsapp-templates/e-commerce/welcome-new-customer` (Utility)

Healthcare
- `/whatsapp-templates/healthcare/appointment-reminder` (Utility)
- `/whatsapp-templates/healthcare/appointment-confirmation` (Utility)
- `/whatsapp-templates/healthcare/appointment-rescheduled` (Utility)
- `/whatsapp-templates/healthcare/appointment-cancelled` (Utility)
- `/whatsapp-templates/healthcare/lab-results-ready` (Utility)
- `/whatsapp-templates/healthcare/prescription-ready` (Utility)
- `/whatsapp-templates/healthcare/checkup-due-reminder` (Utility)
- `/whatsapp-templates/healthcare/vaccination-reminder` (Utility)
- `/whatsapp-templates/healthcare/billing-payment-due` (Utility)
- `/whatsapp-templates/healthcare/telehealth-appointment-link` (Utility)
- `/whatsapp-templates/healthcare/feedback-request` (Marketing)
- `/whatsapp-templates/healthcare/health-tips-newsletter` (Marketing)

General (any business)
- `/whatsapp-templates/general/account-verification-otp` (Authentication)
- `/whatsapp-templates/general/login-verification-otp` (Authentication)
- `/whatsapp-templates/general/payment-link` (Utility)
- `/whatsapp-templates/general/payment-received-confirmation` (Utility)
- `/whatsapp-templates/general/event-registration-confirmation` (Utility)
- `/whatsapp-templates/general/event-reminder` (Utility)
- `/whatsapp-templates/general/webinar-invite` (Marketing)
- `/whatsapp-templates/general/customer-support-followup` (Utility)
- `/whatsapp-templates/general/subscription-renewal-reminder` (Utility)
- `/whatsapp-templates/general/subscription-expired` (Utility)
- `/whatsapp-templates/general/seasonal-greeting` (Marketing)
- `/whatsapp-templates/general/survey-request` (Marketing)

Caveat: as of 2026-12-16 the `/blog` and `/whatsapp-templates` routes are in the working tree (`server/src/routes/blog.js`, uncommitted). Confirm they are deployed before a post goes out with these links.

There are **no** Education, Finance, Travel, Automobile or Events industry templates. Do not link or imply education/coaching template pages.

### App navigation (exact labels, `index.html` sidebar)

Home · Inbox: Chat, Instagram ("Soon" unless allowlisted) · Audience: Contacts · Engage: Campaigns, Templates, Template Library, Automation (tabs Rules / Flows / Sequences), Forms, Ads ("Soon" unless allowlisted) · Business: Payments, Ecommerce, Analytics, Support, Integrations · Settings (sections: WhatsApp, AI Assistant, Marketing consent, Team, Subscription, Billing, Developer / API, Webhook, Tags, Canned Responses, Attributes).

Analytics tabs: Message, Tags, Campaign, Team / SLA, **WhatsApp cost**, **Template performance**.

---

## 1. WhatsApp Coexistence (WhatsApp Business app + API on one number)

**(a) Features and clicks**
- Connect: Settings > WhatsApp > **Connect WhatsApp**. The in-app guide, exact: "Pick your business and number. Use a number already on the WhatsApp Business app, or a new one that can receive an SMS or call." Before-you-start list includes "If another provider manages this number, release it there first."
- After connecting, customer messages arrive in **Chat** (inbound messages reach Wasi through the normal `messages` webhook).
- Wasi detects Coexistence numbers (`is_on_biz_app`) and adapts several screens:
  - Display name: Settings > WhatsApp shows "This number also runs on the WhatsApp Business app, so its name is changed in the app, not here:" with app steps.
  - Green tick: "This number also runs on the WhatsApp Business app, so Meta won't give it the free badge. It can get a verified badge through **Meta Verified** instead, a paid monthly subscription from Meta."
  - Calling: note "Your number is also in the WhatsApp Business app. WhatsApp may not allow calling on it; if it refuses, its reason will show here."

**(b) Status**
- Coexistence onboarding: **Live** (real clients have connected this way since 2026-08). The connect flow had real failures in Sept 2026 that were fixed; do not call it "flawless".
- Replies sent from the business owner's phone appearing in Wasi: **not working.** The `smb_message_echoes` webhook field is **not subscribed** in Meta's App Dashboard (SPEC decision 14, re-confirmed in `docs/ai-agent/BUILD_PLAN.md` 2026-10-12; no later record says it changed; still listed as an owner action 2026-11-23). Zero echo messages have ever been received. The "📱 Sent from phone" label exists in code but never shows.
- Chat history from the Business app: **not imported.** Meta's one-time `history` sync was never subscribed and has no handler; the window for existing clients has closed.
- Calling on Coexistence numbers: **not eligible.** Meta refused one with error 141000; Wasi shows: "WhatsApp calling works only on numbers that use the Cloud API alone. This number is also in the WhatsApp Business app, so WhatsApp does not allow calling on it. Customers can still call it in the WhatsApp Business app."

**(c) Do not claim**
- "Everything stays in sync between the app and Wasi" / "see every reply in one inbox". Phone replies do not reach Wasi today.
- "Your past WhatsApp chats are imported."
- Contact or label sync from the Business app (`smb_app_state_sync` not subscribed).
- WhatsApp calling, the free green tick (OBA) or in-Wasi display-name changes on a Coexistence number.
- That the AI assistant can run "24/7" on a Coexistence number (it is refused server-side; Topic 8).

**(d) Wasi-only details**
- AI assistant settings on a Coexistence number show, exact: "This number uses the WhatsApp Business app. Replies you send from your phone are not visible to the assistant yet, so it can only run outside your staff hours." (code-level honesty about the echo gap; note the assistant itself is allowlisted only).
- Wasi tells the user up front which features Meta withholds from Business-app numbers (display name, OBA, calling) instead of failing silently.

---

## 2. The 24-hour customer service window

**(a) Features and clicks**
- Chat: open a conversation; a banner above the composer shows the window state (computed from the last **inbound** message, 24h):
  - Open: "Session window open - closes in {h}h {m}m. Free-form text and templates both work."
  - Closed: "Session window closed - free-form text will fail. Type / to send a template instead."
  - Never messaged: "No inbound message yet from this contact - only a template can start the conversation."
- When closed the Send button is disabled and the composer placeholder becomes "Window closed - type '/' to send a template". Pressing Enter shows: "Session window is closed - use / to send a template instead."
- Send a template from the inbox: type `/` in the composer, or Chat > new conversation ("Start a New Conversation" dialog). If the contact has not written in 24h it switches to a template list: "This contact hasn't messaged in the last 24 hours, so the conversation has to start with an approved template." Only approved templates are listed. Picking one opens "Send Template: <name>".
- Server rule (every send path: inbox, Hub API, flows): text, buttons/lists, media, forms, product messages and reactions outside the window are refused with code `session_window_closed`, message: "This chat is outside the 24-hour customer service window - send a template message instead." Hub API returns HTTP 409.

**(b) Status**: **Live.**

**(c) Do not claim**
- That Wasi "extends" or "reopens" the window, or converts a text into a template automatically (the API docs say it "is never silently turned into something else").
- That a template sent by the business opens a 24h window for free-form messages. Wasi's window opens only on a customer message.

**(d) Wasi-only details**
- The countdown banner ("closes in 3h 12m") and the disabled Send button, so an agent cannot type into a dead composer.
- A failed send gives the draft text back to the composer instead of losing it.
- Forms: outside the window a form goes out as its approved "Send anytime" template automatically (Topic 9).

---

## 3. WhatsApp API cost per month in India

**(a) Features and clicks**
- Wasi subscription: Growth, ₹2,999/month (Company facts).
- Meta's charges: billed by Meta directly to the business; Wasi shows them, does not bill them.
- **Home > "What your messages cost"** (Admin/Manager only): Meta's charge and message count for 7/30/90 days, links to Analytics > WhatsApp cost; plus an AI estimate tile only if AI tools were used.
- **Analytics > WhatsApp cost**: note "From Meta's own billing data. Amounts are in your WhatsApp account's currency." Period: Last 7 / 30 / 90 days. Tables: "Message type / Messages / Free / Cost" and per day "Day / Messages / Cost". Read live from Meta's `pricing_analytics`, never stored.
- **Analytics > Template performance**: Meta's template analytics; turning it on is a one-way Meta switch behind an "I understand this cannot be turned off" confirmation.

**(b) Status**
- Analytics > WhatsApp cost and Template performance: **Faked-Meta only, live check pending** (MANUAL_TESTS #10; the Cost column's Meta field name is unconfirmed, may show 0.00).
- Home cost card: built 2026-12-14 (commit 3c053d9); no live check recorded.

**(c) Do not claim**
- Any per-message rupee price, free-message allowance ("1,000 free"), or "conversation-based pricing" as current fact. Internal docs disagree and Meta's India rates are unverified internally. Link Meta's pricing page.
- That Wasi's plan includes Meta message fees, or that Wasi marks them up or prepays them.
- That Wasi predicts or caps a month's Meta bill. It reports Meta's figures after the fact.
- That the cost screens are exact to the minute: Meta's figure for today can still change.

**(d) Wasi-only details**
- Cost shown in the business's own Meta billing currency, from Meta's data, next to the message counts, on the Home screen.
- The 3,000 allowance is counted as outbound messages, and the API returns `plan_limit_reached` when used up (documented at `/developers`).

---

## 4. Template rejected (pre-submit checks)

**(a) Features and clicks**
- Templates > create template (Create Template dialog; the same dialog is used for Edit). Rules run **while typing**, from `server/src/utils/templateParams.js` (the same file the server uses). Submit/Save is disabled while a blocking rule fails.
- Body rules, exact messages (`{label}` is "Body"; header uses "Header"):
  1. Malformed placeholder (blocking): `Body contains "{{X}}", which isn't a valid parameter name - parameter names must be lowercase letters, numbers, and underscores only (e.g. {{customer_name}}).`
  2. Numbered parameters (blocking): `Body uses numbered parameters ({{1}}) - Meta no longer accepts these. Use named parameters instead, e.g. {{customer_name}}.` (Wasi's own rule: Wasi supports named parameters only.)
  3. Mixed styles (blocking): `Body mixes numbered and named parameters in one template - Meta does not support this. Use one style only.`
  4. Variable at start or end (blocking): `Body cannot start or end with a variable - add surrounding text before/after {{name}}.`
  5. Too few words per variable (**a warning in the editor, but the server refuses it**): needs at least 7 words per variable + 2: `Body has too few words for its N parameters (W words, needs at least R) - Meta rejects templates that are mostly variables with little surrounding text (error 2388293, "Params Words Ratio Exceeds Limit"). Add more descriptive text around the variable(s), or reduce the number of parameters.` It is a heuristic. The editor only warns and keeps Submit enabled, but `POST /api/templates` (`validateStandardTemplateFields`) returns 400 "Invalid template body" when it fails (found 2026-12-16; a product inconsistency, reported to the owner). Write "Wasi flags it", never "never blocks".
  6. Missing sample value (blocking): `Sample value required for: name1, name2 - Meta rejects templates without one.`
- Header (text) rules: same malformed/numbered checks, plus `Header can have at most one variable - found N.`
- Button rule (blocking): `A button can't link to whatsapp.com or wa.me - Meta blocks this on every template, regardless of header type. Use a different link, or put it in the body text instead.`
- Button URL reachability: a live check of the link (non-blocking signal; e.g. "Timed out after 6s").
- Category mismatch warning (non-blocking), shown when a non-Authentication body contains "verification code", "one-time password", "OTP", "security code", "authentication code" or "passcode": `This reads like an OTP/verification-code message. Meta requires those to be submitted under the Authentication category (its own auto-generated wording, no custom body) - a Utility or Marketing submission with this kind of content has been rejected before with reason INCORRECT_CATEGORY. Consider switching Category to Authentication before submitting, unless this really isn't an OTP message.`
- After Meta rejects: the template card shows Meta's `rejection_reason` as Meta sent it (e.g. `INCORRECT_CATEGORY`). Errors returned by Meta at submit time are shown through `describeMetaError`, which joins Meta's own `error_user_title` and `error_user_msg` ("Title - message"); long errors open an error dialog with a **Copy details** button.
- Edit after rejection or approval: Templates > pencil icon. Uses Meta's edit endpoint; the previously approved version keeps sending while Meta re-reviews. Carousel templates cannot be edited (button disabled: "Meta does not support editing a carousel template - delete and recreate instead").

**(b) Status**: **Live** (live validation since 2026-09-01; category warning since 2026-09-17).

**(c) Do not claim**
- "Wasi guarantees approval" / "catches every rejection reason". The checks cover formatting and one content pattern (OTP wording). Policy, quality and business-verification rejections are not detectable from the text.
- That Wasi translates every Meta rejection reason into plain language (the card shows Meta's code as sent).
- That Wasi supports `{{1}}`-style positional variables (it refuses them).
- That Wasi can appeal a rejection.

**(d) Wasi-only details**
- The exact numeric word rule: at least 7 words per variable plus 2, warned while typing.
- The wa.me / whatsapp.com button-link block, caught before submission.
- The OTP-under-Utility warning, built from a real INCORRECT_CATEGORY rejection.

---

## 5. Utility template recategorised to Marketing

**(a) Features and clicks**
- Templates page: category filter **All categories / Marketing / Utility / Authentication / Changed by Meta**.
- Card footer shows e.g. "Marketing (was Utility)".
- Card note, exact: "Meta changed the category from Utility to Marketing (<date>). Marketing messages cost more and only go to contacts who opted in." For an announced future change: "Meta will change the category to Marketing on <date>."
- After creating a template, if Meta's response already has a different category, a dialog shows: "Meta changed this template's category from Utility to Marketing. Marketing messages cost more, and Wasi only sends them to contacts who opted in." The Hub API create response carries the same text in `warnings`.
- Sends: Wasi's consent gate reads the current category, so a recategorised template is treated as Marketing from then on.

**(b) Status**: **Faked-Meta only, live check pending** (MANUAL_TESTS #19). The `template_category_update` webhook is not subscribed in Meta's App Dashboard, so changes appear **only after a template sync or at creation**, not the moment Meta changes them.

**(c) Do not claim**
- That Wasi prevents, reverses or appeals a recategorisation.
- Instant alerts when Meta recategorises (not subscribed; appears on next sync).
- "Marketing only goes to opted-in contacts" as an absolute rule: since 2026-11-25 an Owner/Admin can confirm in **Settings > Marketing consent** that the business collects opt-in, and then contacts with no recorded choice also receive Marketing. Opted-out contacts never do. (The card text is stricter than the real rule; do not quote it as policy.)

**(d) Wasi-only details**
- The "Changed by Meta" filter and "(was Utility)" label: Wasi keeps the original category instead of silently overwriting it on sync.
- Meta's advance notice (`correct_category`) shows as a dated "Meta will change the category..." note.

---

## 6. Error 131049 (Meta held back a marketing message)

**(a) Features and clicks**
- Plain-language map (`server/src/utils/metaMessageErrorMessages.js`). 131049, exact: "Not delivered - Meta's own spam-prevention system held this back to protect delivery for everyone." Other common ones: 131026 "This number can't receive WhatsApp messages (not on WhatsApp, or has an outdated app).", 131047 "More than 24 hours passed since this contact last messaged you - a session message can't be sent outside that window.", 131050 "This contact has opted out of marketing messages.", 130429 "Meta rate-limited this send: too many messages per second from this number.", 131042 "Meta couldn't charge this business. Add or fix the payment method in WhatsApp Manager (Meta Business Suite)." Unknown codes fall back to Meta's own text or "Message could not be delivered."
- Where clients see these: Campaigns > a campaign's **View** (recipient table with reason per contact, filters, **Export failed (CSV)**); Analytics > Message > "Why did some messages not reach people?".
- Campaigns > New campaign > audience **By Segment**: buttons **Replied in last 7 days / Replied in last 30 days / Replied in last 90 days** (create or reuse that segment and show its count). The segment builder also has a "Last reply within N days" condition (1-365).
- Campaign wizard Review step > **Recipients**: "Sending to X of N contacts", each contact rated **Likely / Unsure / Unlikely** with a reason, filter chips, search, tick boxes. Exact reasons:
  - Likely: "Replied on <date>." (replied within 30 days)
  - Unsure: "Last replied on <date>." or "Has never replied."
  - Unlikely (Marketing only): "Opted out of marketing messages - will be skipped." / "Not opted in to marketing messages - will be skipped." (only when the account has not confirmed consent collection) / "Meta held back a marketing message to them on <date>; no reply since."
  - Unlikely contacts start unticked; unticked contacts are left out on the server. The list shows up to 5,000 rows, red first.

**(b) Status**
- Error map, campaign detail, Analytics failure reasons: **Live**.
- Recently engaged buttons: verified locally, **deployed status: live check pending** (MANUAL_TESTS #34).
- Recipient review: verified locally, **live check pending** (#41).
- Admin "failed sends summary" (grouped by template/sender/error code): **internal admin panel only, not a client feature.** Do not present it as something customers see.
- Marketing Messages API (MM API) route for Marketing templates: per-client **admin** switch, off by default, **faked-Meta only, live check pending** (#24).

**(c) Do not claim**
- That Wasi can fix, avoid or "bypass" 131049, or that Wasi retries held-back messages (auto-retry was proposed and not accepted).
- That held-back messages are "not charged" (proposed note, not built).
- That the Likely/Unsure/Unlikely rating predicts delivery. It is a rule on reply history, opt-in and past hold-backs.
- That MM API is available to every customer or improves delivery rates.

**(d) Wasi-only details**
- One click on "Replied in last 30 days" builds the audience of people who recently replied.
- The per-contact reason "Meta held back a marketing message to them on <date>; no reply since." before launch.
- The read-receipt tooltip in campaign detail: "Only reported when the recipient has read receipts turned on - "Delivered but not Read" means unknown, not unread."

---

## 7. The 250/day messaging limit

**(a) Features and clicks**
- **"Daily sending limit"** card on Home (Admin/Manager), Campaigns and Settings > WhatsApp. Headline "~X of Y people left today" with a meter and a "Quality: High/Medium/Low/Unknown" badge. Exact hint: "Meta limits how many people this number can message first in any 24 hours. Replies to customers who wrote to you in the last 24 hours don't count. Sends over the limit are rejected by Meta. Wasi's estimate, from messages sent through Wasi."
- "How to raise the limit" list in the card (Business Verification, approved display name, high quality, keep sending; "Meta raises the limit automatically (250 → 2,000 → 10,000 → 100,000 → unlimited); there is no request button.").
- If not yet read: "Not checked yet - Wasi reads it from Meta every hour."
- New campaign dialog line: "Messaging tier: TIER_250 (250 conversations/24h) - ~N remaining today. Estimate based on this app's own send history, not a live Meta count."
- Launching a campaign larger than what is left returns a non-blocking `tierWarning`: "Your account's messaging tier (…) has ~N remaining today - this broadcast's M recipients may exceed it, and some sends could be rejected by WhatsApp. This is an estimate based on this app's own send history, not a live count from Meta."
- What counts as "used": distinct chats with an outbound message in the last rolling 24h, excluding chats where the customer wrote within 24h before that message, and excluding failed sends. Only messages sent through Wasi.
- Tier read from Meta hourly (`whatsapp_business_manager_messaging_limit`, falling back to the deprecated `messaging_limit_tier`). Hub API `GET /api/v1/account` returns `messaging_limit`.

**(b) Status**: card and warning **Live**; reading Meta's new limit field is **deployed, live check pending** (#29; Meta documents only `TIER_250` as a value).

**(c) Do not claim**
- That Wasi blocks or queues sends to stay under the limit. It warns; the campaign still launches.
- That the count is exact or matches Meta. It is Wasi's estimate and does not see messages sent outside Wasi (e.g. from the Business app).
- That Wasi can raise the limit or request an upgrade.
- That the limit is per number: Meta sets it per business portfolio; Wasi shows it per number.

**(d) Wasi-only details**
- "~142 of 250 people left today" on the dashboard, with the honest "Wasi's estimate" label.
- The used count excludes replies inside the customer's 24h window, which do not count toward Meta's limit.

---

## 8. Coaching institutes

**(a) Relevant features**
- Automation > Flows (**New Flow**): node types, exact: Send Text, Send Buttons, Send Template, **Capture Reply**, Ask for WhatsApp number (Instagram flows), AI step, **Send Form**, Delay, Action, **Condition**, Send Media, Send List, Randomizer, Go to Flow, Notify Team, Webhook, End. Actions include Add Tag, Remove Tag, Set/Clear Contact Field, Add to Sequence.
- Capture Reply: asks a question, waits for the reply, saves it to a contact field (Settings > Attributes); a reply that does not fit the field type is skipped and the flow continues. Text only (a photo/document reply is not saved).
- Automation > Rules (**New Rule**): keyword triggers (whole word / exact / anywhere), `*` catch-all ("Replies at most once per conversation every 24 hours, after keyword rules"), new chat, QR code, ad click.
- Automation > Sequences (**New Sequence**): up to 20 approved-template steps with waits and an India-time send window; join from a flow step ("Add to Sequence") or Contacts > select > **Sequence**. Opt-out stops it.
- Forms (**New form**): WhatsApp Flows forms built question by question (short/long answer, email, phone, number, date, dropdown, single/multiple choice); answers saved to contact fields; CSV export.
- Campaigns: broadcasts to a tag, CSV list or segment; Contacts > Import CSV with column mapping.

**(b) Status**
- Rules, flows (core nodes incl. Capture Reply), campaigns, contacts: **Live**.
- Newer flow steps (Condition, Send Media/List, Randomizer, Go to Flow, Notify Team, Webhook, tag/field actions), new rule triggers and Sequences: **deployed 2026-12-14, live check pending** (#52-#57).
- Forms: **faked-Meta only / live check pending** (#1, #14, #18).
- **AI assistant (AI replies to customers): allowlisted only.** Code gate `AI_LIVE_ALLOWLIST` limits it to Wasi's own demo account and one internal test number until legal review clears. The privacy policy currently states: "Wasi does not currently send your customers' message content to any artificial-intelligence model provider." AI step in flows and "A message means something (AI)" rules sit behind the same gate. AI flow builder ("Describe a flow") and the setup assistant are allowlisted to the demo account only.
- Template Library has no Education templates.

**(c) Do not claim**
- "AI chatbot answers student questions 24/7", "AI assistant included", or any AI feature as available to customers.
- Education/coaching templates in the Template Library.
- Fee collection or payment reminders tied to a batch system, LMS or attendance integration (none exist).
- That Capture Reply saves files, or that sequences can start a flow (they send templates only).

**(d) Wasi-only details**
- Capture Reply skips a reply that does not match the field type (e.g. text into a number field) and still moves on, so a student is never stuck.
- The `*` rule replies at most once per chat every 24 hours.
- Sequence steps more than 24h late are skipped rather than sent late.

---

## 9. Clinic appointment reminders

**(a) Relevant features**
- Template Library > Healthcare (12 templates, 10 Utility): Appointment Reminder, Appointment Confirmation, Appointment Rescheduled, Appointment Cancelled, Lab Results Ready, Prescription Ready, Checkup Due Reminder, Vaccination Reminder, Billing / Payment Due, Telehealth Appointment Link (+ Feedback Request, Health Tips Newsletter as Marketing). **Use This Template** opens the Create Template dialog prefilled; it still goes to Meta for approval.
- Forms > New form: a "Booking with live slots" form (`booking_live`): set days, opening/closing time, slot length, people per slot, days ahead (1-90); customers see only free times; bookings start tomorrow (India time); bookings listed in the form's Responses drawer with Cancel.
- Outside the 24h window a form is sent through its approved "Send anytime" template.
- Sequences for timed follow-ups after someone joins (not tied to an appointment date).
- Hub API for reminders from the clinic's own system: `POST /api/v1/messages` with an approved template and `params`; `GET /api/v1/messages/:id/status`; webhooks `message.status` and `message.received` (Topic 10).

**(b) Status**
- Templates and Hub API sends: **Live**.
- Booking with live slots: **faked-Meta only, live check pending** (#13). Basic forms also pending (#1).
- Sequences: deployed, live check pending (#57).

**(c) Do not claim**
- Automatic appointment reminders from Wasi's booking forms. The forms doc lists "Not built: cancelling or rescheduling a booking, a bookings calendar view, and reminders." Cancelling frees the slot but the patient is not told automatically.
- Calendar sync (Google Calendar, Calendly, clinic software): none exists.
- That reminders are scheduled per appointment time inside Wasi. Timed reminders need the clinic's system (or n8n) calling the Hub API.
- HIPAA or any medical-data compliance certification.

**(d) Wasi-only details**
- Live slot booking inside WhatsApp with a per-slot lock: if two people pick the same slot, the second is sent back to the free slots.
- The Hub API refuses unapproved templates (`template_not_approved`) and mismatched variables (`params_mismatch`, e.g. "Template "x" needs params "a", "b". Missing: "b".") before anything reaches Meta.

---

## 10. n8n integration

**(a) The package and clicks**
- npm: `@sirahdigital/n8n-nodes-wasi` (version 0.3.0, published 2026-12-07). Install in self-hosted n8n: Settings > Community Nodes > Install. One node, **Wasi**. **No trigger node.**
- Credential "Wasi API": Base URL (e.g. `https://wasi.sirahagents.com`), API Key, Client ID. Keys are created in Wasi under Settings > **Developer / API**. Credential test calls `GET /api/v1/account`.
- Resources and operations (exact names):
  - Account: Get Status, Get Rate Limit
  - Contact: Search, Record Consent
  - Conversation: List, Get Messages
  - Message: Send (Text / Template / Interactive / Image / Video / Document), Get Status. Options include "Record Opt-In Before Sending".
  - Template: List, Get, Create
  - Webhook Subscription: Subscribe, Unsubscribe (event `message.received` only)
- No-install option: `wasi-n8n-hub-api-examples.json` workflow using n8n's HTTP Request node.
- Hub API endpoints (Bearer API key): `POST /api/v1/messages`, `GET /api/v1/messages/:id/status`, `GET /api/v1/templates`, `GET /api/v1/templates/:id`, `POST /api/v1/templates`, `GET /api/v1/conversations`, `GET /api/v1/conversations/:id/messages`, `GET /api/v1/contacts`, `POST /api/v1/contacts/consent`, `GET /api/v1/account`, `GET /api/v1/account/rate-limit`, `POST /api/v1/subscriptions`, `DELETE /api/v1/subscriptions/:id`. Also `GET /api/v1/leads` and `/api/v1/automation/*`, both allowlisted only (403 for other accounts).
- Incoming events into n8n: use n8n's own Webhook node URL in Wasi **Settings > Webhook** (tick events), or the node's Webhook Subscription > Subscribe.
- Webhook events: `message.received`, `message.status`, `message_template_status_update`, `account_update`, `lead.received` (Lead Ads, allowlisted).
- Signature: header `x-wasi-signature-256: sha256=<hex HMAC-SHA256 of the raw request body, keyed with the signing secret>`. The secret is shown once when saving. Verify over the raw bytes before parsing JSON, constant-time compare (examples for Node/Python/PHP at `/developers#webhooks`).
- Delivery rules (`/developers`): answer 2xx within 10 seconds; retries after 1 min, 5 min, 30 min, 2 h, up to 5 attempts, then dropped; at least once, unordered; de-duplicate on `data.message_id` + `event`.

**(b) Status**
- Hub API and webhooks: **Live**. Image/video/document sends confirmed live 2026-12-04.
- n8n package: **published on npm**; consent features in it pending a live check (#21).
- MCP server (`npx -y @sirahdigital/wasi-mcp-server`, local/stdio only): published.
- Zapier app: private beta, not in Zapier's directory.

**(c) Do not claim**
- A "Wasi Trigger" node or "native n8n triggers". Triggers use n8n's Webhook node.
- That it is an n8n-verified node or works on n8n Cloud (the README says use self-hosted n8n).
- That n8n can enrol contacts in sequences, start flows, or manage segments through the Hub API (no such endpoints; automation on/off is allowlisted only).
- Customer location in `message.received` (code is uncommitted and deliberately left out of the public docs).
- Webhook delivery "guaranteed" or "in order".
- That a template can be sent by name before Wasi has synced it (`template_not_found` until the Templates page is opened or synced).

**(d) Wasi-only details**
- Sends Meta cannot accept right now are queued: `202` with `"queued": true`, retried for about 70 minutes; the docs say "Do not resend it yourself".
- Every refusal has a stable code (`session_window_closed`, `template_not_approved`, `consent_required`, `contact_opted_out`, `params_mismatch`, `invalid_phone`, `plan_limit_reached`) in one error shape `{ "error": { "code", "message" } }`.
- Authentication (OTP) templates: put the code as the only param (`{"code": "123456"}`); Wasi fills both the body and the Copy code button.
