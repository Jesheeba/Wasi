---
{
  "title": "Google sign-in: ID token vs access token, and how to verify",
  "description": "Google sign-in ID token vs access token: which one proves who the user is, how to verify the ID token on your server, and when you need an access token.",
  "slug": "google-sign-in-id-token-vs-access-token",
  "cluster": "integrations",
  "primary_keyword": "google sign in id token vs access token",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Google: Verify the Google ID token on your server side", "url": "https://developers.google.com/identity/gsi/web/guides/verify-google-id-token"},
    {"title": "Google: OpenID Connect (ID token claims, discovery document, jwks_uri)", "url": "https://developers.google.com/identity/openid-connect/openid-connect"},
    {"title": "Google Identity Services overview (authentication vs authorization)", "url": "https://developers.google.com/identity/gsi/web/guides/overview"},
    {"title": "Google Identity Services JavaScript reference (CredentialResponse)", "url": "https://developers.google.com/identity/gsi/web/reference/js-reference"},
    {"title": "Google: Using OAuth 2.0 for Web Server Applications", "url": "https://developers.google.com/identity/protocols/oauth2/web-server"},
    {"title": "OpenID Connect Core 1.0", "url": "https://openid.net/specs/openid-connect-core-1_0.html"},
    {"title": "Google Cloud: Token types (user ID token lifetime)", "url": "https://docs.cloud.google.com/docs/authentication/token-types"},
    {"title": "RFC 6749: The OAuth 2.0 Authorization Framework (section 10.16)", "url": "https://www.rfc-editor.org/rfc/rfc6749.html"},
    {"title": "RFC 9700: Best Current Practice for OAuth 2.0 Security", "url": "https://www.rfc-editor.org/rfc/rfc9700.html"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Can I use a Google access token to log a user in?", "a": "No. Google says its authorization API returns codes or access tokens that are used only for data access, not sign-in. Use the ID token from Sign in with Google and verify it on your server."},
    {"q": "Do I need a client secret to verify a Google ID token?", "a": "No. Verification uses Google's public signing keys and your client ID as the expected audience. A client secret only comes in when your server exchanges an authorization code for access and refresh tokens."},
    {"q": "Should I identify users by email or by the sub claim?", "a": "By sub. Google describes it as unique among all Google Accounts and never reused, and advises against using the email address as the identifier because an account can have different emails over time."},
    {"q": "What does the credential from the Sign in with Google button contain?", "a": "Google's JavaScript reference says the credential field is the ID token as a base64-encoded JSON Web Token string. Send it to your server and verify it there before trusting any claim in it."}
  ]
}
---
For Google sign-in, the **ID token** is the one that proves who the user is: a signed JSON Web Token (JWT) from Google that says which Google account signed in to which app. An **access token** is permission to call a Google API, such as Calendar or Drive, and says nothing reliable about your login session. To log someone in, take the ID token from the Sign in with Google button, verify it on your server, and key the account on its `sub` claim.

> **Key takeaways**
> - ID token: "who signed in, to which app". Access token: "this bearer may call these Google APIs".
> - The Sign in with Google button and One Tap return an ID token. They never return an access token.
> - Verify on the server: Google's signature, `aud` equals your client ID, `iss` is Google, `exp` not passed, `email_verified` true.
> - Store `sub` as the user's Google ID. Treat email as a contact detail that can change.

## What is a Google ID token?

An ID token is defined by OpenID Connect, the identity layer on top of OAuth 2.0. The OpenID Connect Core spec calls it "a security token that contains Claims about the Authentication of an End-User". Google's version is a JWT: a header, a JSON payload and an RS256 signature, each base64url-encoded and joined with dots.

Decoded, the payload of a typical sign-in looks like this (values replaced with placeholders):

```json
{
  "iss": "https://accounts.google.com",
  "aud": "<YOUR_CLIENT_ID>.apps.googleusercontent.com",
  "sub": "<GOOGLE_ACCOUNT_ID>",
  "email": "priya@example.com",
  "email_verified": true,
  "name": "Priya R",
  "iat": 1766300000,
  "exp": 1766303600
}
```

The claims that matter for login:

- `iss`: who issued it. Google says it is always `https://accounts.google.com` or `accounts.google.com`.
- `aud`: which app it was issued to. It must be one of your OAuth client IDs.
- `sub`: the Google account, "unique among all Google Accounts and never reused".
- `exp`: the time after which the token must not be accepted.
- `email_verified`: whether Google has verified the email address.

