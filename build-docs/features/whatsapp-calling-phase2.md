# WhatsApp calling, phase 2 (the business calls the customer)

Status: **built + verified locally 2026-12-08** (live check pending,
`MANUAL_TESTS.md` #40). Phase 1
(`whatsapp-calling.md`, answer customer calls) is deployed but not yet
confirmed on a real call; phase 2 uses the same audio path and the same
number eligibility, so a phase 1 failure on these numbers blocks this too.
Meta facts read from Meta's Calling docs on 2026-12-08 (business-initiated
calls, user call permissions, call settings, calling pricing).

## Purpose
- Today an agent who wants to talk to a customer must ask them to call. Phase 2
  adds a Call button in the chat, the customer-permission step Meta requires,
  and "Call back" on a missed call.

## Meta facts this design depends on
- A business may call a user only with the user's permission. Routes:
  1. A **permission request** message (`interactive.type:
     "call_permission_request"`), free-form, only inside the 24-hour window.
     Charged as an ordinary message. A template version exists for outside
     the window (not in this phase).
  2. **Callback permission**: with `callback_permission_status` on in the
     number's call settings, a customer who calls the business automatically
     grants temporary permission.
  3. The customer grants it from the business profile (permanent).
- Temporary permission lasts 7 days; permanent does not expire. The customer
  can revoke at any time. No webhook is sent when it expires.
- The reply arrives as an inbound message, `interactive.type:
  "call_permission_reply"` with `response` accept/reject, `is_permanent`,
  `expiration_timestamp`, `response_source`.
- Live check: `GET /{phone}/call_permissions?user_wa_id=` returns `permission
  .status` (no_permission / temporary / permanent), the expiry, and per-action
  limits (`send_call_permission_request`, `start_call`) with current usage.
- Limits: 1 permission request per 24 h and 2 per 7 days per customer; 100
  connected calls per 24 h per number. 4 unanswered or rejected calls in a row
  revoke permission (a warning is shown to the customer after 2).
- Place a call: `POST /{phone}/calls` `action: connect` with our SDP **offer**;
  returns the call id. Meta then sends a `calls` webhook `event: connect`,
  `direction: BUSINESS_INITIATED`, with the SDP **answer**, and call statuses
  (`statuses[] type: "call"`, RINGING / ACCEPTED / REJECTED). `terminate`
  ends it; the terminate webhook reports duration (none if unanswered).
- **Cost: business-initiated calls are charged** by duration in 6-second
  pulses, by destination country and monthly volume. The India rate is in
  Meta's rate card file, not in the docs text: unverified, so Wasi does not
  show a rupee figure. A valid payment method is needed on the WABA.
- India may use business-initiated calling (excluded: US, Canada, Egypt,
  Vietnam, Nigeria numbers). Same eligibility as phase 1 (Cloud API number,
  limit 2,000+). Coexistence: not stated.

## Architecture

### Data
- No new table. `whatsapp_calls.direction` already allows `'outbound'`;
  `offer_sdp` holds our offer, `answer_sdp` Meta's answer, `answered_by_*`
  becomes "placed by" for outbound rows.
- Permission is **not stored**: Meta is the source of truth (the customer can
  revoke at any time and expiry sends no webhook). Read live when a chat
  opens.
- One migration (123): `wabas.calling_agents_can_call` for decision 1.

### Server
- `metaClient`: `getCallPermission(phoneId, token, waId)`,
  `sendCallPermissionRequest(...)` (through the normal send path, so it is a
  real message row), `callAction(..., 'connect')` returning the call id, and
  the `callback_permission_status` call setting.
- `routes/calls.js`:
  - `GET /api/calls/permission?chat_id=`: live permission + whether a request
    or a call is allowed now, and why not (window closed, limit reached).
  - `POST /api/calls/permission-request {chat_id, body?}`: sends the request
    (24-hour window only). Default text: "May we call you on WhatsApp about
    your enquiry?".
  - `POST /api/calls/outbound {chat_id, sdp}`: live permission check, then
    Meta `connect`, then an outbound row with status `ringing`. One active
    call per person.
  - `GET /api/calls/:id`: for outbound rows also returns `answer_sdp` once
    Meta sends it (only to the person who placed the call).
  - Hang up uses the existing route (terminate).
