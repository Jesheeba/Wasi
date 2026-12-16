---
{
  "title": "n8n WhatsApp integration: send templates and receive replies",
  "description": "An n8n WhatsApp integration guide: install the Wasi node, send approved templates, receive replies in a Webhook node and verify every signature.",
  "slug": "n8n-whatsapp-integration",
  "cluster": "integrations",
  "primary_keyword": "n8n whatsapp integration",
  "author": "Wasi Team",
  "publish_date": "2026-12-16",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-16",
  "sources": [
    {"title": "npm: @sirahdigital/n8n-nodes-wasi", "url": "https://www.npmjs.com/package/@sirahdigital/n8n-nodes-wasi"},
    {"title": "n8n docs: Install verified and unverified community nodes", "url": "https://docs.n8n.io/integrations/community-nodes/installation/"},
    {"title": "n8n docs: Install community nodes from the GUI", "url": "https://docs.n8n.io/integrations/community-nodes/installation/gui-install/"},
    {"title": "n8n docs: Webhook node", "url": "https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/"},
    {"title": "n8n source: Webhook node (Raw Body is stored in the binary property data)", "url": "https://github.com/n8n-io/n8n/blob/master/packages/nodes-base/nodes/Webhook/Webhook.node.ts"},
    {"title": "n8n docs: Get the binary data buffer (Code node)", "url": "https://docs.n8n.io/build/code-in-n8n/cookbook/code-node/get-the-binary-data-buffer"},
    {"title": "n8n docs: Node environment variables", "url": "https://docs.n8n.io/hosting/configuration/environment-variables/nodes/"},
    {"title": "n8n docs: Security environment variables", "url": "https://docs.n8n.io/hosting/configuration/environment-variables/security/"},
    {"title": "n8n docs: Task runners", "url": "https://docs.n8n.io/hosting/configuration/task-runners/"},
    {"title": "n8n docs: Crypto node", "url": "https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.crypto/"},
    {"title": "n8n docs: n8n Form Trigger node", "url": "https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.formtrigger/"},
    {"title": "n8n docs: WhatsApp Business Cloud node", "url": "https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.whatsapp/"},
    {"title": "n8n docs: WhatsApp Trigger node", "url": "https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.whatsapptrigger/"},
    {"title": "n8n docs: WhatsApp Business Cloud credentials", "url": "https://docs.n8n.io/integrations/builtin/credentials/whatsapp/"},
    {"title": "Wasi Hub API reference (endpoints, errors, webhooks, signatures)", "url": "https://wasi.sirahagents.com/developers"},
    {"title": "Meta: Send messages (customer service windows, opt-in)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"},
    {"title": "Meta: Templates overview", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"},
    {"title": "Meta: Cloud API error codes", "url": "https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Does n8n have a native WhatsApp node?", "a": "Yes. n8n ships a WhatsApp Business Cloud node and a WhatsApp Trigger that talk to Meta's Cloud API directly, using an access token from your own Meta app. Provider nodes such as Wasi's community node sit on top of a provider account instead."},
    {"q": "Why does my n8n WhatsApp node say success but no message arrives?", "a": "Success usually means the request was accepted, not delivered. Delivery is reported later through status events, and a message can still fail with codes such as 131049 or 131047, or go nowhere because the number lacks a country code."},
    {"q": "Can I use the Wasi community node on n8n Cloud?", "a": "No. Unverified community nodes need a self-hosted n8n. On n8n Cloud, call Wasi's Hub API with n8n's built-in HTTP Request node instead."},
    {"q": "How do I receive WhatsApp replies in n8n?", "a": "Create a Webhook node, paste its Production URL into Wasi under Settings > Webhook with message.received ticked, and publish the workflow. Verify the x-wasi-signature-256 header before acting on any event."},
    {"q": "Can n8n send a WhatsApp message to someone who has not messaged me?", "a": "Only with a Meta-approved template, and only to someone who opted in. Free-form text works only within 24 hours of the customer's last message."}
  ]
}
---
To connect n8n to WhatsApp through Wasi, install the `@sirahdigital/n8n-nodes-wasi` community node on a self-hosted n8n, add a Wasi API credential, and use the **Wasi** node's Message > Send operation with Message Type set to Template. To receive replies, point Wasi's webhook at an n8n Webhook node and check the `x-wasi-signature-256` header before trusting the event.

> **Key takeaways**
> - Outside the 24-hour customer service window, only an approved template can reach a customer; n8n cannot work around that.
> - The Wasi package has no trigger node. Replies come in through n8n's own Webhook node.
> - Turn on the Webhook node's Raw Body option: the signature is computed over the exact bytes Wasi sent.
> - Indian numbers need `91` in front; a bare 10-digit number is not corrected for you.

## What do you need before you start?

| You need | Why | Where to get it |
| --- | --- | --- |
| Self-hosted n8n, logged in as Owner or Admin | Unverified community nodes are not available on n8n Cloud, and only Owners and Admins can install them | Your n8n server or Docker host |
| A Wasi account with your number connected | Wasi sends through Meta's WhatsApp Cloud API on your own number | Settings > WhatsApp > Connect WhatsApp |
| One approved template | It is the only message you can send to someone who has not written in 24 hours | Templates in Wasi, then Meta's review |
| A Wasi API key and your client ID | The node authenticates with a bearer key; Send also checks the client ID | Settings > Developer / API |

On n8n Cloud you can still integrate by calling the same Hub API endpoints with n8n's built-in HTTP Request node and a bearer header; every request is documented with examples.

## How do you install the Wasi node in n8n?

### Step 1: install the package

In n8n, go to **Instance settings > Community nodes** and select **Install**. In **Enter npm package name**, type:

```text
@sirahdigital/n8n-nodes-wasi
```

Accept **I understand the risks of installing unverified code from a public source**, then select **Install**. A node called **Wasi** appears in the node panel. It is a community node, not one n8n has verified.

### Step 2: create an API key in Wasi

In Wasi, open **Settings > Developer / API**, stay on the **API Keys** tab and select **New API Key**. Name it `n8n` in the "Create an API key" dialog so you can tell it apart from other integrations later, then copy the key immediately: it is shown once. One key per integration means you can revoke n8n's access without breaking anything else, and messages sent with this key are labelled "via n8n" in Wasi's Chat view.

### Step 3: add the credential in n8n

Create a **Wasi API** credential with three fields:

- **Base URL**: `https://wasi.sirahagents.com`, no trailing slash.
- **API Key**: the key from step 2.
- **Client ID**: your account's `client_id`. It appears in the example request on the same Developer / API page, and the node's **Account > Get Status** operation returns it.

Save it. The credential test calls `GET /api/v1/account`, so a green test means the key works.

## How do you send a WhatsApp template from n8n?

Add a **Wasi** node and set:

| Field | Value |
| --- | --- |
| Resource | Message |
| Operation | Send |
| To (Phone with Country Code) | `919876543210` |
| Message Type | Template |
| Template Name or ID | Pick from the list (only Meta-approved templates appear) |
| Template Params (JSON) | `{"customer_name": "Priya", "order_id": "4821"}` |

Template Params maps each **named parameter** in your template (for example `{{customer_name}}`) to a value. Wasi supports named parameters only. Under the hood the node makes the same request as this `curl` call, which is handy for testing from a terminal:

```bash
curl -X POST https://wasi.sirahagents.com/api/v1/messages \
  -H "Authorization: Bearer wasi_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "to": "919876543210",
    "type": "template",
    "template": "order_confirmation",
    "params": { "customer_name": "Priya", "order_id": "4821" }
  }'
```

A `201` response means Meta accepted the message. Delivered and read come later as `message.status` events. The response holds two ids: `id` (Wasi's, for Message > Get Status) and `meta_message_id` (WhatsApp's `wamid...`, which status events refer to). Store both.

If Meta cannot accept the send right then, Wasi answers `202` with `"queued": true` and retries for about 70 minutes. Do not resend it from n8n, or the customer may get two copies.

### Why did it fail?

Wasi refuses a bad send before it reaches Meta, with a stable `error.code` you can branch on in an IF node:

| Code | Status | What happened | Fix |
| --- | --- | --- | --- |
| `invalid_phone` | 400 | Not 10-15 digits, often an empty field or the text "undefined" | Check the expression feeding To |
| `params_mismatch` | 400 | Params do not match the template's variables | The message names what is missing or extra |
| `template_not_found` | 404 | Template made in Meta's tools, not yet synced | Open Templates in Wasi once |
| `session_window_closed` | 409 | Text, media or buttons to someone silent for 24 hours | Send a template instead |
| `template_not_approved` | 409 | Meta has not approved it | Wait, or pick an approved one |
| `consent_required` | 409 | Marketing template, no recorded opt-in | Record the opt-in, or confirm consent collection in Wasi |
| `contact_opted_out` | 409 | The contact opted out | Do not retry |
| `plan_limit_reached` | 409 | Your Wasi plan's monthly message allowance is used up | Upgrade in Wasi |
| `rate_limited` | 429 | Over 300 requests a minute, counted per source IP address | Wait for `X-RateLimit-Reset` |

A message can also be accepted and still not arrive. Meta holds back some marketing messages with error 131049; our guide to [WhatsApp error 131049](/blog/whatsapp-error-131049) explains why. Text sent after the window closes would fail at Meta with 131047, which is why Wasi stops it earlier. The [WhatsApp 24-hour window](/blog/whatsapp-24-hour-window) post covers the rules in full. Templates that keep failing review are covered in [why a WhatsApp template gets rejected](/blog/whatsapp-template-rejected).

## How do you receive WhatsApp replies in n8n?

### Step 1: add a Webhook node

Create a new workflow starting with a **Webhook** node. Set HTTP Method to `POST`, Respond to **Immediately**, and under Options turn on **Raw Body**. Wasi expects a `2xx` within 10 seconds, so answer first and do slow work later in the workflow.

n8n gives the node two addresses. The Test URL only listens while you have the editor waiting for a test event; the Production URL works once the workflow is published. Use the Test URL to see a real payload, then switch Wasi to the Production URL.

### Step 2: point Wasi at it

In Wasi, open **Settings > Webhook**. Paste the n8n URL into **Webhook URL**, tick `message.received` (customer messages) and `message.status` (sent, delivered, read, failed) under **Events to send**, and select **Save Webhook**. Copy the **Signing secret** that appears and keep it with your API key.

Alternatively, run the Wasi node's **Webhook Subscription > Subscribe** operation with your Webhook URL as Target URL. It supports `message.received` only and returns its own secret once, in the response.

Every delivery is a JSON `POST`:

```json
{
  "event": "message.received",
  "data": {
    "chat_id": "0b9d6a51-8f4e-4c63-a1d2-7e0f5c3b9a12",
    "message_id": "wamid.HBgMOTE5ODc2NTQzMjEwFQIAEhgU...",
    "message_type": "text",
    "contact": { "wa_id": "919876543210", "name": "Priya" },
    "message": {
      "body": "Is the evening batch still open?",
      "sent_at": "2026-12-04T09:31:12.000Z",
      "interactive": null
    },
    "waba_id": "987654321098765",
    "enqueued_at": "2026-12-04T09:31:13.204Z"
  }
}
```

A failed delivery is retried after 1 minute, 5 minutes, 30 minutes and 2 hours, up to 5 attempts in all, then dropped. Delivery is at least once and order is not guaranteed, so de-duplicate on `data.message_id` plus `event` (plus `data.status` for status events) before writing anything to your CRM.

## How do you verify the Wasi signature in n8n?

The `x-wasi-signature-256` header is `sha256=` followed by the hex HMAC-SHA256 of the raw request body, keyed with your signing secret. Compute it over the exact bytes received. If you hash n8n's parsed and re-serialised JSON instead, differences in spacing or escaping can make valid requests fail, which is why Raw Body matters.

Add a **Code** node (JavaScript) after the Webhook node. Set two environment variables on your n8n server first: `NODE_FUNCTION_ALLOW_BUILTIN=crypto`, because n8n blocks module imports in the Code node by default, and `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` (the exact string `false`), so the node can read the secret from `WASI_WEBHOOK_SECRET`. If you run n8n's task runners in external mode, the allow-list goes on the runners container instead, under the JavaScript runner's `env-overrides` in `n8n-task-runners.json`.

```javascript
const crypto = require('crypto');

const item = $input.first();
// With Raw Body on, the Webhook node stores the exact request bytes in the binary property "data".
const raw = await this.helpers.getBinaryDataBuffer(0, 'data');

const expected = Buffer.from('sha256=' + crypto
  .createHmac('sha256', $env.WASI_WEBHOOK_SECRET)
  .update(raw)
  .digest('hex'));
const received = Buffer.from(String(item.json.headers['x-wasi-signature-256'] || ''));

if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
  throw new Error('Wasi signature did not match');
}

const { event, data } = JSON.parse(raw.toString('utf8'));
return [{ json: { event, data } }];
```

A request with a wrong signature stops the workflow at this node. Because the Webhook node already answered, Wasi does not retry it, which is what you want for a forged request.

If you would rather not change environment variables, use the **Crypto** node instead: action Hmac, Binary File on, Binary Property Name `data`, Type SHA256, Encoding HEX, Property Name `hmac`. Its secret comes from the Hmac Secret in a Crypto credential. Then an **IF** node checks that `{{ 'sha256=' + $json.hmac }}` equals `{{ $json.headers['x-wasi-signature-256'] }}`. It works without code, though an IF comparison is not constant-time.

## What does a complete workflow look like?

A common first workflow: a prospect fills in a form, and within seconds gets a WhatsApp template confirming the request. It takes three nodes.

| Node | Key settings |
| --- | --- |
| n8n Form Trigger | Fields with Field Names `name`, `phone` and `course`, plus a Radio Buttons field `whatsapp_ok` labelled "Send me updates on WhatsApp from [your business]" with the options Yes and No |
| IF | Continue only when `{{ $json.whatsapp_ok }}` is equal to `Yes` |
| Wasi (Message > Send) | To: the expression below; Message Type: Template; Template Params as the expression below |

People type numbers in every format. For Indian numbers only, this expression in **To (Phone with Country Code)** strips spaces and dashes and adds the country code:

```text
{{ '91' + $json.phone.replace(/\D/g, '').slice(-10) }}
```

For **Template Params (JSON)**, switch the field to Expression and build the object in code, so a name containing a quote mark cannot break the JSON:

```text
{{ JSON.stringify({ student_name: $json.name, course_name: $json.course }) }}
```

If the template is Marketing, turn on **Record Opt-In Before Sending** and choose **Website Form** under How Was Opt-In Collected, so Wasi stores how this person agreed. Add an Opt-In Note naming the form. Do this only when the form really asked for permission in your business's name. Then build the reply workflow from the previous sections to catch their answer.

## Should you use the Wasi node or Meta's Cloud API directly in n8n?

n8n has its own WhatsApp Business Cloud node and WhatsApp Trigger, which talk to Meta directly. Both routes are legitimate; they suit different teams.

| | n8n's WhatsApp nodes (Meta direct) | Wasi node plus Webhook node |
| --- | --- | --- |
| Set-up | Meta developer account, business portfolio, Meta app, access token and Business Account ID | Connect your number in Wasi, then one API key |
| Runs on n8n Cloud | Yes, built in | No; self-hosted only (HTTP Request node works on Cloud) |
| Receiving messages | WhatsApp Trigger; one webhook per Meta app, so test and production URLs overwrite each other | Wasi webhook to any n8n Webhook node, signed with HMAC |
| 24-hour window | The send fails at Meta with 131047 | Refused before Meta with `session_window_closed` |
| Waiting for a reply in-flow | Send and Wait for Response operation | Separate reply workflow |
| Team inbox | No inbox of its own; messages live in n8n executions | Every send and reply also appears in Wasi's shared inbox |
| Cost | Meta's per-message charges | Meta's charges plus Wasi's Growth plan at ₹2,999 a month |

Choose Meta direct if n8n is the only place messages will ever live and you are comfortable owning a Meta app. Choose a provider when people also need to read and answer the same conversations. If that is you, the full Hub API reference, including every endpoint the node wraps, is at [Wasi's developer docs](/developers).
