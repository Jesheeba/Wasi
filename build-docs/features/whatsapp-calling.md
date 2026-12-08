# WhatsApp calling (answer customer calls in the Wasi inbox)

Status: **phase 1 built + verified locally (2026-12-08)**, approved by the
owner the same day. Live check pending (`MANUAL_TESTS.md` #36). Meta facts below were read from Meta's Calling docs on 2026-12-08
(overview, user-initiated, business-initiated, call-settings,
user-call-permissions, calling pricing).

## Purpose
- A customer taps the call button on the business's WhatsApp number and today
  nothing happens in Wasi: the call only reaches a phone if the number is also
  in the WhatsApp Business app. Phase 1 makes it ring in the Wasi inbox and lets
  a team member answer it in the browser.
- Phase 2 (separate approval): the business calls the customer.

## Meta facts this design depends on
- Permissions: `whatsapp_business_messaging` + `whatsapp_business_management`
  (advanced access). Wasi has both. No separate calling App Review is mentioned.
- Eligibility per number: Cloud API number ("not the WhatsApp Business app")
  and a messaging limit of at least 2,000. Calling is off by default.
- Enable: `POST /{phone-number-id}/settings` `{calling:{status:"ENABLED"}}`;
  read with `GET` on the same path.
- Webhook field `calls` must be subscribed in the App Dashboard (owner action).
- Incoming call: `calls` webhook with `event: connect` and an SDP offer. Answer
  within about 30-60 s: `POST /{phone-number-id}/calls` `action: pre_accept`
  with the SDP answer, then `action: accept` with the same SDP once WebRTC is
  connected. `reject` / `terminate` end it (terminate is needed even after
  RTCP BYE). `event: terminate` reports the end and duration.
- Media is WebRTC (ICE, DTLS, SRTP, Opus) straight between the browser and
  Meta. No media server on our side.
- Customer-initiated calls are free. A call opens or refreshes the 24-hour
  customer service window.
- India is not restricted.

## Open points (must be confirmed, not assumed)
1. **Coexistence numbers.** Meta does not say whether calling works on a
   number also used in the WhatsApp Business app; the eligibility line implies
   no. 7 clients are Coexistence. Design: Wasi tries to enable, and shows
   Meta's refusal in plain words. It never blocks on its own guess.
   **Confirmed 2026-12-08:** Meta refused Rd Interlock Bricks' Coexistence
   number with 141000 "not a valid Cloud API number" (now in plain words).
2. **Graph version.** Calling needs a newer Graph version than our default
   v21.0. Pin `META_CALLING_GRAPH_API_VERSION` (default v24.0), as the MM API
   does; the global version is untouched.
3. **Exact webhook payload.** Built from Meta's documented shape. The parser
   is defensive, and Meta's call status events (under `statuses`, type `call`)
   must not be treated as message statuses. Confirm with a live capture.
4. **NAT.** The browser normally reaches Meta's public media servers with a
   public STUN server. If an office network blocks UDP, the call will not
   connect. A TURN server is not in phase 1.

## Architecture (phase 1, inbound only)

### Data
New table `whatsapp_calls` (migration number taken at build time):
- `id`, `client_id` (FK, cascade), `waba_id`, `chat_id`, `contact_id`
- `meta_call_id` text unique (idempotent on webhook retries)
- `direction` `'inbound'` (phase 2 adds `'outbound'`)
- `status`: `ringing | connecting | in_progress | completed | missed |
  rejected | failed`
- `offer_sdp` text (cleared when the call ends)
- `answered_by_type` (`owner|team_member`), `answered_by_id` (no FK)
- `ringing_at`, `answered_at`, `ended_at`, `duration_seconds`, `end_reason`
- RLS policy and `wasi_app` grant like other tenant tables.
- No column for "calling enabled": it is read live from Meta.

### Server
- `metaClient`: `getCallingSettings`, `setCallingStatus`, `callAction(phoneId,
  callId, action, sdp?)`. Uses the pinned calling Graph version.
- `metaWebhook.js`: a `calls` handler (`WABA_SCOPED_FIELD_HANDLERS`).
  - `connect`: upsert the chat/contact the same way inbound messages do, insert
    a `ringing` row (ignore a duplicate `meta_call_id`), and set
    `chats.last_inbound_at` (the window really opens).
  - `terminate`: mark `completed` (answered) or `missed` (never answered), and
    store the duration.
  - Returns quickly. No Meta call inside the webhook.
  - Call status entries inside `statuses` are skipped by `handleStatuses`.
- `routes/calls.js` (tenant, `requireClientAuth`):
  - `GET /api/calls/ringing`: this client's ringing calls with the offer SDP.
    Lightweight, polled.
  - `POST /api/calls/:id/answer` `{sdp}`: atomic claim (`ringing ->
    connecting` with `answered_by`). The second person to press Answer gets
    409 "already answered". Then calls Meta `pre_accept`. Releases the tenant
    connection before the Meta call (`commitAndRelease`).
  - `POST /api/calls/:id/connected`: Meta `accept` with the stored SDP,
    `-> in_progress`.
  - `POST /api/calls/:id/reject`, `POST /api/calls/:id/hangup`: Meta
    `reject` / `terminate`.
  - `GET /api/calls?chat_id=`: call history for the chat timeline.
  - `GET /api/calls/:id`: live state (no SDP), polled by the browser on the
    call so it learns when the customer hangs up.
  - `GET|PUT /api/calls/settings`: read or switch calling on the number.
    Owner/Admin only, audited.

### Browser (root CRM app)
- A global poll, `GET /api/calls/ringing` every 2 s while logged in, on every
  page and not only Chat, **including a background tab** (changed at build:
  a ring nobody hears is a missed customer). Browsers may slow a tab hidden
  for a long time to about one check a minute, which can miss the 30-60 s
  window; keep Wasi in a visible tab to take calls. Cheaper than adding SSE.
- An incoming-call bar: caller name/number (never truncated, wraps to two
  lines), Answer / Decline / Open chat, a Web Audio ring (no sound file; only
  after the person has used the page, a browser rule) and "Incoming call" in
  the tab title.
- Answer: `getUserMedia({audio})`, `RTCPeerConnection` with a public STUN
  server, `setRemoteDescription(offer)`, `createAnswer`, wait for ICE gathering
  to finish (Meta needs the full SDP), `POST answer`. When the connection is
  `connected`, `POST connected`. Then show the in-call panel: timer, mute, and
  hang up.
- Chat timeline: "Missed voice call" / "Voice call, 3:12, answered by Priya"
  entries from `GET /api/calls?chat_id=`.
- Settings > WhatsApp: a "Voice calls" switch that shows Meta's live status,
  with Meta's error in plain words if the number is not eligible.

## Impact map
- `routes/metaWebhook.js`: new `calls` handler; `handleStatuses` must skip
  call statuses. Risk: breaking message status handling. Covered by the
  existing webhook tests plus a new one.
- `utils/metaClient.js`: 3 new functions, plus a pinned version constant.
  Nothing existing changes.
- `chatsRepo` / `contactsRepo`: reused to find or create the chat on a call.
  Setting `last_inbound_at` from a call affects AI gate 3 and the session
  window. Intended, because Meta opens the window.
- `server/src/app.js`: mount `routes/calls.js`.
- `app.js` / `index.html` / `design-system.css`: call bar, in-call panel,
  timeline entries, settings switch, global poll. Risk: the poll adds load
  (one light query every 2 s per open tab).
- `enqueueForwards` / client webhooks / Zapier: **not touched**. Call events
  are not forwarded in phase 1 (the `forward_events` CHECK would need widening).
- Mobile app: the WebView needs `RECORD_AUDIO` and a WebView permission
  handler, which means a Play release. **Phase 1 is web only**; the app shows
  "Answer on the web".
- AI assistant: unaffected (calls are not messages).

## Edge cases and failure modes
- Two people press Answer: atomic claim; the second gets 409 and the bar closes.
- Nobody answers: Meta's `terminate` arrives, and the call is marked `missed`.
  A ringing row older than 90 s with no terminate is swept to `missed`.
- Microphone denied: tell the person how to allow it, and keep the call
  ringing for someone else. Do not reject it.
- Meta refuses `pre_accept` (expired, already ended): show it in plain words
  and release the claim.
- WebRTC never connects within 15 s: terminate on Meta, mark `failed`, and
  say why (network).
- Tab closed mid-call: `pagehide` sends `hangup` with `sendBeacon`; otherwise
  Meta ends it.
- Webhook retried: idempotent on `meta_call_id`.
- Unknown WABA or client suspended/unpaid: the call is not shown (same rule as
  messages; suspended clients are already blocked).
- Security: every call route is scoped to `req.clientId`, so the SDP of
  another client's call is never returned. Enabling or disabling is
  Owner/Admin only.
- Accessibility (changed at build): the bar is a `region`, not an
  `alertdialog`, and never takes focus, and there are no Enter/Escape
  shortcuts: someone typing a reply must not answer or decline a call by
  pressing a key. Its buttons are normal tab stops. The call is announced
  through an assertive live region, not only by sound. Buttons are rebuilt
  only when the state changes, so focus is not lost on the 1 s timer.
- Android app: the bar shows the call and Decline, and says to answer on the
  website (no Answer button).

## Acceptance criteria
1. A `calls` connect webhook creates exactly one `ringing` row, including on
   a retried webhook.
2. A logged-in user on any page sees the call bar within 3 s.
3. Answer sends `pre_accept` and then `accept` with the same SDP; the call
   becomes `in_progress`.
4. A second Answer on the same call returns 409.
5. Decline sends `reject`; hang up sends `terminate`.
6. A terminate webhook sets `completed` with a duration, or `missed`.
7. The chat timeline shows missed and answered calls.
8. The settings switch enables calling on Meta (Owner/Admin only) and shows
   Meta's refusal readably.
9. Another client's calls are never visible (tenant test).
10. Message status handling is unchanged (existing webhook tests pass).
11. Live: one real call answered on a Cloud API number with a limit of 2,000
    or more (`MANUAL_TESTS.md`).

## Not in phase 1
- Business-initiated calls and the customer-permission flow (phase 2).
- Calls in the Android app, recording/transcription, call forwarding to
  phones, IVR, SIP, call events in client webhooks or the Hub API.
