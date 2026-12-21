---
{
  "title": "WhatsApp Embedded Signup OAuth: from popup to connected number",
  "description": "How WhatsApp Embedded Signup OAuth works end to end: the FB.login popup, session events, the server-side code exchange, then subscribe and register.",
  "slug": "whatsapp-embedded-signup-oauth",
  "cluster": "integrations",
  "primary_keyword": "whatsapp embedded signup oauth",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: Embedded Signup implementation (FB.login options, session events, 5-minute code)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation"},
    {"title": "Meta: Onboarding business customers as a Tech Provider (code exchange, subscribed_apps, register)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider"},
    {"title": "Meta: Onboard WhatsApp Business app users (featureType, skip registration, is_on_biz_app)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users"},
    {"title": "Meta: Manage Messaging accounts (debug_token granular_scopes)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-accounts"},
    {"title": "Meta: Client phone numbers (GET phone_numbers)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-phone-numbers"},
    {"title": "Meta: Graph API debug_token reference", "url": "https://developers.facebook.com/docs/graph-api/reference/debug_token"},
    {"title": "Meta: Embedded Signup versions (v4, v5, v2/v3 deprecation)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions"},
    {"title": "Meta: Embedded Signup version 5 (session info with messaging_account_ids)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Is WhatsApp Embedded Signup real OAuth?", "a": "Yes, underneath. It is Facebook Login for Business using the authorization code grant: the popup returns a short-lived code to your page, and your server exchanges it with your app secret for a business token scoped to that one customer."},
    {"q": "How long is the Embedded Signup code valid?", "a": "Meta says the exchangeable code has a time-to-live of 5 minutes, so send it to your server and exchange it straight away rather than queueing it."},
    {"q": "Why did I get a code but no phone_number_id?", "a": "The asset IDs arrive in a separate postMessage event, not in the login callback, and on v4 Meta's example for WhatsApp Business app onboarding shows only waba_id. Read the WABA from debug_token's granular_scopes and list its phone numbers from the server instead."},
    {"q": "Do I need to register a WhatsApp Business app number with a PIN?", "a": "No. Meta says to skip the registration step for a number onboarded from the WhatsApp Business app, because it is already registered. Check is_on_biz_app on the phone number before you call register."}
  ]
}
---
WhatsApp Embedded Signup is an OAuth authorization code flow run through Meta's JavaScript SDK. Your page calls `FB.login` with a `config_id` and `response_type: 'code'`, the business finishes Meta's popup, your page receives a short-lived code plus a separate event with the new asset IDs, and your server exchanges the code with your app secret for a business token. The number is not usable yet at that point: as a Tech Provider you still subscribe your app to the account's webhooks and, for a fresh Cloud API number, register it with a PIN.

> **Key takeaways**
> - Two channels come back to your page: the `FB.login` callback carries the code, a `postMessage` event carries the IDs. Handle each on its own.
> - Exchange the code on your server within 5 minutes. The app secret and the business token never go to the browser.
> - If the event did not give you `waba_id` or `phone_number_id`, find them from the server with `debug_token` and the phone numbers endpoint.
> - Subscribe to the account's webhooks for every customer, but register only numbers that are not already on the WhatsApp Business app.

## What happens, in order?

Here is the whole connect, as a sequence you can hold next to your logs:

1. Your page loads the Facebook JavaScript SDK and calls `FB.init` with your app ID and a Graph API version.
2. The business clicks your Connect WhatsApp button. You call `FB.login(callback, { config_id, response_type: 'code', override_default_response_type: true, extras })`.
3. Meta's popup takes over: the person logs in, enters and verifies the business phone number (on v4 this comes first), picks or creates the business portfolio and accounts, and reviews permissions.
4. The popup posts `WA_EMBEDDED_SIGNUP` message events to your window: a finish event with asset IDs, or `CANCEL`, or `ERROR`.
5. Your `FB.login` callback receives `authResponse.code`.
6. Your page sends the code, and any IDs it caught, to your server over your own logged-in session.
7. Your server calls `GET /oauth/access_token` with app ID, app secret and code, and gets the customer's business token.
8. If IDs are missing, the server reads them from `debug_token` and `GET /<WABA_ID>/phone_numbers`.
9. The server calls `POST /<WABA_ID>/subscribed_apps` so the customer's messages reach your webhook.
10. For a number that is not on the WhatsApp Business app, the server calls `POST /<PHONE_NUMBER_ID>/register` with a 6-digit PIN.
11. The business adds a payment method in WhatsApp Manager. Meta's Tech Provider guide treats that as the last onboarding step.

Meta also sends an `account_update` webhook when a customer completes the flow, so subscribe your app to that field before you go live.

## What does the browser code need?

Meta's implementation page gives the full client code. The parts that matter for debugging are the listener and the login call:

