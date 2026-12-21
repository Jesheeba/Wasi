---
{
  "title": "whatsapp_business_management permission: App Review guide",
  "description": "What the whatsapp_business_management permission allows, how it differs from whatsapp_business_messaging, and what Meta App Review asks for.",
  "slug": "whatsapp-business-management-permission",
  "cluster": "integrations",
  "primary_keyword": "whatsapp_business_management permission",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: Permissions reference (whatsapp_business_management, whatsapp_business_messaging, business_management, whatsapp_business_manage_events)", "url": "https://developers.facebook.com/docs/permissions"},
    {"title": "Meta: WhatsApp permissions (core and optional permissions, debug_token)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions"},
    {"title": "Meta: WhatsApp app review (submission requirements, average turnaround)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review"},
    {"title": "Meta: Access levels (Standard and Advanced Access)", "url": "https://developers.facebook.com/docs/graph-api/overview/access-levels"},
    {"title": "Meta: Embedded Signup overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview"},
    {"title": "Meta: Embedded Signup implementation (configuration, FB.login, code time-to-live)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation"},
    {"title": "Meta: Graph API debug_token reference (granular_scopes, target_ids)", "url": "https://developers.facebook.com/docs/graph-api/reference/debug_token"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Do I need App Review for whatsapp_business_management if I only use my own number?", "a": "No. Meta says direct developers who access only their own business's data do not need App Review or Advanced Access for any permission. App Review is for apps that other businesses will use."},
    {"q": "Why do my API calls return error code 200 on a client's WhatsApp account?", "a": "Meta says that without Advanced Access for whatsapp_business_management, API calls on accounts not owned by your business return error code 200. Get Advanced Access through App Review, then have the business grant the permission again through Embedded Signup."},
    {"q": "Is business_management required for WhatsApp Embedded Signup?", "a": "Usually not. Meta lists it as optional and says programmatic access to a business portfolio is rarely needed. Solution Partners who share a credit line are the case Meta names where it is required."},
    {"q": "What is the difference between whatsapp_business_management and whatsapp_business_messaging?", "a": "whatsapp_business_management covers the account: templates, phone number metadata, analytics and account webhooks. whatsapp_business_messaging covers sending: messages, media, the business profile and phone number registration, and it depends on whatsapp_business_management."},
    {"q": "Do businesses using Wasi have to pass Meta App Review?", "a": "No. Wasi is a Meta Tech Provider whose app is approved for the WhatsApp permissions, so Wasi requests them during Embedded Signup and the business only approves them on Meta's screen."}
  ]
}
---
The `whatsapp_business_management` permission lets a Meta app read and manage WhatsApp business assets: the WhatsApp Business Account (WABA), its phone numbers, message templates, analytics and account webhooks. Sending messages needs a second permission, `whatsapp_business_messaging`, which depends on the first. If your app works only with your own business, you need neither App Review nor Advanced Access; if other businesses will connect their WhatsApp to your app, you need Advanced Access for both, granted through Meta App Review.

> **Key takeaways**
> - Ask for `whatsapp_business_management` to manage an account and `whatsapp_business_messaging` to send through it. Most apps that onboard other businesses need both.
> - `business_management` is optional. Meta says programmatic portfolio access is rarely needed, and asking for permissions you do not use is a common reason for rejection.
> - App Review wants a written use case and a separate screen recording for each permission. Screenshots are not accepted.
> - After a business connects, `debug_token` shows what it actually granted, including which WABAs each scope covers.

## What does whatsapp_business_management let an app do?

Meta's permissions reference describes it as allowing your app to "read and/or manage WhatsApp business assets", whether you own them or another business has granted access to them. In practice that means the account side of WhatsApp: listing the phone numbers under a WABA, creating and editing message templates, subscribing your app to the account's webhooks, and reading WhatsApp Business Account analytics. Meta's two allowed uses are "Manage WhatsApp business assets" and "Display WhatsApp Business Account analytics in your customer portal".

Meta lists no dependencies for it. It is the base that the messaging permission builds on, which is why an app that only sends messages still needs it.

## How is it different from whatsapp_business_messaging?

`whatsapp_business_messaging` is the sending permission. Meta's reference says it lets an app send WhatsApp messages and make calls to a phone number, upload and retrieve media, manage the business profile and register phone numbers. Incoming message webhooks and message status webhooks also sit under it. It lists `whatsapp_business_management` as a dependency.

