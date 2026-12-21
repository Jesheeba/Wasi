---
{
  "title": "Send a WhatsApp message with an API call: curl examples",
  "description": "Send a WhatsApp message with an API call from curl: Meta's Cloud API request beside Wasi's Hub API, template and text sends, status checks and errors.",
  "slug": "send-whatsapp-message-api-curl",
  "cluster": "integrations",
  "primary_keyword": "send whatsapp message api curl",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: Text messages (Cloud API request syntax and example response)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages"},
    {"title": "Meta: Templates overview (named parameters, send payload)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"},
    {"title": "Meta: Service messages (customer service windows, accepted is not delivered, phone number formats)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"},
    {"title": "Meta: Cloud API error codes", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes"},
    {"title": "Wasi Hub API reference (send, status, errors, webhooks)", "url": "https://wasi.sirahagents.com/developers"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Can I send a WhatsApp message with curl?", "a": "Yes. Both Meta's Cloud API and providers built on it accept a JSON POST over HTTPS with a bearer token, so a single curl command can send a message. What you can send depends on the 24-hour customer service window: outside it, only an approved template."},
    {"q": "Why does the API return success but the message never arrives?", "a": "Meta says its send response only means the request was accepted, not delivered. Delivery is reported later through status webhooks, and a message can still fail there, for example with error 131047 after the 24-hour window closes."},
    {"q": "Do I need the plus sign or 91 in the phone number?", "a": "Include the country code. Meta recommends the plus sign and country code, and warns that without the plus sign it adds your business number's country code, which can send a message to the wrong number. Wasi's Hub API takes digits with the country code, such as 9198XXXXXXXX, and does not add 91 for you."},
    {"q": "How do I send variables in a WhatsApp template through the API?", "a": "On Meta's Cloud API you list each value in a body component with its parameter_name. On Wasi's Hub API you pass a flat params object, such as {\"patient_name\": \"Ravi\"}, and Wasi builds the components and picks the approved language for you."}
  ]
}
---
To send a WhatsApp message with one API call, POST a JSON body to a messages endpoint with a bearer token. On Meta's own Cloud API that is `graph.facebook.com/<version>/<phone-number-id>/messages` with a Meta access token; on Wasi's Hub API it is `https://wasi.sirahagents.com/api/v1/messages` with a Wasi API key and a much smaller body. If the person has not written to you in the last 24 hours, the message must be an approved template.

> **Key takeaways**
> - A `201` (Wasi) or a `wamid` in Meta's response means the request was accepted. Delivery and read receipts come later.
> - Outside the 24-hour customer service window only a template goes through. A text request is refused, not converted.
> - Always send the full number with the country code, `91` for India. Wasi does not add it for you.
> - Keep the API key on your server. Never put it in a web page, an app or a URL.

## What does the shortest working request look like?

Here is a complete template send through Wasi's Hub API. It assumes your WhatsApp number is connected in Wasi, you have created a key under Settings > Developer / API, and Meta has approved a template called `lab_results_ready` with two named variables, `{{patient_name}}` and `{{test_date}}`.

```bash
curl -X POST https://wasi.sirahagents.com/api/v1/messages \
  -H "Authorization: Bearer wasi_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "9198XXXXXXXX",
    "type": "template",
    "template": "lab_results_ready",
    "params": { "patient_name": "Ravi", "test_date": "18 December" }
  }'
```

Four fields do the work. `to` is the recipient with country code. `type` says this is a template. `template` is the template's name. `params` maps each named variable to the value for this person. You do not send a language code: Wasi looks up the language Meta approved the template in and uses that.

A successful call returns `201 Created` with the stored message. The fields you will keep are:

```json
{
  "id": "6f1c2c8e-1b7a-4c0e-9d3b-2f9a7e5b1c44",
  "chat_id": "0b9d6a51-8f4e-4c63-a1d2-7e0f5c3b9a12",
  "direction": "out",
  "status": "sent",
  "meta_message_id": "wamid.HBgMOTE5ODc2NTQzMjEwFQIAERgS...",
  "sent_at": "2026-12-04T09:30:00.000Z"
}
```

`id` is Wasi's message id, used for the status check further down. `meta_message_id` is WhatsApp's own id, the one delivery events refer to. Store both against the record in your system that caused the send.

On Windows PowerShell, `curl` can point to a different command, and single quotes inside JSON get awkward. Save the body as `body.json` and send it with `curl.exe ... -d @body.json` instead.

## How does that compare with calling Meta's Cloud API directly?

The same template sent straight to Meta's Cloud API, following the request shape in Meta's text-message and template documentation, looks like this:

```bash
curl 'https://graph.facebook.com/v27.0/YOUR_PHONE_NUMBER_ID/messages' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer YOUR_META_ACCESS_TOKEN' \
  -d '{
    "messaging_product": "whatsapp",
    "recipient_type": "individual",
    "to": "+9198XXXXXXXX",
    "type": "template",
    "template": {
      "name": "lab_results_ready",
      "language": { "code": "en_US" },
      "components": [{
        "type": "body",
        "parameters": [
          { "type": "text", "parameter_name": "patient_name", "text": "Ravi" },
          { "type": "text", "parameter_name": "test_date", "text": "18 December" }
        ]
      }]
    }
  }'
```

Use the language code the template was approved in; `en_US` here is only an example. Meta answers with the WhatsApp message id and the WhatsApp ID it resolved the number to:

```json
{
  "messaging_product": "whatsapp",
  "contacts": [{ "input": "+9198XXXXXXXX", "wa_id": "9198XXXXXXXX" }],
  "messages": [{ "id": "wamid.HBgL..." }]
}
```

Both routes reach the same WhatsApp Cloud API. The difference is how much your own code has to know.

| | Meta Cloud API directly | Wasi Hub API |
| --- | --- | --- |
| Endpoint | `graph.facebook.com/<version>/<phone-number-id>/messages` | `wasi.sirahagents.com/api/v1/messages` |
| Credential | A Meta system token or business token | A Wasi API key, ideally one per system |
| Template language | You send `language.code`, and it must match the approved version | Looked up from the approved template |
| Variables | `components` array with `parameter_name` per value | Flat `params` object |
| Checked before sending | Meta validates the request; mistakes come back as Meta error codes | Approval, variables, 24-hour window, marketing consent, plan limit |
| Contact record | Yours to build | Contact and chat created in Wasi on first send |
| Delivery updates | Meta `messages` webhooks to your app | `message.status` webhook, or a status endpoint |

Going direct makes sense if you are building your own messaging product and want full control of tokens, webhooks and storage. If WhatsApp is one channel inside a billing system, a clinic app or a store, the smaller request and the checks before Meta save debugging time.

## How do you send a plain text reply?

Free-form text works only inside the 24-hour customer service window: Meta's rule is that the window opens when the person messages or calls you, resets with each new message or call from them, and closes 24 hours after the last one. Our [guide to the WhatsApp 24-hour window](/blog/whatsapp-24-hour-window) walks through it with a timeline.

Inside the window, drop the template fields and send a body:

```bash
curl -X POST https://wasi.sirahagents.com/api/v1/messages \
  -H "Authorization: Bearer wasi_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "9198XXXXXXXX",
    "type": "text",
    "body": "Yes, a printed copy is at the front desk until 8 pm today."
  }'
```

`type` defaults to `text`, so you could leave it out. If the window has closed, Wasi answers `409` with code `session_window_closed` and the message "This chat is outside the 24-hour customer service window - send a template message instead." Nothing is sent and nothing is changed into a template behind your back. Sent straight to Meta, the same late text fails later with error 131047, which Meta describes as "More than 24 hours have passed since the recipient last replied to the sender number."

## How do you check whether it was delivered?

Meta is explicit that its send response "only indicates that the API successfully accepted your request", not that the message arrived. Delivery shows up afterwards.

To look up one message, call the status endpoint with the `id` from the send response:

```bash
curl https://wasi.sirahagents.com/api/v1/messages/6f1c2c8e-1b7a-4c0e-9d3b-2f9a7e5b1c44/status \
  -H "Authorization: Bearer wasi_YOUR_API_KEY"
```

```json
{
  "id": "6f1c2c8e-1b7a-4c0e-9d3b-2f9a7e5b1c44",
  "status": "delivered",
  "error_reason": null,
  "meta_error_code": null,
  "meta_message_id": "wamid.HBgMOTE5ODc2NTQzMjEwFQIAERgS...",
  "next_retry_at": null,
  "retry_count": 0
}
```

(The real response also carries `chat_id`, `direction` and `sent_at`.) `status` moves from `pending` to `sent`, `delivered` and `read`, or stops at `failed` with Meta's code in `meta_error_code`. `read` appears only when the recipient has read receipts on.

Polling is fine for a test. For production, tick `message.status` under Settings > Webhook in Wasi and let each change arrive at your server, signed with an `x-wasi-signature-256` header you verify before trusting it.

One response deserves special handling: `202 Accepted` with `"queued": true`. Wasi could not reach Meta at that moment, kept the message, and keeps retrying it in the background for about 70 minutes. Treat it as a send in progress. A second request from your side would be a second message, and the person could see it twice.

## Which error codes should your code handle?

Every Hub API error has the same shape, `{ "error": { "code": "...", "message": "..." } }`. Branch on `code`; the `message` is written for people and can change. A variable mistake, for example, comes back like this:

```json
{
  "error": {
    "code": "params_mismatch",
    "message": "Template \"lab_results_ready\" needs params \"patient_name\", \"test_date\". Missing: \"test_date\"."
  }
}
```

The codes worth an explicit branch, grouped by what your code should do next:

- **Fix the request, then retry.** `invalid_phone` (400): the number is not 10 to 15 digits after spaces, dashes and a leading `+` are removed; an empty value or the text "undefined" usually means your code read a field that does not exist. `params_mismatch` (400): the variables do not match the template, and the message names what is missing or extra. `template_not_found` (404): the name is wrong, or the template was created directly in Meta's tools and has not reached Wasi yet; open the Templates page in Wasi to sync it.
- **Switch to a different message.** `session_window_closed` (409): send a template instead of text, media or buttons. `template_not_approved` (409): the template is pending, rejected, paused or disabled; use an approved one. If review keeps failing, see [why WhatsApp templates get rejected](/blog/whatsapp-template-rejected).
- **Do not retry for this person.** `contact_opted_out` (409): they opted out of marketing, for example by replying STOP. `consent_required` (409): a Marketing template to someone with no recorded opt-in, on an account that has not confirmed it collects opt-in.
- **Wait or fix the account.** `rate_limited` (429): too many requests in a minute (the documented limit is 300 a minute at the time of writing, December 2026); wait the number of seconds in `X-RateLimit-Reset`. `plan_limit_reached` (409): the plan's monthly message allowance is used. `send_failed` (502): Meta refused the send, and `metaError` carries Meta's own code to look up.

Every code in this list except `send_failed` is decided by Wasi before any message goes to Meta, so nothing is sent and no message is stored.

## Worked example: a Hyderabad diagnostics lab

A diagnostics lab in Hyderabad wants patients told on WhatsApp when a report is signed off, without a front-desk person typing each message. Most patients last wrote days ago, if ever, so the 24-hour window is closed and the message has to be a template.

1. **Template.** The lab starts from the [lab results ready template](/whatsapp-templates/healthcare/lab-results-ready) in Wasi's library, a Utility template whose body reads "Hi {{patient_name}}, your lab results from {{test_date}} are now ready. Please log in to your patient portal or contact us to review them." The lab keeps the wording free of test names and results, submits it, and waits for Meta's approval.
2. **Trigger.** When a pathologist signs off a report, the lab's own software calls the Hub API once with `template`, `to` and the two `params`, exactly as in the first example. It saves `id` and `meta_message_id` against the report.
3. **Delivery.** A small webhook handler receives `message.status` events, matches them on `meta_message_id`, and marks the report "WhatsApp delivered" or "WhatsApp failed" for the front desk.
4. **Replies.** A patient answers "Can I collect a printed copy?". That reply opens a 24-hour window, so the front desk answers from Wasi's inbox, or the lab's system sends a `"type": "text"` reply like the one above.
5. **Clean numbers.** A 10-digit mobile without `91` passes Wasi's length check, and Wasi does not add the country code. Meta warns that a number sent without its plus sign gets the business number's country code added, which "can result in undelivered or misdelivered messages". The lab cleans its patient register before going live, so every mobile is stored as `91` plus ten digits.

The lab writes no Meta token handling, no template language lookup and no component builder: one POST per report, one webhook handler.

## What should you check before going live?

- One API key per system ("Lab software", "Website"), so you can revoke one without breaking the others. The key is shown once; keep it in your server's secret store.
- Call the API from your server only.
- Store both `id` and `meta_message_id` for every send.
- Treat `202` with `"queued": true` as success in progress, never as a reason to resend.
- Handle webhook deliveries as at-least-once and possibly out of order: de-duplicate on `data.message_id` plus `event`.
- Send only to people who agreed to hear from you. Meta allows messages only to WhatsApp users who have opted in.

The full field list, file rules for image and document sends, and signature examples in Node.js, Python and PHP are in the [Wasi API reference](/developers). If you already run n8n, the [n8n WhatsApp integration guide](/blog/n8n-whatsapp-integration) shows the same calls as workflow nodes.