Notice what is missing: no scopes, no list of APIs. An ID token is a statement about a login event, addressed to one app.

## Why is an access token not proof of login?

An access token is addressed to an API, not to your app. When your server receives one, you can call Google with it, but you cannot tell from the token alone which app it was issued to or whether the person in front of you just signed in. RFC 9700, the current OAuth security best practice, says access tokens "SHOULD be audience-restricted to a specific resource server": the intended reader is Google's API, not you.

This matters because tokens travel. RFC 6749, the OAuth 2.0 specification, describes the attack in section 10.16: in the implicit flow there is no method for a client "to determine what client an access token was issued to", and a user may grant a token to a malicious client. If your login endpoint signs people in with whatever working access token it is handed, a token issued to some other app can be replayed at your endpoint. The ID token closes this gap with its `aud` claim: a token minted for another app's client ID fails your audience check.

Google draws the same line in its Identity Services overview: the authentication API "can only return ID tokens which are used to sign in to your website", while the authorization API "can only return code or access tokens which are used only for data access but not sign-in".

| | ID token | Access token |
| --- | --- | --- |
| Defined by | OpenID Connect | OAuth 2.0 |
| Answers | Who signed in, to which app | What the bearer may call |
| Intended reader | Your app (checked via `aud`) | Google's API |
| Format | Signed JWT you verify yourself | Opaque to you; Google validates it |
| From Sign in with Google | Yes, the `credential` | No |
| Use it to | Create a session in your app | Call Calendar, Drive, Gmail on the user's behalf |
| Client secret | Not needed to verify it | Used in the server-side code exchange |

## What does the Sign in with Google button give you?

Google Identity Services (GIS), the `accounts.google.com/gsi/client` script, draws the button and One Tap prompt. When the user picks an account, your callback receives a `CredentialResponse`. Google's reference describes its `credential` field as "the ID token as a base64-encoded JSON Web Token (JWT) string".

```html
<script src="https://accounts.google.com/gsi/client" async></script>
<script>
  window.onload = () => {
    google.accounts.id.initialize({
      client_id: '<YOUR_CLIENT_ID>.apps.googleusercontent.com',
      callback: async ({ credential }) => {
        await fetch('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential }),
        });
      },
    });
    google.accounts.id.renderButton(document.getElementById('google-btn'), { theme: 'outline' });
  };
</script>
```

The client ID in the page is public; it is not a secret. What the browser must not do is decode the JWT and decide "this is Priya, she is logged in". Anyone can craft a JWT-shaped string in the browser. The decision belongs on your server, after verification.

## How do you verify a Google ID token on your server?

Google lists four checks: the signature is Google's, `aud` is one of your client IDs, `iss` is `accounts.google.com` or `https://accounts.google.com`, and `exp` has not passed. Add a fifth for login by email: `email_verified` is `true`.

Google's signing keys are published as a JSON Web Key Set (JWKS) at `https://www.googleapis.com/oauth2/v3/certs`, the `jwks_uri` in its OpenID discovery document. Google says "these keys are regularly rotated", so pick the key by the token's `kid` header, cache the set for as long as the response's `Cache-Control` allows, and fetch it again when a token arrives with a `kid` you have not seen.

Here is a short Node.js version with `jsonwebtoken` and the built-in `crypto` module (Node 18 or later for `fetch`):

```js
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

async function googleKey(kid) {
  const res = await fetch(JWKS_URL); // cache for the Cache-Control max-age
  const { keys } = await res.json();
  const jwk = keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error('Unknown Google signing key');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}

async function verifyGoogleIdToken(idToken) {
  const header = jwt.decode(idToken, { complete: true })?.header;
  if (!header || header.alg !== 'RS256' || !header.kid) throw new Error('Not a Google ID token');
  const claims = jwt.verify(idToken, await googleKey(header.kid), {
    algorithms: ['RS256'],                 // never let the token pick the algorithm
    audience: process.env.GOOGLE_CLIENT_ID,
    issuer: ISSUERS,
  });                                      // also rejects an expired token
  if (claims.email_verified !== true) throw new Error('Email not verified by Google');
  return { googleId: claims.sub, email: claims.email.toLowerCase() };
}
```

If you would rather not handle keys yourself, Google's own `google-auth-library` does the same work: `new OAuth2Client().verifyIdToken({ idToken, audience: CLIENT_ID })`, which Google says verifies the signature and the `aud`, `exp` and `iss` claims, then `ticket.getPayload()`. You still check `email_verified` yourself. Either way, return a clear 401 when verification fails, and a 5xx when Google's key endpoint is unreachable: the second is not the user's fault and should not look like a bad login.

