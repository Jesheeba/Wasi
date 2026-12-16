---
{
  "title": "WhatsApp for coaching institutes: from enquiry to fee reminder",
  "description": "WhatsApp for coaching institutes, step by step: enquiry flows, fee reminder and result templates, Meta's message categories and a monthly cost example.",
  "slug": "whatsapp-for-coaching-institutes",
  "cluster": "industry",
  "primary_keyword": "whatsapp for coaching institutes",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    {"title": "Meta: Pricing on the WhatsApp Business Platform", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"},
    {"title": "WhatsApp Business Platform pricing and rate calculator", "url": "https://whatsappbusiness.com/products/platform-pricing/#rates"},
    {"title": "Meta: Template categorization", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization"},
    {"title": "Meta: Templates overview (parameter formats)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"},
    {"title": "Meta: Template review (rejection reasons)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review"},
    {"title": "Meta: Send messages (customer service windows)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"},
    {"title": "Meta: Interactive reply buttons messages", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages"},
    {"title": "Meta: Interactive list messages", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages"},
    {"title": "Meta: Messaging limits", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits"},
    {"title": "Meta: Getting opt-in for WhatsApp", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in"},
    {"title": "WhatsApp Business Messaging Policy", "url": "https://whatsappbusiness.com/policy/"},
    {"title": "Meta: Click-to-WhatsApp ads", "url": "https://developers.facebook.com/documentation/ads-commerce/marketing-api/ad-creative/messaging-ads/click-to-whatsapp"},
    {"title": "Digital Personal Data Protection Act, 2023 (Gazette of India), sections 2(f) and 9 and the Schedule", "url": "https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf"},
    {"title": "PIB backgrounder on the DPDP Rules, 2025 (phased compliance)", "url": "https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Is a fee reminder on WhatsApp a Utility or a Marketing message?", "a": "A reminder that only tells a parent what is due for their own child, with no offer in it, fits Meta's Utility definition. Add a discount or a new-batch pitch and Meta treats it as Marketing, which costs more."},
    {"q": "How much does WhatsApp cost a coaching institute with 300 students?", "a": "In our illustrative month of 2,240 messages, Meta's charges come to about ₹413 at India list rates at the time of writing (December 2026), before GST. The software you send through, such as Wasi's Growth plan at ₹2,999 a month, is a separate cost."},
    {"q": "Can a coaching institute send WhatsApp messages to students who are minors?", "a": "India's DPDP Act treats anyone under 18 as a child and requires verifiable consent from a parent before a child's personal data is processed. Collect the parent's number and opt-in on the admission form, send fee and result messages to the parent, and take legal advice on how the Act applies to you."},
    {"q": "Why did my fee reminder broadcast stop at 250 parents?", "a": "A new business portfolio can reach only 250 unique people outside a customer service window in any moving 24 hours. Split the send across two days, or complete business verification, one of the paths to the 2,000 tier."},
    {"q": "Do I need the WhatsApp Business API, or is the free app enough for a coaching centre?", "a": "The free app works for a handful of chats on one phone. Once several counsellors answer enquiries and you send fee reminders to hundreds of parents, you need the API for approved templates, plus a provider's shared inbox and automation."}
  ]
}
---
A coaching institute should use WhatsApp at every stage of the student journey: answer enquiries while the 24-hour customer service window is open, follow up later only with an approved template, and send admission, timetable, fee and result messages as Utility templates that contain no offers. In our worked example, a 300-student institute's Meta charges come to about ₹413 a month at December 2026 India rates, before GST.

> **Key takeaways**
> - Replies to a student or parent who wrote to you in the last 24 hours are Service messages; anything you start after that must be an approved template.
> - Fee, timetable and result messages stay Utility only while they contain nothing promotional.
> - One promotional send to 300 people costs more than a month of Utility messages to the same families.
> - India's DPDP Act treats anyone under 18 as a child, so get the parent's consent and send money and marks messages to the parent.

## What does the student journey look like on WhatsApp?

A counsellor's personal phone breaks in the first admission rush. The fix is to treat each stage as a different kind of message. Meta puts every business message in a **category**, which decides both when you may send it and what it costs. Template messages (pre-approved messages WhatsApp lets you send first) are Marketing, Utility or Authentication. Free-form replies inside an open customer service window are Service messages. Here is the journey for a NEET and JEE centre.

| Stage | Who writes first | Meta category | Where it lives in Wasi |
| --- | --- | --- | --- |
| Enquiry ("what are the fees?") | Student or parent | Service, inside the 24-hour window | Automation > Rules starting a flow with Send Buttons and Capture Reply |
| Counselling and demo class | Student, then you | Service while the window is open; a Marketing template after it closes | Forms (a booking form with live slots), a Notify Team step, chat assignment |
| Admission confirmed | You | Utility template | Send from Chat; an Add Tag action marks the batch |
| Timetable, exam schedule and batch changes | You | Utility template | Campaigns to the batch tag |
| Attendance and absence alerts | You | Utility template | The Hub API from your attendance software, or a campaign from an exported list |
| Fee reminders | You | Utility template | Campaigns to a "fee due" tag, or the Hub API |
| Test results | You | Utility template | Contacts > Import CSV with the marks, then a campaign |
| New batch or crash-course offers | You | Marketing template | Campaigns to "Replied in last 30 days"; Sequences for a series |

Two rules sit under this table. The **24-hour customer service window** opens when the student or parent messages you, and each new message restarts it; once it closes, only an approved template goes through (the [24-hour window timeline](/blog/whatsapp-24-hour-window) covers the edge cases). And you may message only people who opted in, window or not.

## How do you answer enquiries when no counsellor is online?

Because the student writes first, everything you send back is a Service reply, so you can use reply buttons and lists, which work only while the window is open.

### Step 1: catch the first message

Open **Automation > Rules > New Rule**. A rule can start on a keyword (matched as a whole word, exactly, or anywhere in the message), on a new chat, or on the prefilled text of a QR code printed on your pamphlet.

### Step 2: ask what they want

In **Automation > Flows > New Flow**, begin with a Send Buttons step: NEET, JEE, Foundation (Class 9-10). Meta allows up to 3 reply buttons per message, each label up to 20 characters. For more courses, use a Send List step, which holds up to 10 rows.

### Step 3: capture the details

Add a **Capture Reply** step for each question, such as "Which class are you in?" and "Which area of Coimbatore do you live in?". Each answer is saved to a contact field you create under Settings > Attributes. A reply that does not fit the field's type, such as text typed into a number field, is skipped and the flow carries on, so nobody gets stuck. Capture Reply stores text only, not photos of mark sheets.

### Step 4: hand over to a person

Finish with a Notify Team step. In the morning a counsellor takes the chat in the shared inbox and finds the course, class and area already filled in. For messages no keyword matches, a catch-all `*` rule can send a short holding reply; Wasi sends it at most once per conversation every 24 hours.

Enquiries from ads that click to WhatsApp carry a bonus: replying within the window to someone who came from such an ad on Android or iOS opens a free entry point window that may stay open for up to 7 days, in which Marketing, Utility, Authentication and Service messages are free.

## Which templates does an institute need?

Meta defines Utility strictly: non-promotional, and either specific to the person (their admission, their fee, their child's result) or something they asked for. Mix in an offer and it counts as Marketing. Since 9 April 2025, Meta approves a misfiled Utility template as Marketing instead of rejecting it, and it re-checks approved templates later, so "pay before the 5th and get 10% off" belongs in a template of its own. If it has already happened, see [why a Utility template gets changed to Marketing](/blog/whatsapp-utility-template-changed-to-marketing).

The examples use **named parameters** such as `{{student_name}}`: lowercase letters and underscores, each needing a sample value when you submit. None starts or ends with a variable, and the rupee sign sits outside the braces, because both mistakes are on Meta's list of rejection reasons. Sunrise Academy is a made-up name.

Admission confirmation, to the parent (Utility):

```text
Dear parent, {{student_name}} has been admitted to the {{course_name}} batch at Sunrise Academy. Classes begin on {{start_date}} at our Gandhipuram centre. Reply to this message if you have any questions about the timetable or the study material.
```

Fee reminder, to the parent (Utility):

```text
Dear parent, this is a reminder that the {{month_name}} fee of ₹{{amount}} for {{student_name}} is due on {{due_date}}. You can pay at the front office or using the link your counsellor shared. Please ignore this message if you have already paid.
```

Test result, to the parent (Utility):

```text
Dear parent, the marks for {{student_name}} in the {{test_name}} mock test are ready: {{score}} out of {{max_score}}. The faculty has added notes on the questions that were missed, and the answer sheet can be collected from the centre this week.
```

Demo class follow-up after the window has closed (Marketing):

```text
Hello {{contact_name}}, thank you for asking about our {{course_name}} course last week. A free demo class runs this Saturday at 10 am at our Gandhipuram centre. Reply YES and we will hold a seat for you.
```

Wasi's Create Template dialog checks these formatting rules as you type, but it cannot predict Meta's category decision, so check the category after review.

## How do you send fee reminders and results to the right people?

Wasi does not connect to fee, attendance or LMS software, so there are two routes.

**From a spreadsheet.** Export the parents with dues from your fee register. In **Contacts > Import CSV**, choose which column fills which contact field (student name, amount, due date) and add a tag such as `fee-due-feb` to everyone in the file. Then create a campaign with the fee reminder template for that tag. The campaign wizard maps each `{{variable}}` to a source, starting with a contact field of the same name, and warns you when a source does not fit the variable's name, so a reminder reading "fee for 9190..." shows up in the Review step instead of on 300 phones. Results work the same way.

**From your own software.** If your fee or attendance system can make an HTTP call, it can send the same approved template through Wasi's Hub API, described in the [API reference](/developers), either directly or through an automation tool such as n8n.

One Meta limit catches institutes in their first month. A new business portfolio can reach only **250 unique people** outside a customer service window in any moving 24 hours, so reminders to 300 parents on the 1st will not all go through. Split them across two days, or complete business verification, one of three paths to the 2,000 tier. The [explainer on the 250-a-day limit](/blog/whatsapp-business-api-limit-250-per-day) covers the other two.

Sequences (**Automation > Sequences**) suit promotions instead: up to 20 approved templates with waits between them, inside an India-time send window, stopping as soon as a contact opts out. They run from when someone joins, not on a due date.

## What will WhatsApp cost a 300-student institute?

An illustration, not a quote. The rates are Meta's India list rates from WhatsApp's own rate tool at the time of writing (December 2026), before GST: ₹0.8631 per delivered Marketing message and ₹0.115 per Utility message. Service messages are also ₹0.115, but the first 1,000 delivered Service messages each month are free for every business phone number. Meta charges per delivered message, and messages students and parents send you are never charged.

| Message | Per month | Category | Rate (₹) | Monthly (₹) |
| --- | --- | --- | --- | --- |
| Replies to about 150 enquiries | 600 | Service | inside the 1,000 free | 0.00 |
| Admission confirmations | 40 | Utility | 0.115 | 4.60 |
| Batch updates, 2 per student | 600 | Utility | 0.115 | 69.00 |
| Fee reminders, plus 100 second reminders | 400 | Utility | 0.115 | 46.00 |
| One mock test result per student | 300 | Utility | 0.115 | 34.50 |
| New-batch announcement to past enquirers | 300 | Marketing | 0.8631 | 258.93 |
| **Total** | **2,240** | | | **413.03** |

Utility messages sent inside an open window have been charged again since 1 October 2026, so every one counts here. We have not confirmed how GST applies. The single Marketing send costs ₹258.93, more than the ₹154.10 for all four Utility lines together: the clearest money argument for keeping reminders free of offers.

Software is a separate line. Wasi's Growth plan is ₹2,999 a month, and Meta bills its message charges to your own WhatsApp account, with no markup from Wasi. For a larger institute, the [worked monthly bills for Indian businesses](/blog/whatsapp-business-api-cost-per-month-india) show how the total moves.

## How do you handle consent when students are under 18?

WhatsApp's rule comes first: message only people who gave you their number and agreed to hear from your institute, and stop whenever someone asks, on WhatsApp or off it. The opt-in must name your institute and say clearly that the person is agreeing to messages.

India's Digital Personal Data Protection Act, 2023 adds rules that weigh more heavily on coaching centres than on most businesses:

- Anyone who has not turned 18 is a "child" (section 2(f)).
- Before processing a child's personal data, you must get verifiable consent from a parent or lawful guardian (section 9(1)). How that consent is verified is left to the Rules.
- You may not track, behaviourally monitor or target advertising at children (section 9(3)), though the Rules can exempt some classes of business and purposes.
- Breaching these duties can attract a penalty of up to ₹200 crore under the Act's Schedule.

The DPDP Rules, 2025 come into force in phases, so take legal advice on what applies to you and from when; this is general information, not legal advice. Sensible practice meanwhile:

- Put the WhatsApp opt-in on the admission form as its own unticked line, signed by the parent and naming your institute.
- Send fees, marks and attendance to the parent's number, and ask the parent before adding a student's own number, even for timetable updates.
- Send promotions to the parent too, and keep marks and fee amounts out of groups.
- Record when and how each opt-in was given. Wasi keeps a marketing-consent status on every contact and never sends a Marketing template to a contact marked opted out.

When your admission form and templates are ready, [sign up for Wasi](/marketing/signup.html), connect your institute's number through Meta's Embedded Signup, and build the enquiry flow before the next admission season.