The table below sets out the WhatsApp-related permissions side by side, as Meta documents them at the time of writing (December 2026).

| Permission | What it covers | Depends on | Screen recording for App Review | Request it when |
| --- | --- | --- | --- | --- |
| `whatsapp_business_management` | WABA metadata, phone numbers, templates, analytics, account webhooks | Nothing | A message template being created in your app or WhatsApp Manager, or the Call Button being turned on | You manage any part of another business's WhatsApp account |
| `whatsapp_business_messaging` | Sending messages and calls, media, business profile, number registration, message webhooks | `whatsapp_business_management` | Your app sending a message that arrives in a WhatsApp client, or a call | You send or receive messages for other businesses |
| `business_management` | Reading and writing through the Business Manager API | `pages_read_engagement`, `pages_show_list` | Not WhatsApp-specific; the written part asks why you manage other businesses' assets | You need programmatic access to a business portfolio, which is rare |
| `whatsapp_business_manage_events` | Marketing Messages API with the Conversions API | `whatsapp_business_management` | None separately: Meta approves it automatically once `whatsapp_business_messaging` has Advanced Access | You track conversions from marketing messages |

## Do you need business_management as well?

Most WhatsApp apps do not. Meta's WhatsApp permissions page lists `business_management` under optional permissions, needed only to programmatically access your business portfolio, and adds that "programmatic portfolio access is rarely needed". The Embedded Signup overview names one case where it is required: a Solution Partner sharing its credit line with a client, where the system user must have granted the app `business_management`.

If you do not share a credit line with your clients, leave it out unless a specific API call fails without it. Meta's App Review page is blunt about the cost of extras: "requesting unnecessary permissions is a common reason for rejection". `business_management` also pulls in two Pages permissions as dependencies, each of which a reviewer will expect you to justify.

## Standard or Advanced Access: which do you need?

Every permission is granted at one of two access levels.

- **Standard Access** is automatic for Business apps. Meta says permissions at this level "can only be requested from app users who have a role on the requesting app", so it works for your own team and for testing, not for customers.
- **Advanced Access** lets you request the permission from any app user. It needs Business Verification, and for these permissions, App Review.

Meta draws the line by who owns the data. A direct developer that only accesses its own business data does "not need to undergo App Review or obtain Advanced access for any permissions", in Meta's words. An app that other businesses will use must request Advanced Access for every permission it needs. Without it for `whatsapp_business_management`, Meta says calls on accounts not owned by your business "return error code `200`", and clients cannot grant you the permission through Embedded Signup at all: in live mode the flow only shows permissions approved for Advanced Access.

So a common surprise goes like this. Your app works on your own test number, then the first real client either cannot grant the permission or your calls on their account return error 200. The code is fine; the access level is not.

## What does Meta App Review ask for?

Meta's App Review page for WhatsApp solution providers sets out the submission. At the time of writing (December 2026):

### Before you submit

- Complete Business Verification for the business portfolio that owns the app. Advanced Access requires it.
- Request only the permissions your app uses. For most Tech Providers that is the two WhatsApp permissions in the first two rows of the table.
- You do not have to finish building Embedded Signup first. Meta suggests starting review early.

### For each permission

- **A written description.** For `whatsapp_business_management`, explain how your app accesses your clients' business assets and why. For `whatsapp_business_messaging`, explain the messaging features you offer to business customers.
- **A screen recording.** Meta says "you cannot submit a screenshot". For management, record a template being created; Meta's permissions reference also accepts the Call Button being turned on and shown in the chat thread. For messaging, record your app sending a message and that message appearing in a WhatsApp client. The API Setup panel in the App Dashboard can generate a test cURL request if your own interface is not ready.
- **One video per permission.** Meta asks you not to submit a single video covering several permissions with different use cases.

Submissions left in draft are not reviewed, and Meta gives an average turnaround of about 24 hours.

A useful habit when writing the use case: describe the business that will be on the other end. "A coaching institute in Madurai connects its WhatsApp number to our admissions software, and the software creates its fee-reminder templates and sends them to parents who enquired" tells a reviewer far more than "we need this permission for our WhatsApp integration".

## Where does Embedded Signup fit in?