- `metaWebhook.js`:
  - `calls` `connect` with `direction: BUSINESS_INITIATED`: store Meta's SDP
    answer on the matching row (by call id). Phase 1 ignores these today.
  - `calls` `statuses[] type: call`: RINGING keeps `ringing`, ACCEPTED ->
    `in_progress` + `answered_at`, REJECTED -> `rejected`.
  - `terminate`: outbound ringing -> `missed` ("No answer"), existing logic
    otherwise.
  - Inbound `call_permission_reply`: stored as a readable message ("Allowed
    calls for 7 days" / "Declined calls"); **no flows, no automation rules, no
    AI reply, not forwarded** to client webhooks (it is a system reply, not a
    customer question).
- Phase 1's ringing list and the call bar must only ever show **inbound**
  ringing calls (otherwise everyone's bar would ring for an outgoing call).

### Browser (root CRM app)
- Chat header: a phone button with the permission state:
  - permission valid -> "Call" (tooltip: until when);
  - no permission, window open, request allowed -> "Ask to call" (sends the
    request, then shows "Waiting for the customer");
  - otherwise disabled with the reason (window closed, already asked today,
    2 requests this week, customer declined).
- Call: `getUserMedia`, `RTCPeerConnection`, `createOffer`, wait for ICE,
  `POST outbound`, poll `GET /:id` until `answer_sdp` arrives,
  `setRemoteDescription`. The phase 1 call bar shows "Calling <name>...",
  then the timer, mute and hang up. Cancel while ringing = terminate.
- Missed inbound call in the timeline: "Call back" (works through callback
  permission when that setting is on).
- Settings > WhatsApp > Voice calls: a second switch, "Customers who call you
  can be called back for 7 days" (`callback_permission_status`), and a plain
  note that calls you place are charged by Meta per minute.
- Timeline: "Outgoing call, 2:41, by Priya" / "Outgoing call, no answer".

## Impact map
- `routes/calls.js`, `whatsappCallsRepo`: outbound paths; `listRinging` and
  `expireStale` filtered or extended by direction. Risk: outgoing calls
  ringing in phase 1's bar. Test.
- `metaWebhook.js`: `handleCalls` gains outbound connect/status handling;
  `handleInboundMessages` gains `call_permission_reply` (must skip flows,
  rules, AI, forwarding). Risk: the reply text starting a keyword rule or the
  AI. Tests.
- `messagingService` / `metaClient`: one new interactive message type.
- `app.js` / `index.html` / `index.css`: chat header button, outgoing state on
  the call bar, Call back, settings switch.
- Client webhooks / Hub API / Zapier: unchanged.
- AI assistant: a permission reply never enqueues an AI job.

## Edge cases and failure modes
- Permission revoked between page load and Call: the live check refuses with
  Meta's reason (138006 "not granted"), shown in plain words.
- Customer rejects the call: `rejected`, "Declined". After 4 in a row Meta
  revokes permission; the button then says so.
- No answer: Meta's terminate (no duration) -> `missed`; a row still
  `ringing` after 90 s is swept and terminated.
- Meta's SDP answer never arrives within 30 s: terminate, `failed`.
- Two outgoing calls from one person: refused (409). Two agents calling the
  same customer: allowed by Meta? Not stated; Wasi refuses a second outgoing
  call to a chat that already has one active.
- Microphone denied: no call is placed (nothing is charged).
- Request limit reached: Meta's `can_perform_action:false` drives the button.
- Customer has no phone (username only): permission requests and calls need a
  phone or a BSUID; phase 2 supports phone only and says so.
- Tab closed mid-call: same `pagehide` hangup as phase 1.
- Cost control: see decision 1 below.
- Accessibility: same rules as phase 1 (no focus stealing, live region,
  labelled buttons, state not shown by colour alone).

## Acceptance criteria
1. Ask to call sends one `call_permission_request` inside the window and is
   refused outside it or past Meta's limit, with the reason.
2. An accept reply shows in the timeline and makes the Call button available
   without a reload of the page beyond the chat refresh; a reject shows too.
3. The reply never starts a flow, a keyword rule or an AI reply, and is not
   forwarded.
4. Call sends `connect` with the browser's offer; Meta's answer from the
   webhook reaches only the caller's browser; audio connects; hang up sends
   `terminate`.
5. RINGING / ACCEPTED / REJECTED and terminate set the right status and
   duration; no-answer becomes "no answer".
6. An outgoing call never appears in anyone's incoming call bar.
7. Call back on a missed call works when callback permission is on.
8. The callback switch sets `callback_permission_status` (Owner/Admin,
   audited) and shows Meta's refusal readably.
9. Tenant isolation: another client's calls and permissions are never
   visible.
10. Phase 1 tests still pass.
11. Live: one real outgoing call to 9092766740 from the demo account, with
    the owner's approval at the time (`MANUAL_TESTS.md`).

## Decisions (owner, 2026-12-08, recommendations accepted)
1. **Who may place calls** (they cost money): Owner/Admin/Manager. A
   per-account switch (Settings > WhatsApp > Voice calls, Owner/Admin,
   audited, default off) lets Agents call too. Stored as
   `wabas.calling_agents_can_call` (migration 123, with a wasi_app column
   grant like 122). Asking permission follows the same rule.
2. **Callback switch default**: off; the client turns it on.

## Not in this phase
- The template permission request (outside the 24-hour window).
- Calling customers known only by username (BSUID).
- Calls from the Hub API, Zapier or flows; call recording; the Android app.
