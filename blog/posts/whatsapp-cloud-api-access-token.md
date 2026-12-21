---
{
  "title": "WhatsApp Cloud API access token: which one to use",
  "description": "Choose the right WhatsApp Cloud API access token: user, system user or business token, how long each lasts, and how to check one with debug_token.",
  "slug": "whatsapp-cloud-api-access-token",
  "cluster": "integrations",
  "primary_keyword": "whatsapp cloud api access token",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: Access Tokens Guide (WhatsApp Business Platform)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens"},
    {"title": "Meta: Onboarding business customers as a Tech Provider (exchange the token code for a business token)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider"},
    {"title": "Meta: Embedded Signup implementation (token code time-to-live)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation"},
    {"title": "Meta: Graph API reference, debug_token", "url": "https://developers.facebook.com/docs/graph-api/reference/debug_token/"},
    {"title": "Meta: Access token debugging and error handling (tokens must be from the same app)", "url": "https://developers.facebook.com/docs/facebook-login/guides/%20access-tokens/debugging"},
    {"title": "Meta: Manage accounts (granular_scopes and target_ids for shared accounts)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-accounts"},
    {"title": "Meta: WhatsApp permissions (App Review, debug_token sample for a system user token)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions"},
    {"title": "Meta: Facebook Login access tokens (lifetimes, invalidation, app secret on the server)", "url": "https://developers.facebook.com/docs/facebook-login/guides/access-tokens/"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Does a WhatsApp Cloud API access token expire?", "a": "It depends on the type. Meta says user access tokens from the App Dashboard expire every few hours, while system user tokens are long-lived; for tests Meta suggests a 60-day expiry. Any token can still be revoked or invalidated before its expiry."},
    {"q": "Which access token should I use in production?", "a": "If you send messages for your own business, Meta recommends a system user access token. If you are a tech provider onboarding other businesses through Embedded Signup, use the business token you get by exchanging each customer's code."},
    {"q": "How do I check what an access token can do?", "a": "Call Graph API's debug_token endpoint with the token as input_token. It returns is_valid, expires_at, scopes and granular_scopes, which lists the Messaging account IDs each permission applies to."},
    {"q": "Can I use the temporary token from the API setup page in my app?", "a": "Only for a first test. Meta says it is a user access token that expires within hours and is regenerated on each visit to the page, so an app built on it stops sending as soon as it expires."}
  ]
}
---
A WhatsApp Cloud API access token is the bearer token Meta checks on every Cloud API call, and Meta documents three kinds: a short-lived user access token for first tests, a system user access token for a business sending its own messages, and a business integration system user token ("business token") for tech providers that onboard other businesses through Embedded Signup. Pick by who owns the WhatsApp account you are sending from, not by convenience.

> **Key takeaways**
> - The token on the App Dashboard's API setup page is a user access token. Meta says it expires within hours, so never ship it.
> - Sending for your own business: create a system user and generate a system token with only the WhatsApp permissions you need.
> - Serving many businesses: exchange each customer's Embedded Signup code, on your server, for that customer's business token.
> - Call `debug_token` to see whether a token is valid, when it expires and which WhatsApp accounts it can touch.

## Which access tokens does Meta offer for the WhatsApp Cloud API?

Meta's Access Tokens Guide for the WhatsApp Business Platform names three types. They differ in who creates them, whose assets they reach and how long they last.

| | User access token | System user access token | Business token (business integration system user) |
| --- | --- | --- | --- |
| How you get it | App Dashboard > WhatsApp > API setup, Graph API Explorer, or Facebook Login | Business settings > System users > Generate token | Exchange the code returned by Embedded Signup |
| Lifetime as Meta states it | Expires "every few hours" | "Long-lived"; Meta suggests a 60-day expiry for tests | No expiry stated; used "without ... requiring future re-authentication" |
| Reaches | What the logged-in person can access | Assets assigned to that system user | One onboarded customer's assets |
| Meant for | Your first test message | Direct developers, your own business | Tech providers and solution partners |
| Created by | You, while testing | Your team, in Business settings | Your server, once per customer |