Embedded Signup is how a business grants these permissions to your app. You create a Facebook Login for Business configuration in the App Dashboard, and Meta says the configuration "defines which permissions to request". Your page then opens the flow with that configuration's ID:

```js
FB.login(callback, {
  config_id: '<CONFIG_ID>',
  response_type: 'code',
  override_default_response_type: true,
  extras: { setup: {} }
});
```

The business signs in to Facebook, picks or creates its WABA and phone number, and approves the permissions on Meta's authorization screen. Your page receives an exchangeable code, which Meta says has a time-to-live of 5 minutes, and your server exchanges it for a business token in a server-to-server call. Tech Providers use business tokens exclusively. The exchange itself, step by step, is in our [Embedded Signup code exchange guide](/blog/whatsapp-embedded-signup-oauth).

If the business already runs its number on the WhatsApp Business app, the same flow can connect it without moving the number. Our [coexistence guide](/blog/whatsapp-business-app-and-api-same-number) covers what changes for the business when it does.

## How do you see which WABAs a business granted?

Ask Meta. The `debug_token` endpoint, called with your app access token, describes any token issued to your app. Meta's WhatsApp permissions page uses it to check granted permissions:

```bash
curl 'https://graph.facebook.com/<API_VERSION>/debug_token?input_token=<BUSINESS_TOKEN>' \
  -H 'Authorization: Bearer <APP_ACCESS_TOKEN>'
```

The response lists `scopes` and a `granular_scopes` array. Meta's Graph API reference defines each entry as a `scope` plus an optional `target_ids` list, and says "If permission applies to all, targets will not be shown". A trimmed response, with the other scope entries left out, looks like this:

```json
{
  "data": {
    "is_valid": true,
    "scopes": ["whatsapp_business_management", "whatsapp_business_messaging"],
    "granular_scopes": [
      { "scope": "whatsapp_business_management", "target_ids": ["<WABA_ID>"] }
    ]
  }
}
```

Meta's reference gives only the type of `target_ids`, not what they identify. With business tokens from Embedded Signup, what we see under `whatsapp_business_management` are the IDs of the WhatsApp Business Accounts granted. Meta's own example on its WhatsApp permissions page, for a system user token, shows the entries with no `target_ids` at all, which is the "applies to all" case. Read them on your server:

```js
const res = await fetch(
  `https://graph.facebook.com/${API_VERSION}/debug_token?input_token=${encodeURIComponent(businessToken)}`,
  { headers: { Authorization: `Bearer ${process.env.META_APP_ACCESS_TOKEN}` } }
);
const { data } = await res.json();
const mgmt = (data.granular_scopes || []).find((s) => s.scope === 'whatsapp_business_management');
const wabaIds = mgmt?.target_ids || []; // absent = applies to all assets
```

Three outcomes deserve different handling. No `whatsapp_business_management` entry at all means the business did not grant it, so stop and ask them to connect again. (If a business token's entry has no `target_ids`, your code cannot tell which account was meant; treat it as a failed connection rather than guess.) One ID is the normal case. Several IDs mean the person shared more than one account, and your app should ask which one rather than pick the first.

This is how Wasi handles it. When the browser side of Embedded Signup does not hand back the WABA ID, Wasi's server reads `target_ids` from the `whatsapp_business_management` scope. If there is exactly one, it carries on with that account. If there are several, it does not guess: the connection is held for someone to choose the right account, because connecting the wrong number for a business with two WhatsApp lines is worse than a short delay.

## Do you need App Review if you use a provider like Wasi?

No. App Review is for the company whose Meta app requests the permissions. Wasi is a Meta Tech Provider whose app is approved for the WhatsApp permissions. When a business connects its number in Wasi (Settings > WhatsApp > **Connect WhatsApp**), Wasi's app requests them through Embedded Signup and the business only approves them on Meta's screen. The business never creates a Meta app, records a screencast or waits for review.

You need your own App Review only if you are building your own platform for other businesses, as a Tech Provider. If your goal is to message your own customers, or to call WhatsApp from your own software, you need no App Review either way: use the Cloud API directly for your own business, or use a provider and its API: see [how to get the WhatsApp Business API in India](/blog/get-whatsapp-business-api-india) for the routes, and the [Wasi API reference](/developers) for sending through Wasi with an API key instead of a Meta token. You can [sign up for Wasi](/marketing/signup.html) and connect a number without a Meta app of your own.
