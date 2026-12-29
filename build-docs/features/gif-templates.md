# GIF header templates

Status: built 2026-12-29 (D1 yes, D2 switch-on clients only, D3 MP4 only). Live check of the finished feature pending (MANUAL_TESTS #106).

## Purpose
Clients want a template that opens with a GIF (moves by itself, no tap to play).
Today a `.gif` is refused, and the nearest option is a Video header.

## What Meta allows (docs read 2026-12-29)
Confirmed:
- Template header `format: "GIF"`, uploaded like other media headers (Resumable Upload handle).
- "Gifs are only available for Marketing Messages API for WhatsApp." The features table says
  Cloud API: No. That API takes Marketing templates only.
- "Gifs are mp4 files with a max size of 3.5MB, and WhatsApp displays larger files as video messages."
- `product_policy: STRICT` stops Meta falling back to Cloud API.

Not documented by Meta (see the Phase 0 result):
- The header parameter when sending.
- What a GIF template does if Meta falls back to Cloud API.
- The error returned for STRICT when the client has not accepted the Marketing Messages terms.

Pages: `whatsapp/templates/components`, `marketing-messages/send-marketing-messages`,
`marketing-messages/features` (developers.facebook.com/documentation/business-messaging).

## Phase 0 result (2026-12-29, Wasi demo account to 9092766740)
- `wasi_demo_gif_test` (`format: "GIF"`, silent 3 s MP4, 10 KB, Graph v24.0): approved within 3 minutes.
- Send parameter that works: `{"type":"gif","gif":{"id":"<media id>"}}`, STRICT, `/marketing_messages`.
  Meta accepted it and reported delivered, `marketing_lite` route.
- Not tested: MP4 with sound, fallback behaviour, the error for a client who has not accepted the terms.
- Owner confirmed on the phone: it plays by itself. Whether it repeats was not confirmed.

## Decisions (approved by the owner 2026-12-29 as recommended)
- **D1. Phase 0 live test.** Submit one GIF template on the Wasi demo account and send it to
  9092766740 only. Recommended: yes. Nothing else is built until the GIF is seen moving on the phone.
- **D2. Who can create one.** Recommended: only clients with the Marketing Messages switch on.
  Others see the option disabled with the reason, so nobody gets a template approved that they cannot send.
- **D3. Real `.gif` files.** Recommended for now: MP4 only, with a hint to convert first.
  Converting on our server needs ffmpeg in the Docker image and CPU on the VPS; add it later if clients ask.

## Scope
In: create, edit, preview and send a GIF header from the CRM, campaigns, flows, sequences and the Hub API.
Out: `.gif` conversion, GIFs in normal chat replies (no such message type in Meta's list),
GIF carousel cards, Wasi Template Library entries, the n8n node's Header Type list (follow-up release).

## Architecture
No migration: `message_templates.header_type` has no fixed list (migration 020).
- **Limits** (`mediaHeaderService.js`): add `GIF` to `MEDIA_HEADER_TYPES` and `MEDIA_HEADER_LIMITS`
  (`video/mp4`, 3,500,000 bytes). Two messages use `Math.round(MB)` and would say "4MB"; show 3.5.
- **Schemas** (`validate.js`): `GIF` in the create and update header enums. The routes check
  the category and the switch with `gifProblem`. Card enum unchanged.
- **Submit** (`metaClient.js`): `GIF` in the media-header branch that sends `header_handle`, on the
  Marketing Messages Graph version (v24.0, the one tested live).
- **One rule** (`mediaHeaderService.gifProblem`): the reason a GIF cannot be used, or null. Shared by create,
  edit, send, campaigns and the flow check before go-live. A sequence step pauses with the reason.
- **Send** (`messagingService.sendChatMessage`, used by every sender):
  - a GIF template with the switch off, or no longer Marketing, is refused before any message row
    or Meta call, with new code `gif_not_available` and a plain reason;
  - otherwise it uses the existing `mm_api` route with `productPolicy: 'STRICT'`. Every other
    template keeps `CLOUD_API_FALLBACK`. The policy is in the saved call, so queued retries keep it.
  - `buildMediaHeaderComponent` uses the parameter name found in Phase 0.
- **Campaigns** (`routes/broadcasts.js`): refuse at creation, not once per recipient.
- **CRM** (`index.html`, `app.js`): "GIF (short looping video)" in the Header list, `.mp4` picker,
  3.5 MB check, preview that plays muted on loop. Autoplay is off for people who ask for reduced motion.
- **Flow editor** (`FlowNodeCard.jsx`): add `GIF` to its own media header list, then rebuild.

## Impact map
| Touches | What could break |
|---|---|
| `mediaHeaderService.js` | Image, video and document limits and wording; Hub API `headerMediaUrl` |
| `messagingService.js` route choice | Every Marketing template send; non-GIF requests must stay identical |
| `metaClient.sendTemplateMessage` | Also called by `alertNotifier` and `clientNotifier`; defaults unchanged |
| `messageRetryRunner.js` | Replays the stored call; must keep STRICT |
| `broadcastRunner.js` | `gif_not_available` must fail the recipient, not retry forever |
| `routes/templates.js`, `routes/apiV1Templates.js` | Create, edit, extra files, size checks |
| `flowEngine`, `sequenceRunner`, WooCommerce | Send through `sendChatMessage`; must show the refusal reason |
| Template sync | A GIF template made in WhatsApp Manager has no file in Wasi; must ask for the upload |
| `marketing/developers.html`, `crm-integration-guide.md` | New header type and error code (a test enforces the page) |

## Edge cases
- `.gif`, wrong type or over 3.5 MB: refused before upload, with the reason. MP4 with sound: accepted;
  Phase 0 notes how it looks.
- Switch turned off after approval, or halfway through a campaign: remaining sends fail with the reason.
- Meta changes the category to Utility: sends are refused; the template card already shows the change.
- Client has not accepted Meta's terms: STRICT makes Meta refuse; show how to accept them.
- Header file older than 25 days: existing refresh re-uploads it as MP4.
- Opt-out, consent, approval, daily limit and pacing checks: unchanged, still run.
- Meta bills these sends on the Marketing Messages rate, as with the client's other marketing sends.

## Acceptance criteria
1. A Marketing template with an MP4 of 3.5 MB or less is submitted with `format: "GIF"` and a handle.
2. `.gif`, over 3.5 MB, Utility or Authentication: refused with a clear reason, no Meta call.
3. Switch off: option disabled in the CRM, and the server also refuses create and edit.
4. Sending goes to `/marketing_messages` with STRICT and the confirmed header parameter.
5. Switch off or not Marketing at send time: `gif_not_available`, no message row, no Meta call.
6. Campaign creation is refused in the same cases.
7. Image, video, document and text templates send byte-identical requests to today.
8. A queued retry keeps STRICT.
9. Preview loops muted, and stays still with reduced motion.
10. The Hub API creates, edits and sends a GIF template; the developer page lists type and code.
11. Live: the GIF plays by itself on 9092766740.

## Build order
0. Live test (D1), from the production server because the demo token cannot be read locally.
   Confirms the header parameter and error codes. **Stop if the GIF does not play.**
1. Server: limits, submit, send, campaign guard, Hub API, tests.
2. CRM and flow editor: option, preview, hints, UI tests.
3. Docs, deploy on request, live check added to MANUAL_TESTS.

Regression runs: `marketingMessagesApi`, `mediaHeaderService`, `templateMediaAssets`, `templateEdit`,
`apiV1TemplateMediaAndMessagingLimit`, `hubApiTemplateEditDelete`, `publicApiDocs`.
