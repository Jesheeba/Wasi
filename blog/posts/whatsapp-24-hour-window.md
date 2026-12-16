---
{
  "title": "WhatsApp 24-hour window explained, with a timeline example",
  "description": "The WhatsApp 24-hour window decides when you can send free-form replies. See what opens and resets it, what it costs and what to send once it closes.",
  "slug": "whatsapp-24-hour-window",
  "cluster": "basics",
  "primary_keyword": "whatsapp 24 hour window",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    {
      "title": "Meta: Send messages (customer service windows)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"
    },
    {
      "title": "Meta: Templates overview",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"
    },
    {
      "title": "Meta: WhatsApp Business Platform pricing (incl. free entry point window)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"
    },
    {
      "title": "Meta: Cloud API error codes",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes"
    },
    {
      "title": "Meta: Interactive reply buttons messages",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages"
    },
    {
      "title": "Meta: Interactive list messages",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages"
    },
    {
      "title": "Meta: Click-to-WhatsApp ads",
      "url": "https://developers.facebook.com/documentation/ads-commerce/marketing-api/ad-creative/messaging-ads/click-to-whatsapp"
    },
    {
      "title": "Meta: Onboard WhatsApp Business app users (coexistence)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users"
    },
    {
      "title": "WhatsApp Business Platform rate calculator (India rates)",
      "url": "https://whatsappbusiness.com/products/platform-pricing/#rates"
    }
  ],
  "claims_to_check": [],
  "faq": [
    {
      "q": "Does my reply reset the WhatsApp 24-hour window?",
      "a": "No. Only the customer's own message or call starts or resets the window. Your replies, however many, do not extend it."
    },
    {
      "q": "Can I message a customer on WhatsApp after 24 hours?",
      "a": "Yes, but only with an approved template message. Free-form text, media and interactive buttons or lists are refused once the window has closed, unless they are part of an approved template."
    },
    {
      "q": "Does sending a template open a new 24-hour window?",
      "a": "No. A template lets you reach the customer, but the window opens only when they reply or call. From that reply, you have a fresh 24 hours."
    },
    {
      "q": "Are replies inside the 24-hour window free?",
      "a": "Not entirely, since 1 October 2026. Each business number gets 1,000 free service messages a month, after which service replies are charged, and utility templates sent inside the window are charged too."
    },
    {
      "q": "How long is the free entry point window from a click-to-WhatsApp ad?",
      "a": "Meta's developer pricing page says it may remain open for up to 7 days. It opens when you reply, within the customer service window, to a customer who messaged you from an ad that clicks to WhatsApp, using the WhatsApp Android or iOS app."
    }
  ]
}
---
The WhatsApp 24-hour window, which Meta calls the customer service window, starts when a customer messages or calls your business, and every new message or call from them resets it to a full 24 hours. While it is open you can send anything: free-form text, photos, documents, buttons and templates. Once it closes, you can reach that customer only with an approved template message.

> **Key takeaways**
> - Only the customer opens or resets the window, by messaging or calling. Your replies and your templates never do.
> - Outside the window, only approved templates go through. Free-form messages fail with error 131047.
> - The window is not free territory any more. Since 1 October 2026, service replies are charged after 1,000 a month per number, and utility templates inside the window are charged too.
> - A customer who writes from an ad that clicks to WhatsApp can open a separate free entry point window of up to 7 days, during which your marketing, utility, authentication and service messages to them are free.

## What opens, resets and closes the window?

The rule is simple once you see it as a timer that only the customer can wind. Meta's documentation lists two events that start or reset it: a message from the customer and a call from the customer.

| Event | Effect on the 24-hour window |
| --- | --- |
| Customer sends you a message | Opens it, or resets it to 24 hours |
| Customer calls your WhatsApp number | Opens it, or resets it to 24 hours |
| You reply with a free-form message | No effect |
| You send an approved template | No effect. The window opens only if the customer replies |
| You reply from the WhatsApp Business app on a coexistence number | No effect on the API's window |
| Customer messages you from a click-to-WhatsApp ad | Opens the normal window, and your reply can open a free entry point window (see below) |
| 24 hours pass with no message or call from the customer | Window closes |

Two points trip people up. First, ten quick replies from your side do not buy you extra time. Second, if you use the same number on the WhatsApp Business app and the API, replies sent from your phone do not touch the API's window either; our guide to [using the WhatsApp Business app and API on the same number](/blog/whatsapp-business-app-and-api-same-number) covers the rest of that setup.

One rule sits above the window: you may message only people who have opted in to hear from your business, whether the window is open or not.

## What can you send inside and outside the window?

Inside the window you have the full toolkit. Outside it you have one tool: the template (a pre-approved message WhatsApp lets you send first).

| Message type | Inside the window | Outside the window |
| --- | --- | --- |
| Free-form text written by your team | Yes | No |
| Photos, videos, documents | Yes | No, unless sent as part of an approved template |
| Reply buttons (up to 3) and lists (up to 10 rows) | Yes | No |
| Approved Utility template (order update, reminder) | Yes | Yes |
| Approved Marketing template (offer, greeting) | Yes | Yes |
| Approved Authentication template (OTP) | Yes | Yes |

