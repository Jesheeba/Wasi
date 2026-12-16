---
{
  "title": "WhatsApp Business app and API on the same number: coexistence",
  "description": "You can run the WhatsApp Business app and API on the same number. See what syncs, what stops working and how to set it up for an Indian business.",
  "slug": "whatsapp-business-app-and-api-same-number",
  "cluster": "basics",
  "primary_keyword": "whatsapp business app and api same number",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    {
      "title": "Meta: Onboard WhatsApp Business app users (coexistence)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users"
    },
    {
      "title": "Meta: WhatsApp Business Platform pricing",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"
    },
    {
      "title": "Meta: Send messages (customer service windows)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"
    },
    {
      "title": "Meta: Official Business Accounts",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/official-business-accounts"
    },
    {
      "title": "Meta: Messaging limits",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits"
    },
    {
      "title": "WhatsApp Help Centre: Meta Verified for Business",
      "url": "https://faq.whatsapp.com/3872729742954601"
    },
    {
      "title": "WhatsApp Business Platform rate calculator (India rates)",
      "url": "https://whatsappbusiness.com/products/platform-pricing/#rates"
    }
  ],
  "claims_to_check": [],
  "faq": [
    {
      "q": "Can I use the same number on the WhatsApp Business app and the API?",
      "a": "Yes. Meta's coexistence option lets you connect a number that is already on the WhatsApp Business app to the Cloud API through a provider, and keep using the app on your phone. You need app version 2.24.17 or higher."
    },
    {
      "q": "Will I lose my WhatsApp chats if I connect my number to the API?",
      "a": "No. Your chats stay in the Business app on your phone. Meta lets a provider sync up to 6 months of past one-to-one chats, but only within 24 hours of onboarding, and not every provider imports them, so ask before you connect."
    },
    {
      "q": "Are messages I send from the WhatsApp Business app charged after coexistence?",
      "a": "No. Meta says messages sent from the Business app continue to be free. Messages sent through the API are charged at Cloud API rates."
    },
    {
      "q": "What happens to my broadcast lists after coexistence?",
      "a": "Existing lists become read-only and you cannot create new ones in the app. Send bulk messages through the API with approved templates instead."
    },
    {
      "q": "Can a coexistence number get the WhatsApp blue tick?",
      "a": "Meta does not grant the blue tick (Official Business Account) to WhatsApp Business app numbers, and its documentation does not say how that rule treats a coexistence number. Meta Verified, a paid subscription, is the other route where it is available."
    }
  ]
}
---
Yes, one phone number can run the WhatsApp Business app and the WhatsApp Business API at the same time. Meta calls this **coexistence**: you connect the number you already use on the app to the Cloud API through a provider, keep chatting from your phone, and add a team inbox, templates and campaigns on top. A few app features switch off when you connect, and what reaches your provider's inbox depends on the provider, so read the limits below first.

> **Key takeaways**
> - Coexistence connects an existing WhatsApp Business app number to the Cloud API without giving up the app. You need app version 2.24.17 or higher and a provider that is a Meta Solution Partner or Tech Provider.
> - Broadcast lists become read-only, linked devices are logged out, and disappearing messages, view-once and live location stop working in one-to-one chats.
> - Messages from the app stay free. Messages sent through the API are charged at Meta's rates, and app messages never open or extend the API's 24-hour window.
> - Agree who replies from where. A reply sent from the phone may not show in your provider's inbox, so two people can answer the same customer.

## What is WhatsApp coexistence, in plain words?

Before coexistence you had to choose. Either your number lived in the WhatsApp Business app (free, made for replying by hand), or it moved to the WhatsApp Business Platform, the official API that most businesses reach through a provider, and the app stopped working on it.

