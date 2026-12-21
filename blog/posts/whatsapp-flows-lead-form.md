---
{
  "title": "WhatsApp Flows lead form: build one without code, step by step",
  "description": "Build a WhatsApp Flows lead form without code: question types and limits, sending it inside and outside 24 hours, and where every answer ends up.",
  "slug": "whatsapp-flows-lead-form",
  "cluster": "automation",
  "primary_keyword": "whatsapp flows lead form",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: WhatsApp Flows", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/flows"},
    {"title": "Meta: WhatsApp Flows components", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/components"},
    {"title": "Meta: Lifecycle of a Flow", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/lifecycle"},
    {"title": "Meta: Sending a Flow", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/sendingaflow"},
    {"title": "Meta: Flows templates", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/flows-templates"},
    {"title": "Meta: Send messages (customer service windows)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"},
    {"title": "Meta: Templates overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"},
    {"title": "Meta: Template categorization", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization"},
    {"title": "Meta: Pricing on the WhatsApp Business Platform", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"},
    {"title": "WhatsApp Business Platform pricing and rate calculator", "url": "https://whatsappbusiness.com/products/platform-pricing/#rates"},
    {"title": "WhatsApp Business Messaging Policy", "url": "https://whatsappbusiness.com/policy/"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "What is a WhatsApp Flows lead form?", "a": "It is a form built with WhatsApp Flows, Meta's way of building structured interactions inside a chat. The customer taps a button, fills in fields such as name, budget and preferred date without leaving WhatsApp, and submits them once."},
    {"q": "Can I send a WhatsApp Flows form to someone who has not messaged me?", "a": "Not as a plain form message, which is a non-template message allowed only inside the 24-hour customer service window. Outside the window you need an approved template whose button opens the form, and the person must have opted in to hear from you."},
    {"q": "How many questions can a WhatsApp form have?", "a": "Meta allows up to 50 components on one Flow screen. Wasi's form builder caps a form at 20 questions, which is already more than most people will answer on a phone."},
    {"q": "Do I need to write Flow JSON to build a WhatsApp form?", "a": "Meta defines Flows in Flow JSON, but a provider's form builder can write it for you. In Wasi you pick question types and type the questions; Wasi builds the Flow JSON and creates the form on Meta as a draft."},
    {"q": "Where do WhatsApp form answers go?", "a": "In Wasi a submitted form appears in the chat as a message, in the form's Responses list with a CSV download, and, if you map them, in the contact's own fields."}
  ]
}
---
A WhatsApp Flows lead form is a short form that opens inside the chat when a customer taps a button, collects details such as name, budget and preferred visit date, and sends the answers back to your business in one submission. You can build one without code by picking question types in a form builder that writes Meta's Flow JSON for you. Send it as a plain form message within 24 hours of the customer's last message, or as an approved template with a form button after that.

> **Key takeaways**
> - Lead forms are built from Meta's Flow components, and each has its own limit: a short-answer question label can be only 20 characters.
> - A form starts as a draft that can be sent only for testing; publish it before real customers see it.
> - Inside the 24-hour window a form is a non-template message; outside it you need a template whose button opens the form.
> - Map each answer to a contact field so the lead's budget and area sit on the contact, not just in the chat.

## What is a WhatsApp Flows lead form, and why use one?

Meta describes WhatsApp Flows as "a way to build structured interactions for business messaging" and names generating leads among its uses. A Flow is written in Flow JSON, a description of screens and fields that WhatsApp shows to the customer inside the chat.

Compare that with asking one question per message. A chat-based enquiry asks "What is your budget?", waits, asks "Which area?", waits again, and loses people between messages. A form shows the fields together, with dropdowns and date pickers instead of free typing, and the customer submits once. You get clean answers: "₹5-10 lakh" instead of "around 8 or so, depends".

A form is not the right tool for everything. One question ("Which class?") works better as reply buttons, and a conversation where each question depends on the last answer works better as a flow of messages. Use a form when you need four to eight facts from someone who already wants to talk to you.

## Which question types can a lead form use?

Each question is one of Meta's Flow components, and each component has its own limits. Wasi's form builder offers nine question types, stops each question label at its limit as you type, and checks the choices when you save.

| Question type (Wasi label) | Meta component | Longest question label | Choices |
| --- | --- | --- | --- |
| Short answer | TextInput (text) | 20 characters | None |
| Long answer | TextArea | 20 characters | None |
| Email | TextInput (email) | 20 characters | None |
| Phone number | TextInput (phone) | 20 characters | None |
| Number | TextInput (number) | 20 characters | None |
| Date | DatePicker | 40 characters | None |
| Dropdown | Dropdown | 20 characters | 1 to 200, 30 characters each |
| Single choice | RadioButtonsGroup | 30 characters | 1 to 20, 30 characters each |
| Multiple choice | CheckboxGroup | 30 characters | 1 to 20, 30 characters each |

The 20-character label is the limit that catches most people. "What is your monthly budget?" is 28 characters and will not fit a dropdown; "Your budget" will. Put the context in the message that carries the form, and keep each label close to a noun.

Meta allows up to 50 components on one screen and a submit button label of up to 35 characters; Wasi caps a form at 20 questions. Stop well short of that.

## How does a form go from draft to published?

Meta gives every Flow a lifecycle, and it matters for lead forms:

- **Draft.** Meta says a draft Flow "is only able to be sent for testing". In Wasi a new form is created on Meta as a draft, and you can send it from a chat to your own number; the form picker marks it "(draft: test only)".
- **Published.** Publishing lets the form reach real customers. Wasi offers **Publish** on draft forms. If Meta refuses, the Forms list shows "WhatsApp reported:" followed by Meta's reason.
- **Deprecated.** Once a Flow is deprecated, Meta says it "can no longer be sent to real users". In Wasi this is **Retire**, for when a campaign ends.

Meta lets you change a published Flow, which sends it back to Draft, and says messages already sent will not reflect the change. Wasi does not edit published forms: use **Duplicate** to make a new draft, publish that, and retire the old one.

## How do you send the form inside and outside the 24-hour window?

When a customer messages your business, a 24-hour customer service window opens, and each new message from them restarts it. Inside it you can send non-template messages, and a form sent as an interactive message is one of them. It is billed as a **Service** message. At the time of writing (December 2026), each business phone number gets 1,000 free delivered Service messages a month, then pays ₹0.115 per delivered message to Indian numbers, before GST.

Outside the window, only approved template messages can be sent. Meta lets a template carry a Flow button, so the template's text goes out with a button that opens the form. In Wasi that is the **Send anytime** action on a form: choose **Marketing (offers, surveys, lead forms)** or **Utility (about an existing order or booking)**, write the message and the button text, and click **Send for approval**.

Pick the category with care. Meta's rules reserve Utility for non-promotional messages about the customer's own order, account or transaction, or for essential alerts, and a template submitted as Utility that Meta judges to be Marketing is approved as Marketing. By that definition, a form inviting a new enquirer to share their details reads as Marketing, so expect that category. At the time of writing, a delivered Marketing template to an Indian number costs ₹0.8631 at Meta's list rate, before GST.

Either way, message only people who gave you their number and opted in to hear from your business. Our [24-hour window timeline](/blog/whatsapp-24-hour-window) explains exactly when the window opens and closes.

## Worked example: a Pune interior design studio's lead form

An interior design studio in Pune runs an ad on Instagram that clicks to WhatsApp. People who tap it land in the chat with a vague "Hi, I saw your ad". The studio needs six facts before a designer calls: property type, size, budget, rooms, locality and a site visit date.

### The form

Built from **Blank form**, named "Interior enquiry" (only the team sees this), with the form title "Tell us about your home":

1. **Your name**: Short answer, required.
2. **Property type**: Single choice: 1 BHK flat, 2 BHK flat, 3 BHK flat, Villa or row house, Office or shop.
3. **Carpet area (sq ft)**: Number.
4. **Budget**: Dropdown: Under ₹5 lakh, ₹5-10 lakh, ₹10-20 lakh, Above ₹20 lakh, Not decided yet.
5. **Rooms to design**: Multiple choice: Kitchen, Living room, Bedrooms, Bathrooms, Whole home.
6. **Locality in Pune**: Short answer.
7. **Preferred site visit date**: Date, optional.

Every label fits its limit. The submit button reads "Send to our designer".

### What happens when the ad brings someone in

The studio creates a rule under **Automation > Rules** with **A customer arrives from an ad**, which starts a bot flow. The flow's first step is **Send Form**, with the message "Thanks for your interest. Tap below to share a few details, and a designer will call you within one working day." and the button "Open form". The step then waits:

- On **The form is submitted**, an Action step adds the tag "site-visit-lead", and a Notify Team step leaves an internal note on the chat mentioning the sales person and emails them.
- On **Not submitted in time**, set here to two hours, a Send Text step says: "No problem. Reply with a good time to call, and we will ring you."

Because the chat began from an ad that clicks to WhatsApp, Meta's free entry point window can apply. If the person tapped the ad on Android or iOS and the business replies within the customer service window, that reply is free and opens a window that "may remain open for up to 7 days", during which Marketing, Utility, Authentication and Service messages are free.

## Where do the answers end up?

Submitted answers show up in three places in Wasi:

- **The chat.** A message titled "Form submitted: Interior enquiry" lists each question and answer, so the sales person reads it before calling.
- **The form's Responses.** Click the response count on the Forms page to see every submission, newest first, and **Download CSV** for one row per response with labelled columns.
- **The contact.** Choose **Contact fields** on the form and map questions to fields you created under **Settings > Attributes**, for example Budget to a "budget" field and Carpet area to a number field. An answer that does not fit the field's type, such as text into a number field, is skipped rather than saved wrong.

Mapped fields keep the form useful a month later: you can build a segment of everyone whose budget field says ₹10-20 lakh and send them a template about a new project.

## What should a lead form never ask?

- **Sensitive identifiers.** WhatsApp's Business Messaging Policy says not to ask people for full payment card numbers, financial account numbers, personal ID card numbers or other sensitive identifiers. Leave out Aadhaar and PAN numbers.
- **What you will not use.** Every field is one more reason to close the form. If the designer never reads "How did you hear about us?", delete it.
- **Questions that need a conversation.** "Describe your dream home" belongs in the call, not behind a 20-character label.

## How do you build a lead form in Wasi?

1. Open **Forms** and click **New form**. Under **Start from**, choose **Blank form**, or **Lead form** to begin with a name, email, interest and notes, all editable.
2. Fill in **Name (only you see this)** and **Form title (customers see this)**. Add questions with **Add question**, pick each question's type, tick **Required** where needed, and reorder or delete with the arrows and bin. The preview beside the editor follows every change.
3. Set the **Submit button text** and click **Create draft**. Send it to your own number from a chat with **More actions > Send form**, check it on a staff phone, then **Publish** it.
4. Use **Contact fields** to map answers, and **Send anytime** if you will send the form outside the 24-hour window.
5. To send it automatically, add a **Send Form** step to a bot flow and start that flow from a keyword or ad rule. Our guide to [WhatsApp keyword auto reply](/blog/whatsapp-keyword-auto-reply) explains how rules decide when to fire.

For bookings with real time slots, Wasi also has a "Booking with live slots" form, covered in our [clinic appointment reminders guide](/blog/whatsapp-appointment-reminder-for-clinic). Wasi's forms have so far been tested only against a simulated Meta connection, and a check against live WhatsApp is still pending. To try them on your own number, you can [sign up for Wasi](/marketing/signup.html).
