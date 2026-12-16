---
{
  "title": "Why was my WhatsApp template rejected? Every reason with a fix",
  "description": "WhatsApp template rejected? See where Meta shows the reason, every reason it lists with a fix and a before/after rewrite, and the OTP category trap.",
  "slug": "whatsapp-template-rejected",
  "cluster": "templates",
  "primary_keyword": "whatsapp template rejected",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    { "title": "Meta: Template review (WhatsApp Business Platform)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review" },
    { "title": "Meta: Template categorization", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization" },
    { "title": "Meta: Templates overview (parameter formats)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview" },
    { "title": "Meta: Template components (character limits)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components" },
    { "title": "Meta: Authentication templates", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/authentication-templates" },
    { "title": "WhatsApp Business Messaging Policy", "url": "https://whatsappbusiness.com/policy/" }
  ],
  "claims_to_check": [],
  "faq": [
    { "q": "How long does WhatsApp template approval take?", "a": "Meta reviews templates with automated systems and manual review, and says a decision can take up to 24 hours." },
    { "q": "Where can I see why my WhatsApp template was rejected?", "a": "Meta posts a rejection notification with the reason in Business Support Home, notifies you in WhatsApp Manager and sends the details by email. If you use a provider, its dashboard usually shows the reason on the template too." },
    { "q": "Can I edit a rejected WhatsApp template and submit it again?", "a": "Yes. You can edit a rejected template and resubmit it, or appeal the decision. Appeals must include a sample, and Meta says it decides them within 24 hours." },
    { "q": "Why was my OTP template rejected?", "a": "One-time passcodes can only be sent with an Authentication template. An OTP submitted as Utility or Marketing can be rejected as INCORRECT_CATEGORY, and since 1 December 2026 Meta sets such templates to rejected one day after its notice, with no review possible." },
    { "q": "Can a WhatsApp template start or end with a variable?", "a": "No. Meta lists a template that starts or ends with a variable as a common rejection reason. Put fixed words before the first variable and after the last one." }
  ]
}
---
Meta rejects a WhatsApp template for one of a short, published list of reasons: broken or badly placed variables, too many variables for the text, a policy problem, a length limit, duplicate wording, or the wrong category. Most of them are fixed by rewriting the text and resubmitting, not by appealing. Below is where to find the reason, each reason with its fix, and a before/after you can copy.

> **Key takeaways**
> - Meta shows the rejection reason in Business Support Home, flags the decision in WhatsApp Manager and emails it. Read it before you change anything.
> - Most rejections are formatting problems you can see in the text: mismatched braces, symbols inside a variable, or a variable at the very start or end.
> - Review takes up to 24 hours. You can edit and resubmit, or appeal with a sample.
> - An OTP sent as Utility or Marketing is the costliest mistake: since 1 December 2026 Meta rejects such templates one day after notice, and you cannot ask for a review.

## Where do you see the rejection reason?

A **template message** is a pre-approved message WhatsApp lets a business send first, or send after the [24-hour customer service window](/blog/whatsapp-24-hour-window) has closed. Every template goes through Meta's review, which uses automated systems plus manual review and can take up to 24 hours.

When a template is rejected, Meta tells you in three places:

- **WhatsApp Manager** shows a notification once the decision is made.
- **Business Support Home** shows a rejection notification that includes the reason. You can find it under Account Overview > View my accounts, then your business, your WhatsApp Business account and Rejected message templates. For a duplicate, the notification names the existing template it matched.
- **Email**: Meta also sends the rejection details by email.

If you manage templates through a provider, the reason usually appears on the template in its dashboard as well, because Meta sends providers a status update with a reason code. A category rejection arrives as `INCORRECT_CATEGORY`.

Read the reason first. A category rejection needs a different fix from a formatting one, and guessing usually means a second rejection.

## Every rejection reason Meta lists, with a fix

At the time of writing (December 2026), Meta's template review page lists these common reasons. The last row comes from Meta's categorisation rules.

| Rejection reason | What it means | Fix | Before | After |
| --- | --- | --- | --- | --- |
| Missing variable or mismatched braces | A variable is not closed properly | Use two braces on each side of every variable | `Hi {{customer_name}, ...` | `Hi {{customer_name}}, ...` |
| Special characters in a variable | `#`, `$` or `%` inside the braces | Keep symbols outside the braces | `Your total of {{$amount}} is due today` | `Your total of ₹{{amount}} is due today` |
| Variables out of sequence | Numbered variables skip or repeat a number | Number them in order, or use named variables | `{{1}} ... {{3}}` | `{{1}} ... {{2}}` |
| Too many variables for the length | Mostly variables, little fixed text | Add real words around each variable, or drop some | `{{name}}: {{item}} {{status}} {{date}}` | A full sentence per detail (see below) |
| Starts or ends with a variable | The first or last word is a variable | Add fixed text before and after | `{{name}}, your order shipped.` | `Hi {{name}}, your order has shipped.` |
| Breaks the Commerce Policy | The product or service is not allowed | Check the offer against the policy | Depends on the product | Not fixable by rewording |
| Asks for sensitive identifiers | Full card, bank account or national ID numbers, or documents likely to contain them | Ask only for a partial value, or use a secure channel | `Reply with your Aadhaar number` | `Bring your ID card to the branch for verification` |
| Abusive or threatening | Pressure, legal threats or public shaming | State facts and next steps only | `Pay today or face legal action` | `Your payment of ₹{{amount}} was due on {{due_date}}. You can pay online or at our office.` |
| Character limits | A part is longer than allowed | Text header and footer up to 60 characters, body up to 1,024 | A 70-character header | A header under 60 characters |
| Duplicate wording | Same body and footer as an existing template | Reword, or reuse the existing template | A copy of `order_update` | Reworded body, or the original template |
| `INCORRECT_CATEGORY` | Meta disagrees with the category you chose | Pick the category that matches the content | An OTP sent as Utility | The same code as Authentication |

Two details from Meta's page that many guides skip. Asking for a **partial** identifier, such as the last four digits of a number, is allowed. And the duplicate check does not apply to Authentication templates. Meta also notes that body limits can vary with the template's format, and that the number of emojis in a body may be limited.

## Formatting rejections: before and after

These cause most first-time rejections, and each takes a couple of minutes to fix.

### Broken or misnamed variables

Templates can use **named variables** such as `{{first_name}}` (lowercase letters and underscores) or **positional variables** such as `{{1}}` and `{{2}}`. Positional is Meta's default. Named variables are easier to read and cannot fall out of sequence.

Before:

```
Hi {{Customer Name}}, your bill of {{$amount}} is ready. Order ref {{order#}}.
```

After:

```
Hi {{customer_name}}, your bill of ₹{{amount}} is ready. Your order reference is {{order_id}}, and you can pay at the counter or online today.
```

Capital letters, spaces and symbols are gone from inside the braces, the rupee sign sits outside the variable, and the message no longer ends on a variable.

### A variable at the start or the end

Before:

```
{{customer_name}}, your parcel has shipped. Track it here: {{tracking_link}}
```

After:

```
Hi {{customer_name}}, your parcel has shipped from our Surat warehouse. You can track it at {{tracking_link}} at any time. Thank you for shopping with us.
```

### Too many variables, too few words

Meta does not publish an exact ratio, only that a template can have too many variables "relative to the message length". Treat a body that is mostly variables as a likely rejection.

Before:

```
Hi {{name}}, {{item}} {{status}} on {{date}}.
```

After:

```
Hi {{name}}, your order for {{item}} is now {{status}}. We updated it on {{date}}, and you will get another message when it is out for delivery. Reply to this message if anything looks wrong.
```

The same details are there, but each variable now sits inside a sentence that tells the customer why the message matters.

### Missing sample values

Meta needs an **example value for every variable** when you submit. Without a sample for `{{tracking_link}}`, the reviewer cannot tell what the customer will see. Give realistic samples: a real-looking name, a plausible amount in rupees, a link on your own domain.

## Category rejections and the OTP trap

Every template must be Marketing, Utility or Authentication, and the category sets the price. If Meta disagrees with your choice, the template can be rejected as `INCORRECT_CATEGORY`.

One case is not a rejection at all: since 9 April 2025, a template submitted as Utility that Meta judges to be Marketing is **approved as Marketing**. You get a different category and a higher price, not a rejection notice. That case, and how to rewrite for Utility, is covered in [what to do when your Utility template is changed to Marketing](/blog/whatsapp-utility-template-changed-to-marketing).

The case that does end in rejection is the one-time passcode. Only Authentication templates may carry OTPs, and since **1 December 2026** Meta sets a Marketing or Utility template that should be Authentication to rejected one day after notice. Meta's page says you cannot request a review for these, so the only fix is a new Authentication template.

Authentication templates work differently from the other two. You do not write the body. Meta's text is fixed:

```
123456 is your verification code.
```

You can add an optional security disclaimer ("For your security, do not share this code.") and an optional expiry warning of 1 to 90 minutes. The template uses a copy-code or one-tap autofill button, or no button for zero-tap. URLs, media and emojis are not allowed, and parameters are limited to 15 characters.

Before (submitted as Utility, likely to be rejected):

```
Your login code for Sharma Electronics is {{code}}. It is valid for 10 minutes. Do not share it with anyone.
```

After: create the template under **Authentication**, turn on the security disclaimer and a 10-minute expiry, and add a copy-code button. You can see how one looks in the [account verification OTP template](/whatsapp-templates/general/account-verification-otp).

## Should you edit and resubmit, or appeal?

You can do either. Appeals are made from the template in WhatsApp Manager, must include a sample, and Meta says it decides them within 24 hours. Category decisions have their own review: Meta lets you request one in WhatsApp Manager within 60 days, counted from the template's creation date or from the date Meta changed its category.

| Situation | Better move |
| --- | --- |
| A formatting reason (braces, symbols, start or end variable, length) | Edit and resubmit; an appeal will not change the text |
| Duplicate wording | Reword it, or use the template you already have |
| Sensitive identifiers or a threatening tone | Rewrite; these are policy problems |
| Commerce Policy | Neither helps if the product itself is not allowed |
| An OTP rejected for not being Authentication | Create a new Authentication template; no review is possible |
| You are sure the category or policy reading was wrong | Appeal, or request a category review, with a realistic sample |

## A checklist before you press Submit

Run through this for every new template:

1. One purpose per template. No offer inside an order, appointment or payment message.
2. Category matches content. Any code for logging in or verifying goes under Authentication.
3. Every variable has two braces on each side, a clean name (`order_id`, not `Order #`) and no symbols inside.
4. Fixed text before the first variable and after the last one.
5. Several real words around each variable, not a string of placeholders.
6. A realistic sample value for every variable.
7. Text header and footer under 60 characters, body under 1,024.
8. No request for full card, bank account or Aadhaar numbers.
9. Not a copy of an existing template's body and footer.

If you manage templates in Wasi, much of this list runs while you type in the Create Template dialog, using the same rules Wasi's server applies. It flags a malformed variable name, a numbered variable such as `{{1}}` (Wasi uses named variables only), a variable at the start or end, and a missing sample value, and keeps **Submit** disabled until each is fixed. It also flags a body with too few words for its variables (Wasi asks for at least seven per variable, plus two), blocks a button that links to wa.me or whatsapp.com, and warns when a Utility or Marketing body reads like an OTP. That last warning was added after a real `INCORRECT_CATEGORY` rejection. If Meta still rejects a template, its card shows Meta's reason as Meta sent it, and you can fix the text with the edit (pencil) icon and resubmit. These checks catch formatting problems only; they cannot predict a policy or quality decision, and Meta still makes the final call. You can [create a Wasi account](/marketing/signup.html) and submit your first template from the Templates screen.
