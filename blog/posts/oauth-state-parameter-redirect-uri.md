---
{
  "title": "OAuth state parameter and redirect URI: a developer checklist",
  "description": "How the OAuth state parameter and exact redirect URI matching stop login CSRF and code theft, with a signed-state Node.js example and a launch checklist.",
  "slug": "oauth-state-parameter-redirect-uri",
  "cluster": "integrations",
  "primary_keyword": "oauth state parameter redirect uri",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "IETF RFC 6749: The OAuth 2.0 Authorization Framework (state, code lifetime, CSRF)", "url": "https://www.rfc-editor.org/rfc/rfc6749.html"},
    {"title": "IETF RFC 9700: Best Current Practice for OAuth 2.0 Security (exact matching, PKCE, open redirectors)", "url": "https://www.rfc-editor.org/rfc/rfc9700.html"},
    {"title": "IETF RFC 7636: Proof Key for Code Exchange (PKCE)", "url": "https://www.rfc-editor.org/rfc/rfc7636.html"},
    {"title": "OWASP OAuth 2.0 Cheat Sheet", "url": "https://cheatsheetseries.owasp.org/cheatsheets/OAuth2_Cheat_Sheet.html"},
    {"title": "Google: Using OAuth 2.0 for Web Server Applications (redirect URI matching, state)", "url": "https://developers.google.com/identity/protocols/oauth2/web-server"},
    {"title": "Meta: Embedded Signup implementation (exchangeable code lifetime)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation"},
    {"title": "Node.js crypto: timingSafeEqual", "url": "https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "What is the state parameter in OAuth?", "a": "It is a value your app sends with the authorization request and the provider returns unchanged on the callback. RFC 6749 describes it as an opaque value used to keep state between the request and the callback, and it is the usual way to stop login CSRF."},
    {"q": "Do I still need state if I use PKCE?", "a": "RFC 9700 says a client may rely on PKCE for CSRF protection once it has confirmed the authorization server supports PKCE. Most apps keep state anyway, because it also carries the page to return to and catches expired or replayed callbacks early."},
    {"q": "Why do I get a redirect_uri_mismatch error?", "a": "The redirect URI in your request does not exactly match one you registered with the provider. Google, for example, compares the scheme, case and trailing slash, so https://app.example.com/callback and https://app.example.com/callback/ are different URIs."},
    {"q": "Can I register a wildcard redirect URI?", "a": "You should not. RFC 9700 requires authorization servers to use exact string matching, because any weak page that a wildcard or prefix covers can be used to collect authorization codes."},
    {"q": "How long should an OAuth state value be valid?", "a": "No RFC fixes a number. Keep it short, a few minutes to about 15, accept it once, and reject it when it does not belong to the browser session that started the login."}
  ]
}
---
The OAuth state parameter ties a callback to the browser session that started the login, so an attacker cannot push their own authorization code into your user's session. Exact redirect URI matching makes sure the provider only ever delivers that code to an address you registered. You need both: state protects your callback, and the redirect URI protects the code on its way to you.

> **Key takeaways**
> - Make state unguessable, bind it to the user's session, give it a short expiry and accept it only once.
> - Register complete redirect URIs and expect exact string matching. No wildcards, no prefixes.
> - Use PKCE with S256 where the provider supports it. RFC 9700 requires it for public clients and recommends it for everyone else.
> - Exchange authorization codes on your server, once, soon after they arrive.

## What attack does the state parameter stop?

Picture a "Connect your Google account" button in your CRM. Without a state check, this works:

1. An attacker starts the same connect flow from their own browser, signs in with their own Google account and stops their browser from following the redirect back to your app. They now hold a valid, unused callback URL: `https://app.example.com/oauth/callback?code=ATTACKER_CODE`.
2. They get a signed-in user of your app to open that URL, through a link, an image tag or a hidden form.
3. Your callback sees a logged-in user and a valid code, exchanges it, and links the attacker's Google identity to the victim's account.

The victim never clicked "Connect". If that link is used for sign-in, the attacker can now log in to the victim's account with Google. If it is a data connection, the victim's records start syncing with an account the attacker controls. This is cross-site request forgery (CSRF) against your callback, and RFC 6749 describes the data version of it: the client ends up using the attacker's resources instead of the victim's.

