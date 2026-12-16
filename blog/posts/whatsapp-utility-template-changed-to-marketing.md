---
{
  "title": "WhatsApp Utility template changed to Marketing? How to rewrite it",
  "description": "WhatsApp Utility template changed to Marketing by Meta? See why it happens, what it costs in India, how to ask for a review and three rewrites that work.",
  "slug": "whatsapp-utility-template-changed-to-marketing",
  "cluster": "templates",
  "primary_keyword": "whatsapp utility template changed to marketing",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    { "title": "Meta: Template categorization", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization" },
    { "title": "Meta: Pricing on the WhatsApp Business Platform", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing" },
    { "title": "WhatsApp Business Platform pricing rate tool (India rates)", "url": "https://whatsappbusiness.com/products/platform-pricing/#rates" },
    { "title": "Meta: Per-user marketing template limits", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits" },
    { "title": "Meta: Marketing Messages API for WhatsApp overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/marketing-messages/overview" },
    { "title": "Meta: Templates overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview" }
  ],
  "claims_to_check": [],
  "faq": [
    { "q": "Why did Meta change my utility template to marketing?", "a": "Meta's rules say a Utility template must be non-promotional and about the user's own order, account or transaction, or essential to them. Any promotional line, or content too vague to judge, makes the whole template Marketing." },
    { "q": "Can I appeal a WhatsApp template category change?", "a": "Yes. You can request a review in WhatsApp Manager within 60 days of the date Meta changed the category. If the template really did contain promotional content, rewriting it is usually the faster fix." },
    { "q": "Does Meta warn before moving a template to Marketing?", "a": "Meta normally gives one day's notice before moving an approved Utility template to Marketing. Businesses that have been warned for misusing categories get no notice." },
    { "q": "How much more does a marketing template cost in India?", "a": "At the time of writing (December 2026), Meta's India list rate is ₹0.8631 per delivered Marketing message against ₹0.115 for Utility, about 7.5 times more, before GST." },
    { "q": "Can a utility template include a discount code?", "a": "No. A discount code, offer or new-product mention is promotional, and Meta counts any template that mixes Utility and promotional content as Marketing." }
  ]
}
---
Meta moves a Utility template to Marketing when any part of it promotes something, or when the text is too vague to show it is about the customer's own order, account or transaction. The usual fix is to rewrite it as a new template with one transactional job and nothing promotional, and to send any offer separately. If you are sure Meta got it wrong, you can request a review within 60 days. Below is why it happens, what it costs in India, and three rewrites you can copy.

> **Key takeaways**
> - Since 9 April 2025, a template you submit as Utility that Meta judges to be Marketing is approved as Marketing, not rejected. You may not notice until the bill arrives.
> - Meta also re-checks approved templates and can move them, normally with one day's notice.
> - At India's list rates, the same message costs about 7.5 times more as Marketing (₹0.8631 against ₹0.115).
> - One purpose per template, no offers, no vague greetings: that is what keeps a message Utility.

## Why did Meta move my template to Marketing?

There are two ways a template ends up in Marketing.

**At submission.** Since 9 April 2025, when you submit a template as Utility and Meta decides it is Marketing, Meta approves it as Marketing instead of rejecting it. The template works, but it is billed and treated as Marketing from the start.

**After approval.** Meta runs a recurring check on approved templates and can move a Utility template to Marketing. It normally gives one day's notice. Businesses that have already been warned for misusing categories get no notice.

Either way, the cause is in the text. Meta's Utility rule has two parts, and a template must meet both:

1. It is **non-promotional**, with no promotional or persuasive intent.
2. It is either specific to or requested by the user (their order, account or transaction), or essential to them, such as a safety alert.

Three patterns break that rule more often than anything else:

- **Mixed content.** An order update with a discount code, or a payment receipt with a referral offer. Meta counts any mix of Utility and promotion as Marketing.
- **Vague content.** A body that is only `{{1}}`, or a lone "Congratulations", gives the reviewer nothing to show it is transactional, so it counts as Marketing.
- **Generic surveys.** "How was your experience with us?" is Marketing. A survey is Utility only when it refers to a specific order or interaction.

If Meta rejected your template outright rather than moving it, the reasons and fixes are different; see [why WhatsApp templates get rejected](/blog/whatsapp-template-rejected).

## What does the change cost you?

Meta charges per delivered message, and the rate depends on the category and the recipient's country. At the time of writing (December 2026), these are Meta's India list rates from WhatsApp's own rate tool, before GST:

| Messages to Indian numbers | As Utility (₹0.115 each) | As Marketing (₹0.8631 each) | Extra cost |
| --- | --- | --- | --- |
| 1 | ₹0.115 | ₹0.8631 | ₹0.7481 |
| 1,000 | ₹115 | ₹863.10 | ₹748.10 |
| 6,000 | ₹690 | ₹5,178.60 | ₹4,488.60 |
| 20,000 | ₹2,300 | ₹17,262 | ₹14,962 |

Take a D2C brand in Jaipur that sends 6,000 order confirmations a month. If that one template is moved to Marketing because it carries a "10% off your next order" line, the same messages cost about ₹4,489 more each month. The discount line is rarely worth that.

Utility is not free either: since 1 October 2026 Meta charges for Utility messages even inside an open customer service window. But the gap between the two rates is what hurts.

The price is not the only change. A template in Marketing also:

- falls under **per-user marketing limits**: WhatsApp limits how many marketing templates one person receives from businesses, based on how they engage. Messages held back this way fail with [error 131049](/blog/whatsapp-error-131049);
- is **not delivered to US (+1) numbers**, which WhatsApp currently excludes for marketing templates;
- loses Utility's **volume-tier discounts**, although in India those start only above 25 million Utility messages a month, so most businesses never reach them;
- is tied to Meta's **move of marketing off the Cloud API**: accounts created on or after 13 April 2027 cannot send marketing messages through it, and from 13 October 2027 it stops supporting them. Utility messages stay on the Cloud API.

## What keeps a template in Utility?

Before you rewrite, check the draft against this list:

| Keep in a Utility template | Move to a separate Marketing template |
| --- | --- |
| Order, booking, payment or account details | Discount codes, coupons, "limited time" offers |
| Delivery dates, tracking, receipts, due dates | New products, collections or courses |
| What the customer must do next (pay, renew, confirm) | Referral rewards and loyalty pitches |
| A button that does the job: Track order, Pay now, Renew | Buttons like Shop now or See offers |
| A survey about one specific order or visit | General "rate us" messages or festival greetings |

Always name the transaction. "Your order {{order_id}}" tells the reviewer this message belongs to one customer and one purchase. "Hi there, we have news for you" tells them nothing.

## Three rewrites that stay Utility

Each example below follows a pattern that commonly gets moved, rewritten to meet Meta's Utility rules. Meta makes the final decision, but these versions give it nothing promotional to object to.

### 1. Order confirmation with a discount code

Before (approved as Marketing):

```
Hi {{customer_name}}, thank you for your order {{order_id}} of ₹{{amount}}. It will be delivered by {{delivery_date}}. Use code WELCOME10 to get 10% off your next order. Shop our new Diwali collection now.
```

After (Utility):

```
Hi {{customer_name}}, thank you for your order {{order_id}} of ₹{{amount}}. We will deliver it by {{delivery_date}}. You can track your order using the button below, and reply here if you need to change the delivery address.
Button: Track order
```

What changed: the coupon and the collection are gone, and the new sentence tells the customer what they can do about this order. Send the Diwali offer as its own Marketing template, to people who opted in.

### 2. Plan renewal reminder with an upgrade pitch

Before (approved as Marketing):

```
Hi {{customer_name}}, your {{plan_name}} broadband plan expires on {{expiry_date}}. Upgrade to our 300 Mbps plan this week and get one month free.
```

After (Utility):

```
Hi {{customer_name}}, your {{plan_name}} broadband plan for account {{account_id}} expires on {{expiry_date}}. To avoid a break in service, please renew before that date using the button below. Reply here if you have already paid.
Button: Renew now
```

What changed: the upgrade offer is out, and the account number and renewal step make the message about this customer's own account. A Pune internet provider can pitch the faster plan in a separate Marketing campaign. The [subscription renewal reminder template](/whatsapp-templates/general/subscription-renewal-reminder) follows the same pattern.

### 3. Fee receipt with a referral offer

Before (approved as Marketing):

```
Hi {{student_name}}, we have received your fee payment of ₹{{amount}} for the {{batch_name}} batch. Refer a friend and both of you get ₹500 off next term. Thank you for choosing us.
```

After (Utility):

```
Hi {{student_name}}, we have received your fee payment of ₹{{amount}} for the {{batch_name}} batch on {{payment_date}}. Your receipt number is {{receipt_number}}. Keep this message for your records, and please contact the office if any detail is wrong.
```

What changed: the referral offer is removed, and a payment date and receipt number make the message clearly about one transaction. A coaching institute can run its referral drive as a separate Marketing campaign.

For a ready-made starting point, look at the [order confirmation template](/whatsapp-templates/e-commerce/order-confirmation), which is written as Utility.

## Should you request a review, or rewrite?

Meta lets you request a review of a category decision, but only in WhatsApp Manager and only within a time limit:

- For a template that was approved as Marketing when you created it, within **60 days of the creation date**.
- For a Utility template that Meta later moved, within **60 days of the date the category was changed**.

To request one, open Message Templates in WhatsApp Manager, go to **Template Category Updates**, select the templates and click **Request Review**. If the review is approved, the category changes back; if not, it stays Marketing.

A review makes sense only when the template genuinely has no promotional content and you think Meta misread it. If it did contain an offer, a referral line or a vague greeting, rewrite it instead:

1. Create the rewrite as a new template under Utility, with a clear name such as `order_confirmation_v2`.
2. Submit it and wait for approval (Meta says review can take up to 24 hours).
3. Switch your automations, campaigns and integrations to the new template.
4. Keep the old Marketing template only if you still want that promotional message, and send it only to contacts who opted in.

## How do you spot a template Meta has moved?

Meta's notice is easy to miss, and the first sign is often a higher bill. Check your template list for anything you created as Utility that now shows Marketing, and check it again every few weeks, because Meta's re-checks are recurring.

Wasi keeps the original category instead of overwriting it. On the Templates page, the category filter has a **Changed by Meta** option, and an affected card is labelled "Marketing (was Utility)" with a note giving the date Meta changed it. When Meta announces a change in advance, the card notes "Meta will change the category to Marketing on" followed by the date. If Meta assigns a different category when you create a template, Wasi tells you straight away. Later changes appear when Wasi next syncs your templates, not the moment Meta makes them, and Wasi cannot prevent, reverse or appeal Meta's decision. From then on, Wasi treats the template as Marketing when it sends. You can [sign up for Wasi](/marketing/signup.html) to see your own templates this way.

## A checklist for every Utility template

- One transaction per template, named in the text (order ID, account number, receipt number).
- No discount codes, offers, new products, referral rewards or festival greetings.
- Buttons that complete the task, not ones that sell.
- Surveys only about one specific order or visit.
- Enough fixed text that the message makes sense without its variables.
- A regular check of your template list for anything moved to Marketing.
- Promotions sent as their own Marketing templates, to opted-in contacts only.
