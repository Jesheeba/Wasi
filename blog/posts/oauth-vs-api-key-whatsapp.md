---
{
  "title": "OAuth vs API key for WhatsApp: which should your app use?",
  "description": "OAuth vs API key for WhatsApp integrations: what each gives you, where each goes wrong, and which fits a backend, n8n, Zapier or a multi-tenant SaaS.",
  "slug": "oauth-vs-api-key-whatsapp",
  "cluster": "integrations",
  "primary_keyword": "oauth vs api key whatsapp",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "IETF RFC 6749: The OAuth 2.0 Authorization Framework", "url": "https://www.rfc-editor.org/rfc/rfc6749.html"},
    {"title": "IETF RFC 9700: Best Current Practice for OAuth 2.0 Security", "url": "https://www.rfc-editor.org/rfc/rfc9700.html"},
    {"title": "IETF RFC 6750: OAuth 2.0 Bearer Token Usage (section 5.3)", "url": "https://www.rfc-editor.org/rfc/rfc6750.html"},
    {"title": "OWASP Secrets Management Cheat Sheet", "url": "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html"},
    {"title": "Meta: Embedded Signup overview (exchangeable code, business tokens)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview"},
    {"title": "Wasi Hub API reference (authentication, one key per integration)", "url": "https://wasi.sirahagents.com/developers"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Is an API key less secure than OAuth?", "a": "Not by itself. A long random API key kept on a server is a sound credential for your own systems. OAuth is safer when a third party needs access to someone else's account, because that person consents to a limited scope and can revoke one app without affecting the others."},
    {"q": "Does the WhatsApp Cloud API use OAuth?", "a": "Meta's Embedded Signup, the flow a provider uses to connect a business's number, is OAuth-style: the business approves permissions and the provider's server exchanges a short-lived code for a business token. After that, Cloud API calls carry that token as a bearer token."},
    {"q": "Should I put a WhatsApp API key in my mobile app or website?", "a": "No. Anyone who can read the app or the page source can copy the key and send messages as your business. Call your own server from the app, and let the server call the WhatsApp provider."},
    {"q": "Does Wasi support OAuth for third-party apps?", "a": "Not at the time of writing. Wasi's Hub API, Zapier app, n8n node and MCP server all authenticate with a Bearer API key created under Settings > Developer / API."},
    {"q": "How do I rotate a WhatsApp API key without downtime?", "a": "Create a second key, switch your integration to it, confirm messages still go out, then revoke the old one. In Wasi you cannot revoke your only active key, so creating the new one first is the natural order."}
  ]
}
---
Use an API key when your own server, script or automation tool talks to a WhatsApp provider on your own account. Use OAuth 2.0 with the authorization code flow when your app needs access to other businesses' accounts, so each business approves a limited set of permissions and can cut your app off without changing anything else. In WhatsApp today both exist side by side: Meta's Embedded Signup, which connects a business's number to a provider, works the OAuth way, while most provider APIs you call afterwards, Wasi's Hub API included, take an API key.

> **Key takeaways**
> - An API key is one secret in one header. It suits server-to-server calls on your own account and tools such as n8n or Zapier.
> - OAuth suits delegation: a business consents to a scope, you never see its password, and access can be revoked per app.
> - Both are bearer credentials. Whoever holds the key or token can use it, so neither belongs in a browser, a mobile app or a URL.
> - With API keys, use one key per integration so you can revoke one without breaking the rest.

## What does OAuth 2.0 give you that an API key does not?

RFC 6749, the OAuth 2.0 standard, says the framework "enables a third-party application to obtain limited access to an HTTP service" on behalf of the person or business that owns the data. Four properties come with that.