Pass the ID token to your server over HTTPS once, create your own session, and discard it. Google's token types page says user ID tokens "are valid for one hour, and can't be revoked" (at the time of writing, December 2026), so they are a bad fit as a long-running session cookie anyway.

## Which claim should be the user's ID in your database?

Use `sub`. Google's verification guide says to "only use Google ID token sub field as identifier for the user" and warns against the email address "because a Google Account can have multiple email addresses" at different times. A user who renames their Workspace address should still land in the same account.

Email still has a job: linking a Google sign-in to an account that already exists with a password. A sensible order on every Google login:

1. Look up the account by `sub`. Found: sign in.
2. Not found: look up by email, case-insensitive, only when `email_verified` is true. Found and not linked to any Google account: store the `sub` on it and sign in. Found but already linked to a **different** `sub`: refuse. Otherwise one Google account could take over another's account.
3. Still not found: on the login screen, say there is no account and send the person to signup. Create accounts only on the signup path, where you can collect what a new account needs.

Step 3 is easy to skip and expensive later. A login button that silently creates accounts produces half-empty duplicate accounts every time someone picks the wrong Google profile.

For a company's own Google Workspace domain, do not decide membership from the email's domain. Google says the domain of the `email` claim "is insufficient"; check the `hd` claim instead, which holds the domain of the user's Google Workspace or Cloud organisation and is absent for accounts outside one.

## When do you actually need the authorization code flow?

Only when your server will call Google APIs on the user's behalf: adding appointments to their Google Calendar, reading a Sheet, sending through Gmail. That is authorization, not sign-in, and Google handles it in a separate step.

The web server flow sends the user to Google's consent screen with the scopes you need. Google redirects back with an authorization code, and your server exchanges that code at Google's token endpoint (normally with your client secret) for "a short-lived access token and a refresh token" (the refresh token only when you set `access_type` to `offline`). Google says to "store both tokens in a secure, long-lived location"; how to do that well is the subject of our guide to [storing OAuth tokens securely](/blog/store-oauth-tokens-securely).

Two habits keep this clean:

- **Sign in first, authorize later.** Ask for Calendar access when the user clicks "Sync my calendar", not on the login screen. Google supports adding scopes later (incremental authorization).
- **Keep the two tokens apart.** The ID token creates your session. The access and refresh tokens live encrypted on your server and never reach the browser.

If you are deciding how third-party systems should call your own API, that is a different question again; see [OAuth vs API keys for WhatsApp integrations](/blog/oauth-vs-api-key-whatsapp).

## How does Wasi's Continue with Google work?

Wasi, a WhatsApp CRM built by Sirah Digital in India, offers "Continue with Google" on its [signup](/marketing/signup.html) and login pages. It uses only the sign-in half described above:

- The page loads Google Identity Services and posts the `credential` to `POST /api/auth/google`. No access token is requested, so no Google data beyond the sign-in claims is read.
- The server verifies the ID token itself: Google's JWKS (cached for the `Cache-Control` max-age), RS256 only, audience equal to Wasi's client ID, issuer Google, not expired, and `email_verified` true.
- **No client secret is involved anywhere** in the flow. The server needs only the public client ID.
- Accounts are matched by the stored Google `sub` first, then by email. An email already linked to a different Google account gets a 409 rather than being linked again.
- **Login never creates an account.** An unknown Google account on the login page is told to sign up; only the signup path creates one.

Picture the owner of a clinic group in Coimbatore who signs up with their Google Workspace account, and later the clinic renames that user's address. Because Wasi keys on `sub`, the next Google sign-in still lands in the same Wasi account, with the same inbox and contacts.

## What should you check before shipping Google sign-in?

- The browser sends the `credential` to your server; nothing in the browser decides who is logged in.
- The server checks signature, `aud`, `iss`, `exp` and `email_verified`, with `algorithms` pinned to RS256.
- Google's keys are cached and refreshed when an unknown `kid` arrives.
- `sub` is stored and unique in your users table; email links an existing account only once.
- Login and signup are separate paths.
- Access tokens appear only if you call Google APIs, obtained through the code flow, stored encrypted on the server.

Once users are signed in, the next integration question is usually how your app talks to other systems. The [Wasi API reference](/developers) shows the API key approach Wasi uses for its own Hub API.
