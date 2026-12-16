---
{
  "title": "WhatsApp error 131049: why part of your campaign was held back",
  "description": "WhatsApp error 131049 means Meta held back a marketing message to protect engagement. See why it happens, when to resend and how to plan your next send.",
  "slug": "whatsapp-error-131049",
  "cluster": "campaigns",
  "primary_keyword": "whatsapp error 131049",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    {"title": "Meta: WhatsApp Cloud API error codes", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes"},
    {"title": "Meta: Per-user marketing template limits", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits"},
    {"title": "Meta: WhatsApp Business Platform pricing", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"},
    {"title": "Meta: Template categorisation guidelines", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization"},
    {"title": "Meta: Sending messages, customer service windows and message quality", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"},
    {"title": "Meta: Template quality", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-quality"},
    {"title": "WhatsApp Business Messaging Policy", "url": "https://whatsappbusiness.com/policy/"},
    {"title": "Meta: Marketing Messages API for WhatsApp overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/marketing-messages/overview"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "What does WhatsApp error 131049 mean?", "a": "Meta did not deliver a marketing message 'to maintain healthy ecosystem engagement'. A common cause is WhatsApp's per-user marketing limit, which caps how many marketing templates a person receives from any business, based on their recent read rate and how full their inbox is."},
    {"q": "How long should I wait before resending after error 131049?", "a": "Meta says to wait at least 24 hours before resending to a person who has reached their limit. Excessive retries can make further attempts to that person unavailable for up to 24 hours, and retrying does not guarantee delivery."},
    {"q": "Does error 131049 affect utility or OTP messages?", "a": "Meta describes 131049 as a marketing message that was not delivered. Utility and authentication templates are separate categories, but they must genuinely fit them, or Meta can approve or move them as Marketing."},
    {"q": "Am I charged for a message that failed with error 131049?", "a": "Meta's pricing page says Meta charges only for delivered messages. Check what your account was actually charged in WhatsApp Manager rather than assuming."},
    {"q": "What is error 131066?", "a": "Meta says that starting March 2027 it will return 131066 instead of 131049 when a marketing message is not delivered because of template quality or, for max-price templates, price. 131049 will keep its current meaning."}
  ]
}
---
WhatsApp error 131049 means Meta chose not to deliver one of your marketing messages "to maintain healthy ecosystem engagement". It is not a ban and not a fault in your account. The usual cause is WhatsApp's per-user marketing limit: Meta caps how many marketing templates each person receives from any business, based on how they read and use their inbox. Wait at least 24 hours before resending, and aim your next campaign at people who have recently engaged with you.

> **Key takeaways**
> - 131049 is about the recipient's inbox, not your account. Sends to other people are not affected.
> - Meta says to wait at least 24 hours before resending; excessive retries can block further attempts for up to a day.
> - A customer who replies opens a 24-hour window, and marketing messages sent inside it do not count towards the limit.
> - From March 2027, some held-back marketing messages will return code 131066 instead.

## What does error 131049 actually mean?

When a campaign goes out, every message comes back with a status. For most contacts it moves through sent, delivered and read. For some it comes back as failed, with code 131049 and this text from Meta: "This message was not delivered to maintain healthy ecosystem engagement."

Meta's page on per-user limits explains the main cause. WhatsApp "may limit the number of marketing template messages a WhatsApp user receives from any business". The limit is based on two things: that person's recent marketing message read rate, and how many messages they currently have in their inbox from friends, family and businesses. It adapts automatically as their engagement changes, and Meta does not publish a number.

So 131049 says more about the recipient than about your message. The same template, sent the same minute, can reach one customer and be held back for another. Meta also says a hold-back for one person "does not affect your ability to send marketing messages to other users."

Two details matter for planning:

- **The limit applies to marketing templates.** A template is a pre-approved message WhatsApp lets you send first. It is Marketing, Utility or Authentication, and the category decides both the price and whether this limit applies.
- **A reply changes the picture.** If the customer responds to a marketing message, a 24-hour customer service window starts, and marketing messages sent inside that window do not count towards their limit. Our guide to the [WhatsApp 24-hour window](/blog/whatsapp-24-hour-window) explains how the window opens and closes.

One more case looks similar but is not engagement-related: WhatsApp does not currently deliver marketing templates to people with US (+1) numbers. Marketing sends to them fail whatever their engagement.

## How is 131049 different from other WhatsApp delivery errors?

A failed campaign usually mixes several codes. Treating them all the same wastes money and can hurt your quality. This table sorts the common ones by what Meta says and what to do.

| Code | What Meta says happened | What to do |
| --- | --- | --- |
| 131049 | A marketing message was not delivered, to support a healthy messaging experience | Try later; if it is the per-user limit, wait at least 24 hours |
| 131050 | The person chose to stop receiving marketing messages from your business | Do not retry; stop sending them marketing |
| 131026 | Unable to deliver: not a WhatsApp number, new terms not accepted, or an old app version | Check the number; reach them another way |
| 131047 | More than 24 hours since the person last replied, and you sent a non-template message | Send an approved template instead |
| 131048 | Your number is restricted on how many messages it can send, possibly because many earlier messages were blocked or flagged as spam | Check quality in WhatsApp Manager; pause and review templates and audience |
| 130429 | Cloud API throughput limit reached | Try again later or send less often |

131049 and 131050 look alike in a report but mean very different things. A 131049 contact may receive your next message. A 131050 contact has asked you to stop, and WhatsApp's policy requires you to respect every opt-out.

## Should you resend a message that was held back?

Not straight away. Meta's guidance for the per-user limit is to **wait at least 24 hours** before resending to that person. Meta also limits excessive retries: further attempts to those users "may be unavailable for up to 24 hours", and Meta is clear that retrying "does not guarantee delivery".

Think about what a resend means for the customer too. The limit exists because that person already has a busy inbox or is not reading business messages. Sending the same offer tomorrow changes neither. Before resending, ask:

- Is the offer still relevant tomorrow? A "sale ends tonight" message is not worth resending.
- Has this person replied or read anything from you in recent months? If not, a resend is unlikely to land.
- Could you reach them through a conversation they start? If they write to you, you can follow up inside the window.

On cost, Meta's pricing page says Meta charges only for delivered messages. Confirm what your account was actually charged in WhatsApp Manager.

## What changes in March 2027?

Meta's error code reference says that **starting March 2027**, code 131066 will be returned instead of 131049 when a marketing message is not delivered because of **template quality** or, for max-price templates, **price**. 131049 will continue to mean a message was held back to support a healthy messaging experience. Meta lists 131066 with its Marketing Messages API errors.

In practice:

- If you log delivery errors in your own system (a spreadsheet, a CRM, an n8n workflow), add 131066 now so the new code is not silently dropped.
- Treat 131066 as a signal about the template itself. Meta rates templates partly on read rates and user responses, and a template that keeps scoring low can be paused.

A larger change is further out. Meta's Marketing Messages API reached general availability on 19 November 2025. Accounts created on or after 13 April 2027 cannot send marketing messages through the Cloud API, and from 13 October 2027 the Cloud API stops supporting marketing messages altogether. Utility, authentication and service messages stay on the Cloud API. If marketing campaigns matter to your business, ask your provider how it plans to handle this.

## How much of your campaign was held back? A worked example

The useful number is simple: **messages that failed with 131049 divided by messages sent**, per campaign. Track it over time rather than reacting to one send.

Take an illustrative example. A kurta brand in Jaipur sends a Diwali offer, a Marketing template, to 2,000 contacts. The campaign report shows 360 recipients failed with 131049. (These are example numbers, not a benchmark; your share will differ.)

- Held-back rate: 360 ÷ 2,000 = 18%.
- Delivered or still pending: 1,640.
- Those 360 people did not see the offer, and resending to them the same day would risk blocking further attempts.

Now the useful question: who were the 360? Export the failed recipients and compare them with your reply history. If most have not written to you in months, the fix is not a better template. It is a better audience.

## How do you plan the next campaign so less of it is held back?

There is no setting that switches 131049 off. What you control is who receives marketing, which category each message really belongs in, and how often you send.

### 1. Split your list by recent engagement

Build your main marketing audience from contacts who **replied to you in the last 30 days**, and write to older contacts less often. The limit depends partly on each person's own read rate, so people who engage with business messages are a better bet. Anyone you message inside an open 24-hour window does not count towards their limit for that send.

### 2. Invite replies before you need them

Because a reply opens a window, messages that invite a response help later campaigns. A quick-reply button such as "Show me new arrivals", or a question about the customer's preference, gives engaged customers an easy way to write back.

### 3. Put each message in its true category

An order update, an appointment reminder or a payment receipt is Utility, so this marketing limit does not apply to it. But do not relabel promotions to avoid the limit. Meta counts any template that mixes utility and promotional content as Marketing, and since 9 April 2025 a Utility submission that Meta decides is Marketing is approved as Marketing. Approved templates are re-checked too. Our post on [Utility templates changed to Marketing](/blog/whatsapp-utility-template-changed-to-marketing) covers what to do when that happens.

### 4. Send less often to the same people

Meta's guidance for high-quality messages includes making them personal and useful and avoiding too many messages a day. Marketing that people ignore drags down read rates, and blocks, reports and mutes count against your quality.

### 5. Watch the messaging limit as well

131049 is per person; your messaging limit applies to your whole business portfolio. A large campaign can run into both. See [the 250-a-day messaging limit explained](/blog/whatsapp-business-api-limit-250-per-day).

## How Wasi helps you see and plan around 131049

Wasi translates the code into plain words in each campaign's report: "Not delivered - Meta's own spam-prevention system held this back to protect delivery for everyone." Open **Campaigns**, then **View** on a campaign, to see every recipient with a reason and filter to the failed ones. Owners, Admins and Managers can use **Export failed (CSV)** to download them with Name, Phone, Status, Timestamp and Reason columns. **Analytics > Message** has a "Why did some messages not reach people?" chart.

For the next send, **Campaigns > New campaign > By Segment** has three buttons: **Replied in last 7 days**, **Replied in last 30 days** and **Replied in last 90 days**. Each one creates or reuses that segment and shows how many contacts are in it. The segment builder also has a **Last reply** condition that takes any number of days from 1 to 365.

Before launch, the **Recipients** list on the Review step shows "Sending to X of N contacts" and rates each contact **Likely**, **Unsure** or **Unlikely**, with a reason. For a Marketing template, a contact held back before is marked Unlikely with the note "Meta held back a marketing message to them on [date]; no reply since." Unlikely contacts start unticked, and unticked contacts are left out. The rating is a rule based on reply history, opt-in and past hold-backs, not a delivery prediction, and Wasi does not retry held-back messages for you. If you want this view for your own campaigns, you can [sign up for Wasi](/marketing/signup.html).

## Checklist before your next marketing campaign

- [ ] Work out last campaign's 131049 rate: failures divided by messages sent.
- [ ] Do not resend to held-back contacts within 24 hours; drop time-bound offers entirely.
- [ ] Stop marketing to contacts who returned 131050; they asked you to stop.
- [ ] Build the main audience from contacts who replied in the last 30 days.
- [ ] Check every template's category; keep promotions in Marketing.
- [ ] Add a reply prompt or quick-reply button to start conversations.
- [ ] Space out marketing sends to the same people.
- [ ] Add 131066 to any error tracking before March 2027.
