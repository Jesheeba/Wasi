---
{
  "title": "Facebook Login for Business config_id for WhatsApp signup",
  "description": "What a Facebook Login for Business config_id is, how to create one for WhatsApp Embedded Signup, and why response_type 'code' and the override matter.",
  "slug": "facebook-login-for-business-config-id",
  "cluster": "integrations",
  "primary_keyword": "facebook login for business config_id",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: Facebook Login for Business (configurations, token types, config_id in FB.login, troubleshooting)", "url": "https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business"},
    {"title": "Meta: Embedded Signup implementation (Client OAuth settings, creating the configuration, FB.init version)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation"},
    {"title": "Meta: Embedded Signup version 4 (configuration selects products, required assets and permissions)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-4"},
    {"title": "Meta: Embedded Signup versions (latest version, launch config check)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions"},
    {"title": "Meta: Access tokens guide (business integration system user tokens)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens"},
    {"title": "Meta: Embedded Signup version 5 (Messaging account and WhatsApp account)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "What is config_id in Facebook Login for Business?", "a": "It is the ID of a configuration you save in the App Dashboard under Facebook Login for Business > Configurations. The configuration fixes the token type, assets and permissions, and you pass its ID to FB.login instead of a scope list."},
    {"q": "Should I still pass scope with config_id?", "a": "No. Meta says config_id replaces scope for business token configurations and that scope should not be used. The permissions come from the configuration."},
    {"q": "Why does FB.login return an access token instead of a code?", "a": "Business integration system user tokens only use the authorization code grant. Set response_type to 'code' and override_default_response_type to true, and check that the configuration's token type is a system-user access token."},
    {"q": "Can I change permissions without changing code?", "a": "Yes, in practice: edit or create a configuration in the App Dashboard and switch the config_id your server hands to the page. Any new permission still needs Advanced Access before businesses you do not own can grant it."}
  ]
}
---
A `config_id` is the ID of a Facebook Login for Business configuration: a saved bundle of token type, assets and permissions that you create in Meta's App Dashboard and pass to `FB.login` in place of a `scope` list. For WhatsApp Embedded Signup it must be a configuration built on the Embedded Signup login variation that issues a system-user access token, and the login call must add `response_type: 'code'` and `override_default_response_type: true` so Meta returns a code your server can exchange.

> **Key takeaways**
> - The configuration, not your JavaScript, decides what the business is asked to grant. Change permissions in the dashboard, then point your page at the new `config_id`.
> - Pick **System-user access token** for WhatsApp. That is what produces the long-lived business token a Tech Provider needs.
> - `config_id` replaces `scope`. Do not send both.
> - Select only the assets you actually use. An unneeded asset screen is a place for the business to give up.

## What is a Facebook Login for Business configuration?

Meta calls Facebook Login for Business "the preferred authentication and authorization solution for tech providers" building on its business tools. Instead of asking for permissions in code, you describe the login once in the App Dashboard, under **Facebook Login for Business > Configurations**, and save it. Each saved configuration records:

- the **access token type** your app receives: a user access token or a system-user access token, plus its expiration;
- the **assets** the business is asked to share, such as WhatsApp accounts, Facebook Pages or ad accounts;
- the **permissions** your app requests on those assets.

Saving it gives you a Configuration ID. You can keep several configurations and show different ones to different sets of users, for example one for messaging-only customers and one that also requests ad accounts.

## How is it different from classic Facebook Login scopes?

Classic Facebook Login takes a `scope` list in code and asks a person for those permissions. Facebook Login for Business moves the request into the saved configuration, and lets you choose between two token types that behave very differently:

| | User access token configuration | System-user access token configuration |
| --- | --- | --- |
| What you pass to `FB.login` | `config_id` | `config_id`, `response_type: 'code'`, `override_default_response_type: true` |
| Who logs in | A person, with their personal Facebook account | A person acting for a business portfolio |
| Access | Inherited: whatever assets that person can reach today | Delegated: only the assets the business picked in the dialog |
| OAuth grant type | Implicit by default, authorization code supported | Authorization code only |
| Token lifetime | Short-lived | Defaults to never expire |
| How the business revokes it | Facebook > Settings & privacy > Settings > Security and login > Business Integrations | Business Settings > Integrations > Connected apps |

The right-hand column is what WhatsApp Embedded Signup uses. Meta's access token guide says a Tech Provider should use a business integration system user access token, and that to generate one you must implement Embedded Signup configured with Facebook Login for Business and exchange the code it returns. The differences between that token and the other Meta token types are covered in [WhatsApp Cloud API access tokens](/blog/whatsapp-cloud-api-access-token).

## How do you create one for WhatsApp Embedded Signup?

### Before you start

- The app must be a business type app, or have a use case that supports Facebook Login for Business.
- To onboard businesses you do not own, the permissions you request need **Advanced Access** through App Review. For Cloud API that is `whatsapp_business_management` and `whatsapp_business_messaging`. Meta also requires advanced access to `public_profile` before a Facebook Login for Business app goes live.
- Under **Facebook Login for Business > Settings > Client OAuth settings**, Meta asks you to turn on Client OAuth login, Web OAuth login, Enforce HTTPS, Embedded Browser OAuth Login, Strict Mode for redirect URIs and Login with the JavaScript SDK. Add every domain that will host the button, including staging, to **Allowed domains** and **Valid OAuth redirect URIs**. Only HTTPS domains work.