Buttons and lists are interactive messages, and Meta treats them as non-template messages. That is why a button menu that worked yesterday fails today: the customer's window closed overnight. Buttons built into an approved template are different; they go out with the template at any time.

## How does the window play out over a few days?

Here is an illustrative conversation between a patient, Kavya, and a dental clinic in Coimbatore, hour by hour, in IST. Prices are Meta's India list rates at the time of writing (December 2026), before GST.

**Monday 10:15 am.** Kavya messages: "Is there a slot with the doctor on Wednesday?" The window opens. It will close on **Tuesday 10:15 am**.

**Monday 10:40 am.** The receptionist replies with three times as a free-form message. This is a service message. It does not move the closing time.

**Monday 6:05 pm.** Kavya replies: "Wednesday 11 am please." The window resets and now closes on **Tuesday 6:05 pm**.

**Monday 6:20 pm.** The clinic confirms the booking and sends a location pin. Both are free-form and allowed.

**Tuesday 6:05 pm.** The window closes. Nobody has to do anything; it simply ends.

**Wednesday 8:00 am.** The clinic wants to remind Kavya of her 11 am appointment. A free-form "See you at 11" would now fail. It sends an approved Utility template instead, for example one based on the [appointment reminder template](/whatsapp-templates/healthcare/appointment-reminder). Cost: ₹0.115 if delivered. The template does not open a new window.

**Wednesday 8:12 am.** Kavya replies: "Running 10 minutes late." A new window opens and closes on **Thursday 8:12 am**. The receptionist can reply freely again.

What this clinic paid Meta for Kavya: nothing for her messages, nothing for its few service replies as long as the clinic is still within its 1,000 free service messages for the month, and ₹0.115 for one utility template. The lesson for the front desk: confirm everything you need while the patient is still talking to you, and have an approved reminder template ready for the days in between.

## What does the window cost since October 2026?

Many pages still describe the window as a free zone. That stopped being true on 1 October 2026. Meta's developer pricing page now says:

- **Service messages** (free-form replies) are charged again, with a free tier: each business phone number gets **1,000 free delivered service messages a month**. Unused messages do not roll over, and charging starts at the 1,001st.
- **Utility templates sent inside an open window** are charged. They had been free from July 2025 to September 2026.
- **Customer messages to you** are never charged.

Meta's India list rates at the time of writing (December 2026), before GST, per delivered message:

| Category | Rate |
| --- | --- |
| Service reply (after the first 1,000 a month per number) | ₹0.115 |
| Utility template | ₹0.115 |
| Authentication template | ₹0.115 |
| Marketing template | ₹0.8631 |

These are Meta's charges only. Your provider's subscription comes on top. For full monthly examples, see [what the WhatsApp Business API costs per month in India](/blog/whatsapp-business-api-cost-per-month-india).

## How does the free entry point window from ads work?

The free entry point (FEP) window is a second, longer window that only applies to customers who reach you through an ad. Meta's developer pricing page describes it like this:

1. A customer taps your **ad that clicks to WhatsApp** and messages you, on the WhatsApp Android or iOS app. Desktop and web do not count.
2. You reply **within the customer service window**, with a marketing, utility, authentication or service message. That reply is free and opens the FEP window.
3. The FEP window **may remain open for up to 7 days**. While it is open, marketing, utility, authentication and service messages to that customer are free. Messages from Meta's own Business Agent are still charged.
4. The window belongs to your number and that customer, and every Messaging account sending on your number shares it.

Some older pages give a shorter period for this window. Use the figure on Meta's developer pricing page.

Keep one thing straight: the FEP window is about **price**, not permission. Free-form replies still need the normal 24-hour customer service window. After that closes, you send templates, and those templates are free while the FEP window lasts.

## What happens if you send after the window closes?

Meta refuses the message. Through the API you get error **131047**: "More than 24 hours have passed since the recipient last replied to the sender number." The fix is always the same: send an approved template, and wait for the customer to reply before going back to free-form.

Many teams only find out after a message fails. In the Wasi inbox, a banner above the reply box shows the state before you type, for example "Session window open - closes in 3h 12m. Free-form text and templates both work." When the window has closed, the Send button is disabled and typing "/" opens your approved templates, so nobody writes a long reply into a dead chat. If your own system sends through Wasi's API, Wasi refuses a free-form send outside the window with the code `session_window_closed` (HTTP 409) instead of passing it to Meta. You can [sign up for Wasi](/marketing/signup.html) and connect your number from Settings > WhatsApp.

## How should your team work with the window?

A short checklist for anyone who replies to customers on WhatsApp:

- **Get the details while the customer is talking.** Address, date, size, preferred time: ask now, not tomorrow.
- **Get your common follow-ups approved as templates in advance.** Order updates, reminders, a [payment link template](/whatsapp-templates/general/payment-link) and "we have your answer" messages. Approval can take up to 24 hours, so do it before you need it.
- **Keep utility templates purely transactional.** Meta counts a template that mixes utility and promotional content as Marketing, so adding an offer to an order update can move it to the higher rate.
- **Reply quickly on ad leads.** Your first reply has to land inside the customer service window to open the free entry point window.
- **Check opt-in before any template.** The window does not replace consent.
