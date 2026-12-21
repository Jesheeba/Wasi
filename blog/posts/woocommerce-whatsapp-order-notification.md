---
{
  "title": "WooCommerce WhatsApp order notifications: a step-by-step setup",
  "description": "Set up WooCommerce WhatsApp order notifications on Meta's official API: one Utility template per order status, field mapping, consent and cost.",
  "slug": "woocommerce-whatsapp-order-notification",
  "cluster": "integrations",
  "primary_keyword": "woocommerce whatsapp order notification",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    { "title": "WooCommerce: Order statuses", "url": "https://woocommerce.com/document/managing-orders/order-statuses/" },
    { "title": "WooCommerce: Webhooks", "url": "https://woocommerce.com/document/webhooks/" },
    { "title": "WooCommerce: REST API keys", "url": "https://woocommerce.com/document/woocommerce-rest-api/" },
    { "title": "Meta: Template categorization", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization" },
    { "title": "Meta: Templates overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview" },
    { "title": "Meta: Pricing on the WhatsApp Business Platform", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing" },
    { "title": "WhatsApp Business Platform pricing: rate calculator (India, INR)", "url": "https://whatsappbusiness.com/products/platform-pricing/#rates" },
    { "title": "Meta: Template review", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review" },
    { "title": "Meta: Template pausing", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing" },
    { "title": "Meta: Get opt-in for WhatsApp", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in" },
    { "title": "WhatsApp Business Messaging Policy", "url": "https://whatsappbusiness.com/policy/" }
  ],
  "claims_to_check": [],
  "faq": [
    { "q": "Can WooCommerce send WhatsApp order notifications without a plugin?", "a": "You need something that turns WooCommerce's order events into WhatsApp messages: either a WordPress plugin, or an outside service that receives WooCommerce's order webhooks and sends approved WhatsApp templates through Meta's Cloud API." },
    { "q": "Which WhatsApp template category should order updates use?", "a": "Utility. Meta treats a non-promotional message about the customer's own order as Utility. If you add an offer or coupon to it, Meta counts the whole template as Marketing." },
    { "q": "Does WooCommerce have a Shipped order status?", "a": "Not in core. WooCommerce's own guide says the store ships the order and then marks it Completed, so your Completed message is usually your shipping message." },
    { "q": "How much does a WooCommerce WhatsApp order message cost in India?", "a": "Meta charges per delivered message. At the time of writing (December 2026), its India list rate for Utility messages is ₹0.115 per delivered message, before taxes, for the first 25 million a month. Utility messages are charged even inside the 24-hour customer service window." },
    { "q": "Do I need customer consent to send order updates on WhatsApp?", "a": "Yes. Meta's policy lets a business message only people who gave their number and agreed to receive its messages. Say clearly at checkout that order updates come on WhatsApp." }
  ]
}
---
WooCommerce WhatsApp order notifications work in three parts: WooCommerce sends an order webhook when an order is created or its status changes, a service on Meta's official WhatsApp Cloud API receives it, and that service sends one approved Utility template for that status with the order's details filled in. Set up one template per status you care about (placed, processing, completed, cancelled), map each variable to an order field, and the customer hears from you shortly after each change.

> **Key takeaways**
> - Order updates are Utility templates. Keep offers out of them, or Meta will count them as Marketing.
> - WooCommerce core has no "Shipped" status. Decide which statuses deserve a message before writing any template.
> - Each message needs the customer's billing phone in international form. Indian 10-digit numbers can be converted; others need their country code.
> - At Meta's India list rate (December 2026), two or three updates per order cost well under one rupee in Meta fees.

## What happens between a WooCommerce order and a WhatsApp message?

A **webhook** is a message one system sends to another the moment something happens. WooCommerce can send them for order events; you manage them under WooCommerce > Settings > Advanced > Webhooks. Each webhook can carry a secret, and WooCommerce adds a hash of every delivery to the request headers so the receiver can check it really came from your store.

A **template message** is a pre-approved WhatsApp message a business can send at any time, including outside the [24-hour customer service window](/blog/whatsapp-24-hour-window). An order update almost always goes to a customer who has not written to you, so it has to be a template.

The chain is: order event in WooCommerce, signed webhook to your WhatsApp service, the template for that event, the variables filled from the order, and a send through the Cloud API. Two details matter for reliability. WooCommerce counts a connection error, or any response outside 200 to 302, as a failed delivery. At the time of writing (December 2026), its documentation says that by default the seventh failed delivery in a row disables the webhook. So the receiving service must answer quickly and must be reachable over the internet.

## Which order statuses should send a message?

WooCommerce's own documentation lists these core statuses (plus Draft, a temporary record the block checkout keeps before the order is placed). Not all of them deserve a WhatsApp message.

| WooCommerce status | What it means (WooCommerce) | Send a message? | Suggested template |
| --- | --- | --- | --- |
| Pending payment | Order received, no payment made | Usually no | Only if you chase unpaid orders, and keep it factual |
| Processing | Payment received, stock reduced | Yes | Order confirmed, what happens next |
| On hold | Awaiting payment confirmation | Sometimes | For bank transfers: how and where to pay |
| Completed | Order fulfilled and complete | Yes | Shipped or delivered, with the items |
| Cancelled | Cancelled by an admin or the customer | Yes | Cancellation note and any refund steps |
| Refunded | Fully refunded after payment | Yes | Refund amount and timing |
| Failed | Payment failed or declined | Optional | How to retry the payment |

**There is no Shipped status in core.** WooCommerce's guide describes the store shipping the order and then marking it Completed, so for most stores the Completed message is the shipping message. Write it to match how your team actually uses Completed. If your store uses an extra status added by a plugin, check whether your WhatsApp service can react to it before you rely on it.

Cash-on-delivery stores often add one more step: a message right after the order is placed asking the customer to confirm. You can see a worded example in the [COD confirmation template](/whatsapp-templates/e-commerce/cod-confirmation).

## Writing order templates Meta will approve as Utility

Meta allows a **Utility** template when it is non-promotional and specific to the customer, such as their order or transaction. A template that mixes an order update with promotional content is treated as Marketing, and so is one whose purpose is unclear. Marketing costs more per message, so this is the first thing to get right.

Rules that keep an order template in Utility:

1. One purpose. "Your order has shipped" is Utility; "Your order has shipped, and here is 10% off your next one" is Marketing.
2. Real order details in the body: the order number, items, amount or city.
3. Fixed words before the first variable and after the last one. A template that starts or ends with a variable is a common rejection reason.
4. A sample value for every variable when you submit. Meta needs one for each.

If Meta has already moved one of your order templates to Marketing, [this guide to rewriting a Utility template](/blog/whatsapp-utility-template-changed-to-marketing) walks through the fix.

## Worked example: a block-print clothing brand in Jaipur

Take a small D2C label in Jaipur, call it Sanganer Threads (an invented name), selling hand block-printed kurtas through WooCommerce: about 600 orders a month, half prepaid and half cash on delivery. The owner wants three messages: order confirmed, shipped, and cancelled.

The confirmation template, submitted as Utility, using named variables:

```
Hi {{first_name}}, thank you for shopping with Sanganer Threads. Your order {{order_number}} for {{items}} is confirmed, and the total is ₹{{order_total}} by {{payment_method}}. Our team in Jaipur packs most orders within two working days, and we will message you here when it leaves our workshop.
```

The shipping template, sent when the order is marked Completed:

```
Hi {{first_name}}, good news. Your order {{order_number}} has left our Jaipur workshop and is on its way to {{shipping_city}}. Please keep your phone close so the courier can reach you, and reply to this message if anything about the delivery looks wrong.
```

Sample values for review: `Meera`, `5310`, `2 x Indigo Dabu Kurta`, `2,480.00`, `Cash on delivery`, `Pune`. Keep `#`, `$` and `%` out of variables and their samples, since Meta lists special characters inside variables as a rejection reason. The rupee sign sits in the fixed text because the order total arrives as a plain number.

**Cost.** Meta charges per delivered message. At the time of writing (December 2026), its India list rate for Utility is ₹0.115 per delivered message for the first 25 million a month, before taxes ([Meta's pricing page](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)). Since 1 October 2026 that applies even when the customer has written to you in the last 24 hours. Most orders get two messages, confirmed and shipped, so 600 orders mean about 1,200 messages, or about ₹138 a month in Meta fees; each cancellation adds one more message at ₹0.115. Your WhatsApp provider's own plan is a separate cost. Re-check the rate before you budget, because Meta changes it often; the [monthly cost guide](/blog/whatsapp-business-api-cost-per-month-india) shows full bills.

## Setting it up in Wasi, step by step

Wasi has a built-in WooCommerce connection on its **Ecommerce** page, so you do not need a WordPress plugin for these messages. It has been tested against a test store and a simulated Meta API, not yet with a live store, so treat your first orders as a check. It needs an Owner, Admin or Manager login.

### 1. Connect the store

Open **Ecommerce**, type your store address under **Store address** (it must start with https://) and press **Connect store**. You are sent to your store's admin to approve access, then brought back. If you prefer, open **Use API keys instead**: create a key in WordPress under WooCommerce > Settings > Advanced > REST API with Read/Write permission, then paste the **Consumer key** and **Consumer secret** and press **Connect with keys**. WooCommerce shows the secret only once, and its REST API guide asks for any permalink setting other than Plain before you create keys.

Once connected, Wasi creates two signed webhooks on your store, named "Wasi order.created" and "Wasi order.updated". You can see them in WooCommerce's Webhooks list.

### 2. Pick a template for each event

The **Order messages** table lists every event: **Order placed**, **Status: pending**, **Status: processing**, **Status: on hold**, **Status: completed**, **Status: cancelled**, **Status: refunded** and **Status: failed**. Press **Set up** on a row. Only approved Utility templates appear in the **Template** list; Wasi refuses Marketing templates for order messages.

### 3. Map each variable to an order field

Under **Fill each variable from the order**, choose a field for each variable: customer full or first name, order number, order total, currency, order status, items, order date, payment method or shipping city. If your variable has the same name as a field, such as `{{first_name}}` or `{{order_number}}`, Wasi picks that field for you. Leave **Send this message** ticked and press **Save**.

### 4. Place a test order

Place an order with your own phone number and change its status. **Recent order events** shows the last 50 events with the order, event, customer, the result (**Sent**, **Skipped**, **No message set** or **Failed**) and the reason for anything not sent.

A few behaviours worth knowing:

- Each status sends at most once per order, even if the order is edited again later.
- If you set up both **Order placed** and **Status: processing**, a prepaid order can get both messages. Most stores choose one.
- When the billing country is India or blank, a 10-digit billing number, with or without a leading 0, gets 91 added. Orders from other countries need the number with its country code, or the event is skipped with the reason.
- A customer who replied STOP is skipped.
- An order in a status added by a plugin has no message in Wasi and is logged as **No message set**.
- Wasi does not send abandoned-cart messages from WooCommerce.

You can [create a Wasi account](/marketing/signup.html) and connect your store from the Ecommerce page.

## Consent at checkout

Meta's policy says you may message someone on WhatsApp only if they gave you their number and agreed to receive your messages. Opt-in can be collected on a website, as long as it names your business and makes clear the person is agreeing to messages. For a store, the natural place is checkout: a short line next to the phone field saying order updates are sent on WhatsApp. Keep a record of what the line said and when you added it. And honour any request to stop, whether it arrives on WhatsApp or somewhere else.

## When an order message does not arrive

Work through these in order:

1. **No event at all.** Open WooCommerce's Webhooks list and check whether WooCommerce has disabled the webhook after repeated failed deliveries.
2. **No message set.** The event happened, but no template is chosen for it.
3. **Skipped.** Usually a missing or unconvertible phone number, or a customer who opted out.
4. **Failed.** The template is not approved, a variable is not mapped, or Meta refused the send. The reason is shown next to the event.
5. **Sent but not received.** Check the customer's number is on WhatsApp and that the template has not been paused for low quality.