Lifetimes are as Meta describes them at the time of writing (December 2026). Meta's Facebook Login guide adds a warning worth keeping in mind: "Do not depend on these lifetimes remaining the same." A token can also stop working before any expiry date: Meta says even long-lived tokens are still subject to invalidation for other reasons, and a revoked token is a common cause of [WhatsApp API error 190](/blog/whatsapp-api-error-190).

## Why is the API setup token not enough?

When you open WhatsApp > API setup in the App Dashboard, Meta shows a token you can paste straight into a curl command. Meta's guide is direct about it: "user access tokens expire quickly, so you have to keep generating a new one every few hours." The page also generates a new one on each visit.

That makes it fine for one thing: proving your app, test number and recipient are set up correctly. A cron job, a billing system or a webhook handler built on it works for an afternoon, then fails. If a team member generated it, it also carries that person's access, not a role you control.

## Which token should a business sending its own messages use?

If the WhatsApp Business Account belongs to your own business, Meta's advice is a system user access token. A system user is a non-human account inside your business portfolio, so the token does not depend on any employee's Facebook login.

### Create the system user and token

1. In Business settings, open **Users > System users** and click **Add**. Choose **Employee** unless you have a reason to give it **Admin**.
2. Assign your app to it with the **Manage app** permission.
3. Give it **Partial** or **Full** access to both the WhatsApp account and the Messaging account it should send from. Meta's docs now use "Messaging account" for what used to be called the WhatsApp Business Account. Meta says Admin system users get full access to all of these by default, while Employee system users only reach accounts you grant, and access to the Messaging account alone is not sufficient.
4. Click **Generate token**, pick an expiry, and select the permissions. Copy the token when it appears and put it straight into your server's secret store.

Meta's guide lists three permissions for this token: `business_management`, `whatsapp_business_management` and `whatsapp_business_messaging`. Its permissions page explains what each one is for, and that is where you can trim:

- `whatsapp_business_messaging`: send messages, receive message and status webhooks.
- `whatsapp_business_management`: templates, phone numbers, analytics, account webhooks.
- `business_management`: "only needed if you need to programmatically access your business portfolio".

A service that only sends messages from approved templates still needs `whatsapp_business_management` if it creates or lists templates through the API. Meta itself says programmatic portfolio access "is rarely needed", so most send-only services can leave `business_management` out.

## Which token does a tech provider use?

A tech provider (a company whose app sends on behalf of other businesses, such as a CRM or an agency platform) should not ask customers for their tokens. Meta's answer is the business token: "If you are a Tech Provider, use a Business Integration System User access token."

You get one per customer. The customer completes Embedded Signup in a popup on your site, the JavaScript SDK hands your page a code, and your server exchanges it:

```bash
curl --get 'https://graph.facebook.com/v27.0/oauth/access_token' \
  -d 'client_id=<APP_ID>' \
  -d 'client_secret=<APP_SECRET>' \
  -d 'code=<CODE>'
```

```json
{ "access_token": "<BUSINESS_TOKEN>", "token_type": "bearer" }
```

The examples here use Graph API v27.0, the version in Meta's current WhatsApp examples at the time of writing (December 2026). Three details from Meta's documentation shape your code. The code has "a time-to-live of 5 minutes", so exchange it as soon as it arrives. The request carries your app secret, and Meta says to "perform all of the requests ... using server-to-server requests". And the resulting token is "scoped to individual onboarded customers", so store it against that customer and never reuse it for another.

There is a gate before any of this works for outside businesses. Meta's permissions page says that if your clients use your app, you need App Review and Advanced access for each permission; without Advanced access, clients cannot grant the permission through Embedded Signup. How the popup and code reach your page is covered in our [guide to WhatsApp Embedded Signup and OAuth](/blog/whatsapp-embedded-signup-oauth).

## How do you inspect a token with debug_token?

Tokens are opaque. Meta's guide says "Do not parse, decode, or make assumptions about the format of an access token." To find out what a token is, ask Graph API. The `debug_token` endpoint takes the token to inspect as `input_token`. Meta's WhatsApp examples send your own system user token in the `Authorization` header; the Graph API reference says an app access token or an app developer's user token for the same app also works. Run it from a server:

```bash
curl --get 'https://graph.facebook.com/v27.0/debug_token' \
  --data-urlencode 'input_token=<TOKEN_TO_CHECK>' \
  -H 'Authorization: Bearer <YOUR_SYSTEM_USER_TOKEN>'
```

