# Wasi blog: search-results analysis

Date: 2026-12-16. Feeds `topic-map.csv` in this folder.

## How this was done, and its limits

- One web search per phrase (36 phrases: 30 seeds plus 6 found through related questions). India wording added where it fits.
- **The search tool runs from the US and is not Google India.** "Top 5" means the first five useful results the tool returned, not verified Google.co.in positions. Before writing each priority-1 post, check the live Google India results in a private window.
- No search volumes. Keyword tools were not available, so "winnable" is a judgement from who ranks: brand domains, review sites and Meta's own docs versus vendor blogs and dev.to posts.
- Duplicates dropped (the same site in several language versions). Where the tool returned fewer than five distinct sites, fewer are listed.

## What the results have in common

1. **Almost every page is written by a seller.** AiSensy, Wati, Interakt, Gallabox, SleekFlow, respond.io, Infobip and Sinch hold most results. Few are neutral. Being honest about what is a claim and what is from Meta's docs is a real difference.
2. **Prices disagree and go stale fast.** The India marketing rate is quoted as ₹0.78, ₹0.8631 and ₹1.09 on different pages. The 1 October 2026 change (service replies charged after 1,000 free per number a month, utility charged inside the 24-hour window) appears only on some pages. A page that shows the date it was checked and links to Meta's rate card can beat older pages.
3. **Vendor numbers have no source.** "40% fewer no-shows", "3-5x conversions", "15-25% carts recovered" show up everywhere with no study behind them. We should not copy them. Worked examples with real figures (cost of 1,000 reminders, how many messages before a tier change) are what readers can't find.
4. **Fix-intent pages are thin.** Error 131049, quality rating, template rejected, display name declined, messaging limit stuck at 250: the top results are help-centre articles (Klaviyo, Wati support, AWS docs, Qiscus) that explain the problem in a few lines. A full "what happened, how to check, what to do today, what to do next week" guide is missing for most.
5. **Few pages show the actual screen.** Hardly any top result shows a real campaign review step, a real rejection message or a real error report. Wasi has these (campaign recipient review, failed-sends summary, live template check while typing, display name change from inside the CRM). Screenshots of real screens are our clearest advantage.
6. **The big head terms are taken.** "whatsapp business api", "whatsapp crm", "whatsapp chatbot", "whatsapp automation" are held by large vendors, Meta, Sinch, Tata Communications and Vi. A new domain should not lead with them.

## Phrase by phrase

Legend. Intent: learn / compare / buy / fix. Winnable soon: **Yes** = vendor blogs and help pages rank, a strong page can get in; **Long-tail only** = the head term is held by big brands, but narrower versions are open; **No** = big brands, Meta, review sites.

### 1. whatsapp business api (India)
- Top: myvi.in "WhatsApp API guide"; sinch.com "WhatsApp Business API"; tatacommunications.com (Kaleyra) "WhatsApp Business API"; hyperleap.ai "WhatsApp Business API in India: Complete 2026 Guide"; chatdaddy.tech "WhatsApp Business API in India: Complete Guide for 2026".
- Intent: learn, leaning buy.
- All cover: what it is, BSP route, verification, GST as document, user counts.
- Miss: the Cloud API direct route (no BSP fee), what a business actually needs on day one, honest setup time, coexistence for numbers already on the app.
- Angle: not this phrase. Win the questions below it.
- Winnable soon: **No** (Vi, Tata, Sinch). Long-tail versions are open.
- URLs: https://www.myvi.in/business/blog/whatsapp-api-guide, https://sinch.com/in/apis/whatsapp/, https://www.tatacommunications.com/kaleyra/cpaas/whatsapp-business-api, https://hyperleap.ai/whatsapp-business-api/india, https://chatdaddy.tech/blog/whatsapp-business-api-india

### 2. whatsapp business api pricing india
- Top: developers.facebook.com "Pricing on the WhatsApp Business Platform"; myoperator.com "WhatsApp Business API Pricing in India: What You're Actually Paying For in 2026"; interakt.shop "WhatsApp Business API pricing"; aisensy.com "WhatsApp Per Message Pricing Update Effective January 1, 2026"; msg91.com "WhatsApp pricing update 2026".
- Intent: buy (cost check before choosing).
- All cover: per-category rates, the move to per-message billing, service vs marketing.
- Miss: rates disagree between pages; few explain the 1 Oct 2026 service-message change clearly; nobody gives a worked monthly bill for a typical clinic or institute; BSP markup vs Meta rate is rarely separated; GST rarely mentioned.
- Angle: a dated, sourced cost page with three worked monthly bills (coaching institute, clinic, D2C store), Meta fee separated from software fee, and a "check the rate card" link. Plus a free calculator later.
- Winnable soon: **Long-tail only.** The head phrase has Meta and big vendors; "whatsapp marketing message cost india", "whatsapp service message charges after 1000", "cost of 1000 whatsapp messages" are open.
- URLs: https://developers.facebook.com/docs/whatsapp/pricing, https://myoperator.com/blog/whatsapp-business-api-pricing-india-2026, https://www.interakt.shop/whatsapp-business-api/whatsapp-business-api-pricing/, https://m.aisensy.com/blog/whatsapp-api-new-pricing/, https://msg91.com/guide/whatsapp-pricing-update-2026-and-save-with-msg91

