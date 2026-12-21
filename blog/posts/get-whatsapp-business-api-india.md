---
{
  "title": "How to get WhatsApp Business API in India: step by step",
  "description": "How to get WhatsApp Business API in India: what to prepare, which route to pick, what Meta's signup window asks and how to fix common blockers.",
  "slug": "get-whatsapp-business-api-india",
  "cluster": "basics",
  "primary_keyword": "how to get whatsapp business api in india",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {
      "title": "Meta: Embedded Signup overview",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview"
    },
    {
      "title": "Meta: Embedded Signup default flow (screens)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/default-flow"
    },
    {
      "title": "Meta: Business phone numbers",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers"
    },
    {
      "title": "Meta: Display names",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/display-names"
    },
    {
      "title": "Meta Business Help Centre: Display name guidelines for the WhatsApp Business Platform",
      "url": "https://www.facebook.com/business/help/757569725593362"
    },
    {
      "title": "Meta: WhatsApp Cloud API get started",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started"
    },
    {
      "title": "Meta: Messaging limits",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits"
    },
    {
      "title": "Meta: Template review",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review"
    },
    {
      "title": "Meta: Onboard WhatsApp Business app users (coexistence)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users"
    },
    {
      "title": "Meta: Templates overview (template limits)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"
    },
    {
      "title": "Meta: Send messages (message quality)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"
    },
    {
      "title": "Meta: WhatsApp Business Platform pricing",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"
    }
  ],
  "claims_to_check": [],
  "faq": [
    {
      "q": "Can I get the WhatsApp Business API directly from Meta in India?",
      "a": "Yes. A developer can create a Meta app with the WhatsApp use case and use the Cloud API directly, but then has to build the inbox, webhook and template screens too. Most small businesses connect through a provider's Embedded Signup window instead."
    },
    {
      "q": "Do I need business verification before I start?",
      "a": "No, you can connect a number without it. Verification matters later: it is one way to raise your messaging limit from 250 to 2,000, and it is required for the blue tick and the 6,000-template allowance."
    },
    {
      "q": "Can I use the number I already have on WhatsApp?",
      "a": "A number on the WhatsApp Business app can be connected through coexistence if your provider supports it, with app version 2.24.17 or higher. A number on personal WhatsApp must have that WhatsApp account deleted before it can be registered, or you use a different number."
    },
    {
      "q": "What kind of phone number works for the WhatsApp Business API?",
      "a": "Meta says the number must be owned by you, have a country and area code (short codes are not supported) and be able to receive a voice call or SMS. Meta recommends a mobile number; for a landline, use the voice call option."
    },
    {
      "q": "Who owns the WhatsApp account if I connect through a provider?",
      "a": "You do. Meta states that businesses onboarded through Embedded Signup own all their WhatsApp assets and keep full access to WhatsApp Manager, which a provider cannot restrict."
    }
  ]
}
---
To get the WhatsApp Business API in India, you need a Facebook login, a phone number you own that can receive an SMS or voice call, and a display name for your business. With those ready, you open a provider's Meta signup window, verify the number and pick or create your Meta business portfolio, and Meta creates your WhatsApp account in that same window. This guide covers what to prepare, which route to take, what the window asks for and how to clear the usual blockers.

> **Key takeaways**
> - Prepare first: admin access to your Meta business portfolio (if you have one), a number that can take an SMS or call, and a display name that follows Meta's guidelines.
> - You can build on Meta's Cloud API yourself, or connect through a provider's Embedded Signup window. The second needs no code.
> - You own your WhatsApp account either way. Meta says a provider cannot restrict your access to WhatsApp Manager.
> - Connecting is the start, not the finish: templates need Meta's approval, and a new business can message only 250 people a day outside the 24-hour window.

## What do you need before you start?

The signup window itself takes little time. What holds people up is arriving without the right login or the right number, so gather these first.

### A Facebook login with admin rights

You sign in with your own Facebook account. If your business already has a Meta business portfolio (the account that used to be called Business Manager), that login should be a full admin on it. If you have no portfolio, the signup window lets you create one.

### A phone number that qualifies

Meta's business phone number rules say an eligible number must:

- be owned by you;
- have a country and area code (short codes are not supported);
- be able to receive voice calls or SMS.

Meta recommends a mobile number. A landline can work, but Meta marks SMS codes as "not recommended" for fixed lines, so choose the voice call option and switch off call forwarding or IVR on that line first.

The number's WhatsApp history matters too:

- **New number, never on WhatsApp:** the simplest case.
- **On the WhatsApp Business app:** you can keep using the app through coexistence, if your provider supports it. Update the app to version 2.24.17 or higher first; any linked devices are unlinked during onboarding and can be linked again. Our guide to [running the WhatsApp Business app and API on the same number](/blog/whatsapp-business-app-and-api-same-number) explains what else changes.
- **On personal WhatsApp:** Meta says numbers already in use with WhatsApp cannot be registered unless that account is deleted first. Back up anything you need, or use another number.
- **Banned on WhatsApp:** it must be unbanned through WhatsApp's appeal process before you can register it.

### A display name

Your display name is the business name customers see on your WhatsApp profile, and Meta requires one when a number is registered. Read Meta's display name guidelines (linked in the sources below) before you type it. Meta checks the name automatically when your number reaches a higher messaging limit. If Meta declines it, you can edit the name or appeal, and you can change a display name up to 10 times in 30 days.

### A payment method for Meta's charges

Meta charges per delivered message, and that bill is separate from any provider's fee. If your provider is a Tech Provider, Meta says its customers must add a payment method to their own WhatsApp Messaging account. Our [WhatsApp Business API cost per month in India](/blog/whatsapp-business-api-cost-per-month-india) guide works through three example monthly bills.

## Which route should you take?

There are two broad routes, and the second splits by the kind of provider you choose. The difference is how much you build and how Meta's charges are paid.

| | Direct Cloud API (your own Meta app) | Provider that is a Tech Provider | Provider that is a Solution Partner |
| --- | --- | --- | --- |
| How you connect | Create an app in Meta's App Dashboard, add a number, generate access tokens | Log in through the provider's Embedded Signup window | Log in through the provider's Embedded Signup window |
| Inbox, templates screen, contacts | You build them, plus a webhook endpoint to receive updates | Provider's software | Provider's software |
| How Meta's charges are paid | Your own payment method | You add a payment method to your Messaging account | The partner shares its line of credit with you during onboarding |
| Who owns the WhatsApp account | You | You | You |
| Good fit | A business with developers and a reason to build its own tools | Most small and mid-size businesses | Businesses happy to pay Meta through the partner's credit line |

The direct route is real and free of provider fees, but Meta's own get-started guide is written for developers: creating an app, generating an access token and setting up a webhook endpoint. If nobody in your business writes code, a provider is the practical choice.

## What does Meta's signup window ask for?

Embedded Signup is Meta's own pop-up, launched from a button on the provider's site. Meta updates it from time to time and has published more than one version, so the order of the screens you see can vary. Expect it to ask for these:

- **Your login.** Sign in with your Facebook or Meta Business Suite credentials.
- **Permission.** See what the provider's app will be allowed to access, and review it again before you finish.
- **Your business.** Select an existing business portfolio and WhatsApp account, or create new ones with your business name and details.
- **Your phone number.** Enter a new number or choose one already on your account. In the standard path, a number already in use on WhatsApp is refused with an error such as 3441069 or 3441070.
- **A verification code.** Choose a text message or a phone call, then type the code you receive.
- **A success screen.** Meta confirms the business portfolio, WhatsApp account, Messaging account, display profile and phone number it has created or linked.

If your number is on the WhatsApp Business app and the provider supports coexistence, the window takes a different path. It shows your Business app profile and asks you to confirm the connection from the WhatsApp Business app on the phone that holds the number.

Behind the scenes, a new number is then registered for the Cloud API. Meta requires a two-step verification PIN when a business phone number is registered, so that step is part of the connection too.

## How do you get the API through Wasi?

Wasi is a WhatsApp CRM built on Meta's official Cloud API, and its connect button opens this same Meta window.

### Step 1: Create your account and pay