```js
const session = {};

window.addEventListener('message', (event) => {
  if (!event.origin.endsWith('facebook.com')) return;
  let data;
  try { data = JSON.parse(event.data); } catch { return; } // not every Facebook message is JSON
  if (data.type !== 'WA_EMBEDDED_SIGNUP') return;
  session.event = data.event;
  Object.assign(session, data.data); // keep fields from every event
});

function connectWhatsApp() {
  FB.login((response) => {
    const code = response.authResponse && response.authResponse.code;
    if (!code) return showError('No code came back. Run the signup again and click Finish on the last screen.');
    fetch('/api/whatsapp/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, waba_id: session.waba_id, phone_number_id: session.phone_number_id }),
    });
  }, {
    config_id: '<CONFIGURATION_ID>',
    response_type: 'code',
    override_default_response_type: true,
    extras: { setup: {} },
  });
}
```

The `config_id` decides which permissions and assets the popup asks for; creating that configuration is its own job, covered in [Facebook Login for Business config_id explained](/blog/facebook-login-for-business-config-id). Meta returns the IDs and code only to pages whose domain is in your app's Allowed domains and Valid OAuth redirect URIs, over HTTPS.

If the popup finishes but your listener never logs a single message, the usual suspect is your own `Cross-Origin-Opener-Policy` header; see [why a COOP header breaks OAuth popups](/blog/cross-origin-opener-policy-oauth-popup).

## Which session events arrive, and what do they carry?

This table follows Meta's implementation page for v4, which is what you get when `extras` sets no `version`:

| `event` value | When | `data` you can use |
| --- | --- | --- |
| `FINISH` | Completed the Cloud API flow | `waba_id`, `phone_number_id`, `business_id`, plus asset arrays such as `page_ids` and `catalog_ids` when the customer selected them |
| `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` | Completed with a WhatsApp Business app number (Coexistence) | Meta's example shows `waba_id` only |
| `CANCEL` | Left the flow early | `current_step`, the screen they left on, such as `PHONE_NUMBER_SETUP` |
| `ERROR` | Reported an error inside the flow | `error_message`, `error_code`, `session_id`, `timestamp` |

Four details catch most teams:

- **Closing the popup on the final screen is still a success.** Meta sends the finish event either way, but returns the code only when the person clicks **Finish**. A finish event with no code is a real outcome your UI should explain, not a crash.
- **The code and the event travel separately.** Meta documents them as two returns to your window and gives no order. Store whatever arrives and decide only when you have the code, or when a `CANCEL` or `ERROR` tells you to stop.
- **Coexistence changes the event name and thins the payload.** With `featureType: 'whatsapp_business_app_onboarding'` in `extras`, a Business app number finishes with the longer event name, and Meta's example payload carries only `waba_id`. Meta adds that this is the same numeric ID the account had before conversion, so keep using it.
- **v5 reshapes the payload.** At the time of writing (December 2026) v5 is the latest Embedded Signup version, chosen with `version: "v5"` in `extras`. There, Business app onboarding is on by default, and the finish event carries `messaging_account_ids` in place of `waba_id`, along with `phone_number_id` and `is_on_biz_app`. If you move to v5, read both shapes during the switch.

Log the `session_id` and `error_code` from `ERROR` events. Meta asks for both if you contact support.

## How do you exchange the code on the server?

Meta's Tech Provider guide is explicit: perform these requests server to server, never from the client. The code has a time-to-live of 5 minutes, so exchange it in the same request that receives it. The snippets here use Graph API v27.0, the latest version on Meta's pages at the time of writing (December 2026).

```js
// Express route behind your own login. The tenant comes from your session,
// never from the request body.
app.post('/api/whatsapp/connect', requireLogin, async (req, res) => {
  if (typeof req.body.code !== 'string' || !req.body.code) {
    return res.status(400).json({ error: 'Missing code' });
  }
  // This URL carries your app secret: server-side only, and never log it.
  const url = new URL('https://graph.facebook.com/v27.0/oauth/access_token');
  url.searchParams.set('client_id', process.env.META_APP_ID);
  url.searchParams.set('client_secret', process.env.META_APP_SECRET);
  url.searchParams.set('code', req.body.code);

  const r = await fetch(url);
  const data = await r.json();
  if (!r.ok) return res.status(502).json({ error: data.error?.message || 'Code exchange failed' });

  const businessToken = data.access_token; // never log it, never send it back
  await saveEncrypted(req.user.tenantId, businessToken);
  // next: resolve IDs, subscribe, register
  res.json({ ok: true });
});
```

The response is `{ "access_token": "...", "token_type": "bearer" }`. That token is a business integration system user access token, scoped to the one customer who finished the flow. How it differs from the other Meta token types, and how to store and rotate it, is in [WhatsApp Cloud API access tokens](/blog/whatsapp-cloud-api-access-token).