A shortened response for a business token, based on Meta's own sample:

```json
{
  "data": {
    "app_id": "<APP_ID>",
    "is_valid": true,
    "expires_at": 1665090000,
    "scopes": ["whatsapp_business_management", "whatsapp_business_messaging"],
    "granular_scopes": [
      { "scope": "whatsapp_business_management", "target_ids": ["<WABA_ID_NEWEST>", "<WABA_ID_OLDER>"] },
      { "scope": "whatsapp_business_messaging", "target_ids": ["<WABA_ID_NEWEST>", "<WABA_ID_OLDER>"] }
    ]
  }
}
```

What to read, in order:

- **`is_valid`**: false means stop and get a new token. If an `error` object is present, it holds the code and subcode a real API call with this token would return.
- **`app_id`**: the app the token was issued for. Meta's debugging guide says the token you inspect and the token you call with must be from the same app.
- **`expires_at`**: a Unix time. Convert it and compare it with the expiry you chose. In Meta's sample response for a system user token, `expires_at` is `0`.
- **`scopes`**: the permissions on the token. A missing `whatsapp_business_messaging` explains failed sends.
- **`granular_scopes`**: per permission, the Messaging account IDs it applies to. Meta says each entry lists "every Messaging account that has granted your app a given permission", with the most recently onboarded first. If `target_ids` is present and your account ID is not in it, the token cannot use that account. If `target_ids` is missing, the reference says the permission applies to all, as in Meta's system user sample.

Running `debug_token` once a day against each stored token is a cheap health check. It can catch a revoked token before a customer notices missing messages.

## How much access should a token have?

Least privilege applies to Meta tokens like any other credential. A token that can only send for one WhatsApp account does far less harm in a leaked log than one that can manage a whole business portfolio.

- **Use an Employee system user** and grant it only the WhatsApp and Messaging accounts it sends from.
- **Request only the permissions the code calls.** Drop `business_management` unless you automate the portfolio itself.
- **One system user per integration.** Meta's revoke action "revokes every token for the system user across all apps", so a shared system user means one leak forces you to cut off every service at once.
- **Keep the token and app secret on the server.** Meta says requests that use your app secret must only be made from server-side code, and that app access tokens must never be hard-coded into client-side code or app binaries.
- **Store it as an opaque string** in a column with no fixed maximum length, and record the business portfolio ID, app ID, system user ID and an admin contact separately, as Meta's guide recommends.

## Worked example: a Kochi agency with two kinds of work

A small agency in Kochi runs WhatsApp for its own enquiries and also builds a booking tool that three local clinics want to use with their own numbers.

1. **The agency's own number.** Its developer creates an Employee system user called "enquiries-bot", assigns the app and only the agency's own WhatsApp and Messaging accounts, and generates a token with the two WhatsApp permissions. It goes into the server's secret store, never into the repository.
2. **The clinics.** Asking each clinic for a token would mean three people creating system users in portfolios the agency does not control. Instead, the booking tool adds an Embedded Signup button. Each clinic owner signs in, picks their business and number, and the tool's server exchanges the code within the 5-minute window for that clinic's business token.
3. **A test number.** During development the team used the API setup token for one test message, then switched to the system token. The temporary token never reached a config file.
4. **The daily check.** A scheduled job calls `debug_token` for the agency token and each clinic token, and alerts the developer if `is_valid` is false or a clinic's Messaging account ID disappears from `granular_scopes`.

## How does Wasi handle the token?

If you connect a number to Wasi, you never hold a Meta token. Wasi is a tech provider: you complete Meta's Embedded Signup inside Wasi, Wasi's server exchanges the code with its app secret for your business's token, and stores that token encrypted (AES-256-GCM) in its database. Your own systems then call Wasi's Hub API with a Wasi API key instead, as shown in our [curl examples for sending a WhatsApp message](/blog/send-whatsapp-message-api-curl) and the [Wasi API reference](/developers).

That trade is the usual one. Calling Meta directly gives you full control of tokens and webhooks, and makes token expiry, revocation and storage your job. Using a provider moves that job to the provider, and your credential becomes a Wasi API key, managed under Settings > Developer / API, that never touches Meta at all. If you want to try the provider route, you can [create a Wasi account](/marketing/signup.html) and connect a number in a few minutes.
