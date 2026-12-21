---
{
  "title": "WhatsApp STOP and unsubscribe requests: how to handle them",
  "description": "How to handle WhatsApp STOP and unsubscribe requests: what WhatsApp's policy asks for, typed STOP versus WhatsApp's own setting, and opting back in.",
  "slug": "whatsapp-stop-unsubscribe",
  "cluster": "compliance",
  "primary_keyword": "whatsapp stop unsubscribe",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "WhatsApp Business Messaging Policy (opt-out rule, best practices for opt-in)", "url": "https://whatsappbusiness.com/policy/"},
    {"title": "Meta: Get opt-in for WhatsApp", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in"},
    {"title": "Meta: Marketing templates (user preferences for marketing messages)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates"},
    {"title": "Meta: user_preferences webhook reference", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/user_preferences"},
    {"title": "Meta: Template components (quick reply buttons)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components"},
    {"title": "Meta: Cloud API error codes (131050)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes"},
    {"title": "Digital Personal Data Protection Act, 2023 (Gazette copy, MeitY), section 6", "url": "https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Does WhatsApp automatically stop messages when a customer replies STOP?", "a": "A typed STOP reaches your business as an ordinary message, and WhatsApp's Business Messaging Policy says you must respect the request. Your system, or your provider, has to record it and stop sending marketing to that person."},
    {"q": "What is WhatsApp error 131050?", "a": "Meta returns 131050 when the person has used WhatsApp's own setting to stop marketing messages from your business. The API accepts the request but does not deliver the message. Meta says not to retry."},
    {"q": "How does a customer opt back in after replying STOP?", "a": "The customer has to ask, for example by replying START. In Wasi only the contact's own reply lifts an opt-out; staff, CSV imports and the API cannot switch marketing back on for them."},
    {"q": "Can I still send order updates to someone who replied STOP?", "a": "In Wasi an opt-out blocks Marketing templates, while Utility templates and replies inside the 24-hour window can still be sent. If the person asked you to stop all messages, stop those too: the policy covers requests to discontinue communications, not only offers."}
  ]
}
---
When a customer replies STOP or "unsubscribe" on WhatsApp, stop sending them marketing messages and keep them stopped until they ask to come back. WhatsApp's Business Messaging Policy says businesses "must respect all requests (either on or off WhatsApp) by a person to block, discontinue, or otherwise opt out of communications from you via WhatsApp". A typed STOP reaches you as an ordinary message, so your system has to catch it; WhatsApp also gives users its own setting to stop marketing from your business, which shows up as error 131050.

> **Key takeaways**
> - Customers unsubscribe in two ways: typing a word like STOP, or using WhatsApp's own **Offers and announcements** setting. Handle both.
> - Match the whole message, not a word inside it, or "don't stop my delivery" opts someone out by mistake.
> - An opt-out should be sticky: only the customer can reverse it, for example by replying START.
> - Keep a dated record of every opt-out and opt-in, with the message that caused it.

## What does WhatsApp's policy ask for?

The Business Messaging Policy (last updated 23 September 2026, checked in December 2026) and Meta's opt-in guidance add up to three practical rules:

- **The channel does not matter.** The policy covers requests made "either on or off WhatsApp". A customer who says "no more WhatsApp offers" on a call, at the counter or by email has opted out as much as one who types STOP.
- **Make opting out easy.** Under its best practices for opt-in, the policy asks businesses to "Provide clear instructions for how people can opt out of receiving specific categories of messages or calls, and honor these requests", and to keep opt-in and opt-out flows "clear and intuitive for users".
- **Ignoring it costs you.** Meta's opt-in page notes that people can stop marketing messages from a business, block it or report it, and that Meta rate-limits businesses whose quality stays low for a sustained period.

## What are the two ways a customer can unsubscribe?

They look similar to the customer. They reach you in completely different ways.

| | Typed reply (STOP, Unsubscribe, a button) | WhatsApp's Offers and announcements setting |
| --- | --- | --- |
| What the customer does | Sends a message or taps a quick-reply button | Uses a setting inside WhatsApp to stop marketing from your business |
| What you receive | An ordinary incoming message | A `user_preferences` webhook with `value` set to `stop`, if you subscribe to it |
| Your next marketing send | Delivered, unless your own system blocks it | Accepted by the API but not delivered: status `failed`, code 131050 |
| What it covers | Whatever the customer meant; usually offers | Marketing template messages |
| How it is reversed | The customer opts back in, for example with START | The customer resumes in the setting; the webhook arrives with `value` set to `resume` |

The same setting also lets people mark your marketing as **Interested** or **Not interested**. Meta says "Not interested" can affect per-user marketing limits between you and that person, but it does not trigger the webhook; only stop and resume do. For 131050, Meta's advice is direct: "Do not retry sending messages to this user as they will not be received."

## Which messages should count as STOP?

**Match the whole message.** Wasi recognises common opt-out words such as STOP and UNSUBSCRIBE when they are the entire message, ignoring capitals and trailing punctuation. "STOP", "stop." and "Unsubscribe" count. "Please don't stop the delivery" does not. A false opt-out silently cuts off someone who never asked, so precision is the safer choice, and anything the list misses is caught by a person reading the inbox.