### 3. whatsapp business api vs whatsapp business app
- Top: help.zoho.com "WhatsApp Business App vs WhatsApp Business API"; twilio.com "WhatsApp Business Platform vs. WhatsApp Business App"; infobip.com "What's the difference..."; sleekflow.io "WhatsApp Business app vs API"; bird.com "WhatsApp Business App vs API: which do I need".
- Intent: compare.
- All cover: 256 broadcast cap, single device, free vs paid, scale.
- Miss: coexistence (keep the app and add the API on the same number) is mentioned by only one; the moment a small business should switch; what you lose (broadcast lists, some linked devices) when you connect.
- Angle: "Should an Indian small business move from the app to the API? A checklist", with coexistence as the third option.
- Winnable soon: **Long-tail only** (global brands). "Switch from WhatsApp Business app to API without losing chats" is open.
- URLs: https://help.zoho.com/portal/en/kb/desk/support-channels/instant-messaging/whatsapp/articles/whatsapp-business-app-vs-whatsapp-business-api, https://www.twilio.com/en-us/blog/whatsapp-business-platform-vs-whatsapp-business-app, https://www.infobip.com/blog/whatsapp-business-app-vs-whatsapp-business-platform, https://sleekflow.io/en-sg/blog/whatsapp-business-app-vs-api, https://bird.com/explained/whatsapp/whatsapp-business-app-vs-api-which-do-i-need

