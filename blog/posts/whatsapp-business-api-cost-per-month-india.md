---
{
  "title": "WhatsApp Business API cost per month in India: three worked bills",
  "description": "WhatsApp Business API cost per month in India, worked out for a clinic, a coaching institute and a D2C brand from Meta's own per-message rates.",
  "slug": "whatsapp-business-api-cost-per-month-india",
  "cluster": "pricing",
  "primary_keyword": "whatsapp business api cost per month india",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    { "title": "Meta for Developers: Pricing on the WhatsApp Business Platform", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing" },
    { "title": "WhatsApp Business Platform pricing: rate calculator (India, INR)", "url": "https://whatsappbusiness.com/products/platform-pricing/#rates" },
    { "title": "Meta for Developers: Template categorization guidelines", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization" },
    { "title": "Meta for Developers: Send messages (customer service windows)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages" },
    { "title": "Meta for Developers: Messaging limits", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits" }
  ],
  "claims_to_check": [],
  "faq": [
    { "q": "How much does the WhatsApp Business API cost per month in India?", "a": "There is no fixed monthly fee from Meta. You pay per delivered message by category (at the time of writing, ₹0.8631 for marketing and ₹0.115 for utility, authentication and service after 1,000 free service messages a month), plus your provider's subscription and applicable taxes." },
    { "q": "Are WhatsApp service messages free in India?", "a": "Not entirely. Since 1 October 2026 each business phone number gets 1,000 free delivered service messages a month, and every service message after that is charged at Meta's service rate." },
    { "q": "Do I pay for messages customers send me?", "a": "No. Meta charges only for messages a business delivers to users. Messages users send to a business are never charged." },
    { "q": "Is a utility message free if the customer has just messaged me?", "a": "No longer. Since 1 October 2026 utility messages sent inside an open 24-hour customer service window are charged at the utility rate." },
    { "q": "Do I have to pay Meta in rupees?", "a": "Meta requires Solution Providers and directly integrated businesses whose Sold-To country in Billing Hub is India to move every Messaging account to INR by 31 December 2026. From 1 January 2027 Meta stops delivering messages from their non-INR Messaging accounts." }
  ]
}
---
A WhatsApp Business API account in India has no fixed monthly fee from Meta: you pay per delivered message, so your bill is your message counts multiplied by Meta's rate for each category, plus your provider's subscription. At the time of writing (December 2026), a small clinic might pay Meta around ₹520 a month, a coaching institute around ₹1,700 and a busy D2C brand around ₹10,000, before taxes. The three worked bills below show exactly how those numbers come together, so you can redo the sum with your own volumes.

> **Key takeaways**
> - Meta bills per delivered message, by category: marketing ₹0.8631; utility, authentication and service ₹0.115 each (December 2026 list rates, before taxes).
> - Each business phone number gets 1,000 free service messages a month. After that, each service reply is charged at ₹0.115.
> - Since 1 October 2026, utility messages are charged even inside the 24-hour customer service window.
> - Marketing drives most bills. Your provider's subscription is a separate, fixed line.

## What exactly does Meta charge for?

Meta has charged **per delivered message** since 1 July 2025. The old per-conversation model is gone. Messages your customers send you are never charged, and Meta only bills messages that actually reach the customer.

The price of each message depends on two things: its category and the recipient's country code. For customers on +91 numbers, these are Meta's list rates at the time of writing (December 2026), taken from WhatsApp's official rate calculator:

| Category | What it is | Rate per delivered message |
| --- | --- | --- |
| Marketing | Promotions, offers, newsletters, re-engagement | ₹0.8631 |
| Utility | Updates about a specific order, booking or account | ₹0.115 |
| Authentication | One-time passcodes (OTPs) | ₹0.115 |
| Service | Free-form replies inside the 24-hour customer service window | ₹0.115 after 1,000 free a month |

All four are list rates, before any taxes and before any provider markup, so add applicable taxes on top. Utility and authentication get cheaper only at very high volume (above 25 million and 750,000 messages a month respectively), which most Indian small businesses will never reach.

Two changes from 1 October 2026 catch people out, because many older articles still say the opposite:

- **Service replies are no longer unlimited and free.** Each business phone number gets 1,000 free delivered service messages per month. Unused ones do not roll over, and the 1,001st is charged.
- **Utility messages inside an open window are charged.** An order update sent while the customer is chatting with you now costs ₹0.115.

A service message is a non-template reply, and you can only send one while the [24-hour customer service window](/blog/whatsapp-24-hour-window) is open. Everything you send first, or after the window closes, has to be an approved template, billed as marketing, utility or authentication.

## How do you work out a monthly bill?

Use one line per category, per phone number:

**Meta bill = (marketing × ₹0.8631) + (utility × ₹0.115) + (authentication × ₹0.115) + ((service − 1,000) × ₹0.115)**

If you send fewer than 1,000 service messages, the last bracket is zero. Count delivered messages, not attempted ones, because undelivered messages are not billed.

The three businesses below are **illustrative examples, not customers**. Their volumes are assumptions chosen to show how the arithmetic behaves for different kinds of business.

### Bill 1: a clinic in Coimbatore

A two-doctor clinic sends appointment reminders and lab-report alerts, runs one health-checkup offer a month, and its front desk answers questions on WhatsApp.

| Line | Messages | Rate | Cost |
| --- | --- | --- | --- |
| Utility (reminders, confirmations, reports ready) | 1,500 | ₹0.115 | ₹172.50 |
| Marketing (monthly checkup offer) | 400 | ₹0.8631 | ₹345.24 |
| Authentication | 0 | ₹0.115 | ₹0.00 |
| Service (front-desk replies) | 900 (all within the free 1,000) | ₹0.115 | ₹0.00 |
| **Meta total** | | | **₹517.74** |

Marketing is about a seventh of the messages but two-thirds of the bill. All 1,500 utility messages together cost ₹172.50. A ready-made [appointment reminder template](/whatsapp-templates/healthcare/appointment-reminder) is the kind of message that stays in the cheap utility category.

### Bill 2: a coaching institute in Madurai

An institute with about 600 students sends fee-due notices, timetable changes and test results, promotes a new batch to 1,500 past enquiries, and answers a lot of questions from parents.

| Line | Messages | Rate | Cost |
| --- | --- | --- | --- |
| Utility (fee due, timetable, results) | 2,400 | ₹0.115 | ₹276.00 |
| Marketing (new batch announcement) | 1,500 | ₹0.8631 | ₹1,294.65 |
| Authentication | 0 | ₹0.115 | ₹0.00 |
| Service (2,200 replies, first 1,000 free) | 1,200 charged | ₹0.115 | ₹138.00 |
| **Meta total** | | | **₹1,708.65** |

This is where the October change shows up. Until 30 September 2026 Meta did not charge for service replies; now everything past the first 1,000 is billed, so 1,200 of these 2,200 replies are charged. It is only ₹138 here, but it grows with every busy admission season. Our guide to [WhatsApp for coaching institutes](/blog/whatsapp-for-coaching-institutes) maps each of these messages to the right category.

### Bill 3: a D2C skincare brand in Bengaluru

A brand selling through its own website handles about 2,000 orders a month, sends three updates per order, uses WhatsApp OTPs for login, and runs two campaigns of 5,000 contacts each.

| Line | Messages | Rate | Cost |
| --- | --- | --- | --- |
| Utility (confirmed, shipped, delivered x 2,000 orders) | 6,000 | ₹0.115 | ₹690.00 |
| Authentication (login OTPs) | 3,000 | ₹0.115 | ₹345.00 |
| Marketing (two campaigns of 5,000) | 10,000 | ₹0.8631 | ₹8,631.00 |
| Service (4,000 replies, first 1,000 free) | 3,000 charged | ₹0.115 | ₹345.00 |
| **Meta total** | | | **₹10,011.00** |

Marketing is 86% of this bill. Cutting one 5,000-contact campaign to a 2,500-contact segment of recent buyers would save ₹2,157.75 a month, more than the brand's entire utility, OTP and service spend combined.

There is a second constraint hiding here. Meta caps how many unique people you can message outside an open customer service window in a moving 24 hours. A new business portfolio starts at 250, the next step is 2,000, and the one after that is 10,000, so sending a 5,000-contact campaign in a single day needs the 10,000 limit. Our explainer on the [WhatsApp Business API limit of 250 a day](/blog/whatsapp-business-api-limit-250-per-day) shows how to get there.

## Where does the provider's subscription fit in?

Meta's charges are only one part of the monthly cost. The other is the software you use to send: the inbox, templates, campaigns and automation. Providers charge for this in different ways, and the difference matters more than the headline price.

| Question to ask a provider | Why it matters |
| --- | --- |
| Does Meta bill me directly, or do you resell Meta's messages? | Resold messages can carry a markup on top of the rates above |
| Is the per-message price you quote Meta's rate or your own? | Many pricing pages do not say whether a markup is included |
| Do I need a prepaid wallet? | Prepaid balances tie up cash; ask whether unused credit is refundable |
| What does the plan include each month, and what happens at the limit? | A low base price with tight limits can cost more than a higher flat plan |

Wasi, for example, charges a flat subscription (the Growth plan is ₹2,999 a month). Meta's charges go straight to the payment method on your own WhatsApp account, with no markup and no prepaid balance. Wasi also shows Meta's own charge figures, read from Meta's billing data, on the Home screen ("What your messages cost") and under Analytics > WhatsApp cost, so you can compare what you actually spent with the estimates in this post. You can [sign up for Wasi](/marketing/signup.html) and connect your number through Meta's Embedded Signup.

So the full monthly picture for the clinic above, on a ₹2,999 plan, is ₹2,999 + ₹517.74 = ₹3,516.74, plus applicable taxes.

## How can you lower the bill?

Most savings come from the marketing line and from keeping messages in the right category. Work through this checklist before your next campaign:

1. **Send marketing to people likely to read it.** A smaller segment of recent buyers or people who replied recently costs less and protects your quality rating.
2. **Keep utility messages purely transactional.** Meta treats a template that mixes an update with a promotion as marketing, which is 7.5 times the utility rate. If this has already happened to you, see what to do when a [utility template is changed to marketing](/blog/whatsapp-utility-template-changed-to-marketing).
3. **Make feedback requests specific.** A generic survey is marketing. A survey about a specific order or appointment can be utility.
4. **Use authentication templates for OTPs.** Meta only allows one-time passcodes in authentication templates, and they cost the same as utility in India.
5. **Watch your service count.** Only the first 1,000 service messages per number each month are not charged. Quick replies and clear answers that settle a question in one message help you stay under it.
6. **Use click-to-WhatsApp ads where they fit.** When someone messages you from such an ad on the Android or iOS app and you reply within the window, a free entry point window opens. While it is open, which can be up to 7 days, marketing, utility, authentication and service messages to that person are free.

## What changes for Indian businesses on 1 January 2027?

Two dates matter.

**Billing in rupees.** Meta's rule covers Solution Providers and directly integrated businesses whose Sold-To country in Meta's Billing Hub is India. These eligible customers must move every Messaging account in their business portfolio to INR **by 31 December 2026**. From 1 January 2027, Meta says it will no longer deliver messages from non-INR Messaging accounts of eligible customers. If Meta bills your own account, check its currency in Billing Hub; if a provider pays Meta for you, ask them to confirm their migration.

**Rates.** Meta has announced no change to INR rates for messages to India on 1 January 2027, so the bills above should still hold then. Meta's pricing page lists rate or pricing-rule changes on at least six separate dates between July 2025 and October 2026, two of which raised India rates directly, so check the official rate calculator before you budget for a full year.