**Check how your customers actually say it.** Customers write "no more messages", "remove my number" or the same idea in Tamil or Hindi. Search your inbox after each campaign and mark those contacts opted out by hand.

**Give people a button.** Meta's template guide calls a quick-reply button that lets customers opt out of marketing "a common use case". When a customer taps a quick-reply button, WhatsApp sends you the button's text, and Wasi checks it like a typed reply. Label the button exactly **STOP** or **Unsubscribe**. A longer label such as "Unsubscribe from promos" is a valid button, but Wasi will not treat it as an opt-out.

## What should happen after a contact opts out?

Recording the opt-out is half the job. Every path that can send marketing has to respect it. In Wasi, when a matching reply or button tap arrives:

1. The message lands in Chat like any other, and the contact's **Opt-In Status** (Contacts > the contact) changes to Opted out, with its source and date.
2. A consent record is written with the message that caused it, shown in the contact's activity as "Consent changed".
3. Any sequence the contact is in stops at once.
4. Marketing templates to that contact are refused everywhere: campaigns skip them, the inbox refuses the send, and the Hub API answers `409` with code `contact_opted_out`.

Staff can also mark a contact opted out from the same panel, for requests made by phone, email or in person. Wasi keeps the opt-out record, so a contact who said STOP is not sent Marketing again.

Two limits are worth knowing. First, Wasi does not yet act on Meta's `user_preferences` webhook. If someone uses the Offers and announcements setting, your next marketing send to them fails with 131050, which Wasi shows in the campaign's detail view as "This contact has opted out of marketing messages." Their contact status does not change by itself, so mark them opted out from the contact panel.

Second, the opt-out covers Marketing templates. Utility templates (an order update, a report-ready notice) and replies inside the 24-hour window can still be sent. If a customer clearly asks for no messages at all, honour that too, because the policy speaks of requests to "discontinue" communications, not only promotions.

Wasi does not send a confirmation automatically. If you want one, add a keyword rule under Automation > Rules > **New Rule** with the keyword `stop`, set to match when "The message is exactly this keyword", and a short text reply such as "You won't receive offers from us any more. Reply START if you change your mind." The opt-out is recorded before rules run, and the reply goes inside the window the customer's message just opened.

## How does a contact opt back in?

Only the contact can do it. Nobody else can switch marketing back on for an opted-out contact: not a staff member, not a CSV import with an opt-in column, not your own software through the API. In Wasi, the contact panel says "Opted-out contacts can only opt back in themselves (e.g. replying START) - this can't be overridden here." An API call recording an opt-in for them returns `contact_opted_out`.

When the contact replies START as the whole message, Wasi records a new opt-in with the date and the message, and Marketing templates can reach them again.

If your website or store also collects consent, the Hub API keeps the two in step: `POST /api/v1/contacts/consent` with `"status": "opted_out"` records an opt-out collected elsewhere, and `GET /api/v1/contacts` returns each contact's `opt_in_status`. The `message.received` webhook carries the STOP text if your own CRM needs to mirror it.

## Worked example: a Chennai saree brand's festive campaign

A saree brand in Chennai sends a Deepavali offer to customers who bought during last year's festive season.

- **Before sending.** The Marketing template ends with the footer "Reply STOP to stop offers" and one quick-reply button labelled STOP. The footer is well inside Meta's 60-character limit.
- **During the campaign.** Replies arrive over the evening: "STOP", "Unsubscribe", a few button taps, and one "Stop sending me these please". The first three opt out automatically. The last is not an exact match, so the person on inbox duty marks that customer opted out from the contact panel.
- **The next day.** The campaign's detail view lists a handful of failures with "This contact has opted out of marketing messages." These customers used WhatsApp's own setting. The team marks each one opted out, so the next campaign's review step lists them as "will be skipped" before launch.
- **Pongal, in January.** One customer who opted out writes "START" after seeing the shop's Instagram post. She is opted in again, with the date and her message on record, and receives the Pongal offer.

Nothing in this flow depends on someone remembering who said no. The record does it.

## What about India's DPDP Act?

This is a pointer, not legal advice. Section 6(4) of the Digital Personal Data Protection Act, 2023 gives a person the right to withdraw consent "at any time, with the ease of doing so being comparable to the ease with which such consent was given". Section 6(6) says that after withdrawal the business must, "within a reasonable time", stop processing that person's personal data, unless the Act or another law requires or authorises it. Ask your own adviser how the Act and its Rules apply to your business.

## A checklist for your opt-out setup

- Every Marketing template says how to opt out, in the footer or with a quick-reply button labelled exactly STOP.
- Opt-out matching uses whole messages, and someone reviews replies the list does not catch.
- Opt-outs made by phone, email or at the counter are marked by hand the same day.
- Contacts that fail with 131050 are marked opted out.
- Nobody but the customer can reverse an opt-out.
- You can show, for any contact, when they opted in or out and why.

Our [guide to the WhatsApp 24-hour window](/blog/whatsapp-24-hour-window) explains which messages need a template and which can go as replies, and the [WhatsApp error 131049 guide](/blog/whatsapp-error-131049) covers the other common reason a marketing message never arrives. To see STOP and START handling on your own number, you can [create a Wasi account](/marketing/signup.html).
