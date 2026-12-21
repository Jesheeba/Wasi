# Blog facts sheet: WhatsApp Business for Indian businesses

- **Checked:** 2026-12-16, for every fact below unless a different date is noted.
- **Rule for writers:** a blog post may state a platform fact only if it appears here. If a fact is missing or marked "not confirmed", leave it out or ask for it to be checked first.
- **Confidence labels:**
  - **Confirmed:** the official page says it, read directly on 2026-12-16.
  - **Partial:** the official page says part of it, or it comes from an official secondary source (for example a government press note rather than the gazette text).
  - **Not confirmed:** not found on an official page. Do not publish it.
- **How it was checked:** Meta developer docs were read as raw Markdown (`developers.facebook.com/documentation/business-messaging/whatsapp/<page>.md`) and cited at the same address without `.md`. Third-party blogs were used only to find leads and are never cited.
- **New facts checked 2026-12-21** (Embedded Signup and phone-number rules, display names, template edit limits, media header sizes, Flows component limits, Business app multi-agent, WooCommerce webhooks, Excel CSV): each with its official URL in `build-docs/blog/review-notes/2026-12-21/<slug>.md`, sections "platform facts" and "Review". Re-check before reusing in a new post.
- **Facts change often.** Meta changed rates or pricing rules on 2025-07-01, 2025-10-01, 2026-01-01, 2026-04-01, 2026-07-01 and 2026-10-01 (plus an eligibility change on 2026-09-01), and has announced more changes for 2027-01-01. Re-check anything about money or dates before a post goes live.

---

## 1. Pricing model and message categories

- **Meta charges per message, not per conversation, since 1 July 2025.** Conversation-based pricing is deprecated. Meta charges only for *delivered* messages from business to user. Messages from users to businesses are never charged.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing · Confirmed
- **The rate depends on two things:** the message category and the recipient's country calling code (the "market"). India is a named market on the rate card.
  Source: same page · Confirmed