### 4. how to get whatsapp business api (India)
- Top: hyperleap.ai "WhatsApp Business API Setup Guide for Indian Businesses"; aisensy.com "How to apply for WhatsApp Business API"; interakt.shop "Get WhatsApp Business API"; respond.io "Get WhatsApp API account"; mtalkz.com "Get WhatsApp Business API access India".
- Intent: buy.
- All cover: pick a BSP, Business Manager, verify, number, templates.
- Miss: Embedded Signup (connect in minutes from the provider's page), what "phone number already on WhatsApp" really means and the coexistence path, common failures (Business Manager admin rights, number still with another provider).
- Angle: "Connect your number in 10 minutes: what each Facebook screen asks", with the failure cases we have seen (not admin on the portfolio, number held by another provider).
- Winnable soon: **Yes** for India-specific how-to.
- URLs: https://hyperleap.ai/blog/whatsapp-business-api-setup-guide-india, https://aisensy.com/tutorials/how-to-apply-for-whatsapp-business-api, https://www.interakt.shop/blog/get-whatsapp-business-api/, https://respond.io/get-whatsapp-api-account, https://www.mtalkz.com/blog/get-whatsapp-business-api-access-india

### 5. whatsapp template message examples
- Top: learn.microsoft.com (Azure) "Send WhatsApp template messages"; sinch.com "WhatsApp templates business guide"; landbot.io "Examples of WhatsApp Message Templates across Industries"; brevo.com "WhatsApp business message templates"; customer.io "How to write WhatsApp message templates that get approved".
- Intent: learn (copy-paste).
- All cover: generic welcome / order / reminder examples.
- Miss: Indian industries (fee reminders, OPD reminders, site-visit confirmation, COD confirmation); which category each example will land in; Tamil/Hindi versions; examples that were really approved.
- Angle: industry-specific example packs with category and the variables named, e.g. "25 WhatsApp templates for coaching institutes (with the category Meta gives each)".
- Winnable soon: **Long-tail only.** Industry + "template" pairs are open.
- URLs: https://learn.microsoft.com/en-us/azure/communication-services/concepts/advanced-messaging/whatsapp/template-messages, https://sinch.com/blog/whatsapp-templates-business-guide/, https://landbot.io/blog/whatsapp-message-template-examples, https://www.brevo.com/blog/whatsapp-business-message-templates, https://customer.io/learn/message-composing/whatsapp-templates-guide

### 6. whatsapp template rejected
- Top: support.wati.io "Troubleshooting template message rejections"; docs.aws.amazon.com "Reasons why a template is rejected in WhatsApp"; developers.facebook.com "Template review"; aisensy.com "WhatsApp Template Approval Process: 10 Common Rejection Reasons & Fixes"; 360dialog.com "Why your WhatsApp templates keep getting rejected".
- Intent: fix.
- All cover: variable formatting, policy, duplicates, emoji count.
- Miss: the actual rejection codes (`INCORRECT_CATEGORY`, `INVALID_FORMAT`) and what each means; the words-to-variables ratio; variable at start/end; OTP sent as Utility (a real case we saw); appeal vs resubmit decision.
- Angle: one page per rejection reason, each with the before/after text. Our live check while typing gives real examples.
- Winnable soon: **Yes.** Per-reason pages ("INCORRECT_CATEGORY whatsapp template") are very open.
- URLs: https://support.wati.io/en/articles/11463460-troubleshooting-template-message-rejections, https://docs.aws.amazon.com/social-messaging/latest/userguide/managing-templates_rejection.html, https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review/, https://m.aisensy.com/blog/whatsapp-template-approval-process/, https://360dialog.com/blog/?p=764

### 7. whatsapp marketing template vs utility template
- Top: developers.facebook.com "Template categorization"; developer.exotel.com "WhatsApp Template Categories"; aisensy.com "WhatsApp utility vs marketing template messages"; support.wati.io "Best practices to reduce utility-to-marketing reclassification"; infobip support "What template category to use".
- Intent: learn / fix (after a template got moved to Marketing).
- All cover: definitions, mixed content counts as marketing, reclassification.
- Miss: side-by-side wording that stays Utility vs wording that gets moved; the money impact in rupees per 1,000; how to spot "changed by Meta" on your account.
- Angle: "10 Utility templates Meta moved to Marketing, and the rewrite that kept them Utility" plus the cost difference.
- Winnable soon: **Yes** for the reclassification angle.
- URLs: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization, https://developer.exotel.com/docs/whatsapp-support/template-categories, https://aisensy.com/whatsapp-utility-vs-marketing-template-messages, https://support.wati.io/en/articles/15932488-best-practices-to-reduce-whatsapp-utility-to-marketing-template-reclassification, https://support.infobip.com/?p=664

### 8. whatsapp broadcast without being blocked
- Top: wati.io "WhatsApp bulk messages"; callbell.eu "How to send WhatsApp broadcast messages without being blocked"; pabbly.com "Send bulk WhatsApp messages without getting blocked"; ycloud.com "How to send broadcast message on WhatsApp without getting blocked"; interakt.shop "How to send WhatsApp broadcast bulk messages".
- Intent: learn / fix.
- All cover: use the API, get opt-in, avoid identical rapid messages.
- Miss: what "blocked" really is on the API (quality rating, tier, 131049), not a ban; sending to people who replied recently; pacing; pruning contacts that never read.
- Angle: "Why your broadcast reached 60% of the list: blocks, 131049 and quality rating, explained with a real campaign report".
- Winnable soon: **Yes.**
- URLs: https://www.wati.io/en/blog/whatsapp-bulk-messages/, https://www.callbell.eu/en/how-to-send-whatsapp-broadcast-messages-without-being-blocked/, https://www.pabbly.com/send-bulk-whatsapp-messages-without-getting-blocked/, https://www.ycloud.com/blog/how-to-send-broadcast-message-on-whatsapp, https://www.interakt.shop/blog/how-to-send-whatsapp-broadcast-bulk-messages/

### 9. whatsapp bulk message (India)
- Top: sleekflow.io "WhatsApp bulk message sender India"; fast2sms.com "How to Send Bulk WhatsApp Messages in India (Official API, No Ban Risk)"; wati.io "WhatsApp bulk message sender software"; bhashsms.com "25 Best Bulk WhatsApp Sender Tools in 2026"; telecrm.in "How to send bulk messages on WhatsApp without your number banned".
- Intent: buy.
- All cover: official vs unofficial senders, opt-in.
- Miss: plain warning about Chrome-extension and desktop "bulk senders" (number bans), cost of a 5,000-contact send, the 250/day starting limit and how long to reach 10,000.
- Angle: "Bulk WhatsApp in India: what a 5,000-contact send costs and how long until you can send it".
- Winnable soon: **Long-tail only** (crowded with SMS vendors).
- URLs: https://sleekflow.io/blog/whatsapp-bulk-message-sender-india, https://www.fast2sms.com/help/?p=17043, https://www.wati.io/en/blog/whatsapp-bulk-message-sender-software/, https://bhashsms.com/explore-cx/best-bulk-whatsapp-sender, https://telecrm.in/blog/how-to-send-bulk-messages-on-whatsapp/

### 10. whatsapp chatbot for business (India)
- Top: about.fb.com "Introducing Business AI on WhatsApp for Small Businesses in India"; haptik.ai "10 Best WhatsApp Chatbots in India"; ozonetel.com "WhatsApp chatbot for India businesses"; telecrm.in "WhatsApp Chatbot Guide for Indian Businesses in 2026"; airtel.in "WhatsApp chatbot for business: use cases".
- Intent: learn / buy.
- All cover: use cases, BSP route, DPDP mention.
- Miss: rule-based flow vs AI assistant and when each is right; Meta's own Business AI (free in the app) vs an API bot; what a bot must never promise (prices, bookings).
- Angle: "Button flow, AI assistant, or Meta's free Business AI: which one an Indian SMB should use".
- Winnable soon: **No** for the head term (Meta, Airtel, Haptik). Specific comparisons are open.
- URLs: https://about.fb.com/news/2026/05/introducing-business-ai-on-whatsapp-for-small-businesses-in-india/, https://www.haptik.ai/blog/best-whatsapp-bot-india, https://ozonetel.com/whatsapp-chatbot-for-india-businesses/, https://telecrm.in/blog/whatsapp-chatbot/, https://www.airtel.in/b2b/insights/blogs/whatsapp-chatbot-for-business-understanding-different-use-cases

### 11. whatsapp automation (small business India)
- Top: about.fb.com (Business AI launch); startuptalky.com "How to automate customer engagement for small businesses using WhatsApp and AI"; telecrm.in "WhatsApp Automation: A Complete Guide for Indian Sales Teams"; bosswallah.com "WhatsApp automation to turn enquiries into sales"; gallabox.com "Benefits of WhatsApp for small businesses".
- Intent: learn.
- All cover: app's free auto-replies, API for more, cost range.
- Miss: concrete recipes (keyword rule, welcome on first message, QR-code start, ad-click start, drip sequence) and when each fires.
- Angle: "12 WhatsApp automations an Indian small business can switch on this week", one recipe each, built in our flow builder.
- Winnable soon: **Long-tail only.**
- URLs: https://about.fb.com/news/2026/05/introducing-business-ai-on-whatsapp-for-small-businesses/, https://startuptalky.com/automate-customer-engagement-small-business-whatsapp-ai/, https://telecrm.in/blog/whatsapp-automation/, https://bosswallah.com/blog/growth-tools/whatsapp-automation-to-turn-customer-enquiries-into-sales-without-manual-replies/, https://gallabox.com/blog/whatsapp-business-for-smbs

### 12. whatsapp crm (India)
- Top: respond.io "Best WhatsApp CRM"; capterra.in "WhatsApp CRM"; chatdaddy.tech "WhatsApp CRM India: Complete Guide"; analyticsinsight.net "Best WhatsApp CRM providers in India"; pickyassist.com "Best WhatsApp CRM software in India".
- Intent: compare / buy.
- All cover: vendor lists with prices.
- Miss: a buyer's checklist (official API? shared inbox with assignment? per-message markup? consent records? data export?) independent of who wrote it.
- Angle: "WhatsApp CRM buyer's checklist for Indian SMBs: 15 questions to ask any vendor (including us)".
- Winnable soon: **No** for head term (review sites). Checklist long-tail is open.
- URLs: https://respond.io/blog/best-whatsapp-crm, https://www.capterra.in/software/1051901/whatsapp-crm, https://www.chatdaddy.tech/blog/whatsapp-crm-india, https://www.analyticsinsight.net/ampstories/tech-news/best-whatsapp-crm-providers-in-india, https://pickyassist.com/blog/best-whatsapp-crm-software-in-india/

### 13. whatsapp shared inbox / multiple agents one number
- Top: wati.io "WhatsApp Business API shared inbox multiple agents"; sleekflow.io "WhatsApp team inbox"; activecampaign.com "WhatsApp multi agent inbox"; missiveapp.com "WhatsApp shared inbox"; justcall.io "WhatsApp Business for teams".
- Intent: buy.
- All cover: app's device limit, API + shared inbox, assignment.
- Miss: how staff who still reply from the phone fit in (coexistence); notes and @mentions; "needs a person" queue after a bot hands over; agent roles.
- Angle: "Run one WhatsApp number with 5 staff: assignment, notes, and what happens when someone replies from the phone".
- Winnable soon: **Yes** for India + team-size long-tail.
- URLs: https://www.wati.io/en/blog/whatsapp-business-api-shared-inbox-multiple-agents/, https://sleekflow.io/blog/whatsapp-team-inbox, https://www.activecampaign.com/blog/whatsapp-multi-agent-inbox.md, https://missiveapp.com/blog/whatsapp-shared-inbox, https://justcall.io/blog/whatsapp-business-for-teams.html

### 14. whatsapp green tick verification
- Top: help.zoho.com "How to get WhatsApp green tick verification"; respond.io "WhatsApp green tick"; aisensy.com "How to get free WhatsApp green tick in 4 easy steps"; myoperator.com "How to apply for WhatsApp green tick verification"; brevo.com "WhatsApp green tick".
- Intent: learn / buy.
- All cover: API only, notability, steps.
- Miss: green tick (Official Business Account) vs Meta Verified (paid blue badge) clarity; why most SMBs are refused and what press links help; that WhatsApp Business app numbers (coexistence) follow a different route; what to do when Meta returns an "unknown error" on submit.
- Angle: "Green tick vs Meta Verified in 2026: which one an Indian SMB can actually get".
- Winnable soon: **Long-tail only** (very crowded). Refusal/fix long-tail open.
- URLs: https://help.zoho.com/portal/en/kb/campaigns-3-0/user-guide/whatsapp-campaigns/articles/v3-how-to-get-whatsapp-green-tick-verification, https://respond.io/blog/whatsapp-green-tick, https://m.aisensy.com/blog/apply-for-free-whatsapp-green-tick-verification/, https://myoperator.com/blog/how-to-get-a-whatsapp-green-tick, https://www.brevo.com/blog/whatsapp-green-tick/

### 15. whatsapp messaging limit
- Top: developers.facebook.com "Messaging Limits"; developers.facebook.com "Upcoming changes to messaging limits"; docs.360dialog.com "Messaging limits"; support.qiscus.com "Why is my tier still 250/24h even though verified?"; respond.io help "WhatsApp messaging limits".
- Intent: learn / fix.
- All cover: 250 → 2,000 → 10,000 → 100,000, automatic scaling.
- Miss: limit is per business portfolio, shared by numbers (2026 change); the deprecated `messaging_limit_tier` field; how to see "how many I have left today"; what counts (replies inside the window don't).
- Angle: "Stuck at 250 a day? How the WhatsApp limit really works in 2026, and how to plan a 3,000-contact campaign around it".
- Winnable soon: **Yes** (help pages only).
- URLs: https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits, https://developers.facebook.com/documentation/business-messaging/whatsapp/upcoming-messaging-limits-changes/, https://docs.360dialog.com/docs/resources/wabas/messaging-limits, https://support.qiscus.com/hc/en-us/articles/1757351834925-Why-Is-My-WhatsApp-Business-Tier-Still-250-24h-Even-Though-the-Account-Is-Verified, https://respond.io/help/whatsapp/whatsapp-messaging-limits

### 16. whatsapp quality rating
- Top: developer.exotel.com "WhatsApp Quality Rating"; docs.aws.amazon.com "Understanding phone number quality rating"; gallabox.com "WhatsApp quality ratings"; zoko.io "WhatsApp API flagged status and how to get back"; aisensy.com "WhatsApp quality rating".
- Intent: fix.
- All cover: green/yellow/red, blocks and reports, opt-in, pause.
- Miss: a recovery timeline (day 1, day 7), which campaigns caused the drop, template-level quality vs number-level.
- Angle: "Quality rating dropped to red: a 7-day recovery plan".
- Winnable soon: **Yes.**
- URLs: https://developer.exotel.com/docs/whatsapp-support/quality-rating, https://docs.aws.amazon.com/social-messaging/latest/userguide/understanding-phone-number-quality-rating.html, https://gallabox.com/blog/whatsapp-quality-ratings, https://www.zoko.io/learning-article/whatsapp-api-flagged-status-and-how-to-get-back-to-good-account-health, https://aisensy.com/tutorials/whatsapp-quality-rating

### 17. whatsapp error 131049
- Top: wati.io "WhatsApp error 131049"; help.klaviyo.com (131049 article); dev.to (duochat) "WhatsApp error 131049 explained"; msg91.com "This message was not delivered to maintain healthy ecosystem engagement"; engagelab.com "Error codes".
- Intent: fix.
- All cover: per-user marketing limit, marketing only, wait 24h.
- Miss: share of a real campaign that typically hits it; that you are not charged; how to build an audience that avoids it (replied in last 30 days); why retrying makes it worse.
- Angle: "Error 131049: why Meta held back part of your campaign, and the 'recently replied' audience that fixes it".
- Winnable soon: **Yes**, high fix intent, product shows it directly.
- URLs: https://www.wati.io/en/blog/whatsapp-error-131049/, https://help.klaviyo.com/hc/en-us/articles/46890922548507, https://dev.to/duochatio/whatsapp-error-131049-explained-1n6e, https://msg91.com/help/whatsapp/whatsapp-error---this-message-was-not-delivered-to-maintain-healthy-ecosystem-engagement, https://www.engagelab.com/docs/whatsapp/rest-api/error-code

### 18. whatsapp opt in
- Top: developers.facebook.com "Get opt-in for WhatsApp"; infobip.com "WhatsApp opt-in: policy requirements & collection strategies"; cm.com "How to opt-in for WhatsApp Business"; docs.360dialog.com "Opt-in"; knowledge.hubspot.com "Collect consent for WhatsApp conversations".
- Intent: learn / compliance.
- All cover: Meta's rules, collection methods.
- Miss: India's DPDP Act angle; STOP/START handling; importing an old contact list legally; what to keep as proof.
- Angle: "WhatsApp opt-in in India: DPDP, Meta's rule and what proof to keep (with a CSV import example)".
- Winnable soon: **Long-tail only** (Meta + big vendors). India/DPDP version open.
- URLs: https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in, https://www.infobip.com/en/blog/how-to-collect-whatsapp-business-opt-ins, https://www.cm.com/en-in/blog/how-to-opt-in-for-whatsapp-business/, https://docs.360dialog.com/docs/messaging/overview/opt-in, https://knowledge.hubspot.com/inbox/collect-consent-for-whatsapp-conversations

### 19. whatsapp coexistence
- Top: wati.io "Run the WhatsApp Business app and API on one number"; infobip.com docs "Coexistence"; respond.io "How to use WhatsApp Business app and API at the same time"; docs.360dialog.com "WhatsApp coexistence"; zoho help "WhatsApp co-existence".
- Intent: learn / buy.
- All cover: eligibility, what is restricted, BSP setup.
- Miss: what happens to old chat history; that replies from the phone may not show in the CRM unless echoes are switched on; mistakes during the QR step; whether calling works on coexistence numbers.
- Angle: "WhatsApp coexistence for Indian SMBs: keep your phone, add a team inbox, and the 5 things nobody tells you".
- Winnable soon: **Yes** (new topic, docs-heavy results).
- URLs: https://www.wati.io/geo/run-the-whatsapp-business-app-and-api-on-one-number, https://www.infobip.com/docs/whatsapp/manage-integration/coexistence, https://respond.io/blog/how-to-use-whatsapp-business-app-and-api-at-the-same-time.md, https://docs.360dialog.com/docs/hub/embedded-signup/whatsapp-coexistence, https://help.zoho.com/portal/en/kb/desk/support-channels/instant-messaging/whatsapp/articles/whatsapp-co-existence-use-whatsapp-business-app-with-instant-messaging

### 20. click to whatsapp ads
- Top: developers.facebook.com "Ads that Click to WhatsApp"; whatsappbusiness.com "Click to WhatsApp ad guide"; infobip.com "Master click to WhatsApp ads"; wati.io "What are Click-to-WhatsApp ads? Setup, costs and free window"; telecrm.in "WhatsApp Ads: complete guide".
- Intent: learn / buy.
- All cover: what they are, setup in Ads Manager, objective.
- Miss: tracking which ad brought which lead in the inbox; the 72-hour free window; sending conversions back to Meta; India cost-per-lead from real numbers.
- Angle: "Click-to-WhatsApp ads: see which ad brought each lead, and send the sale back to Meta".
- Winnable soon: **Long-tail only** (Meta owns head). Tracking/attribution long-tail is open.
- URLs: https://developers.facebook.com/docs/marketing-api/ad-creative/messaging-ads/click-to-whatsapp, https://whatsappbusiness.com/blog/click-to-whatsapp-ad-guide/, https://www.infobip.com/blog/click-to-whatsapp-ads, https://wati.io/blog/click-to-whatsapp-ads, https://telecrm.in/blog/whatsapp-ads/

### 21. whatsapp for coaching institutes
- Top: aisensy.com "WhatsApp for Coaching Institutes & Tuitions"; telecrm.in "WhatsApp automation for admissions"; quickreply.ai "WhatsApp for coaching"; pabbly.com "I built a WhatsApp bot for my coaching institute"; wuseller.com "WhatsApp for coaching institutes".
- Intent: learn / buy.
- All cover: enquiries, batch timings, fee reminders, parent updates.
- Miss: a complete admissions flow diagram, fee-reminder ladder with template text, demo-class booking via WhatsApp Flows, cost per month for 500 students.
- Angle: "WhatsApp for coaching institutes: the full admissions-to-fee-reminder setup (with templates and monthly cost)".
- Winnable soon: **Yes** (vendor blogs only).
- URLs: https://m.aisensy.com/blog/whatsapp-for-coaching-institute-or-tuition-center/, https://telecrm.in/blog/whatsapp-automation-for-admissions/, https://quickreply.ai/whatsapp-for-coaching, https://www.pabbly.com/i-built-a-whatsapp-bot-for-my-coaching-institute-free-setup/, https://www.wuseller.com/whatsapp-business-knowledge-hub/whatsapp-for-coaching-institutes-automate-admissions-student-support/

### 22. whatsapp for clinics
- Top: hyperleap.ai "WhatsApp for clinics and hospitals in India"; aisensy.com "WhatsApp for clinics and medical centers"; callmissed.com "WhatsApp appointment reminders clinics India guide"; ominiflow.com "Patient appointment reminders WhatsApp"; whautomate.com "WhatsApp marketing for clinics: what to send, what not to".
- Intent: learn / buy.
- All cover: reminders, confirm/reschedule buttons, consent.
- Miss: what not to send (reports, diagnosis) and why; Utility vs Marketing for health camps; live slot booking; a reminder schedule with template wording.
- Angle: "WhatsApp appointment reminders for Indian clinics: templates, timing, and what must never go on WhatsApp".
- Winnable soon: **Yes.**
- URLs: https://hyperleap.ai/blog/whatsapp-clinics-hospitals-india-patient-communication, https://m.aisensy.com/blog/whatsapp-for-clinics-and-medical-centers/, https://www.callmissed.com/blog/whatsapp-appointment-reminders-clinics-india-guide, https://ominiflow.com/blog/patient-appointment-reminders-whatsapp, https://whautomate.com/whatsapp-marketing-for-clinics/

### 23. whatsapp for real estate
- Top: sell.do "WhatsApp-first real estate 2026 playbook"; wati.io "Real estate WhatsApp API"; ominiflow.com "WhatsApp API for real estate India"; chakrahq.com "WhatsApp for real estate brokers"; sleekflow.io "WhatsApp for real estate".
- Intent: learn / buy.
- All cover: portal lead speed, qualification bot, site visits, RERA mention.
- Miss: wiring 99acres/MagicBricks/Housing leads into WhatsApp via webhook or n8n; site-visit reminder templates; broker assignment.
- Angle: "Answer 99acres and MagicBricks leads on WhatsApp in under a minute (n8n recipe + templates)".
- Winnable soon: **Yes.**
- URLs: https://www.sell.do/blog/whatsapp-first-real-estate-2026-playbook, https://www.wati.io/blog/real-estate-whatsapp-api, https://ominiflow.com/blog/whatsapp-api-for-real-estate-india, https://chakrahq.com/article/whatsapp-for-real-estate-brokers, https://sleekflow.io/blog/whatsapp-real-estate

### 24. whatsapp for ecommerce (India)
- Top: shiprocket.in "Top 10 WhatsApp ecommerce strategies"; zoko.io "WhatsApp abandoned cart Shopify"; aisensy.com "How to convert COD orders to prepaid on WhatsApp"; go4whatsup.com "WhatsApp for ecommerce guide"; shipmozo.com "COD verification via WhatsApp".
- Intent: learn / buy.
- All cover: cart recovery, COD confirmation, order updates.
- Miss: WooCommerce (most pages are Shopify); catalog product messages; which order events should be Utility.
- Angle: "WooCommerce + WhatsApp: order confirmation, COD check and shipping updates without a plugin subscription".
- Winnable soon: **Long-tail only** (Shiprocket). WooCommerce-specific open.
- URLs: https://www.shiprocket.in/blog/top-10-whatsapp-ecommerce-strategies/, https://www.zoko.io/post/whatsapp-abandoned-cart-shopify, https://m.aisensy.com/blog/convert-cod-orders-to-prepaid-on-whatsapp/, https://www.go4whatsup.com/guides/whatsapp-for-ecommerce/index.html, https://www.shipmozo.com/blog/cod-verification-whatsapp-reduce-cod-fraud

### 25. woocommerce whatsapp notifications
- Top: woocommerce.com "Order Notifications on WhatsApp for WooCommerce"; wordpress.org "Notiqoo (WC Messaging)"; wordpress.org "WANotifier for WooCommerce"; wordpress.org "CodeAtoZ Cloud Messaging for WooCommerce"; wordpress.org "CodZap".
- Intent: buy.
- All cover: plugin listings.
- Miss: any how-to article explaining template-per-status setup, consent at checkout, and what it costs per order. Results are plugin pages, not guides.
- Angle: "How to send WooCommerce order updates on WhatsApp (official API): step by step, with templates for each order status".
- Winnable soon: **Yes**, few editorial pages.
- URLs: https://woocommerce.com/document/order-notifications-on-whatsapp, https://wordpress.org/plugins/wc-messaging/, https://en-nz.wordpress.org/plugins/order-notifications-for-woocommerce/, https://wordpress.org/plugins/codeatoz-cloud-messaging-for-woocommerce/, https://wordpress.org/plugins/codzap/

### 26. whatsapp flows
- Top: developers.facebook.com "WhatsApp Flows"; developers.facebook.com "WhatsApp Flows 101"; aisensy.com "WhatsApp Flows examples: 15 use cases"; sinch.com "WhatsApp Flows"; docs.360dialog.com "Flows".
- Intent: learn.
- All cover: what Flows are, lead form vs live booking.
- Miss: no-code form building for SMBs; where answers go (contact fields); sending a form outside 24h; booking slots without code.
- Angle: "WhatsApp Flows for small businesses: build a lead form in 10 minutes without code".
- Winnable soon: **Long-tail only** (Meta docs). "whatsapp form" / "whatsapp booking form" open.
- URLs: https://developers.facebook.com/docs/whatsapp/flows, https://developers.facebook.com/blog/post/2023/10/27/whatsapp-flows-101-an-introduction/, https://m.aisensy.com/blog/whatsapp-flows-examples/, https://sinch.com/blog/whatsapp-flows/, https://docs.360dialog.com/docs/messaging/flows

### 27. whatsapp api n8n
- Top: docs.n8n.io "WhatsApp Business Cloud node"; n8n.io "WhatsApp Business Cloud integrations"; dev.to (whapicloud) "Building WhatsApp automation with n8n"; community.n8n.io "WhatsApp flow succeeds but no message is received"; hostinger.com (n8n tutorial).
- Intent: learn / fix (developers).
- All cover: node operations, raw HTTP option.
- Miss: why "success" but no message (24h window, template needed); receiving replies via webhook; template variables; using a provider node instead of Meta tokens.
- Angle: "n8n + WhatsApp: send templates, receive replies, and why your node says success but nothing arrives".
- Winnable soon: **Yes**, developer long-tail; we have a published n8n node.
- URLs: https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.whatsapp, https://n8n.io/integrations/whatsapp-business-cloud, https://dev.to/whapicloud/building-whatsapp-automation-with-n8n-cloud-complete-integration-guide-52fb, https://community.n8n.io/t/whatsapp-flow-succeds-but-no-message-is-received/212031, https://www.hostinger.com/tutorials/wp-json/wp/v2/posts/132750

### 28. aisensy alternative
- Top: g2.com "Top 10 AiSensy alternatives"; capterra.com "Best AiSensy alternatives 2026"; wati.io "AiSensy alternatives"; alternativeto.net "AiSensy alternatives"; gallabox.com "AiSensy alternative".
- Intent: compare / buy.
- All cover: vendor lists, each ranking itself first.
- Miss: a fair side-by-side on per-message markup, template edit, consent records, API access; switching steps (moving the number).
- Angle: "Switching from AiSensy: how to move your number, templates and contacts (and what to compare first)". Honest, no attacks.
- Winnable soon: **Long-tail only** (G2, Capterra). "move number from aisensy" type pages are open.
- URLs: https://g2.com/products/aisensy/competitors/alternatives, https://www.capterra.com/p/240134/AiSensy/alternatives/, https://www.wati.io/blog/aisensy-alternatives, https://alternativeto.net/software/aisensy/, https://gallabox.com/alternatives/aisensy

### 29. wati alternative
- Top: aisensy.com "13 Best Wati Alternatives in 2026"; chatdaddy.tech "7 Best WATI Alternatives"; hyperleap.ai "Best WATI alternatives 2026"; doubletick.io "Top WATI alternatives"; chakrahq.com "10 best WATI alternatives".
- Intent: compare / buy.
- All cover: price comparisons, feature lists.
- Miss: same as AiSensy; plus Wati's AI routed to a separate product, which matters to some buyers.
- Angle: "Wati vs Wasi for Indian SMBs: an honest feature and cost table", and a switching guide.
- Winnable soon: **Long-tail only.**
- URLs: https://m.aisensy.com/blog/best-wati-alternatives/, https://chatdaddy.tech/blog/wati-alternatives, https://hyperleap.ai/comparison/best-wati-alternatives-2026, https://doubletick.io/blog/top-wati-alternatives-and-competitors, https://chakrahq.com/article/10-best-wati-alternatives-in-2026/

### 30. interakt alternative
- Top: g2.com "Interakt alternatives"; capterra.com "Best Interakt alternatives 2026"; alternativeto.net "Interakt alternatives"; zixflow.com "Interakt alternative"; cbinsights.com "Interakt competitors".
- Intent: compare.
- All cover: lists, many not even WhatsApp tools (Mailchimp, HubSpot).
- Miss: a WhatsApp-focused comparison for non-Shopify businesses (clinics, institutes).
- Angle: "Interakt alternative for non-Shopify businesses".
- Winnable soon: **Yes**, editorial results are weak.
- URLs: https://g2.com/products/interakt/competitors/alternatives, https://www.capterra.com/p/241014/Interakt/alternatives/, https://alternativeto.net/software/interakt/, https://zixflow.com/blog/interakt-alternative/, https://www.cbinsights.com/company/interakt/alternatives-competitors

### Discovered phrases (related searches)

#### 31. instagram comment auto reply dm (India)
- Top: yourstory.com (ReplyKaro); topmate.io "Instagram DM automation tools in India: prices compared"; superprofile.bio "Instagram auto reply: comments and DMs"; replyrush.com "Best Instagram DM automation tools India 2026"; wati.io "Instagram automation".
- Intent: buy.
- Miss: Meta's limits (one private reply per comment within 7 days, 24h window) explained plainly; joining Instagram leads with the same WhatsApp inbox.
- Angle: "Instagram comment-to-DM in India, and how to move the lead to WhatsApp".
- Winnable soon: **Yes.**
- URLs: https://yourstory.com/companies/replykaro, https://topmate.io/blog/instagram-dm-automation-tools-in-india-prices-compared, https://superprofile.bio/guides/instagram-auto-reply, https://www.replyrush.com/post/best-instagram-dm-automation-tools-india-2026, https://www.wati.io/en/instagram-automation/

#### 32. whatsapp 24 hour window
- Top: support.zendesk.com "Working with WhatsApp template messages"; help.zoho.com community thread; respond.io help "Getting ready for inbound conversations".
- Intent: learn / fix ("why can't I reply?").
- Miss: a plain explainer with the 72-hour ad window, what reopens the window (inbound call too), what it costs.
- Winnable soon: **Yes** (help desks only).
- URLs: https://support.zendesk.com/hc/en-us/articles/5869718332954-Working-with-WhatsApp-template-messages, https://help.zoho.com/portal/en/community/topic/add-a-way-to-send-whatsapp-template-messages-outside-of-the-24-hours-window-to-salesiq, https://respond.io/help/whatsapp/getting-ready-for-inbound-conversations

#### 33. whatsapp display name rejected
- Top: developers.facebook.com "Display names"; help.gohighlevel.com "Why WhatsApp display name is declined"; bird.com "How do I change my WhatsApp display name"; support.wati.io "Guidelines for choosing your display name"; docs.360dialog.com "Display name guidelines".
- Intent: fix.
- Miss: India examples of names that pass vs fail; the 14-day re-register step after approval.
- Winnable soon: **Yes.**
- URLs: https://developers.facebook.com/documentation/business-messaging/whatsapp/display-names, https://help.gohighlevel.com/support/solutions/articles/155000005911-why-whatsapp-display-name-is-declined, https://bird.com/explained/whatsapp/how-do-i-change-my-whatsapp-display-name, https://support.wati.io/en/articles/11462959-guidelines-for-choosing-your-display-name, https://docs.360dialog.com/docs/waba-management/display-name-guidelines

#### 34. whatsapp business calling api
- Top: developers.facebook.com "Cloud API Calling"; developers.facebook.com "Calling API pricing"; developer.vonage.com "WhatsApp Business Calling [Beta]"; docs.360dialog.com "How to handle inbound calls"; respond.io "WhatsApp Business Calling API".
- Intent: learn (early adopters).
- Miss: a non-developer explainer: customers can call your WhatsApp number and staff answer in the browser; inbound calls are free; coexistence numbers may not be eligible.
- Winnable soon: **Yes** (developer docs dominate).
- URLs: https://developers.facebook.com/documentation/business-messaging/whatsapp/calling, https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/pricing/, https://developer.vonage.com/voice/voice-api/concepts/whatsapp-business-calling, https://docs.360dialog.com/docs/messaging/calling/inbound-calls/how-to-handle-inbound-calls, https://respond.io/integrations/whatsapp-business-calling-api.md

#### 35. whatsapp fee / payment reminder template
- Top: richautomate.in "Fee payment reminder message WhatsApp templates India 2026"; aisensy.com "Payment reminder template"; ominiflow.com "Invoice payment reminder WhatsApp"; getswipe.in "Collect payments faster"; chatmaxima.com "Payment reminder template".
- Intent: learn (copy-paste) / buy.
- Miss: the reminder ladder tied to Utility rules (no discount lines), Tamil/Hindi versions.
- Winnable soon: **Yes.**
- URLs: https://richautomate.in/blog/fee-payment-reminder-message-whatsapp-templates-india-2026, https://aisensy.com/whatsapp-marketing-template-payment-reminder-message, https://ominiflow.com/blog/invoice-payment-reminder-whatsapp, https://getswipe.in/blog/collections/collect-payments-faster-automated-reminders, https://chatmaxima.com/whatsapp-template-library/finance/payment-due-reminder/

#### 36. whatsapp for travel agency
- Top: wati.io "WhatsApp for travel"; aisensy.com "WhatsApp for travel businesses"; msg91.com "Travel business communication automation guide India"; respond.io "WhatsApp API for travel businesses"; campaignhq.co "WhatsApp for tour operators".
- Intent: learn / buy.
- Miss: itinerary/document collection flows, visa checklist via Flows, pre-trip reminder schedule.
- Winnable soon: **Yes.**
- URLs: https://www.wati.io/blog/whatsapp-for-travel, https://m.aisensy.com/blog/whatsapp-for-travel-businesses/, https://msg91.com/guide/travel-business-communication-automation-guide-india, https://respond.io/blog/whatsapp-api-for-travel-businesses, https://blog.campaignhq.co/whatsapp-for-tour-operators/

## Summary: where to compete first

| Group | Examples | Verdict |
| --- | --- | --- |
| Head terms held by big brands | whatsapp business api, whatsapp crm, whatsapp chatbot, whatsapp automation, click to whatsapp ads | Do not lead with these. Link to them from long-tail pages; revisit in 6-12 months |
| Fix intent, thin results | 131049, template rejected per reason, quality rating, limit stuck at 250, display name declined, n8n "success but no message", 24-hour window | **Write first.** High intent, weak competition, Wasi shows the fix on screen |
| Buyer intent, India-specific | pricing worked bills, coaching/clinic/real estate/travel guides, WooCommerce how-to, shared inbox for 5 staff, coexistence | **Write first / second.** Vendor-blog competition only |
| Comparisons | aisensy / wati / interakt alternative | Review sites hold the head. Write honest switching guides and "X vs Wasi" pages; expect slow ranking |

## Rules for writing that follow from this

- Every price carries "checked on <date>" and a link to Meta's rate card. Every Meta rule links to Meta's doc.
- No unsourced percentages. Where we give a number, show the arithmetic.
- Each post shows at least one real Wasi screen (with demo data only, never a client's).
- One primary keyword per post; link to the cluster's main page.
- Re-check the live Google India results for a post's keyword the day it is written.