- **Delegation without sharing a password.** The account owner signs in on the provider's own page, not yours. RFC 6749 opens by listing what goes wrong when people hand their credentials to third parties instead, including that they "cannot revoke access to an individual third party without revoking access to all third parties".
- **Scoped consent.** The app asks for named permissions (the `scope` parameter) and the owner sees them before approving. RFC 9700, the current security best practice, adds that a token's privileges "SHOULD be restricted to the minimum required".
- **Per-app revocation.** Because each app holds its own grant, the owner can remove one app and leave the others running.
- **Short-lived tokens with a refresh path.** The authorization code is single use, and RFC 6749 recommends it live no longer than 10 minutes. Access tokens can be short-lived (RFC 6750 says token servers SHOULD issue bearer tokens that last one hour or less), with a refresh token used to get new ones, so a leaked access token stops working on its own.

The price is moving parts: a redirect back to your site, a `state` value to tie the response to the request, a server-side code exchange, token storage and refresh handling. RFC 9700 also requires PKCE for public clients, recommends it for confidential ones, and says clients "SHOULD NOT use the implicit grant". Each step is small, but each one is somewhere to get it wrong. The [guide to the OAuth state parameter and redirect_uri](/blog/oauth-state-parameter-redirect-uri) covers the redirect side.

## What does an API key give you?

Simplicity. The provider generates a long random secret, you store it on your server, and every request carries it in one header:

```bash
curl https://wasi.sirahagents.com/api/v1/account \
  -H "Authorization: Bearer wasi_YOUR_API_KEY"
```

There is no browser step, no redirect and no refresh logic. That is exactly what a cron job, a billing system, an n8n workflow or a Zapier connection wants: paste the key into a credential field once and it keeps working until someone revokes it.

The trade-offs are the mirror image of OAuth's strengths. An API key is usually long-lived, often covers everything the account can do, and identifies the account rather than a person who consented. RFC 6750, which defines bearer tokens, puts the core risk plainly: any party in possession of a bearer token "can use it to get access to the associated resources". The same is true of an API key sent the same way. If it leaks, the holder can send WhatsApp messages as your business until you revoke it.

## What can go wrong with each?

The failures are different, so the defences are too.

**API keys** leak through ordinary paths: committed to a Git repository, pasted into front-end JavaScript, logged by a proxy, shared in a chat thread, or left in a former contractor's n8n instance. RFC 6750 says bearer tokens "SHOULD NOT be passed in page URLs", because URLs end up in browser history and server logs; treat keys the same way. The fix for a leak is revocation, which is only painless if each integration had its own key.

**OAuth** fails at the edges of the flow: a redirect URI that accepts more than it should, a missing or unchecked `state` value, a code exchanged in the browser instead of on the server, or a refresh token stored where an attacker can read it. Refresh tokens deserve the same care as API keys because they are long-lived; RFC 9700 requires that refresh tokens issued to public clients be sender-constrained or rotated. How to keep them safe at rest is in our guide to [storing OAuth tokens and API keys securely](/blog/store-oauth-tokens-securely).

## Which one fits your integration?

| Situation | Use | Why |
| --- | --- | --- |
| Your own backend sends order updates or OTPs from your own number | API key | One account, server-to-server, nobody else to ask for consent |
| n8n, Zapier or Make running workflows on your own account | API key, one per tool | These tools store a credential and call the API on a schedule |
| An AI assistant on your laptop reading your inbox through MCP | API key, kept in the MCP config | Local, single user, easy to revoke |
| An agency running automations for a few client accounts | API key per client per tool, created by the client | The client keeps control and can revoke the agency's key alone |
| A SaaS that connects many businesses' own WhatsApp numbers | OAuth: Meta's Embedded Signup, as a Tech Provider | Each business must consent and keep control of its own account |
| A SaaS that wants to use accounts customers already hold with a provider | OAuth if the provider offers it; otherwise each customer creates a key for you | Consent and per-customer revocation |
| A mobile app or website that sends WhatsApp messages | Neither in the client: call your own server | Anything shipped to a device can be read |

The question that settles most cases: **whose account is it?** If it is yours, an API key on your server is the plain, correct answer. If it belongs to someone else, they should grant access through a consent screen rather than hand you a secret.