- **There are five categories (since 1 July 2026):**
  - **Template messages** can be sent at any time. Their categories are **Marketing** (promotional), **Utility** (transactional or informational) and **Authentication** (identity verification, OTPs).
  - **Non-template messages** can be sent only in an open 24-hour customer service window. Their categories are **Service** (any non-template reply written by people or by a third-party AI) and **Meta Business Agent** (a non-template message powered by Meta's own Business Agent platform, introduced 1 July 2026).
  - Each message has exactly one category and so carries at most one charge.
  Source: same page · Confirmed
- **Meta Business Agent messages** are charged per token: one global rate of US$2.00 per 1 million tokens. Meta says one message typically uses 20,000-25,000 tokens, about 4-5 US cents per message. No free messages or volume tiers apply.
  Source: same page · Confirmed
- **Service messages are charged again from 1 October 2026,** with a free tier. They had been free since 1 November 2024. Each business phone number now gets **1,000 free delivered service messages per month**. Unused messages do not roll over, the count resets monthly at midnight in the Messaging account's timezone, and charging starts at the 1,001st.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing (sections "When Meta does not charge" and "Effective October 1, 2026") · Confirmed
- **Utility messages sent inside an open customer service window are charged again from 1 October 2026.** They had been free from 1 July 2025 to 30 September 2026. In status webhooks the pricing type changed from `free_customer_service` to `regular`.
  Source: same page · Confirmed
- **Since 1 October 2026 Meta does not charge in only two cases** (plus user-to-business messages, which are always free):
  1. Messages sent in a **free entry point (FEP) window**.
  2. The first **1,000 service messages per month** per business phone number.
  Source: same page · Confirmed
- **The free entry point (FEP) window works like this:**
  - It applies when a user messages the business from an **ad that clicks to WhatsApp**, on the Android or iOS app (desktop and web are not supported).
  - If the business replies within the customer service window with a marketing, utility, authentication or service message, that reply is free and opens an FEP window.
  - The window "may remain open for up to 7 days". While it is open, marketing, utility, authentication and service messages are free. Meta Business Agent messages are still charged.
  - The FEP window belongs to the business and user pair and is shared by every Messaging account sending on that number.
  Source: same page, section "Free entry point window (FEP)" · Confirmed
- **Conflicting official copy: do not quote it.** WhatsApp's marketing pricing page (whatsappbusiness.com, formerly business.whatsapp.com) still says Meta "do[es] not charge for service messages, or for utility messages businesses send in response to users". It also describes the free entry point as "3 days (72 hours)" and names "a Facebook Page call-to-action button" as an entry point. The developer pricing page, which reflects the 1 October 2026 changes, says otherwise. Use the developer page. Do **not** say service or utility replies are free, and do **not** say "72 hours". A free window from a Facebook Page call-to-action button is **not confirmed** on the current developer page, which names only ads that click to WhatsApp.
  Source: https://whatsappbusiness.com/products/platform-pricing/ (outdated text) vs https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing · Confirmed that the two pages conflict
- **Payment method:** Meta warned that it would stop delivering service messages from 1 October 2026 for Solution Providers and directly integrated businesses that had no payment method on file by 30 September 2026.
  Source: developer pricing page · Confirmed
- **Volume tiers** (discounts as monthly volume grows) apply only to utility and authentication messages. Volumes are counted across the whole business portfolio for each market and category. Messages sent free in an FEP window do not count towards the tiers.
  Source: developer pricing page · Confirmed

## 2. India rates (Meta's list rates)

- **India list rates, from WhatsApp's own interactive rate tool, queried 2026-12-16:**

  | Category (messages to India, +91) | INR per delivered message | USD per delivered message |
  | --- | --- | --- |
  | Marketing | ₹0.8631 | $0.0118 |
  | Utility | ₹0.115 (first 25M a month; lower tiers above that) | $0.0014 |
  | Authentication | ₹0.115 (first 750k a month; lower tiers above that) | $0.0014 |
  | Authentication-international | ₹2.4971 (first 750k a month) | $0.0304 |
  | Service (after the 1,000 free a month) | ₹0.115 | $0.0014 |

  Source: the rate calculator on https://whatsappbusiness.com/products/platform-pricing/#rates. Values came from that page's own data endpoint `https://whatsappbusiness.com/wp-json/wab/v1/pricing?market=IN&currency=INR&category=<Category>`. · Confirmed (official WhatsApp tool). The rate card files themselves (CSV and PDF) are linked from the developer pricing page, but their download addresses could not be retrieved. The figures above were not cross-checked against those files.
- **More volume tiers, from the same tool:**
  - Utility (INR): ₹0.1081 from 25M to 50M messages; ₹0.1012 from 50M to 100M; ₹0.0943 from 100M to 200M; ₹0.0874 from 200M to 300M.
  - Authentication (INR): ₹0.1081 from 750k to 15M; ₹0.1012 from 15M to 20M; ₹0.0943 from 20M to 50M; ₹0.0874 from 50M to 100M.
  Source: same · Confirmed
- **What the rates leave out:** they are Meta's list rates, before GST and before any provider's markup. **Not confirmed:** whether GST applies and at what rate, because no official Meta page that states it was found.
- **Authentication-international** is the higher rate charged when a business outside India sends OTPs to Indian numbers. India is one of the markets where it applies (the rate tool's list of auth-international markets includes "IN"). Meta raised India's auth-international rate on 1 April 2026.
  Source: developer pricing page (rate-change table) and rate tool · Confirmed. Eligibility rules are on https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/authentication-international-rates (not read in detail).
- **Recent India rate changes:**
  - India marketing rate went up on 1 January 2026.
  - India auth-international rate went up on 1 April 2026.
  - Announced for 1 January 2027: the **INR** rate card has "no change to rates for messages to India in INR", while USD rates for India go down.
  Source: developer pricing page · Confirmed
- **Billing in rupees (INR):** this started on 1 January 2026 for Solution Providers and directly integrated businesses whose Sold-To country in Billing Hub is India. These customers must move every Messaging account in their business portfolio to INR **by 31 December 2026**. From 1 January 2027, Meta "will no longer deliver the messages of non-INR Messaging accounts of eligible customers". A Currency Migration API has been available since 1 June 2026.
  Source: developer pricing page, section "Billing localization for India" · Confirmed

## 3. The 24-hour customer service window

- **When a WhatsApp user messages or calls a business, a 24-hour customer service window starts.** Each new message or call from the user resets the timer to 24 hours. While the window is open, the business may send non-template (free-form) messages. Once it closes, only approved template messages can be sent.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages (section "Customer service windows"); also the pricing page · Confirmed
- **Template messages are "the only type of message that can be sent to WhatsApp users outside of a customer service window."**
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview · Confirmed
- **Businesses may message only users who have opted in,** whether or not the window is open.
  Source: send-messages page · Confirmed
- **Error 131047** is returned when a non-template message is sent after the window has closed (see section 8).

## 4. Messaging limits

- **Definition:** a messaging limit is "the maximum number of unique WhatsApp user phone numbers your business can deliver messages to, outside of a customer service window, within a moving 24-hour period."
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits · Confirmed
- **Limits are set per business portfolio and shared by all its phone numbers,** so one number can use up the whole portfolio's allowance.
  Source: same page · Confirmed
- **This changed on 7 October 2025.** Before that, limits were set per phone number. Existing portfolios received the highest limit held by any of their numbers. Other changes on that date:
  - upgrades now happen within 6 hours instead of 24;
  - the first automatic step became 2,000 (it was 1,000);
  - a drop in a number's quality rating no longer lowers its limit, and the "Flagged" state was removed.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/upcoming-messaging-limits-changes (page says the changes "are now live") · Confirmed
- **The tiers are:**
  - **250:** where a new portfolio starts.
  - **2,000:** reached through a scaling path.
  - **10,000, 100,000 and Unlimited:** reached through automatic scaling.
  Source: messaging-limits page · Confirmed
- **There are three scaling paths to 2,000. Complete any one:**
  1. Verify your business.
  2. Have your partner verify your business.
  3. Send 2,000 delivered messages outside customer service windows to unique users within a moving 30-day period, using high-quality templates.
  Meta then reviews message quality and approves or denies eligibility.
  Source: same page · Confirmed
- **Automatic scaling** above 2,000 needs two things: high-quality messages across all numbers and templates, and at least half the current limit used in the last 7 days. When both are met, the limit "increases by one level within 6 hours."
  Source: same page · Confirmed
- **Where to see the limit:** WhatsApp Manager > Account tools > Messaging limits. The old API field `messaging_limit_tier` is deprecated; its replacement is `whatsapp_business_manager_messaging_limit`.
  Source: same page · Confirmed

## 5. Quality rating, template quality and pausing

- **Message quality** is based on how users received the business's messages over the past 7 days, weighted towards recent days. The signals include blocks, reports, mutes, archives and the reasons users give when they block. Numbers with high traffic can see their quality change within minutes.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages (section "Message quality") · Confirmed
- **A phone number's quality rating** is GREEN (high), YELLOW (medium), RED (low) or NA (not yet determined).
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/whatsapp-business-account-phone-number-api · Confirmed
- **Meta's own guidance for high-quality messages:**
  - follow the Business Messaging Policy;
  - message only users who opted in;
  - personalise messages and make them useful;
  - avoid open-ended welcome messages;
  - avoid sending too many messages a day;
  - optimise content and length.
  Source: send-messages page · Confirmed
- **Template quality ratings** are GREEN, YELLOW, RED or UNKNOWN. A new template starts at UNKNOWN. Ratings come from usage, user feedback and engagement, including read rates. Templates rated YELLOW or RED can still be sent, but RED templates are "in danger of being paused or disabled soon."
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-quality · Confirmed
- **Template pausing:** a template that reaches RED (low quality) is paused automatically.
  - 1st time: paused for 3 hours.
  - 2nd time: paused for 6 hours.
  - 3rd time: disabled.
  - Sending a paused template is rejected; it is not charged and does not count towards the messaging limit.
  - Editing a paused template puts it back into review.
  - A business that keeps sending low-quality templates may eventually see its phone number affected.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing · Confirmed
- **Policy enforcement:** repeated violations can lead to:
  - warnings;
  - 1- or 3-day blocks on template messages;
  - 5-, 7- or 30-day blocks on all messages;
  - an account lock, removable only by appeal;
  - permanent removal from the platform.
  Severe harms (for example scams or child exploitation) lead to immediate offboarding. Accounts with excessive negative user feedback may also be limited or offboarded.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement · Confirmed

## 6. Templates: categories, review, rejections, parameters, authentication

- **Every template must be categorised as Marketing, Utility or Authentication.** The category decides the price.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview · Confirmed
- **Utility templates** must be non-promotional **and** either specific to or requested by the user (their order, account or transaction) **or** essential to the user (for example safety alerts). Templates that mix utility and promotional content count as Marketing, and so do templates whose content is unclear (for example only "{{1}}" or "Congratulations!"). Generic feedback surveys are not Utility; a survey must refer to a specific order or interaction.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization · Confirmed
- **Category changes by Meta:**
  - Since 9 April 2025, a template submitted as UTILITY that WhatsApp decides is MARKETING is **approved as MARKETING** rather than rejected.
  - WhatsApp also re-checks approved templates on a recurring basis and can move Utility to Marketing, normally with 1 day's notice. Businesses warned for misusing categories get no notice.
  - From 1 December 2026, a Marketing or Utility template that should be Authentication is set to REJECTED 1 day after notice.
  - A business can request a review of a category decision up to 60 days after it.
  Source: template-categorization page · Confirmed
- **Review:** templates are reviewed by automated systems plus manual review, and "it can take up to 24 hours" to get a decision. Rejected templates can be edited and resubmitted, or appealed; appeals must include a sample, and Meta says appeals are decided within 24 hours.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review · Confirmed
- **Common rejection reasons (Meta's list):**
  - variable parameters missing, or with mismatched curly braces;
  - special characters (`#`, `$`, `%`) inside variables;
  - positional variables out of sequence;
  - too many variables for the length of the message;
  - a template that starts or ends with a variable;
  - content that breaks the Commerce Policy;
  - asking users for sensitive identifiers (full card numbers, financial account numbers, national ID numbers);
  - abusive or threatening content;
  - character limits;
  - duplicate wording (same body and footer as an existing template; this check does not apply to Authentication templates).
  Source: template-review page · Confirmed
- **Wrong category:** if WhatsApp disagrees with the chosen category, the template can be rejected with reason `INCORRECT_CATEGORY`.
  Source: template-categorization page · Confirmed
- **Named parameters are supported.** Templates can use `named` parameters (for example `{{first_name}}`: lowercase letters and underscores) or `positional` ones (`{{1}}`, `{{2}}`). Positional is the default. Every parameter needs an example value when the template is submitted.
  Source: templates/overview, "Parameter formats" · Confirmed
- **Template limits:**
  - At most 100 templates can be created per Messaging account per hour.
  - An unverified business portfolio can hold 250 templates per Messaging account.
  - A verified portfolio with an approved display name can hold up to 6,000.
  - Templates unused for 12 months are archived automatically, then deleted after 28 days unless unarchived.
  Source: templates/overview · Confirmed
- **Template components:**
  - Text header: up to 60 characters.
  - Body: up to 1,024 characters.
  - Footer: up to 60 characters.
  - Buttons: up to 10 in total. Templates with 4 or more buttons, or a quick-reply button mixed with another type, cannot be viewed on WhatsApp desktop.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components · Confirmed
- **Authentication templates:**
  - Only Authentication templates may be used to send one-time passcodes; Marketing and Utility templates cannot be used for OTPs.
  - The text is fixed: "<code> is your verification code." An optional security disclaimer and an optional expiry warning can be added. The expiry is 1 to 90 minutes.
  - They need a one-time password button (copy-code or one-tap autofill), or none for zero-tap.
  - URLs, media and emojis are not allowed, and parameters are limited to 15 characters.
  - Authentication messages are delivered only to the user's primary WhatsApp device ("linked device security").
  Source: template-categorization page and https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/authentication-templates · Confirmed

## 7. Opt-in (WhatsApp Business Messaging Policy)

- **A business may contact people on WhatsApp only if:**
  (a) they have given the business their mobile phone number (or username); **and**
  (b) the business has "received opt-in permission from the recipient" confirming they want subsequent messages or calls from that business.
  Source: https://whatsappbusiness.com/policy/ (Business Messaging Policy, "Last updated: September 23, 2026") · Confirmed
- **Since the November 2024 policy update,** opt-in "can be general and not specifically for WhatsApp, as long as businesses comply with all local laws."
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in · Confirmed
- **Opt-in requirements:**
  - say clearly that the person is opting in to receive messages from the business;
  - state the business's name clearly;
  - comply with applicable law.
  Accepted methods include SMS, website, phone (IVR) and in person or on paper.
  Source: getting-opt-in page · Confirmed
- **Honouring opt-out:** businesses "must respect all requests (either on or off WhatsApp) by a person to block, discontinue, or otherwise opt out of communications" from them.
  Source: Business Messaging Policy · Confirmed
- **Sensitive data:** don't ask people to share full payment card numbers, personal ID card numbers or other sensitive identifiers.
  Source: Business Messaging Policy, section 3 · Confirmed
- **User controls:** users can stop marketing messages from an individual business, and they can block or report a business. Meta rate-limits businesses whose quality stays low.
  Source: getting-opt-in page · Confirmed

## 8. Error codes

- **131049:** "This message was not delivered to maintain healthy ecosystem engagement." A marketing message was not delivered.
  - It can be caused by per-user marketing limits: WhatsApp limits how many marketing templates a user receives from **any** business, based on that person's recent read rate and inbox activity.
  - If a user replies, a 24-hour window opens, and marketing messages sent inside it do not count towards the limit.
  - Meta says to wait **at least 24 hours** before resending. Retrying sooner can block further attempts for up to 24 hours, and retrying "does not guarantee delivery".
  - **Starting March 2027,** code 131066 will be returned instead of 131049 when marketing messages are not delivered because of template quality or (for max-price templates) price.
  Sources: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes and https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits · Confirmed
- **US numbers:** WhatsApp does not currently deliver marketing templates to users with US (+1) numbers. Meta's MM API page dates this from 1 April 2025, and it applies across all APIs.
  Source: per-user-limits page; https://developers.facebook.com/documentation/business-messaging/whatsapp/marketing-messages/get-started · Confirmed
- **131026:** "Unable to deliver message." Possible reasons:
  - the number is not on WhatsApp;
  - the recipient has not accepted WhatsApp's latest Terms of Service and Privacy Policy;
  - the recipient's WhatsApp version is too old.
  Source: error-codes page · Confirmed
- **131047:** "More than 24 hours have passed since the recipient last replied to the sender number." Send a template message instead.
  Source: error-codes page · Confirmed
- **130429:** "Rate limit hit": Cloud API message throughput has been reached. Try again later or send less often.
  Source: error-codes page · Confirmed
- **Related codes:**
  - **131050:** the user chose to stop receiving marketing messages from this business. Do not retry.
  - **131048:** sending is restricted because of spam or quality problems.
  Source: error-codes page · Confirmed

## 9. Coexistence: WhatsApp Business app plus the Cloud API

- **What it is:** a business can connect its existing WhatsApp Business app number to the Cloud API through a provider's Embedded Signup. It keeps chatting one-to-one in the app while sending high volumes through the API, and message history stays in sync between the two. Meta says this is "sometimes referred to as 'Coexistence'".
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users · Confirmed
- **Requirements:** WhatsApp Business app version 2.24.17 or higher, and onboarding through a Solution Partner or Tech Provider.
  Source: same · Confirmed
- **Limits and what changes after onboarding:**
  - Throughput is fixed at **20 messages per second**.
  - Chat history from the most recent **6 months** can be synced, and it must be synced within 24 hours of onboarding.
  - Group chats are not synced.
  - Broadcast lists become read-only, and new ones cannot be created.
  - Disappearing messages, view-once and live location are turned off for one-to-one chats.
  - Calls, catalog, labels, greeting and away messages keep working in the app but are not available through the API.
  - Companion devices are unlinked and can be re-linked; WhatsApp for Windows and WearOS are not supported.
  Source: same · Confirmed
- **Pricing and the window under Coexistence:** messages sent from the WhatsApp Business app stay free. Messages sent through the Cloud API are charged at Cloud API prices. App messages do not open, extend or affect Cloud API customer service windows.
  Source: same · Confirmed
- **Official Business Account (blue tick) status is not granted to WhatsApp Business app phone numbers.** It is not confirmed whether a Coexistence number counts as one for this rule.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/official-business-accounts · Confirmed (the rule); Not confirmed (how it applies to Coexistence)

## 10. Business verification, Official Business Account, Meta Verified

- **Business verification** (Meta Business Suite) is one of the scaling paths to a 2,000 messaging limit, and it is required for Official Business Account status and for the 6,000-template allowance.
  Source: messaging-limits page; official-business-accounts page; templates/overview · Confirmed. The help article itself (https://www.facebook.com/business/help/2058515294227817) could not be read, so required documents and steps are **not confirmed**.
- **Official Business Account (OBA):** a verified business's phone number shows a **blue checkmark** beside its name in the contacts view.
  - **Eligibility:**
    - comply with the Business Messaging Policy;
    - be registered on the WhatsApp Business Platform for at least 30 days;
    - have a verified business portfolio;
    - have two-step verification on;
    - have an approved display name.
  - It is not granted to employees, test accounts or WhatsApp Business app numbers.
  - A refused request can be resubmitted after 30 days.
  - A number without OBA status does not appear in WhatsApp search results unless the user has saved it as a contact.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/official-business-accounts · Confirmed
- **"Green tick":** the current Meta documentation says **blue** checkmark. Do not call it a green tick as if that were current.
  Source: same · Confirmed (blue). When the colour changed: **not confirmed**.
- **Meta Verified for Business on WhatsApp:**
  - It is a paid subscription with plans called Business Standard, Plus, Premium and Max. Every plan includes a verified badge, impersonation protection and Meta Verified Support.
  - Subscribing does not guarantee the badge. Verification "may take up to three business days" and can fail.
  - The badge can be removed if extra checks (ID and selfie) are not completed.
  - Availability depends on eligibility and location: "may not be available to you yet". Check WhatsApp Business app > Settings or Business Tools > Meta Verified.
  Sources: https://faq.whatsapp.com/3872729742954601 and https://faq.whatsapp.com/794517045178057 · Confirmed. **Not confirmed:** prices, whether it is available in India today, and whether it applies to API numbers (the FAQ refers only to the Business app).

## 11. WhatsApp Flows and interactive message limits

- **WhatsApp Flows** let businesses build structured, multi-screen interactions inside a chat (Meta names generating leads among its uses; corrected 2026-12-21, the overview page has no such example list), defined in Flow JSON.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/flows · Confirmed
- **Reply buttons message:**
  - up to **3** buttons;
  - each label up to **20** characters;
  - body up to 1,024 characters;
  - footer up to 60 characters.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages · Confirmed
- **List message:**
  - up to **10 sections** and up to **10 rows in total** across all sections;
  - row title up to 24 characters;
  - row description up to 72 characters;
  - button text up to 20 characters;
  - body up to 4,096 characters;
  - header and footer up to 60 characters each.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages · Confirmed
- **Interactive messages are non-template messages,** so they can be sent only inside an open customer service window.
  Source: send-messages and pricing pages · Confirmed

## 12. Marketing Messages API for WhatsApp (formerly "MM Lite")

- **What it is:** an API for sending marketing messages that "optimizes delivery to reach more of the people most likely to find your messages relevant". It adds benchmarks, recommendations, GIFs and time-to-live, and uses the same billing model as the Cloud API. It was formerly called the "Marketing Messages Lite API".
  Sources: https://developers.facebook.com/documentation/business-messaging/whatsapp/marketing-messages/overview and https://developers.facebook.com/documentation/business-messaging/whatsapp/marketing-messages/changelog · Confirmed
- **Timeline:**
  - General availability: **19 November 2025**.
  - Accounts created on or after **13 April 2027** cannot send marketing messages through the Cloud API.
  - From **13 October 2027**, the Cloud API stops supporting marketing messages altogether; sending one will produce an error. Utility, authentication and service messages stay on the Cloud API.
  Source: overview page · Confirmed
- **Meta's India test:** an A/B test of about 12 million marketing messages sent by advertisers in India in January 2025. Meta reports more reads and clicks for high-engagement messages.
  Source: overview page footnote · Confirmed (Meta's claim, not independent)

## 13. Click-to-WhatsApp ads

- **What they are:** ads that click to WhatsApp "send people who click on your ads directly into conversations with your business in WhatsApp". They support image, video, carousel and slideshow formats and run on Facebook, Instagram and Messenger. They need an ad account and a Facebook Page linked to the WhatsApp number. Supported campaign objectives are engagement, leads, sales and traffic.
  Source: https://developers.facebook.com/documentation/ads-commerce/marketing-api/ad-creative/messaging-ads/click-to-whatsapp · Confirmed
- **Pricing link:** a conversation started from one of these ads (Android or iOS) can open the free entry point window described in section 1.
  Source: developer pricing page · Confirmed

## 14. AI chatbots on the WhatsApp Business Platform

- **Rule for "AI Providers":** the Meta Terms for WhatsApp Business Platform, section 4.7 "AI Providers" (page shows "Last Modified: September 23, 2026"), say that providers and developers of AI or machine-learning technologies "are strictly prohibited from accessing or using the WhatsApp Business Platform, whether directly or indirectly" when such technologies (the terms mention general-purpose AI assistants) "are the primary (rather than incidental or ancillary) functionality being made available". Meta decides what counts as primary.
  Source: https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform (redirected from whatsapp.com/legal/business-solution-terms) · Partial: read through a summarising fetch tool that quotes at most short excerpts, so the full section text was not seen word for word.
- **Allowed:** a business "may retain an AI Provider as your Solution Provider". Business Platform data may not be used to train or improve AI models, except to fine-tune a model for the business's own exclusive use.
  Source: same · Partial (same limitation)
- **Effective date:** Meta's developer page dates the restriction from **15 January 2026**, the Terms update after which "AI Providers" may offer general-purpose AI assistants only where Meta is legally required to allow it. From 16 February 2026, AI Providers are charged for service messages in those markets.
  Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers · Confirmed
- **Where AI Providers are allowed:** markets listed include Brazil, the EU/EEA countries, Türkiye and (from 15 December 2026) the United Kingdom. **India is not in the list.**
  Source: same · Confirmed (list as of 2026-12-16)
- **What this means for an ordinary business:** a business using AI for its own customer support is not an "AI Provider" under this rule when the AI is "incidental or ancillary". The developer pricing page also lists "a 3rd-party AI solution" as a valid source of Service messages.
  Source: Terms section 4.7 (Partial); pricing page ("These can be powered by a 3rd-party AI solution or people") · Confirmed for the pricing-page wording
- **Automation rules:** the Business Messaging Policy allows automation within the 24-hour window, but businesses "must also have available prompt, clear, and direct escalation paths". These can be a human-agent transfer, phone, email, web support, a store visit or a support form.
  Source: https://whatsappbusiness.com/policy/ · Confirmed

## 15. India's DPDP Act 2023 (consent for customer messaging)

- **The Act:** the Digital Personal Data Protection Act, 2023 is **Act No. 22 of 2023**, published in the Gazette of India (Extraordinary) on **11 August 2023**.
  Source: https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf (gazette copy; same file at https://egazette.gov.in/WriteReadData/2023/248045.pdf) · Confirmed
- **What valid consent is (section 6(1)):** consent "shall be free, specific, informed, unconditional and unambiguous with a clear affirmative action". It must be limited to the data needed for the specified purpose.
  Source: same · Confirmed
- **How consent is asked for (section 6(3)):** the request must be in clear and plain language, with the option to read it in English or any language in the Eighth Schedule, and must give contact details for a Data Protection Officer or another authorised person.
  Source: same · Confirmed
- **Withdrawing consent (section 6(4)):** a person can withdraw consent at any time, and withdrawing must be as easy as giving it. After withdrawal the business must stop processing within a reasonable time (section 6(6)), unless the law requires otherwise.
  Source: same · Confirmed
- **Notice (section 5):** the consent request must be accompanied or preceded by a notice describing the personal data, the purpose, and how to exercise rights and complain to the Board.
  Source: same · Confirmed
- **DPDP Rules, 2025:** notified on **14 November 2025**, with "an eighteen-month period for phased compliance". Each Data Fiduciary must issue a separate, plain consent notice explaining the specific purpose. Requests to access, correct or erase data must be answered within 90 days.
  Source: PIB backgrounder, 17 November 2025 — https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf · Partial (official government press note, not the gazette text of the Rules)
- **Penalties:** up to ₹250 crore for failing to keep reasonable security safeguards; up to ₹200 crore for failing to report a breach or breaking the children's-data rules; up to ₹50 crore for other violations.
  Source: same PIB backgrounder · Partial
- **Not confirmed:**
  - the exact date the 18-month compliance period ends (secondary sources say 13 or 14 May 2027);
  - which rules take effect at publication, after 12 months and after 18 months.
  Do not state these until checked against the gazette.

---

## Wasi product facts

- **What Wasi is:** a WhatsApp CRM and automation platform built by Sirah Digital (India) on Meta's official WhatsApp Cloud API. A business connects its own WhatsApp number in a few minutes through Meta's Embedded Signup. It then runs a shared team inbox, contacts, broadcast campaigns, message templates, no-code automation flows and analytics in one place.
  Source: `marketing/seo/llms.txt`
- **Features** (source: `marketing/seo/llms.txt`):
  - **Shared WhatsApp inbox:** several team members answer customers from one number, with tags, notes, assignment and quick replies.
  - **Contacts and CRM:** tags, custom attributes, segments, marketing-consent status and CSV import.
  - **Broadcast campaigns:** Meta-approved templates sent to segmented audiences, with pacing and per-recipient delivered, read and failed reporting.
  - **Message templates:** create, submit, edit and track Meta approval from the dashboard.
  - **Automation:** keyword rules and a visual flow builder (buttons, questions, forms, delays).
  - **More:** WhatsApp Forms (WhatsApp Flows), click-to-WhatsApp ad lead tracking, WooCommerce order messages and catalog product messages.
  - **AI assistant:** "rolling out to accounts gradually". It answers from the business's own knowledge and hands over to a person when it should.
  - **For developers:** Hub API, MCP server, Zapier app and n8n node.
- **Setup** (source: `marketing/seo/llms.txt`):
  1. Create an account.
  2. Choose a plan.
  3. Connect WhatsApp through Meta's Embedded Signup inside Wasi ("about two minutes", "No BSP paperwork").
  4. Start chatting, importing contacts and sending campaigns.
  Numbers already on another WhatsApp provider can be moved to Wasi, and Wasi coordinates the release.
- **Plan and price, exactly as in `marketing/plans.js`:**
  - **Growth: ₹2,999 / month.** This is the only plan offered: "Only Growth is offered (owner, 2026-12-14)". Starter and Scale still exist on the server for clients already on them but are no longer sold.
  - Tagline: "Everything a growing business needs".
  - Note: "1 WABA number · 3,000 conversations/mo".
  - Features: 1 WhatsApp number; 3,000 conversations / month; shared chat inbox; contacts & CRM; keyword automation; broadcast campaigns; message templates & tags; analytics dashboard.
  - Call to action: "Start Free Trial". Free-trial length and terms are **not stated** in either file; do not invent them.
- **Meta charges:** "Meta bills its WhatsApp message charges separately; Wasi passes them through at cost." Prices are in INR per month, plus Meta's message charges at cost.
  Source: `marketing/seo/llms.txt`
- **Writer caution:** Wasi's plan copy says "3,000 conversations / month", but Meta itself has billed **per message** since 1 July 2025 (section 1). Describe the plan using Wasi's own words, and do not imply that Meta still bills per conversation. Ask the owner what a "conversation" means in the plan before explaining it in a post.
- **Name clash:** Wasi is unrelated to WASI, the WebAssembly System Interface.
  Source: `marketing/seo/llms.txt`

---

## Could not confirm (do not publish until checked)

1. **India rate card files:** the INR and USD rate card download addresses (CSV and PDF). The India figures above come from WhatsApp's official rate tool instead.
2. **GST:** whether it applies to Meta's WhatsApp charges in India, and at what rate.
3. **Facebook Page call-to-action buttons** as a free entry point: only the outdated marketing page says so; the current developer page names only ads that click to WhatsApp.
4. **Business verification:** the steps and documents (help article unreadable).
5. **Meta Verified:** prices, whether it is available in India today, and whether it covers API numbers.
6. **Green to blue tick:** when the OBA checkmark changed colour.
7. **AI Providers terms:** the full word-for-word text of section 4.7 (only short excerpts seen).
8. **DPDP Rules, 2025:** the exact rule-by-rule commencement dates and the date the 18 months end (gazette text not read).
9. **OBA and Coexistence:** whether a Coexistence number is barred from OBA as a "WhatsApp Business app phone number".