Coexistence removes that choice. According to Meta's onboarding documentation, a business can connect its existing app number to the **WhatsApp Cloud API** through a provider's Embedded Signup (the "Connect WhatsApp" pop-up inside a provider's dashboard). The owner keeps chatting one to one in the app, while the business sends high volumes through the API. Meta says it keeps message history between the app and the API in sync.

For an Indian small business this is usually the right move. Your customers already know the number. It is printed on your shop board, your Google listing and years of old bills. Changing it to get a team inbox costs you enquiries; coexistence lets you keep it.

## What do you need before you connect?

Use this as a checklist. Each item comes from Meta's requirements or from Wasi's own before-you-start list.

| Check | Why it matters |
| --- | --- |
| WhatsApp Business app is version 2.24.17 or newer | Meta's minimum for coexistence. Update from the Play Store or App Store first. |
| The number is on the **Business** app, not personal WhatsApp | Coexistence is for WhatsApp Business app numbers. |
| Your provider is a Solution Partner or Tech Provider | Meta allows coexistence onboarding only through these partners. |
| No other provider manages the number | If another provider already has it, release it there first. |
| Admin access to your Meta business account | The signup window asks you to pick a business and number and grant access. |
| The phone with the number is in your hand | Meta sends a message to the Business app on that phone, and you finish the connection there. |
| You know which broadcast lists you still use | They become read-only once connected. |
| You have noted your linked devices | Laptops and tablets are logged out and must be linked again. |

## What changes in the app after you connect?

This is where most guides go quiet. Here is the full list from Meta's documentation, grouped by how much it affects a typical shop or clinic.

### Things that stop or change

- **Broadcast lists** become read-only. You cannot create new ones. Bulk messages now go through the API using approved templates (pre-approved messages WhatsApp lets you send first), such as a [festive greeting template](/whatsapp-templates/general/seasonal-greeting).
- **Disappearing messages, view-once and live location** are turned off for one-to-one chats.
- **Linked devices** (companion devices such as WhatsApp Web on the shop laptop) are unlinked. You can link them again, but WhatsApp for Windows and WearOS are not supported.
- **Throughput** for the number is fixed at 20 messages per second. That is enough for most small businesses; it only matters for very large campaigns.

### Things that keep working, but only in the app

- **Calls**, the **catalog**, **labels**, **quick replies**, and **greeting and away messages** keep working on your phone. Meta does not support them through the API, so a provider's dashboard will not show your labels or send your away message.
- **Group chats** stay in the app and are not synced to the API.

### What happens to old chats

Your chats stay on your phone. During signup Meta asks whether you want to share your chat history, and a provider can then sync up to the last 6 months of one-to-one chats, but only once and only within 24 hours of onboarding. Miss that window and the only way back is to disconnect the number and go through signup again. Ask your provider what it imports before you connect, not after.

## What does coexistence cost?

You pay Meta for API messages and nothing extra for app messages. Meta's rules, at the time of writing (December 2026):

- Messages you send from the **WhatsApp Business app stay free**.
- Messages sent through the **API** are charged at Cloud API prices, per delivered message.
- App messages **do not open, extend or affect** the API's customer service window. Only the customer's own message or call does that (our guide to the [WhatsApp 24-hour window](/blog/whatsapp-24-hour-window) walks through the window hour by hour).

Meta's India list rates at the time of writing (December 2026), before GST:

| What you send through the API | Rate per delivered message |
| --- | --- |
| Marketing template (offers, festive greetings) | ₹0.8631 |
| Utility template (order updates, reminders) | ₹0.115 |
| Service reply (free-form, inside the 24-hour window) | First 1,000 a month per number free, then ₹0.115 |

Your provider's subscription is separate, so add it to these Meta charges when you budget. Our guide to [WhatsApp Business API cost per month in India](/blog/whatsapp-business-api-cost-per-month-india) works through three full monthly bills.

## What does a month look like for a small shop?

Here is an illustrative example. Say you run a saree shop in Madurai. You answer customers yourself on the Business app, and two staff members help during the festive season. You connect the shop number with coexistence and add a team inbox.

**Monday, 10 am IST.** You send a Deepavali offer to 800 customers who opted in, as a Marketing template through the API. If all 800 are delivered, Meta charges 800 x ₹0.8631 = **₹690.48**, before GST. Two things to know: the broadcast list on your phone is no longer an option, and a new business portfolio can message only [250 people a day](/blog/whatsapp-business-api-limit-250-per-day) outside the 24-hour window, so this send assumes your limit has already grown to 2,000. Verifying your business is one of the ways to reach 2,000.

**Monday, 11 am to 9 pm.** About 150 customers reply with questions about colours and stock. Each reply opens a 24-hour window for that customer.

- Your staff answer from the team inbox. These are service messages. Across the month, the shop sends 1,200 of them; the first 1,000 are free and the other 200 cost 200 x ₹0.115 = **₹23**.
- You also answer a few regulars from your phone on the way home. Those messages cost nothing.

**The catch.** Your phone replies may not appear in the team inbox. A staff member opens the same chat the next morning, sees an unanswered question and replies again. The customer gets two answers, sometimes with two different prices.

**The fix is a rule, not software.** Write it down for the team:

1. Regulars and VIP customers: owner answers from the phone.
2. Everyone else: staff answer from the team inbox only.
3. If the owner replies to anyone else from the phone, add a note in the inbox so staff do not reply twice.

This works with any provider. It matters most with providers that do not show phone replies in the inbox.

## How do you connect your number in Wasi?

Wasi is a WhatsApp CRM built on Meta's official Cloud API, and its connect flow supports numbers that are already on the Business app.

### Step 1: Create your account

[Sign up for Wasi](/marketing/signup.html), choose the Growth plan and complete payment.

### Step 2: Open the connect window

Go to **Settings > WhatsApp > Connect WhatsApp**. The guide on that screen says: "Pick your business and number. Use a number already on the WhatsApp Business app, or a new one that can receive an SMS or call."

### Step 3: Finish on your phone

Log in with the Facebook account that manages your business, then pick the business and the number. Meta sends a message to the WhatsApp Business app on your phone; open it, tap Connect and follow the steps there. Keep the pop-up open until it finishes, because closing it halfway leaves the connection unfinished.

### Step 4: Check the inbox

New customer messages now arrive in **Chat**, where your team can assign, tag and reply.

Be clear on what Wasi does not do with a coexistence number, at the time of writing (December 2026):

- **Replies you send from your phone do not appear in Wasi's inbox.** Customer messages do; your own phone replies do not yet. Use the rule from the example above.
- **Past chats are not imported**, even if you agree to share history during signup. They stay on your phone.
- **WhatsApp calling through Wasi is not available** on a coexistence number. Meta refused it when tried. Customers can still call you in the Business app.
- **Your display name** is changed in the Business app, not in Wasi. Settings > WhatsApp shows the steps.

## Should you use coexistence, or a new number?

Pick by what you need most.

| Your situation | Best option |
| --- | --- |
| One person answers everything, a handful of chats a day, no campaigns | Stay on the WhatsApp Business app alone |
| Customers know your number, and you want a team inbox, templates and campaigns | Coexistence on your existing number |
| The owner wants to keep answering from the phone | Coexistence, with a written rule on who replies where |
| You want the blue tick (Official Business Account) | A new number on the API only. Meta does not grant it to Business app numbers, its documentation is silent on coexistence numbers, and you still need a verified business, 30 days on the platform, two-step verification and an approved display name |
| You need WhatsApp calling inside your CRM | A new number on the API only, since Meta does not support calls through the API on a coexistence number |

Two points apply to every option on the API. First, Meta limits how many different people you can message outside the 24-hour window in a moving 24 hours, starting at 250 for a new business portfolio. Second, you may message only people who have opted in to hear from you.

Where a verified badge matters for trust, Meta Verified is a paid subscription whose plans include one, though subscribing does not guarantee the badge. Meta says it may not be available to every business yet, so check in the Business app under Settings or Business Tools before you count on it.
