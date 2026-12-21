---
{
  "title": "WhatsApp keyword auto reply: how it works on the Business API",
  "description": "WhatsApp keyword auto reply on the Business API: the three match modes, when a rule stays silent, the 24-hour window and a Madurai tuition centre example.",
  "slug": "whatsapp-keyword-auto-reply",
  "cluster": "automation",
  "primary_keyword": "whatsapp keyword auto reply",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "WhatsApp Business: Automation 101 for the WhatsApp Business app", "url": "https://whatsappbusiness.com/resources/resource-library/automation-101-whatsapp-business-app/"},
    {"title": "Meta: Onboard WhatsApp Business app users (Coexistence)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users"},
    {"title": "Meta: Send messages (customer service windows)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"},
    {"title": "Meta: Templates overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"},
    {"title": "Meta: Pricing on the WhatsApp Business Platform", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"},
    {"title": "WhatsApp Business Platform pricing and rate calculator", "url": "https://whatsappbusiness.com/products/platform-pricing/#rates"},
    {"title": "WhatsApp Business Messaging Policy", "url": "https://whatsappbusiness.com/policy/"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Can the WhatsApp Business app reply automatically to a keyword?", "a": "WhatsApp's own automation guide for the Business app, checked in December 2026, covers greeting and away messages, quick replies, broadcasts and an AI agent. It does not describe a rule that sends a reply you wrote when a customer types a particular word. Keyword rules of that kind run on the WhatsApp Business Platform through a provider."},
    {"q": "What is the difference between whole word, exact and anywhere matching?", "a": "Whole word matches the keyword as a separate word anywhere in the message, so \"fees\" matches \"What are the fees?\". Exact needs the whole message to be the keyword. Anywhere matches the letters even inside a longer word, so \"fee\" also matches \"coffee\"."},
    {"q": "Can a keyword auto reply be sent after 24 hours?", "a": "A keyword reply answers a message the customer has just sent, so it always goes out inside an open customer service window. To contact someone later, after the window has closed, you need an approved template message."},
    {"q": "Are WhatsApp keyword auto replies free?", "a": "A keyword reply is a non-template Service message. At the time of writing (December 2026), Meta gives each business phone number 1,000 free delivered Service messages a month and charges ₹0.115 each after that in India, before GST."},
    {"q": "Do keyword replies work in Tamil?", "a": "Yes. A rule compares text in any script. Add the Tamil word and the common Tanglish spellings as separate rules, since customers type the same word in several ways."}
  ]
}
---
A WhatsApp keyword auto reply is a rule that watches each incoming message for a word or phrase, such as "fees" or "timing", and answers straight away with a reply you wrote or by starting a flow. On the WhatsApp Business Platform the rule runs on your provider's server, so you decide how strictly the keyword must match and what happens next. The reply always goes out inside the 24-hour customer service window that the customer's own message has just opened.

> **Key takeaways**
> - WhatsApp's guide to automating the Business app covers greeting and away messages, quick replies and an AI agent, not rules that send your own reply to a keyword.
> - Pick the match mode per keyword: whole word for most words, exact for one-word poster codes, anywhere only for long, distinctive words.
> - Each message gets at most one automatic reply, and the `*` catch-all answers only what no keyword caught.
> - A keyword reply is a Service message, so it can only answer someone who has just written; later follow-ups need a template.

## How is a keyword auto reply on the API different from the Business app?

WhatsApp's own guide to automating the Business app, checked in December 2026, describes a **greeting message** that welcomes new customers when they message you, an **away message** that tells people when to expect a reply (always, on a schedule or outside business hours) and **quick replies**, saved answers you send yourself by typing "/" in a chat. It also lists broadcasts and an AI agent from Meta. It does not describe a rule that sends a reply you wrote whenever a customer types a particular word.

On the API, your provider receives every incoming message through Meta's webhook, compares the text with your rules and sends the matching reply through the Cloud API. That gives you:

- a different answer for "fees", "timing" and "address";
- a reply that starts a multi-step flow with buttons and questions;
- control over how loosely each keyword matches;
- an on/off switch for each rule.

If you connect an existing Business app number to the API (the setup Meta says is "sometimes referred to as 'Coexistence'"), Meta says greeting and away messages keep working in the app but are not supported through the API. Keep automatic replies on one side, or a customer may get two answers to one message. Our guide to [running the Business app and API on the same number](/blog/whatsapp-business-app-and-api-same-number) covers what else changes.

## Which match mode should you use for each keyword?

The match mode decides how close the customer's message must be to your keyword. In every mode capital letters are ignored and a run of spaces counts as one space. This is how the three modes behave in Wasi, with a keyword an Indian tuition centre or shop actually receives.

| Match mode (as labelled in Wasi) | What must be true | Keyword "fees" matches | Does not match | Best for |
| --- | --- | --- | --- | --- |
| The whole word or phrase appears | The keyword appears as a separate word or phrase anywhere in the message | "What are the fees?", "FEES evlo", "fees for class 10" | "fee details", "feesstructure" | Most keywords: fees, timing, price, address, "batch timing" |
| The message is exactly this keyword | The whole message equals the keyword | "fees", "Fees" | "fees?", "fees pls" | One-word codes you print on posters, such as "ADMISSION" |
| The keyword appears anywhere, even inside a word | The letters appear anywhere, even inside a longer word | "fees", "feesss", "school fees" | "fee" (too short to contain "fees") | Long, distinctive words that customers often type with extra letters |

Three things the table does not show:

- **Whole word treats "fee" and "fees" as different words.** Make a second rule, or pick a word both spellings share.
- **Exact is strict about punctuation.** "fees?" is not "fees". Use it only where you have told people exactly what to type.
- **Anywhere is greedy with short keywords.** "hi" set to anywhere also catches "this", "while" and "which". Wasi warns you when a keyword of one or two characters is set to anywhere: it "will match almost every message".

## When does a keyword rule reply, and when does it stay silent?

A match does not always mean a reply. Wasi decides each message like this:

1. **One automatic reply per message.** Rules are checked in a fixed order, and the first one that acts wins.
2. **How the chat started comes first.** Rules for a new chat, an ad click or a QR code are checked before keyword rules.
3. **Then keyword rules.** If two enabled rules share a keyword, only the newer one ever replies. The rule drawer warns you while you set up the second.
4. **The catch-all `*` comes last.** It answers a message no keyword rule matched, at most once per conversation every 24 hours, so a customer who sends ten unmatched messages gets one holding reply, not ten.
5. **Disabled rules are kept but never reply.** Switch a rule off for a holiday instead of deleting it.

Flows add one more layer. While a contact is in a flow and the flow is waiting for something it recognises, such as a button tap, a typed answer to a question or the form it sent, the flow takes the message and no rule fires. If the customer types something the waiting step does not recognise, a keyword rule can still answer, which is how a word like "agent" gets a reply mid-flow. The `*` catch-all and the new-chat, ad and QR rules never fire in the middle of a flow.

## Does the 24-hour window limit keyword replies?

Rarely. When someone messages a business, a 24-hour customer service window opens, and only inside it may the business send free-form (non-template) messages. A keyword reply always answers a message the customer has just sent, so the window is open at that moment.

The limit bites when you try to stretch a rule into a follow-up. A rule cannot message someone tomorrow, after their window has closed: outside it only approved template messages can be sent, and only to people who opted in. Our [24-hour window timeline](/blog/whatsapp-24-hour-window) shows what opens and resets the window.

On cost, a keyword reply is a **Service message**. At the time of writing (December 2026), Meta gives each business phone number 1,000 free delivered Service messages a month, then charges ₹0.115 per delivered message to Indian numbers, before GST.

## Worked example: a Madurai tuition centre's keyword rules

Picture a tuition centre in Madurai teaching classes 9 to 12, whose WhatsApp enquiries arrive in English, Tamil and Tanglish. A sensible first rule set:

- **Fees (English):** keyword "fees", whole word, starts the "Fee enquiry" flow.
- **Fees (Tamil):** keyword "கட்டணம்", whole word, starts the same flow.
- **Timing:** keyword "timing", whole word, sends a text reply.
- **Location:** keyword "location", whole word, sends the address and a map link.
- **Admission poster:** keyword "ADMIT2027", exact, starts the "Admission" flow. The code is printed on the centre's pamphlet, so people type exactly that.
- **Holding reply:** keyword `*`, sends a text reply.

The timing reply might read: "Class 10 and 12 batches run Monday to Saturday, 6 to 8 am and 5 to 7 pm. Weekend revision batches run Sunday 9 am to 12 noon. Reply ADMIT2027 to start admission, or tell us your class." The holding reply sets an honest expectation: "Thanks for writing to us. A teacher will reply between 10 am and 7 pm, Monday to Saturday." WhatsApp's Business Messaging Policy asks businesses that automate replies to keep "prompt, clear, and direct escalation paths", such as a person, a phone number or a visit, and a line like this is part of that.

The "Fee enquiry" flow asks for the class with buttons, then sends that class's fee and offers a callback. Our guide to [WhatsApp for coaching institutes](/blog/whatsapp-for-coaching-institutes) shows a full enquiry flow of this kind.

The rules leave gaps on purpose. "fees evlo" is caught by the English rule in whole-word mode, but a parent who writes "fee details" reaches only the catch-all. When you see that in your chats, add a "fee" rule pointing at the same flow.

## What are the common mistakes with keyword auto replies?

- **Using opt-out words as keywords.** Wasi records a message that consists only of an opt-out word, such as STOP, as an opt-out from marketing messages. A rule built on such a word would also answer people who have just asked you to stop, so choose other keywords.
- **A rule pointing at a flow that is not active.** The rule drawer flags it: "Flow is draft - this rule does nothing until it is activated".
- **Promising what the rule cannot know.** A fixed reply cannot check seats or confirm a booking. Describe the process, and hand anything else to a person.
- **Never reading the unmatched messages.** The chats the catch-all answered are your list of missing keywords.

## How do you set up a keyword auto reply in Wasi?

Rules live under **Automation > Rules**. Owners, Admins and Managers can create and edit them.

### Step 1: create the rule

Click **New Rule** and give it a **Rule title**, which is not sent to the customer. Under **When**, choose **A message matches a keyword**, type the **Keyword** and pick the **Match** mode from the table above.

### Step 2: choose the action

Under **What happens when this matches**, choose **Send a text reply** and write the **Reply text**, or choose **Start a flow** and pick the flow. The preview shows the reply as a WhatsApp bubble, or names the flow with an **Open flow** button.

### Step 3: switch it on and test

Leave **Enabled** on and click **Save Rule**. From a staff phone, send the keyword the three ways customers will type it. Each row in the Rules table has its own on/off switch and opens the same drawer for editing.

In whole-word mode, Tamil vowel signs count as part of a word, so a Tamil keyword is not matched inside a longer Tamil word. To build these rules on your own number, you can [sign up for Wasi](/marketing/signup.html) and connect it through Meta's Embedded Signup. When a single reply is not enough, a rule can start a flow that sends a [WhatsApp Flows lead form](/blog/whatsapp-flows-lead-form).