RFC 6749, section 10.12, asks the client to send a value that binds the request to the user agent's authenticated state, and says that value "MUST contain a non-guessable value". RFC 9700, the OAuth 2.0 security best current practice, tightens this: unless the client relies on PKCE (or, in OpenID Connect, the `nonce`), it must use one-time CSRF tokens carried in `state` and securely bound to the user agent. RFC 6749 even suggests a hash of the session cookie as the binding value, which is what the example below uses. The OWASP OAuth 2.0 cheat sheet repeats the same rule.

## How do you generate, bind and verify state?

There are two sound designs. Pick one based on whether your app already keeps server-side sessions.

| | Stored state | Signed state |
| --- | --- | --- |
| What you send | 32 random bytes, base64url | A payload plus an HMAC signature |
| Where truth lives | Server session or a database row | In the value itself, checked with a server secret |
| Binding to the browser | The session that stored it | A hash of the session cookie inside the signed payload |
| Single use | Delete it when the callback arrives | Record the nonce as used until it expires |
| Good fit | Apps with a session store already | Stateless apps, several servers, redirects that cross domains |

Whichever you choose, four checks happen on the callback: the value is present, it is authentic, it has not expired, and it belongs to this browser and has not been used before.

### A signed state in Node.js and Express

This version signs the state with HMAC-SHA256, binds it to a hash of the session cookie, expires it after 10 minutes and refuses a second use. It assumes `cookie-parser` is installed and `sid` is your httpOnly session cookie.

```js
const crypto = require('crypto');
const SECRET = process.env.STATE_SECRET;   // 32+ random bytes, server only
const TTL_MS = 10 * 60 * 1000;
const used = new Map();                    // nonce -> expiry; use Redis or a DB table with several servers

const sidHash = (req) =>
  crypto.createHash('sha256').update(String(req.cookies.sid || '')).digest('base64url');

function signState(req, returnTo) {
  const payload = Buffer.from(JSON.stringify({
    s: sidHash(req),
    n: crypto.randomBytes(16).toString('base64url'),
    e: Date.now() + TTL_MS,
    r: returnTo,                           // a fixed path you chose, never raw user input
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyState(req, state) {
  const [payload, sig] = String(state || '').split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
  if (!(data.e > Date.now()) || data.s !== sidHash(req) || used.has(data.n)) return null;
  used.set(data.n, data.e);                // prune entries whose expiry has passed
  return data;
}
```

And the two routes that use it:

```js
const REDIRECT_URI = 'https://app.example.com/oauth/callback';   // from config, never from the Host header

app.get('/connect', requireLogin, (req, res) => {
  const url = new URL(process.env.AUTHORIZE_URL);
  url.searchParams.set('client_id', process.env.OAUTH_CLIENT_ID);
  url.searchParams.set('redirect_uri', REDIRECT_URI);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', signState(req, '/settings/integrations'));
  res.redirect(url.toString());
});

app.get('/oauth/callback', requireLogin, async (req, res) => {
  const state = verifyState(req, req.query.state);
  if (!state) return res.status(400).send('This connection request expired or was not started here. Please try again.');
  // Exchange req.query.code on the server, sending the same REDIRECT_URI.
  res.redirect(state.r);
});
```

Three details matter. The comparison uses `crypto.timingSafeEqual`, so the response time does not reveal how much of a forged signature was right. The length check comes first because `timingSafeEqual` throws on buffers of different lengths. And the return path is signed, so nobody can swap it for an outside address; even so, set it from your own code, not from a query parameter.

If your app has no session cookie, set a short-lived random httpOnly cookie when the user clicks "Connect" and bind the state to that instead.

## Why must the redirect URI match exactly?

The authorization code travels to whatever `redirect_uri` the provider accepts. If the provider compared only a prefix such as `https://app.example.com/`, any page under that prefix becomes a possible landing spot for someone else's code:

- an open redirect such as `/go?url=...` forwards the browser, with the code in the URL, to an attacker's site;
- a page that shows user content or loads third-party scripts can leak the full URL, code included;
- a wildcard subdomain covers every forgotten staging host and every subdomain someone can take over.

