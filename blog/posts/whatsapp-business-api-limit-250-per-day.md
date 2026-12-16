---
{
  "title": "WhatsApp Business API limit of 250 a day: how it really works",
  "description": "The WhatsApp Business API limit of 250 per day counts people, not messages. See what counts, why you are stuck and how to reach 2,000 and 10,000.",
  "slug": "whatsapp-business-api-limit-250-per-day",
  "cluster": "campaigns",
  "primary_keyword": "whatsapp business api limit 250 per day",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    { "title": "Meta for Developers: Messaging limits", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits" },
    { "title": "Meta for Developers: Upcoming changes to messaging limits", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/upcoming-messaging-limits-changes" },
    { "title": "Meta for Developers: Send messages (customer service windows, message quality)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages" },
    { "title": "Meta for Developers: Template quality", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-quality" },
    { "title": "Meta for Developers: Template pausing", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing" },
    { "title": "Meta for Developers: Per-user marketing limits", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits" },
    { "title": "Meta for Developers: Cloud API error codes", "url": "https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes" }
  ],
  "claims_to_check": [],
  "faq": [
    { "q": "Is the WhatsApp 250 limit per message or per person?", "a": "Per person. Meta defines the limit as the number of unique WhatsApp phone numbers you can deliver messages to outside a customer service window in a moving 24 hours, not as a count of messages." },
    { "q": "Do replies to customers count toward the 250 limit?", "a": "Meta's definition counts only messages delivered outside a customer service window. When a customer messages you, a 24-hour window opens, so your replies inside it fall outside that count." },
    { "q": "How do I increase my WhatsApp limit from 250 to 2,000?", "a": "Complete one of Meta's three scaling paths: verify your business, have your partner verify it, or deliver 2,000 template messages outside customer service windows to unique users within 30 days using high-quality templates. Meta then reviews your message quality before approving." },
    { "q": "How long does it take to go from 2,000 to 10,000?", "a": "Once your messages are high quality across all numbers and templates and you have used at least half of your current limit in the last 7 days, Meta raises the limit by one level within 6 hours." },
    { "q": "Is the WhatsApp messaging limit per phone number?", "a": "No. Since 7 October 2025 the limit is set per business portfolio and shared by all of its phone numbers, so one busy number can use up the allowance for the rest." }
  ]
}
---
The WhatsApp Business API limit of 250 a day is not 250 messages: it is 250 unique people you can deliver messages to, outside an open customer service window, in any moving 24 hours. Replies to customers who messaged you in the last 24 hours do not count, and the limit is shared by every number in your business portfolio. You leave 250 by verifying your business or by sending 2,000 good-quality templates to unique people within 30 days, and once Meta approves the move to 2,000, later increases come automatically.

> **Key takeaways**
> - The limit counts people, not messages, and only people you message outside an open 24-hour window.
> - It is set per business portfolio, not per phone number, since 7 October 2025.
> - From 250, there are three ways to reach 2,000. Above 2,000, Meta upgrades you within 6 hours once you meet two conditions.
> - "Stuck at 250" often means no scaling path is complete yet, or your message quality is holding you back.

## What does the 250 limit actually count?

Meta defines the messaging limit as the maximum number of **unique WhatsApp user phone numbers** your business can deliver messages to, outside of a customer service window, within a moving 24-hour period.

Three words in that definition do most of the work:

- **Unique.** The definition counts phone numbers, not messages. Meta does not give an example, but read as written, a reminder and a follow-up to the same patient are one phone number, not two.
- **Outside.** A customer service window opens for 24 hours whenever a customer messages or calls you, and resets with each new message or call. Meta's definition counts only what you deliver outside an open window.
- **Moving.** There is no reset at midnight IST. The 24 hours roll continuously, so a person you messaged at 4 pm yesterday drops out of the count around 4 pm today.

Here is how common sends line up with what Meta's documentation says:

| What you send | Counts toward the limit? |
| --- | --- |
| A template to someone who has not messaged you in the last 24 hours | Yes |
| A second template to the same person within the same 24 hours | Meta counts unique phone numbers, so it is still one number |
| A reply to a customer who messaged you two hours ago | No, it is delivered inside their open window |
| A template sent to a customer whose window is still open | Not addressed directly; the definition counts only messages outside a window |
| A template sent from another number in the same business portfolio | Yes, the limit is shared |
| A send of a paused template | No, Meta rejects it, and says it is neither charged nor counted |

Meta's limits page does not say what happens to a send once you reach the limit, and its error-code list has no code for it, so plan campaigns to stay inside the limit rather than finding out halfway through a send. The practical consequence is encouraging: when a customer starts the conversation, from a QR code, a website button or an ad, your replies inside the window they opened fall outside Meta's count. Our guide to the [24-hour customer service window](/blog/whatsapp-24-hour-window) explains exactly when that window opens and closes.

## Why is the limit set per business portfolio?

Until 7 October 2025, every phone number had its own limit. Since then, Meta sets one limit per **business portfolio** (your business in Meta Business Suite), shared by all of its numbers. Existing portfolios were given the highest limit any of their numbers held at the time.

This matters if you run more than one number. A clinic chain with a separate number for each branch, all in one business portfolio, does not get 250 per branch. If the main branch sends a 250-person campaign, the other branches have no first messages left for that 24 hours.

The same change made three other improvements, and any article that still describes the old rules is out of date:

- upgrades now happen within 6 hours, not 24;
- the first step up is to 2,000, not 1,000;
- a drop in a number's quality rating no longer lowers its limit, and the "Flagged" state no longer exists.

## How do you get from 250 to 2,000?

Complete any one of Meta's three scaling paths:

### 1. Verify your business

Business verification in Meta Business Suite is the most direct path. It is also one of the requirements for the blue-tick Official Business Account and for the larger 6,000-template allowance, so it is worth doing early.

### 2. Have your partner verify your business

If a Meta partner onboarded you, they can complete verification on your behalf.

### 3. Send 2,000 good-quality messages

Deliver 2,000 template messages outside customer service windows to **unique** people within a moving 30-day period, using templates with a high quality rating.

Whichever path you take, Meta then reviews your message quality and approves or denies the move to 2,000. Meta's documentation does not give a timeframe for that review, so do not plan a launch around a specific date.

## How do you get from 2,000 to 10,000 and beyond?

Above 2,000, there is no form to fill in and no request button. Meta scales you automatically through 10,000, 100,000 and Unlimited when two conditions are both true:

1. Your messages are **high quality** across all of your phone numbers and templates.
2. In the last 7 days, you have used **at least half** of your current limit.

When both are met, the limit increases by one level within 6 hours. The second condition is the one people miss: a business with a 2,000 limit that only ever messages 300 new people a week will stay at 2,000 indefinitely, however good its templates are.

## A worked timeline: planning a 3,000-contact campaign

Say an institute in Chennai has just moved to the API and wants to send an admissions template to 3,000 past enquiries. It has not verified its business yet. This is an illustrative plan, worked from Meta's rules:

| Stage | Limit | What to do | Earliest progress |
| --- | --- | --- | --- |
| Start | 250 | Send to 250 enquiries each 24 hours, most recent and best-engaged first | 2,000 unique people reached after at least 8 moving 24-hour periods (the third scaling path) |
| Path complete | 250 | Wait for Meta's quality review, or verify the business in parallel | No published timeframe |
| Approved | 2,000 | Send to the remaining 1,000 enquiries within one 24 hours | Campaign done; 1,000 is also half the new limit, one of the two conditions for the next step |
| Next step | 10,000 | Keep message quality high across every number and template | If both conditions hold, Meta raises the limit within 6 hours |

Two lessons come out of this. First, verifying the business early can save the eight-day climb, because verification completes a scaling path on its own; Meta publishes no timeframe for either route, so start both on day one. Second, ordering your list by engagement is not just good manners. People who enquired recently are the likeliest to read rather than block, and Meta's quality review looks at how users received your messages.

## Why are you stuck at 250 (or 2,000)?

Work through this checklist in order:

1. **No scaling path is complete.** Your business is not verified and you have not yet delivered 2,000 templates to unique people within 30 days.
2. **Meta reviewed and said no.** Meta can deny eligibility after reviewing quality. Improve your templates and audience, then keep sending.
3. **Your template quality is low.** Template ratings are GREEN, YELLOW, RED or UNKNOWN (new templates start at UNKNOWN). A template that reaches RED is paused for 3 hours, then 6 hours, then disabled, and automatic scaling needs high-quality messages across all your templates.
4. **You are not using half your limit.** At 2,000 or above, a week of light sending means no upgrade.
5. **Another number is using the allowance.** Check every number in the business portfolio, not just the one you are looking at.
6. **You are reading an old field.** Check WhatsApp Manager > Account tools > Messaging limits. If your developer reads the API, the old `messaging_limit_tier` field is deprecated; the current one is `whatsapp_business_manager_messaging_limit`.

## Is the 250 limit the same as error 131049 or a rate limit?

No. Three different limits get mixed up, and each has a different fix:

| Limit | What it caps | How it shows up | What helps |
| --- | --- | --- | --- |
| Messaging limit (250, 2,000 ...) | Unique people you message outside a customer service window, per business portfolio, per moving 24 hours | Meta lists no specific error code for it | Verify the business, keep quality high, use half your limit |
| Per-user marketing limit | How many marketing templates one person receives from any business | Error 131049 | Target engaged people, wait at least 24 hours before resending |
| Throughput | Messages per second from a number (fixed at 20 for numbers also on the WhatsApp Business app) | Error 130429 | Send more slowly or retry later |

If your campaign report is full of 131049 failures, raising your messaging limit will not help: that is the [per-user marketing limit behind error 131049](/blog/whatsapp-error-131049), so send to people who engaged recently and wait at least 24 hours before resending.

## How do you see how many people you have left today?

WhatsApp Manager shows your limit. To see what is left of it, Wasi adds a **Daily sending limit** card on Home, Campaigns and Settings > WhatsApp that reads "~142 of 250 people left today", with your quality rating next to it. Wasi reads the limit from Meta every hour and leaves out replies to customers who wrote to you in the last 24 hours, because Meta's definition leaves them out. It is labelled as Wasi's estimate from messages sent through Wasi, so it will not see messages sent from elsewhere, and it shows the figure for your connected number, while Meta's limit is shared across the whole portfolio. The new-campaign dialog shows the same estimate, and if a campaign is larger than what is left, Wasi warns you (it does not stop the send), so you can split it across two days instead of finding out from a failed-sends report. You can [sign up for Wasi](/marketing/signup.html) and see the card as soon as your number is connected.

Bigger limits also mean bigger Meta bills, so before you plan a 10,000-person campaign, check what it will cost in our [three worked monthly bills for India](/blog/whatsapp-business-api-cost-per-month-india).