Bind the code to the logged-in tenant on your side. If your route trusts a tenant ID from the request body, anyone holding a valid code could attach a WhatsApp number to someone else's account.

## What if the session event never gave you the IDs?

You do not need the browser to supply them. With the business token in hand, the server can find both.

**The WABA.** Meta's newer pages call the WhatsApp Business account (WABA) a Messaging account, and `waba_id` now holds that Messaging account ID; it is the same number either way. Call `debug_token` with the business token as `input_token`, authenticated as your app. The `granular_scopes` array lists, per permission, the IDs the customer granted:

```bash
curl 'https://graph.facebook.com/v27.0/debug_token?input_token=<BUSINESS_TOKEN>' \
  -H 'Authorization: Bearer <APP_ACCESS_TOKEN>'
```

Look for the entry whose `scope` is `whatsapp_business_management`; its `target_ids` hold the WABA IDs, and Meta says the most recently onboarded accounts appear first. For the header, Meta's manage-accounts example uses a system user token; the debug_token reference also accepts an app access token for the app the inspected token belongs to. Either way, keep that credential out of the URL.

**The phone number.** List the account's numbers with the business token, asking for the fields you will branch on:

```bash
curl 'https://graph.facebook.com/v27.0/<WABA_ID>/phone_numbers?fields=id,display_phone_number,is_on_biz_app,platform_type' \
  -H 'Authorization: Bearer <BUSINESS_TOKEN>'
```

One number: use it. Several: decide whether you can tell which one the customer just connected, and if you cannot, ask a person rather than guess. A message sent from the wrong number of a business is hard to undo.

## What finishes the onboarding?

**Subscribe to webhooks.** `POST /<WABA_ID>/subscribed_apps` with the business token returns `{ "success": true }`. Until you do this, the customer's inbound messages do not reach your callback.

**Register, but only when it applies.** `POST /<PHONE_NUMBER_ID>/register` with `{"messaging_product": "whatsapp", "pin": "<6 digits>"}`. Meta notes the PIN becomes the number's two-step verification PIN, so generate it on the server and store it like any other secret.

For a number onboarded from the WhatsApp Business app, Meta's instruction is to **skip registration**: the number is already registered. To confirm a number is set up for both, read `is_on_biz_app` and `platform_type` on the phone number ID; `true` with `CLOUD_API` means it works with the Cloud API and the Business app. Decide from that field, not from whichever event name the browser happened to see.

**Coexistence extras.** Subscribe your app to `history`, `smb_app_state_sync` and `smb_message_echoes` as well as `account_update`, and start the history sync promptly: Meta gives you 24 hours after onboarding, after which the business must be offboarded and connect again. What the business keeps and loses on its phone is covered in [running the Business app and API on the same number](/blog/whatsapp-business-app-and-api-same-number).

## How does Wasi's connect button do it?

Wasi is a Tech Provider, and its Settings > WhatsApp > Connect WhatsApp button runs exactly this flow:

- The browser asks Wasi's server for the app ID and configuration ID (neither is a secret), then calls `FB.login` with `response_type: 'code'`, `override_default_response_type: true` and the Business app `featureType`, so both new numbers and Business app numbers can connect.
- The listener only accepts messages from origins ending in `facebook.com` and merges fields from every `WA_EMBEDDED_SIGNUP` event instead of keeping only the last one.
- Once the code arrives, the page waits a few seconds for a finish event, then posts the code to the server whether or not IDs came with it.
- The server takes the account from your logged-in session, exchanges the code with the app secret, and fills any missing IDs from `debug_token` and the phone numbers list. When more than one account or an ambiguous set of numbers comes back, it holds the connection for a person to pick instead of choosing one.
- It subscribes the app to the account, checks `is_on_biz_app` for the chosen number, registers with a random 6-digit PIN only when the number is not on the Business app, stores the token encrypted (AES-256-GCM) and syncs existing templates.

If you are connecting your own business rather than building a product, you do not need any of this: [sign up for Wasi](/marketing/signup.html) and use the button.

## Worked example: a clinic-software team in Coimbatore

An illustrative case, not a real customer: a team selling appointment software to clinics in Coimbatore adds a Connect WhatsApp button. Their first test with a clinic's existing WhatsApp Business app number gives them a code and a `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` event with no `phone_number_id`, and their server, written for the plain flow, stops with "missing phone number".

They change three things. The server no longer requires `phone_number_id` from the browser and resolves it from `/phone_numbers`. Registration is skipped whenever `is_on_biz_app` is `true`, because that clinic's front desk still uses the Business app on its phone. And the history sync starts right after subscribing, with a note on screen asking the clinic to keep the app open, well inside Meta's 24-hour window. Their logs now show one line per step (code received, token exchanged, IDs resolved, subscribed, registered or skipped), which turns a vague "connect failed" into a named step.