RFC 9700 settles it: authorization servers "MUST utilize exact string matching", with one exception for native apps, which may use a variable port on `localhost`. RFC 6749 also requires the `redirect_uri` sent in the token request to be identical to the one in the authorization request. Google's web-server guide says the URI must exactly match an authorized redirect URI, scheme, case and trailing slash included, and rejects anything else.

What this means for your code:

- Register each full callback URL, one per environment. Add `https://staging.app.example.com/oauth/callback` as its own entry rather than a pattern.
- Build `redirect_uri` from configuration, not from the incoming request's Host header.
- Remove open redirects from your own site. RFC 9700 says clients "MUST NOT expose open redirectors", and an open redirect on the callback's host undoes exact matching.

## Where does PKCE fit?

PKCE (Proof Key for Code Exchange, RFC 7636) protects the code itself. Before redirecting, you create a random `code_verifier` of 43 to 128 characters, keep it on your server, and send its hash as `code_challenge`. When you exchange the code, you send the verifier. Someone who intercepted the code cannot redeem it without the verifier.

```js
const verifier = crypto.randomBytes(32).toString('base64url');          // 43 characters
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
// authorize: code_challenge=<challenge>&code_challenge_method=S256
// token:     code_verifier=<verifier>
```

RFC 9700 says public clients, such as mobile apps and single-page apps that cannot keep a secret, MUST use PKCE, and recommends it for confidential server-side clients. It names `S256` as the only challenge method that keeps the verifier out of the authorization request; the `plain` method does not. Check your provider's documentation for whether it supports PKCE for your client type before relying on it, and keep the state check either way.

## How long should an authorization code live?

Briefly, and once. RFC 6749 recommends a maximum code lifetime of 10 minutes and says that if a code is used more than once, the server "MUST deny the request" and should revoke tokens already issued from it. RFC 9700 says codes must be invalidated after their first use. Providers are often stricter: Meta's Embedded Signup guide gives its exchangeable code a time-to-live of 5 minutes at the time of writing (December 2026).

On the client side, exchange the code immediately, from your server, with your client secret and the same redirect URI. Never send a client secret to the browser. If you run the authorization side yourself, store only a hash of each code, bind it to the client and redirect URI it was issued for, and mark it used in the same database transaction that issues the credential.

## How does Wasi handle state and redirect URIs?

The clearest example in Wasi is the flow partner apps use to connect a business account.

**Connect with Wasi for partner apps.** This is OAuth-like, not full OAuth: there are no access or refresh tokens. A partner app sends the business to Wasi with a `redirect_uri` and its own `state`. Wasi continues only if that redirect URI exactly matches one registered for the partner; otherwise it shows an error and never redirects. After an Owner or Admin clicks Allow, Wasi returns the partner's state unchanged for the partner to check, with a random code that is valid for 10 minutes. Wasi stores only a hash of the code. The partner's server exchanges it, once, with its secret, and receives an ordinary Wasi API key. A second attempt with the same code is refused and the key issued with it is revoked.

Everything else that talks to Wasi from outside, including Zapier, the [n8n WhatsApp node](/blog/n8n-whatsapp-integration) and the MCP server, uses an API key in a Bearer header, as described in the [Wasi API reference](/developers). If you are adding WhatsApp to your own product, you can [create a Wasi account](/marketing/signup.html) and generate a key under Settings > Developer / API.

## What should you check before launch?

- State comes from `crypto.randomBytes` or equivalent, never `Math.random()` or a timestamp.
- State is bound to the browser that started the flow, expires within minutes, and is rejected on a second use.
- Signature checks use a constant-time comparison.
- Every redirect URI is registered in full; none uses a wildcard.
- `redirect_uri` comes from configuration and is identical in the authorize and token requests.
- No open redirect exists on the callback's host.
- PKCE with S256 is on wherever the provider supports it.
- Codes are exchanged once, server-side, and the client secret never reaches the browser.
- A failed state check shows a plain "please try again" page and logs the reason, without exchanging the code.

If your connect button opens the provider in a popup and the popup never reports back to your page, the cause is usually a response header rather than OAuth. That case has its own fix in [Cross-Origin-Opener-Policy and OAuth popups](/blog/cross-origin-opener-policy-oauth-popup). Once a connection works and you are sending messages, the [curl examples for the WhatsApp API](/blog/send-whatsapp-message-api-curl) show the next step.