## How do Meta and WhatsApp providers handle it?

Meta uses OAuth where consent matters. A provider that onboards businesses runs Embedded Signup, which is built on Facebook Login for Business: the business approves the provider's permissions on Meta's screen, Meta returns an exchangeable code to the provider's page, and the provider's server exchanges it for a business token in a server-to-server call. Which permissions are involved, and how a provider gets approval to request them, is covered in our guide to [the whatsapp_business_management permission](/blog/whatsapp-business-management-permission).

Many WhatsApp provider APIs then authenticate the provider's own customers with API keys, because those customers are calling their own account.

Wasi works this way at the time of writing (December 2026). Connecting a number uses Meta's Embedded Signup. Everything a developer calls afterwards uses a Wasi API key as a Bearer token: the Hub API, the Zapier app (a private beta, where you paste the key into the connection), the n8n community node (a "Wasi API" credential) and the MCP server (a `WASI_API_KEY` setting). You never handle the Meta business token; Wasi holds it and sends through your connection.

Wasi does not offer OAuth to third-party apps today, so there is no general consent screen that any app can send a business to. One thing comes close. For a partner platform registered with Wasi, a "Connect with Wasi" flow sends the business to Wasi to approve, then back to the partner's registered redirect address with a `state` value and a code that works once within 10 minutes. The partner's server exchanges that code, together with its own secret, for an ordinary Hub API key. That is not full OAuth: there are no access tokens and no refresh tokens, just a key the business can disconnect from its settings.

## Worked example: an agency in Chennai with three client accounts

A small agency builds WhatsApp automations in n8n for a dental clinic, a furniture store and a coaching centre, each with its own Wasi account. This example is illustrative, not a customer.

1. **The client creates the key.** In Wasi, the clinic's owner opens Settings > Developer / API, clicks **New API Key** and names it "Agency n8n". Wasi shows the key once.
2. **The agency stores it in one place.** It goes straight into an n8n "Wasi API" credential labelled with the client's name, never into a spreadsheet or a workflow's JSON.
3. **Every system gets its own key.** The clinic's website, which sends appointment confirmations, has its own key named "Website", so the agency's key is not involved in it. The furniture store and the coaching centre each create their own "Agency n8n" key in their own accounts.
4. **Activity stays attributable.** Wasi's inbox shows which key sent each API message, and the key list shows when each key was last used.
5. **The contract ends.** The clinic revokes "Agency n8n". It stops working immediately, and the clinic's website key is untouched.

At no point did the agency need OAuth, because each client could create and revoke a key in its own settings. The calculation changes only if the agency becomes a product: if it wanted fifty clinics to sign up and connect their own WhatsApp numbers to its software, it would need its own Meta app, Embedded Signup and App Review.

## How should you handle API keys day to day?

- **One key per integration, named after it.** "Billing system", "n8n", "Website". The OWASP Secrets Management Cheat Sheet asks for least privilege, with access scoped to the secrets each workload needs; a Wasi key works across the whole account, so separate keys are how you contain a leak.
- **Server only.** Never in front-end code, a mobile app, a Git repository or a URL query string.
- **Keep it in a secrets manager where you can.** OWASP notes that environment variables can leak through process listings, crash dumps and logs, and says they are "not recommended unless the other methods are not possible".
- **Copy it at creation.** Wasi stores only a hash of each key, so a lost key cannot be shown again; you create a new one.
- **Rotate by overlap.** Create the new key, switch the integration, confirm a message goes out, then revoke the old key. Wasi does not let you revoke your only active key, which makes this order the natural one.
- **Revoke on any doubt.** OWASP says to revoke secrets immediately when they are no longer needed or on any suspicion of compromise. People leaving, vendors changing and a key seen in a log all count.
- **Watch "Last used".** A key that should be idle but shows recent use is worth investigating.

The authentication section of the [Wasi API reference](/developers) lists the error codes a revoked or missing key returns, so your integration can fail loudly instead of retrying a dead key.
