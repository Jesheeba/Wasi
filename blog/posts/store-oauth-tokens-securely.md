---
{
  "title": "How to store OAuth tokens securely: encrypt, hash, never log",
  "description": "How to store OAuth tokens securely: encrypt tokens you reuse with AES-256-GCM, hash API keys you only check, keep keys out of the database and logs.",
  "slug": "store-oauth-tokens-securely",
  "cluster": "integrations",
  "primary_keyword": "how to store oauth tokens securely",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "OWASP Cryptographic Storage Cheat Sheet", "url": "https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html"},
    {"title": "OWASP Secrets Management Cheat Sheet", "url": "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html"},
    {"title": "Node.js crypto module (createCipheriv, getAuthTag, setAuthTag, timingSafeEqual)", "url": "https://nodejs.org/api/crypto.html"},
    {"title": "RFC 9700: Best Current Practice for OAuth 2.0 Security", "url": "https://www.rfc-editor.org/rfc/rfc9700.html"},
    {"title": "OWASP Password Storage Cheat Sheet (fast hashes and passwords)", "url": "https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html"},
    {"title": "NIST SP 800-38D: Galois/Counter Mode (GCM) and GMAC", "url": "https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf"},
    {"title": "RFC 6750: OAuth 2.0 Bearer Token Usage (section 5.3)", "url": "https://www.rfc-editor.org/rfc/rfc6750.html"},
    {"title": "MDN: Using HTTP cookies (HttpOnly, Secure, SameSite)", "url": "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies"},
    {"title": "Wasi Hub API reference (authentication)", "url": "https://wasi.sirahagents.com/developers"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Should I encrypt or hash OAuth tokens?", "a": "Encrypt a token you must send again, such as an access or refresh token you use to call an API. Hash a secret you only need to check, such as an API key you issued or a client secret, because you never need the original back."},
    {"q": "Where should the encryption key live?", "a": "Not in the database next to the tokens. OWASP advises storing encryption keys in a separate location from the encrypted data, for example in the server environment or a key management service, so one breach does not expose both."},
    {"q": "Is SHA-256 enough for storing API keys?", "a": "For long, randomly generated keys, yes: there is nothing to guess, and SHA-256 allows a fast indexed lookup. Passwords are different: OWASP rules out fast hashes for them because they let attackers make many guesses quickly, so use Argon2id, bcrypt or PBKDF2."},
    {"q": "Is localStorage safe for an access token?", "a": "Any script running on your page can read localStorage, so a cross-site scripting bug exposes the token. An HttpOnly, Secure cookie cannot be read by JavaScript, which is why MDN recommends it for session cookies."}
  ]
}
---
To store OAuth tokens securely, sort each secret by what you need from it later. A token you must **send again**, such as a business's Meta or Google access token, is encrypted with authenticated encryption (AES-256-GCM, a fresh IV each time) under a key kept outside the database. A secret you only need to **check**, such as an API key or client secret you issued, is hashed, shown once and never stored in readable form. Neither ever goes into a log, a URL, an API response or front-end code.

> **Key takeaways**
> - Encrypt what you reuse, hash what you only verify. Storing readable copies of either is the mistake.
> - AES-256-GCM with a random 12-byte IV per encryption, the key in the server environment or a key service, never in the same database.
> - Issued keys: generate 24+ random bytes, store a SHA-256 hash, show the raw key exactly once.
> - Redact tokens from logs and responses, keep them out of URLs, and make every credential revocable on its own.

## Which secrets do you encrypt, and which do you hash?

The question that decides it: will your code ever need the original value again?

| Secret | Example | Need the original later? | Store as |
| --- | --- | --- | --- |
| Third-party access token | Meta business token for a WhatsApp number | Yes, on every API call | Encrypted (AES-256-GCM) |
| Refresh token | Google refresh token for Calendar sync | Yes, to get new access tokens | Encrypted |
| Webhook signing secret you send with | Key used to sign outgoing webhooks | Yes, to compute each signature | Encrypted |
| API key you issued | A customer's key for your REST API | No, only compare | SHA-256 hash |
| Client or partner secret you issued | A partner's server secret | No, only compare | SHA-256 hash |
| One-time code | A 10-minute authorization code | No, only compare once | Hash, plus expiry and used flag |
| User password | Login password | No | Slow password hash (bcrypt, Argon2), never SHA-256 alone |

Hashing is one-way, so a stolen database of hashed API keys gives an attacker nothing to call your API with. Encryption is two-way by design, so its strength rests entirely on keeping the key away from the ciphertext.

