---
{
  "title": "WhatsApp API error 190: fix an expired or invalid token",
  "description": "WhatsApp API error 190 means Meta refused your access token. Read the error body, find the cause with debug_token, fix it and stop it coming back.",
  "slug": "whatsapp-api-error-190",
  "cluster": "integrations",
  "primary_keyword": "whatsapp api error 190",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: WhatsApp Cloud API error codes (190, 0, 10, 200; error_data.details; error_subcode deprecated)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes"},
    {"title": "Meta: Graph API, Handling Errors (OAuthException, authentication subcodes)", "url": "https://developers.facebook.com/docs/graph-api/guides/error-handling/"},
    {"title": "Meta: Access Tokens, Debugging and Error Handling (Meta's general example 190 responses)", "url": "https://developers.facebook.com/docs/facebook-login/guides/%20access-tokens/debugging"},
    {"title": "Meta: Graph API reference, debug_token", "url": "https://developers.facebook.com/docs/graph-api/reference/debug_token/"},
    {"title": "Meta: Access Tokens Guide (WhatsApp Business Platform; revoking system user tokens)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens"},
    {"title": "Meta: WhatsApp permissions (Advanced access, error 200, debug_token request)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "What does error 190 mean in the WhatsApp Cloud API?", "a": "Meta's WhatsApp error-code list describes 190 as 'Your access token has expired' and the fix as getting a new access token. In practice it covers any token Meta will no longer accept: expired, revoked or otherwise invalid."},
    {"q": "Why do I get error 190 when my token worked yesterday?", "a": "Usually because it was the temporary token from the App Dashboard, which expires within hours, or because someone revoked the system user's tokens or removed the system user. Check it with debug_token."},
    {"q": "Is error 190 the same as error 10 or 200?", "a": "No. Meta lists 190 for an expired or invalid token, 10 for a permission that was not granted or was removed, and 200 when no access token was provided or, for partners, Advanced access is missing. A new token fixes 190; 10 and 200 need permissions or access changed."},
    {"q": "Should my code retry a message that failed with error 190?", "a": "Not with the same token. Every retry will fail the same way until the token is replaced, so pause sending, alert a person, and resend once a new token is in place."}
  ]
}
---
WhatsApp API error 190 means Meta refused the access token on your request: it has expired, been revoked, or is otherwise invalid. No message is sent. The fix is to find out which token your code really used, check it with `debug_token`, and replace it with a long-lived system user or business token, not to retry.

> **Key takeaways**
> - Code 190 is an authentication error. Retrying with the same token will fail every time.
> - The most common cause is the temporary token from the App Dashboard's API setup page, which Meta says expires within hours.
> - `debug_token` tells you whether a token is valid, when it expires and what it can access.
> - Alert on the first 190 and pause the queue, so one bad token does not fail thousands of sends in a row.

## What does an error 190 response look like?

Graph API errors share one JSON shape. This is the example Meta gives for an expired token in its general Graph API access-token debugging guide (not a WhatsApp-specific sample):

```json
{
  "error": {
    "message": "Error validating access token: Session has expired on Wednesday, 14-Feb-18 18:00:00 PST.",
    "type": "OAuthException",
    "code": 190,
    "error_subcode": 463,
    "fbtrace_id": "<FBTRACE_ID>"
  }
}
```

Meta's WhatsApp error-codes page shows the same fields for Cloud API errors, plus an `error_data` object with a `details` string. Read these:

- **`code`**: 190 is the one that matters. Meta's WhatsApp error-code list describes it as "Your access token has expired" with the fix "Get a new access token".
- **`error_data.details`**: Meta's description of the most likely reason. Meta recommends building error handling around `code` and `details`.
- **`error_subcode`**: subcodes may appear on Graph API calls, but WhatsApp Cloud API responses may not include them: Meta's WhatsApp error-codes page marks the field "Deprecated. Will not be returned in v16.0+ responses." Treat it as a bonus clue and make your handler work on `code` alone.
- **`fbtrace_id`**: keep it. Meta asks for the trace ID when you contact support about an error.

The `message` is for people and can change wording, but it is often the quickest clue: "Session has expired", "the user logged out" and "has not authorized application" point to different fixes.

## What do the 190 subcodes mean?

Meta's Graph API error-handling guide and its access-token debugging page document these subcodes for authentication errors. They may appear on Graph API calls such as `debug_token`; WhatsApp Cloud API responses may not include them.