[Sign up for Wasi](/marketing/signup.html). The signup has three steps: **Create your account**, **Choose your plan** (Growth, ₹2,999 a month; Meta's message charges are billed by Meta) and **Connect WhatsApp**. Payment is required before the account can be used.

### Step 2: Connect WhatsApp

On the **Connect WhatsApp** step, click **Connect WhatsApp Business Account**. If you are not ready, choose **Skip for now** and connect later from **Settings > WhatsApp > Connect WhatsApp**. That screen lists three things to have before you start:

- "Admin access to your Meta (Facebook) Business account."
- "The phone with the number you want to use, nearby."
- "If another provider manages this number, release it there first."

### Step 3: Keep the window open until it finishes

Work through the Meta screens and wait for the success screen before closing anything. Wasi then sets up messaging on the number and syncs your existing templates.

## What happens after you are connected?

A connected number can receive messages straight away. Sending first, at scale, takes a few more steps.

- **Templates need approval.** To message someone who has not written to you in the last 24 hours, you need an approved template. Meta says review can take up to 24 hours. The [WhatsApp 24-hour window](/blog/whatsapp-24-hour-window) guide explains when templates are required.
- **The 250 limit.** A new business portfolio can message 250 unique people in a moving 24 hours outside that window. Verifying your business is one of three ways to reach 2,000; our [250-a-day limit](/blog/whatsapp-business-api-limit-250-per-day) guide covers the others.
- **Quality.** Meta rates your number GREEN, YELLOW or RED, based on how people respond to your messages, including blocks and reports. Message only people who opted in.
- **More numbers.** A new business portfolio can register two phone numbers. Meta raises the cap to 20 once the business is verified or reaches a 2,000 messaging limit.
- **Business verification.** It is also required for the blue tick (Official Business Account) and for holding up to 6,000 templates per Messaging account, against 250 for an unverified portfolio. The 6,000 figure also needs an approved display name.

## A worked example: a diagnostic lab in Coimbatore

Here is an illustrative plan, not a real customer. A diagnostic lab in Coimbatore wants to send report-ready messages and answer booking questions on WhatsApp. Its front desk already answers patients on the WhatsApp Business app, on the lab's mobile number.

**Monday, 10 am IST.** The owner checks that her Facebook login is an admin on the lab's business portfolio. She decides to keep the existing number, since patients know it, and updates the Business app on the front-desk phone to the latest version.

**Monday, 11 am.** She signs up with a provider, opens the signup window, enters the number and lands in the coexistence path. She confirms the connection from the Business app on the front-desk phone and waits for the success screen. New patient messages now reach the provider's inbox. If that provider is Wasi, one gap matters: replies the front desk sends from the WhatsApp Business app on the phone do not show up in Wasi today, so the team agrees who answers where, as our [same-number guide](/blog/whatsapp-business-app-and-api-same-number) suggests.

**Monday, noon.** She adds a payment method to the Messaging account and submits two Utility templates: report ready, and appointment confirmation.

**Tuesday.** Meta reviews templates within up to 24 hours, so by now both should have a decision. Once they are approved, she can send report-ready messages to up to 250 patients a day who have not written in the last 24 hours, which covers the lab's daily volume.

**Same week.** She starts business verification in Meta Business Suite, because the lab plans a health-camp announcement to 1,500 past patients next month and will need the 2,000 limit first.

## What blocks people, and how do you fix it?

Common failures during connection, with the fix for each.

- **Not a full admin on the business portfolio.** Facebook may refuse to authorise the connection. Ask the portfolio's admin to give your login full admin access, or let them run the signup.
- **The number is still with another provider.** That provider has to release it first. In your Meta business settings, check which partners have access to the WhatsApp account and remove the old provider, or ask them to do it.
- **The number is on personal WhatsApp.** Delete that WhatsApp account first, or choose a number that has never been on WhatsApp.
- **The verification code never arrives.** For a landline, choose the voice call option and switch off call forwarding and IVR. Make sure the number can receive international SMS and calls.
- **The window closed halfway.** Start again and wait for the success screen. If the pop-up does not appear at all, try a private browser window.
- **The display name was declined.** Re-read Meta's guidelines, edit the name and resubmit. After a name change is approved, the number has to be re-registered within 14 days, or the name goes back for review, so ask your provider to finish it.