### Create the configuration

1. Open **Facebook Login for Business > Configurations**.
2. Either click **Create from template** and choose **WhatsApp Embedded Signup Configuration With 60 Expiration Token**, which Meta describes as covering the most commonly used permissions and access levels, or click **Create configuration** and give it a name you will recognise later.
3. For a custom configuration, choose the **WhatsApp Embedded Signup** login variation (the version 4 page calls it simply **Embedded Signup**).
4. Select the products to onboard. Meta says selecting products in a new configuration puts you on Embedded Signup v4, and that the flow then selects the assets and permissions each product needs. For plain messaging, **Cloud API** needs two assets, the WhatsApp account (WAAC, which holds the phone number and profile) and the Messaging account (the account `waba_id` identifies, which holds templates, billing and webhook subscriptions), with the two WhatsApp permissions above.
5. Set the access token type to **System-user access token** and choose the expiration. Meta notes that with this type your app users must log in through a business portfolio.
6. Leave out assets you will not use. Meta's own example: request Catalogs when you do not need them, and customers "will likely abandon the flow at the catalog selection screen".
7. Finish and copy the Configuration ID.

An illustrative case, not a real customer: an agency in Pune runs a WhatsApp CRM for Indian D2C brands and needs only messaging. It creates one configuration with Cloud API, the WhatsApp account and Messaging account, and the two WhatsApp permissions. When a client later wants click-to-WhatsApp ads, the agency creates a second configuration that also selects that product (it brings Facebook Pages, ad accounts and the ads permissions; Meta lists it as limited availability at the time of writing) and shows it only to that client. The connect code does not change; the server hands out a different `config_id`.

## Where does config_id go in FB.login?

Into the options object, where `scope` used to be:

```js
// Before: classic Facebook Login
FB.login(onLogin, { scope: 'whatsapp_business_management,whatsapp_business_messaging' });

// After: Facebook Login for Business, business token configuration
FB.login(onLogin, {
  config_id: '<CONFIG_ID>',
  response_type: 'code',
  override_default_response_type: true,
  extras: { setup: {} }, // Embedded Signup options
});
```

Meta's wording explains each line. `config_id` "has replaced `scope` (which should not be used)". `response_type` is `code` "since business integration system user access tokens require the authorization code grant type". And `override_default_response_type` "must be set to `true`"; when it is true, the response types you pass "take precedence over the default types". Treat it as required: a code is the only thing your server can exchange for a business token.

The code then goes to your server, which exchanges it with your app secret by a server-to-server call. That exchange, and everything after it (session events, finding the WhatsApp account, subscribing webhooks, registering the number), is in [WhatsApp Embedded Signup OAuth, end to end](/blog/whatsapp-embedded-signup-oauth).

## What happens if the configuration is wrong?

Meta's troubleshooting section names two causes of errors that business clients see: "Config ID is invalid", and a business token configuration "invoked with an incorrect `response_type`". The rest of this table follows from Meta's documented requirements:

| What you see | Likely cause | Fix |
| --- | --- | --- |
| The dialog says the configuration is invalid | Wrong or deleted `config_id`, or one from a different app | Copy the ID again from this app's Configurations panel |
| Callback has an access token but no `code` | `response_type: 'code'` or the override is missing, or the configuration issues user access tokens | Add both options; recreate the configuration with a system-user token |
| The business sees screens for Pages or catalogs you never use | Extra assets in the configuration | Remove them, or create a slimmer configuration |
| Your app ends up with no permissions at all | One requested permission was not granted; Meta grants none unless all are granted | Request only what the product needs |
| Works for your team, fails for real customers | Permissions lack Advanced Access, so only people with an app role can grant them | Complete App Review for each permission |
| Popup finishes but your page receives no IDs or code | The page's domain is missing from Allowed domains or Valid OAuth redirect URIs | Add the exact HTTPS domain |

One more trap: Meta says classic Facebook Login does not support `config_id`. If you ever roll an app back from Facebook Login for Business, the login dialog may fail to load until you replace `config_id` with `scope` again.

## Which version should FB.init use?

Two versions are in play, and mixing them up causes confusion.

- **The Graph API version in `FB.init`.** Meta's Embedded Signup page says you will not use the SDK's own API methods here and tells you to set it to the latest Graph API version, which is **v27.0** at the time of writing (December 2026). Pin an explicit value, never leave it out, and review it with each Graph release alongside the version your server uses for the code exchange.
- **The Embedded Signup version.** It is set with `version` in `extras` (for example `version: "v5"`). At the time of writing v5 is the latest; Meta deprecated v2 and v3 on 15 October 2026 and now serves those requests, and requests with no or an invalid `version`, as v4. To see which version, products and session info format a given `extras` object will get, use **WhatsApp > Embedded Signup Builder > Check a launch config** in the App Dashboard.

## How does Wasi keep its config_id?

Wasi keeps its app ID and configuration ID in server environment variables and gives them to the logged-in browser from a small endpoint, since neither is a secret. The app secret never leaves the server, and the code is exchanged there. Its `FB.login` call uses `config_id`, `response_type: 'code'` and `override_default_response_type: true`, with no `scope`. If you are a business that just wants its number connected, the [WhatsApp Business API setup guide for India](/blog/get-whatsapp-business-api-india) walks through the same popup from the other side, or you can [sign up for Wasi](/marketing/signup.html) and press Connect WhatsApp.