| Subcode | Meta's name | What happened | Fix |
| --- | --- | --- | --- |
| 463 | Expired | The token expired, was revoked or is otherwise invalid | Get a new token |
| 467 | Invalid Access Token | Expired, revoked or invalid | Generate a new token |
| 460 | Password Changed | The person logged out or changed their password | The person logs in again |
| 458 | App Not Installed | The person never authorised the app, or revoked it | Authorise the app again |
| 459, 464 | User Checkpointed, Unconfirmed User | Facebook needs the person to resolve something | They log in at facebook.com first |

Meta also says that if no subcode is present, "the login status or access token has expired, been revoked, or is otherwise invalid." Note that 460, 458, 459 and 464 are about a person. If your production token belongs to a person rather than a system user, that is the real bug.

## How do you find the cause?

Work through these in order.

1. **Confirm which token your process is using.** Not the one in your password manager: the one the running service loaded. A stale environment variable, a config file that was never redeployed, or a container started before the token was rotated are common culprits. Log only the last four characters, never the whole token.
2. **Run `debug_token` on it.** Call it from your server:

   ```bash
   curl --get 'https://graph.facebook.com/v27.0/debug_token' \
     --data-urlencode 'input_token=<TOKEN_FROM_YOUR_SERVICE>' \
     -H 'Authorization: Bearer <A_TOKEN_YOU_KNOW_WORKS>'
   ```

   Meta's WhatsApp examples put a working system user token in the header; an app access token for the same app also works. Look at `is_valid`, `expires_at` (a Unix time), `app_id` and the `error` object, which Meta says contains the error a Graph API request would return because of this token.
3. **Was it the API setup token?** If the token came from App Dashboard > WhatsApp > API setup, it is a user access token, which Meta says lasts only a few hours. That is the whole diagnosis.
4. **Were the system user's tokens revoked, or the system user removed?** In Business settings, open **Users > System users** and check the system user still exists with your app assigned. Meta's revoke action "revokes every token for the system user across all apps", so a colleague cleaning up one integration can break yours, and a revoked token is a likely source of 190 (Meta's description of subcode 467 is "expired, been revoked, or is otherwise invalid").
5. **Is it really 190?** Meta lists code 10 for a permission that "is either not granted or has been removed", 200 when no access token was provided, and 200 to 299 for other permission problems. Those need permissions or access fixed, and a fresh token alone will not help. Code 0 ("We were unable to authenticate the app user") is the exception: Meta says it typically means the token expired or was invalidated, so treat it like 190.

## How do you fix each cause?

- **Temporary token in production:** create a system user and generate a system token, then load it from your secret store. Which token suits which setup is covered in our guide to [choosing a WhatsApp Cloud API access token](/blog/whatsapp-cloud-api-access-token).
- **Expired system token:** generate a new one for the same system user, deploy it, then confirm with `debug_token`. If you chose an expiry when generating it, put a reminder a week before the next one.
- **Revoked tokens or deleted system user:** recreate or restore the system user, reassign the app and the WhatsApp and Messaging accounts, generate a token. Agree with your team who may revoke tokens.
- **Stale deployment:** redeploy or restart with the new value, then check the running process, not the config file.

## How do you stop error 190 coming back?

- **Never put the API setup token in a config file.** Use it for one test message, then switch.
- **Handle 190 as a stop signal.** On the first 190, pause sends for that token and alert a person. Retrying only fills your logs and delays the real fix.

  ```js
  const body = await res.json();
  if (body.error?.code === 190) {
    await pauseSending(tokenOwnerId);      // your own queue control
    await alertOnCall(`Meta token refused for ${tokenOwnerId}: ${body.error.fbtrace_id}`);
    return;
  }
  ```

- **Check every stored token daily** with `debug_token` and alert when `is_valid` is false or `expires_at` is close.
- **Give each integration its own system user**, so revoking one does not take the others down.

## What if you send through Wasi?

With Wasi's Hub API you never hold a Meta token: your code authenticates with a Wasi API key, and Wasi sends through the connection you made with Embedded Signup. A problem with your Wasi key comes back as `401` with `invalid_api_key`. When Meta itself refuses a send, the Hub API returns `502` with code `send_failed` and Meta's own error in `metaError`, as described in the [Wasi API reference](/developers). If the code in `metaError` is 190, Meta refused the token behind your connected number. Changing your Wasi key will not help, so raise a ticket from the Support page in Wasi. For the other Hub API error codes, see our [curl examples for sending a WhatsApp message](/blog/send-whatsapp-message-api-curl).