## How do you encrypt a stored access token?

Use an authenticated mode. OWASP's Cryptographic Storage Cheat Sheet recommends AES "with a key that's at least 128 bits (ideally 256 bits)" and says "where available, authenticated modes should always be used", with GCM as the common choice. Authenticated means decryption fails loudly if anyone has altered the stored bytes; Node's docs say `decipher.final()` "will throw" when the tag does not match.

A compact Node.js version:

```js
const crypto = require('crypto');

// 32 random bytes, base64, from the environment or a key service. Never from the database.
const KEY = Buffer.from(process.env.TOKEN_KEY_B64, 'base64');
if (KEY.length !== 32) throw new Error('TOKEN_KEY_B64 must decode to 32 bytes');

function encryptToken(plain) {
  const iv = crypto.randomBytes(12);                 // new IV for every encryption
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();                   // 16 bytes
  return 'v1:' + Buffer.concat([iv, tag, data]).toString('base64');
}

function decryptToken(stored) {
  const [version, b64] = stored.split(':');
  if (version !== 'v1') throw new Error('Unknown key version');
  const buf = Buffer.from(b64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
}
```

Three details carry the security:

- **A fresh random 12-byte IV every time.** NIST SP 800-38D, the GCM standard, recommends 96-bit IVs and warns that breaking the uniqueness rule "may compromise the security assurance almost entirely": a repeated IV under one key lets an attacker forge ciphertexts. `crypto.randomBytes(12)` per call handles this; never hard-code one, even in tests that might be copied. With random IVs, NIST also caps one key at 2^32 encryptions, far beyond token storage but one more reason to plan rotation.
- **IV and tag stored with the ciphertext.** Neither is secret. Packing them into one column keeps the row self-contained.
- **A version prefix.** The `v1:` says which key encrypted the row, which is what makes key rotation possible later.

## Where should the encryption key live?

Anywhere except beside the data. OWASP puts it directly: "encryption keys should be stored in a separate location from encrypted data", so that an attacker who copies the database, a backup or a read replica does not also hold the key. In practice, in rising order of protection:

1. An environment variable or secret file on the application server, loaded at start-up.
2. A secrets manager (AWS Secrets Manager, Google Secret Manager, HashiCorp Vault) that the server reads with its own identity.
3. A key management service with envelope encryption: each row encrypted with a data key, data keys encrypted by a master key that never leaves the service.

Whichever you use, make the key 32 random bytes from a secure generator, not a memorable phrase.

**Rotation** is easier to plan on day one than to retrofit. OWASP lists triggers such as suspected compromise and the end of a key's planned lifetime, and prefers re-encrypting existing data with the new key over tagging rows with a key ID and keeping old keys for decryption. With a version prefix the steps are short: add `v2` and its key, encrypt new writes with `v2`, run a job that decrypts each `v1` row and re-encrypts it, then retire `v1`.

## How should you store API keys you issue?

Treat an issued key like a one-time password that happens to be long-lived:

```js
const crypto = require('crypto');

const hashKey = (raw) => crypto.createHash('sha256').update(raw).digest('hex');

function issueKey() {
  const raw = 'myapp_' + crypto.randomBytes(24).toString('hex');
  return { raw, hash: hashKey(raw) };   // save hash; show raw to the user once
}

function keyMatches(presented, storedHash) {
  const a = Buffer.from(hashKey(presented), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

- **Random, long, prefixed.** 24 random bytes is 192 bits; nobody guesses that. A visible prefix lets secret scanners and your support team recognise a leaked key.
- **A fast hash is fine here.** OWASP rules out fast hashes such as SHA-256 for passwords because "they allow attackers to perform large numbers of guesses quickly". A 192-bit random key leaves nothing to guess, so SHA-256 works, and it lets you look the key up with an index (`where key_hash = $1`) instead of scanning every row. Passwords still need Argon2id, bcrypt or PBKDF2.
- **Constant-time when you compare in code.** Node's `crypto.timingSafeEqual` compares bytes "using a constant-time algorithm" and throws if the lengths differ, hence the length check first.
- **Show once.** Return the raw key in the creation response only. If the customer loses it, they create a new one and revoke the old one.

The same pattern covers a client secret you hand to a partner and the single-use authorization codes in an OAuth-style flow: store the hash, an expiry and a "used at" time, and refuse a second use. RFC 9700 says authorization codes "MUST be invalidated" after their first use.

## What should never happen to a token?

Most leaks are not broken encryption. They are a token sitting somewhere it should never have been:

- **Logs.** Request logging that prints headers or bodies captures `Authorization: Bearer ...` lines. Redact known fields before logging, and log a key's id or last four characters, never the key.
- **API responses.** A `select *` returned straight to JSON ships the encrypted token column or a key hash along with everything else. Strip secret columns in one shared function used by every route that returns that row.
- **URLs.** RFC 9700 says clients "MUST NOT pass access tokens in a URI query parameter". RFC 6750 gives the reason: URLs are not reliably secured in browser history and web server logs, so "attackers might be able to steal them" from there. Use the `Authorization` header.
- **Front-end code.** Anything shipped to a browser or mobile app is public. Third-party tokens and your own API keys stay on the server.
- **Caches.** Add `Cache-Control: no-store` to any response that carries a secret, such as a key-creation or token-exchange response.

At the database level, a restricted application role can simply be denied `SELECT` on the token column, so even a bug in a tenant-facing query cannot read it.

## How do least privilege and revocation fit in?

Every stored credential should be easy to scope down and easy to kill:

- **Ask for the minimum scopes.** A token that can only send messages cannot delete a business account.
- **One credential per integration.** A separate key for the billing system, the website and the n8n server means revoking one breaks nothing else.
- **Revocation that actually stops things.** When a key is revoked, clean up what hangs off it (webhook subscriptions, scheduled jobs), not just the key row.
- **Record last use.** A `last_used_at` column tells you which keys are dead and safe to remove.

For when to choose OAuth versus API keys in the first place, see [OAuth vs API keys for WhatsApp integrations](/blog/oauth-vs-api-key-whatsapp). If your tokens come from a sign-in flow, [Google sign-in: ID token vs access token](/blog/google-sign-in-id-token-vs-access-token) explains which ones you need to keep at all.

## Where should a browser keep its token?

Briefly, because this post is about servers: a token in `localStorage` can be read by any script on the page, so one cross-site scripting bug hands it over. MDN says a cookie with `HttpOnly` "can't be accessed by JavaScript" and that this "helps mitigate cross-site scripting (XSS) attacks"; add `Secure` (HTTPS only) and a `SameSite` value. Better still, keep third-party tokens off the browser entirely and give the browser only your own short session.

## Worked example: what Wasi does today

Wasi, a WhatsApp CRM on Meta's Cloud API built by Sirah Digital in India, holds two kinds of secrets, and handles them on the two sides of the table above.

**Tokens it must reuse are encrypted.** When an Indian business connects its WhatsApp number, Wasi receives a Meta access token it needs for every send. That token, and other reused secrets such as a connected store's API credentials and the AI provider key a client brings, are stored with AES-256-GCM: a random 12-byte IV per encryption, the auth tag, and the ciphertext packed into one base64 value. The key is derived from a secret in the server's environment, not stored in the database. The restricted database role used for client requests is denied `SELECT` on the WhatsApp token column, and admin responses strip the token before returning a number's details.

**Secrets it only checks are hashed.** Hub API keys are `wasi_` plus 24 random bytes. Only the SHA-256 hash is stored; the raw key appears once, in the response that creates it, under Settings > Developer / API. Each request's Bearer key is hashed and found with an indexed `where key_hash = $1` query, not compared byte by byte in code. A revoked key stops working at once, and revoking a key also removes any Zapier subscription made with it. The app refuses to revoke a client's last active key. For partner apps, the "Connect with Wasi" flow stores the partner's secret as a SHA-256 hash and checks it with a constant-time compare; its 10-minute authorization codes are stored hashed and work once. This flow is not full OAuth: the partner exchanges the code for an ordinary Hub API key, with no access or refresh tokens. That exchange response, which carries the new key and a webhook secret, is sent with `Cache-Control: no-store`.

The [Wasi API reference](/developers) tells integrators the matching rule from their side: call the API from your server only, and never put a key in a web page, a mobile app or a URL. The [curl guide to sending a WhatsApp message](/blog/send-whatsapp-message-api-curl) shows that key in use.

## What should you check before you ship?

- Every secret is labelled "reuse" (encrypt) or "check only" (hash).
- AES-256-GCM, random 12-byte IV per encryption, version prefix, key outside the database.
- A written rotation plan: new key version, re-encrypt job, retire the old key.
- Issued keys: random, prefixed, SHA-256 hashed, shown once, constant-time compare in code.
- One-time codes hashed, expiring and single-use.
- No tokens in logs, URLs, responses or front-end bundles; `no-store` on secret-bearing responses.
- Minimum scopes, one credential per integration, revocation that cleans up dependents.
