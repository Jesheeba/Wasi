---
{
  "title": "WhatsApp appointment reminders for clinics: templates and timing",
  "description": "WhatsApp appointment reminders for clinics: four Utility templates, a timing schedule, the cost per reminder in India and what to keep out of messages.",
  "slug": "whatsapp-appointment-reminder-for-clinic",
  "cluster": "industry",
  "primary_keyword": "whatsapp appointment reminder for clinic",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    {"title": "Meta: Template categorisation guidelines", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization"},
    {"title": "Meta: Templates overview (parameter formats)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"},
    {"title": "Meta: Template review", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review"},
    {"title": "Meta: WhatsApp Business Platform pricing", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"},
    {"title": "WhatsApp Business: platform pricing and rate calculator", "url": "https://whatsappbusiness.com/products/platform-pricing/#rates"},
    {"title": "Meta: Sending messages and customer service windows", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"},
    {"title": "Meta: Get opt-in for WhatsApp", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in"},
    {"title": "WhatsApp Business Messaging Policy", "url": "https://whatsappbusiness.com/policy/"},
    {"title": "Digital Personal Data Protection Act, 2023 (Gazette copy, MeitY)", "url": "https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf"},
    {"title": "PIB backgrounder on the DPDP Rules, 2025", "url": "https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Is a WhatsApp appointment reminder a Utility or Marketing template?", "a": "A reminder about a patient's own booked appointment fits Meta's Utility category, as long as it stays non-promotional. Adding an offer or a health camp promotion makes it Marketing."},
    {"q": "How much does a WhatsApp appointment reminder cost in India?", "a": "At the time of writing (December 2026), Meta's India list rate for a delivered Utility message is ₹0.115, before GST. Your WhatsApp provider's subscription is separate."},
    {"q": "When should a clinic send appointment reminders on WhatsApp?", "a": "A common schedule is a confirmation at booking, a reminder the evening before, and a short same-day reminder about two hours ahead. Meta sets no timing rule, so avoid late-night sends and adjust to your no-show pattern."},
    {"q": "Can a clinic send lab reports on WhatsApp?", "a": "We suggest sending only a notice that results are ready, with a link to a secure portal or a request to contact the clinic. Keep test names and results out of the message, since phones are often shared."},
    {"q": "Do patients need to opt in to WhatsApp reminders?", "a": "Yes. WhatsApp's policy allows businesses to message only people who gave their number and opted in to messages from that business, and India's DPDP Act sets its own consent rules."}
  ]
}
---
A clinic's WhatsApp appointment reminders work best as three short Utility template messages: a confirmation when the appointment is booked, a reminder the evening before, and a same-day reminder about two hours ahead. Each names the patient, doctor, date and time, offers an easy way to confirm or reschedule, and says nothing about the reason for the visit. At the time of writing (December 2026), each delivered Utility message to an Indian number costs ₹0.115 at Meta's list rate, before GST.

> **Key takeaways**
> - Reminders about a patient's own appointment are Utility templates; any offer or promotion turns them into Marketing, which costs more.
> - Use named variables such as {{patient_name}} and {{appointment_time}}, give each a sample value, and allow up to 24 hours for Meta's review.
> - Three reminders per appointment cost about ₹0.35 at Meta's list rate; in our example, one health-tips broadcast costs more than a month of reminders.
> - Keep diagnoses, test names and results out of messages, and collect clear opt-in.

## Which template category should a clinic use for reminders?

A template message is a pre-approved message WhatsApp lets you send at any time, including outside the 24-hour window that opens when a patient writes to you. Every template is Marketing, Utility or Authentication, and the category sets the price.

Meta's rule for **Utility** is that a message must be non-promotional and either specific to or requested by the user (their appointment, order or account) or essential to them. A reminder about a patient's own booked visit fits. Three things push a clinic message into **Marketing**:

- An offer or promotion anywhere in the text, even one line about a health-check package. Meta treats mixed content as Marketing.
- Content too vague to tell what it is about.
- A generic feedback request. Meta says a survey must refer to a specific order or interaction to count as Utility.

Meta also re-checks approved templates and can move a Utility template to Marketing, normally with a day's notice. Our guide on [Utility templates changed to Marketing](/blog/whatsapp-utility-template-changed-to-marketing) shows a clinic reminder rewritten to stay Utility and what to do if yours is moved.

## What should the reminder templates say?

Here are four templates a clinic can submit. They use **named variables** (lowercase letters and underscores), which Meta supports, and none starts or ends with a variable. Every variable needs a sample value when you submit, for example `patient_name` = Priya, `doctor_name` = Dr. Ramesh, `appointment_date` = Tue, 16 Dec, `appointment_time` = 5:30 pm.

### 1. Booking confirmation (Utility)

```
Header: Appointment booked

Hello {{patient_name}}, thank you for booking with {{clinic_name}}. Your appointment with {{doctor_name}} is on {{appointment_date}} at {{appointment_time}}. If you have reports or prescriptions from an earlier visit, please carry them with you. To change or cancel this booking, reply to this message.
```

### 2. Evening-before reminder (Utility, with buttons)

```
Header: Appointment tomorrow

Hello {{patient_name}}, this is a reminder of your appointment with {{doctor_name}} tomorrow, {{appointment_date}}, at {{appointment_time}}. Please tap Confirm if you are coming, or tap Reschedule and our front desk will help you choose another time.

Quick-reply buttons: Confirm | Reschedule
```

### 3. Same-day reminder (Utility)

```
Hello {{patient_name}}, your appointment with {{doctor_name}} is today at {{appointment_time}}. Our clinic is at {{clinic_address}}. If you are running late, please reply to this message so our team can adjust the queue for you.
```

### 4. Follow-up visit due (Utility)

```
Hello {{patient_name}}, {{doctor_name}} asked us to remind you that your follow-up visit is due on {{followup_date}}. Please reply with a time that suits you, or call the clinic, and our team will book it for you.
```

Notice what is missing: the specialty, the procedure, the test, the reason for the visit. "Your appointment with Dr. Ramesh" is enough. Meta's review can take up to 24 hours, so submit templates a few days before you plan to switch reminders on.

## When should each reminder go out?

Meta sets no rule on timing. The schedule below is a sensible starting point for an Indian outpatient clinic; adjust it to your own no-show pattern.

| Message | When to send (IST) | Category | Meta list rate per delivered message* |
| --- | --- | --- | --- |
| Booking confirmation | Right after the booking is made | Utility | ₹0.115 |
| Evening-before reminder | About 24 hours ahead; for morning slots, by 7 pm the previous evening | Utility | ₹0.115 |
| Same-day reminder | About 2 hours before the slot | Utility | ₹0.115 |
| Follow-up visit due | On the date the doctor set, between 10 am and 6 pm | Utility | ₹0.115 |
| Feedback request | The day after the visit | Marketing if generic; Utility only if it asks about that visit | ₹0.8631 (Marketing) |
| Monthly health tips | Once a month, to patients who opted in to updates | Marketing | ₹0.8631 |

*At the time of writing (December 2026), messages to Indian numbers, before GST.

Three practical rules sit on top of the table:

- **Stop the ladder once a patient confirms.** If they tapped Confirm last night, the same-day message can still help with directions, but do not ask them to confirm again.
- **Cancel reminders for cancelled appointments.** A reminder for a slot the patient already cancelled is worse than no reminder.
- **Track confirmations, not just deliveries.** A delivered reminder is not a confirmed patient. Have the front desk act on every Reschedule tap the same day.

## How much do WhatsApp reminders cost a clinic each month?

Meta has charged per message since 1 July 2025, and Meta charges only for delivered messages from your business to the patient; messages patients send you are never charged. Since 1 October 2026, Utility templates are charged even when sent inside an open 24-hour window. Your front desk's free-form replies are service messages: the first 1,000 a month per number are free, and each one after that costs ₹0.115.

An illustrative example for a two-doctor clinic in Salem:

- 30 appointments a day, 26 working days: **780 appointments a month**.
- Three Utility reminders each: 780 × 3 = **2,340 messages**.
- At ₹0.115 each (list rate, December 2026): 2,340 × ₹0.115 = **₹269.10 a month**, or about ₹0.35 per appointment.

Now compare one Marketing broadcast. A monthly health-tips message to 1,500 opted-in patients at ₹0.8631 costs 1,500 × ₹0.8631 = **₹1,294.65**, nearly five times a full month of reminders. Reminders are cheap; promotions are where the bill grows.

These are Meta's charges only, before GST. Your WhatsApp software subscription is separate; our breakdown of [WhatsApp Business API cost per month in India](/blog/whatsapp-business-api-cost-per-month-india) puts both together for a clinic.

## What should a clinic never put in a WhatsApp reminder?

Family phones are shared, lock screens show message previews, and chats get forwarded. Our advice is to keep every automated message to the minimum a patient needs to turn up on time.

- **Leave out** diagnoses, procedure names, test names and results, medicine names, and the doctor's specialty when it reveals the condition.
- **Point, do not paste.** For lab results, send "Your results are ready" with a link to a secure portal or a request to contact the clinic, never the report itself.
- **Never ask for sensitive identifiers.** WhatsApp's policy says businesses must not ask people to share full payment card numbers, personal ID card numbers or other sensitive identifiers.
- **Offer a person.** WhatsApp's Business Messaging Policy requires automated messaging to have prompt, clear and direct escalation paths, such as transfer to a staff member, a phone number or a clinic visit.

## What consent does a clinic need?

Two sets of rules apply.

**WhatsApp's policy:** you may message a patient only if they gave you their number and opted in to receive messages from your clinic. The opt-in must say clearly that they are agreeing to messages and name your business. Since November 2024 it can be general rather than WhatsApp-specific, as long as you comply with local law. A line on your registration form works: "I agree to receive appointment updates from [clinic name] on WhatsApp and SMS." You must honour every request to stop, whether it arrives on WhatsApp, at the front desk or by phone.

**India's DPDP Act, 2023 (Act No. 22 of 2023):** under section 6(1), consent must be free, specific, informed, unconditional and unambiguous, given by a clear affirmative action, and limited to the data needed for the purpose. Section 5 says the request must be accompanied or preceded by a notice explaining the data, the purpose and how to exercise rights. Section 6(3) requires clear, plain language, with the option to read the request in English or a language of the Eighth Schedule, such as Tamil or Hindi. Under section 6(4), withdrawing consent must be as easy as giving it. According to the government's press note, the DPDP Rules, 2025 were notified on 14 November 2025 with an eighteen-month period for phased compliance.

Because consent has to be specific to a purpose, ask for reminder consent and marketing consent as separate choices, and note when and how each patient agreed. This is general information, not legal advice. Health information is sensitive, so take your own legal advice on how the DPDP Act and any other rules apply to your clinic's patient data.

## How do you set up clinic reminders in Wasi?

Here is what is automatic in Wasi and what is not, so you can plan the setup honestly.

### Step 1: Create the templates

Open **Template Library > Healthcare**. It has 12 templates, 10 of them Utility, including an [appointment reminder template](/whatsapp-templates/healthcare/appointment-reminder) with Confirm and Reschedule buttons, an [appointment confirmation template](/whatsapp-templates/healthcare/appointment-confirmation) and Lab Results Ready. **Use This Template** opens the Create Template dialog prefilled. The dialog checks variable format and missing sample values while you type, and the template still goes to Meta for approval.

### Step 2: Decide what triggers each reminder

Wasi does **not** schedule reminders against each appointment time, and it has no calendar sync. Timed reminders come from the system that holds your appointments (clinic software, a booking sheet) calling Wasi's Hub API, `POST /api/v1/messages`, with the approved template and its variables. In n8n, the Wasi node's Message resource does the same with the Send operation and Template as the message type; our [n8n WhatsApp integration guide](/blog/n8n-whatsapp-integration) walks through that setup. The [Wasi developer docs](/developers) list every endpoint and error code. The API refuses a template Meta has not approved (`template_not_approved`) or variables that do not match the template (`params_mismatch`) before anything reaches the patient.

### Step 3: Handle replies

When patients reply or tap Reschedule, the reply arrives in **Chat**, where your front desk answers. A reply also opens a 24-hour window, so staff can respond in ordinary text. Wasi never sends Marketing templates to contacts marked as opted out.

### Optional: booking inside WhatsApp

**Forms > New form** includes a "Booking with live slots" form: you set the days, hours and slot length, patients see only free times, and bookings start from the next day (India time). Bookings are listed in the form's Responses drawer, but the form sends **no reminders**, and cancelling a booking there frees the slot without telling the patient, so your reminder system still needs the booking data. This form has so far been tested only against a simulated Meta connection; a live check is pending.

To try this setup on your own number, you can [sign up for Wasi](/marketing/signup.html).

## Clinic reminder checklist

- [ ] Add a WhatsApp opt-in line to registration forms, separate from marketing consent.
- [ ] Submit the confirmation, evening-before and same-day templates as Utility, with sample values.
- [ ] Remove the reason for the visit from every template.
- [ ] Decide which system triggers each reminder and test it with a staff number.
- [ ] Stop reminders when an appointment is cancelled or confirmed.
- [ ] Give patients a human route: front desk replies or a phone number.
- [ ] Review your Meta charges after the first month.
