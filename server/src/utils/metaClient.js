// Thin wrapper around the Meta Graph API for WhatsApp Embedded Signup + Cloud API
// provisioning (spec §3). Requires a real Meta App (META_APP_ID/META_APP_SECRET) and
// a WhatsApp product config (META_CONFIG_ID) - none of that exists in dev by default,
// so every call here will fail with a clear error until real credentials are set.
const { validateTemplateText, validateHeaderText, defaultExampleFor } = require('./templateParams');
const { isUserId, recipientFields } = require('./waAddress');

const GRAPH_VERSION = process.env.META_GRAPH_API_VERSION || 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
// The Marketing Messages API (marketing-messages-api.md) is documented from
// v24.0; production's general version may be older, so its calls pin their own.
const MM_GRAPH_VERSION = process.env.META_MM_GRAPH_API_VERSION || 'v24.0';
// WhatsApp Calling (whatsapp-calling.md) needs a newer Graph version than the
// general default, so its calls pin their own, like the MM API above.
const CALLING_GRAPH_VERSION = process.env.META_CALLING_GRAPH_API_VERSION || 'v24.0';

// Every Graph API call below goes through this instead of raw fetch() so a
// stalled request (Meta-side network issue, not the normal multi-minute
// Coexistence phone-linking wait - that happens entirely inside the FB.login
// popup, before any of these calls run) fails after a bounded time instead of
// hanging the connect route forever. Upload/download calls get a longer
// budget since they carry real file bytes (up to 100MB documents), not just
// small JSON payloads.
const DEFAULT_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;

async function fetchWithTimeout(url, options = {}, ms = DEFAULT_TIMEOUT_MS) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(ms) });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new Error(`Meta API request timed out after ${Math.round(ms / 1000)}s`);
    }
    // Node's fetch says only "fetch failed"; the real reason (ECONNRESET,
    // ENOTFOUND, ...) is in err.cause. Keep it, so a failure can be diagnosed
    // later (send-retry-queue.md: 5 sends were lost with no cause recorded).
    const causeCode = err.cause?.code || err.cause?.name;
    if (err.message === 'fetch failed' && causeCode) {
      throw new Error(`fetch failed (${causeCode})`, { cause: err.cause });
    }
    throw err;
  }
}

// A template body/header failed local named-parameter validation before ever
// reaching Meta - distinct from a real Graph API rejection so callers (the
// templates route) can return 400 instead of 502.
class TemplateValidationError extends Error {
  constructor(errors) {
    super(errors.join(' '));
    this.errors = errors;
  }
}

function assertConfigured() {
  if (!process.env.META_APP_ID || !process.env.META_APP_SECRET) {
    throw new Error('META_APP_ID / META_APP_SECRET are not configured (see .env.example)');
  }
}

async function graphFetch(path, { method = 'GET', accessToken, body, version } = {}) {
  const url = new URL(`${version ? `https://graph.facebook.com/${version}` : GRAPH_BASE}${path}`);
  if (accessToken && method === 'GET') url.searchParams.set('access_token', accessToken);

  const res = await fetchWithTimeout(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken && method !== 'GET' ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data?.error?.message || `Meta Graph API error (${res.status})`;
    const error = new Error(message);
    // Attached, not just the message string - the hub API (routes/
    // apiV1Messages.js) returns this to the calling app so it can act on
    // error_subcode (e.g. 131047 = 24h window closed) rather than parsing
    // a human-readable sentence. Purely additive: existing callers that
    // only read err.message are unaffected.
    error.metaError = data?.error || null;
    throw error;
  }
  return data;
}

// Exchanges the Embedded Signup authorization code for a short-lived user
// access token (spec §3 step 4, first half).
async function exchangeCodeForToken(code) {
  assertConfigured();
  const url = new URL(`${GRAPH_BASE}/oauth/access_token`);
  url.searchParams.set('client_id', process.env.META_APP_ID);
  url.searchParams.set('client_secret', process.env.META_APP_SECRET);
  url.searchParams.set('code', code);

  const res = await fetchWithTimeout(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Token exchange failed (${res.status})`);
  }
  return data.access_token;
}

// Converts a short-lived user token into a long-lived one (~60 days) via the
// fb_exchange_token grant (spec §3 step 4, second half). This is the token
// that should actually be persisted - a short-lived token alone expires
// within hours and can't support an ongoing client relationship.
async function exchangeForLongLivedToken(shortLivedToken) {
  assertConfigured();
  const url = new URL(`${GRAPH_BASE}/oauth/access_token`);
  url.searchParams.set('grant_type', 'fb_exchange_token');
  url.searchParams.set('client_id', process.env.META_APP_ID);
  url.searchParams.set('client_secret', process.env.META_APP_SECRET);
  url.searchParams.set('fb_exchange_token', shortLivedToken);

  const res = await fetchWithTimeout(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Long-lived token exchange failed (${res.status})`);
  }
  return data.access_token;
}

// Server-side WABA/phone discovery (PLAN.md item 25) - the fallback when
// Embedded Signup's postMessage never delivered waba_id/phone_number_id
// (confirmed 2026-09-05/07: Meta's real Coexistence FINISH event routinely
// omits phone_number_id, and the two return channels - FB.login's callback
// and the postMessage - are independent and can arrive one without the
// other). debug_token's own access_token is the APP's credential
// ({id}|{secret}), not the user token being inspected - same app-level auth
// shape exchangeCodeForToken/exchangeForLongLivedToken above already use,
// bypassing graphFetch for the same reason those two do: it needs its own
// two-parameter query construction (input_token + a different access_token),
// not graphFetch's single-token-only signature.
async function debugToken(inputToken) {
  assertConfigured();
  const url = new URL(`${GRAPH_BASE}/debug_token`);
  url.searchParams.set('input_token', inputToken);
  url.searchParams.set('access_token', `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`);

  const res = await fetchWithTimeout(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `debug_token failed (${res.status})`);
  }
  return data.data; // { granular_scopes: [{ scope, target_ids }], ... }
}

// Real, officially-documented enumeration endpoint - the second half of
// server-side discovery once a candidate WABA id is known (from
// debugToken's granular_scopes above). Uses the ordinary per-client token,
// unlike debugToken itself.
// is_on_biz_app/platform_type added 2026-09-07 (see CLAUDE.md Known Gaps) -
// Meta's Coexistence doc specifically calls these out for confirming which
// number under a WABA is the one linked via the WhatsApp Business app,
// needed so wabaConnectionService.js's discovery can auto-resolve a
// multi-number WABA to the right candidate instead of always deferring to
// manual resolution the moment there's more than one. Explicit `fields`
// REPLACES the default field set on this endpoint, not adds to it - the
// pre-existing default fields are listed out alongside the two new ones so
// nothing already relied on (display name, quality rating) is silently lost.
async function listPhoneNumbers(wabaId, accessToken) {
  const data = await graphFetch(`/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,is_on_biz_app,platform_type`, { accessToken });
  return data.data || []; // [{ id, display_phone_number, verified_name, quality_rating, is_on_biz_app, platform_type }, ...]
}

async function subscribeAppToWaba(wabaId, accessToken) {
  return graphFetch(`/${wabaId}/subscribed_apps`, { method: 'POST', accessToken });
}

async function registerPhoneNumber(phoneNumberId, accessToken, pin) {
  return graphFetch(`/${phoneNumberId}/register`, {
    method: 'POST',
    accessToken,
    body: { messaging_product: 'whatsapp', pin },
  });
}

// Display name change (build-docs/features/display-name-change.md). Meta
// reviews the new name; verified_name/name_status are the live name,
// new_display_name/new_name_status the pending request.
async function getDisplayNameStatus(phoneNumberId, accessToken) {
  return graphFetch(`/${phoneNumberId}?fields=verified_name,name_status,new_display_name,new_name_status,is_on_biz_app`, { accessToken });
}

async function requestDisplayNameChange(phoneNumberId, accessToken, name) {
  return graphFetch(`/${phoneNumberId}`, { method: 'POST', accessToken, body: { new_display_name: name } });
}

// Sets a new two-step PIN without the old one (Meta's phone-numbers guide).
async function setTwoStepPin(phoneNumberId, accessToken, pin) {
  return graphFetch(`/${phoneNumberId}`, { method: 'POST', accessToken, body: { pin } });
}

// messaging_limit_tier added 2026-09-16 for real-time tier detection (see
// CLAUDE.md's Known Gaps / messagingTierRefreshRunner.js). This field IS
// documented in Meta's own public Cloud API reference (phone-number
// resource, values TIER_50/TIER_250/TIER_1K/TIER_10K/TIER_100K/
// TIER_UNLIMITED), but - following this codebase's own repeated rule not to
// trust an unconfirmed Meta shape (see metaWebhook.js's handleUnmappedWabaEvent
// history) - callers must still treat an absent/unexpected value as unknown,
// never assume it's always present. Not yet verified against a live
// response from this session (local dev can't decrypt a real production
// WABA token - see CLAUDE.md's SERVER_SECRET Known Gap); the deployed
// server or a fresh local WABA connection is needed for that.
// is_on_biz_app/code_verification_status/platform_type/status/health_status
// added 2026-09-18 for sendability monitoring (see migration
// 074_wabas_sendability.js and services/sendabilityMonitorRunner.js) -
// `status` here is Meta's own phone-number-resource field, unrelated to this
// app's wabas.status connection-state enum; callers must not conflate them.
async function getPhoneNumberDetails(phoneNumberId, accessToken) {
  return graphFetch(
    `/${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,is_on_biz_app,code_verification_status,platform_type,status,health_status`,
    { accessToken }
  );
}

// Meta's current messaging-limit field; messaging_limit_tier above is
// deprecated and missing on several numbers. The limit is per business
// portfolio, shared by its numbers. Its own call so an unsupported field can't
// fail getPhoneNumberDetails; pinned to the version in Meta's own example.
// Meta documents only TIER_250 as a value, so callers store whatever string
// comes back and treat null as "not returned".
const LIMIT_GRAPH_VERSION = process.env.META_LIMIT_GRAPH_API_VERSION || 'v27.0';
async function getMessagingLimit(phoneNumberId, accessToken) {
  const data = await graphFetch(`/${phoneNumberId}?fields=whatsapp_business_manager_messaging_limit`, {
    accessToken,
    version: LIMIT_GRAPH_VERSION,
  });
  const value = data?.whatsapp_business_manager_messaging_limit;
  return typeof value === 'string' && value ? value : null;
}

// Sendability probe (Layer 3, 2026-09-18) - the only check proven, by hand,
// to catch a billing-shaped sendability block (TNPSC: registration fine,
// health_status AVAILABLE on every entity, still couldn't send - the credit
// line was the previous BSP's). Sends a template that does not exist to a
// NANPA-reserved fictional number (555-0100-0199, permanently reserved for
// fictional/testing use, never assigned to a real subscriber) - no message
// can ever be delivered: the template doesn't exist, and neither does the
// recipient. Meta evaluates permission BEFORE validating the template or
// recipient, so the response classifies sendability without ever attempting
// a real send.
//
// Verified BY HAND against both ends before this was wired into a runner:
//   Fortune (healthy):  HTTP 404, (#132001) template not found  -> sendable
//   TNPSC   (blocked):  HTTP 403, (#200) OAuthException permission denied -> not sendable
// Classify on error.code, NOT HTTP status - both responses are OAuthException
// and status alone does not distinguish them.
const SENDABILITY_PROBE_TO = '12025550100'; // +1 202 555 0100, NANPA-reserved fictional
const SENDABILITY_PROBE_TEMPLATE_NAME = '__wasi_sendability_probe__';

// Returns a classification, never throws for any HTTP response Meta actually
// sends back (403/404/whatever - these are the NORMAL, expected outcomes of
// this probe, not failures). Only throws if the request itself never got a
// response at all (network/timeout, via fetchWithTimeout) - that is a real
// failure, distinct from an unrecognized response, and callers must not
// treat it as evidence sendability changed.
async function probeSendability(phoneNumberId, accessToken) {
  const url = `${GRAPH_BASE}/${phoneNumberId}/messages`;
  const body = {
    messaging_product: 'whatsapp',
    to: SENDABILITY_PROBE_TO,
    type: 'template',
    template: { name: SENDABILITY_PROBE_TEMPLATE_NAME, language: { code: 'en_US' }, components: [] },
  };

  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  const error = data?.error || null;
  const errorData = error?.error_data || null;

  if (error?.code === 132001) {
    return { sendable: true, reason: null, code: null, errorData: null };
  }
  if (error?.code === 200) {
    return { sendable: false, reason: error.message || '(#200) Permission denied', code: error.code, errorData };
  }
  // Never guessed either way - an unrecognized code, a genuine 200 success
  // (shouldn't happen with a nonexistent template, but handled defensively
  // rather than assumed impossible), or a body with no Meta error object at
  // all all land here, with exactly what came back preserved for a human to
  // read later.
  return {
    sendable: null,
    reason: error
      ? `Unexpected probe response: (#${error.code}) ${error.message}`
      : `Unexpected probe response: HTTP ${res.status}, no Meta error object in the response body`,
    code: error?.code ?? null,
    errorData,
  };
}

// Meta's documented tier values -> the real numeric 24h unique-conversation
// cap they represent. Anything not in this map (null, a future tier value
// Meta adds, or a genuinely malformed response) returns null - "unknown,"
// never guessed or defaulted to a number. Infinity for TIER_UNLIMITED is
// deliberate: callers comparing `audienceSize > cap - used` need arithmetic
// that never fires a false warning for an unlimited-tier account.
const MESSAGING_TIER_CAPS = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1000,
  TIER_2K: 2000, // Meta's current ladder: 250 / 2,000 / 10,000 / 100,000 / unlimited
  TIER_10K: 10000,
  TIER_100K: 100000,
  TIER_UNLIMITED: Infinity,
};
function messagingTierCap(tierValue) {
  return Object.prototype.hasOwnProperty.call(MESSAGING_TIER_CAPS, tierValue) ? MESSAGING_TIER_CAPS[tierValue] : null;
}

// profile_picture_url here is a Meta-hosted CDN link for DISPLAY only -
// setting a new picture is a different field (profile_picture_handle,
// write-only, obtained via the Resumable Upload API), not interchangeable.
async function getBusinessProfile(phoneNumberId, accessToken) {
  return graphFetch(
    `/${phoneNumberId}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,vertical,websites`,
    { accessToken }
  );
}

// `fields` is forwarded as-is - routes/onboarding.js is responsible for it
// containing only the keys the caller actually wants changed (see
// businessProfileUpdateSchema, an all-optional partial schema, and the
// route's own trim-and-drop-blank pass). This function does no filtering of
// its own; sending a field here sets it on the live profile, full stop.
async function updateBusinessProfile(phoneNumberId, accessToken, fields) {
  return graphFetch(`/${phoneNumberId}/whatsapp_business_profile`, {
    method: 'POST',
    accessToken,
    body: { messaging_product: 'whatsapp', ...fields },
  });
}

// Resumable Upload API (https://developers.facebook.com/docs/graph-api/guides/upload/)
// - the mechanism for both a business profile picture (profile_picture_handle)
// and a template media header (example.header_handle). Two steps:
// 1) open a session against the APP (not the WABA/phone number) scoped to
//    one file's size+type, 2) upload the bytes to that session and get back
//    a handle. The session step uses the same Bearer-token convention as
//    every other call in this file (graphFetch handles that); the upload
//    step does NOT - Meta requires the literal "OAuth" scheme there, a
//    real, confirmed inconsistency in their own API, not a typo here.
async function createUploadSession(appId, accessToken, { fileName, fileLength, fileType }) {
  const url = new URL(`${GRAPH_BASE}/${appId}/uploads`);
  url.searchParams.set('file_name', fileName);
  url.searchParams.set('file_length', String(fileLength));
  url.searchParams.set('file_type', fileType);
  url.searchParams.set('access_token', accessToken);

  const res = await fetchWithTimeout(url, { method: 'POST' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Meta upload-session creation failed (${res.status})`);
  }
  return data; // { id: "upload:<session id>" }
}

async function uploadFileBytes(uploadSessionId, accessToken, buffer) {
  const res = await fetchWithTimeout(`${GRAPH_BASE}/${uploadSessionId}`, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${accessToken}`,
      file_offset: '0',
    },
    body: buffer,
  }, UPLOAD_TIMEOUT_MS);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Meta file upload failed (${res.status})`);
  }
  return data; // { h: "<handle>" }
}

// Standard Media API (https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media)
// - NOT the Resumable Upload API above. This is the one that mints a
// `media id` usable in an outbound message's header parameter (image/video/
// document). Meta requires this specific upload mechanism for a media
// header's `header_handle` example (createUploadSession/uploadFileBytes),
// but rejects that handle if reused at send time - sending needs a media id
// from here instead. The id is reusable across many messages (confirmed:
// no "consumed on first use" behavior) and expires 30 days after upload -
// see services/mediaHeaderService.js for the cache/refresh built around
// that lifetime.
async function uploadMedia(phoneNumberId, accessToken, buffer, mimeType, filename) {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  form.append('file', new Blob([buffer], { type: mimeType }), filename || 'file');

  const res = await fetchWithTimeout(`${GRAPH_BASE}/${phoneNumberId}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  }, UPLOAD_TIMEOUT_MS);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data?.error?.message || `Meta media upload failed (${res.status})`);
    error.metaError = data?.error || null;
    throw error;
  }
  return data; // { id: "<media id>" }
}

// Returns a short-lived (5 minute) download URL for a media id this app
// already holds - used by mediaHeaderService's refresh cycle to pull the
// bytes back from Meta before a cached id's 30-day window closes, rather
// than this app persisting the file itself (see migration
// 028_template_media_cache.js's module comment).
async function getMediaUrl(mediaId, accessToken) {
  return graphFetch(`/${mediaId}`, { accessToken }); // { url, mime_type, sha256, file_size, id }
}

async function downloadMediaBytes(url, accessToken) {
  const res = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${accessToken}` } }, UPLOAD_TIMEOUT_MS);
  if (!res.ok) {
    throw new Error(`Meta media download failed (${res.status}) - the media id it was resolved from may have expired.`);
  }
  const arrayBuffer = await res.arrayBuffer();
  return { buffer: Buffer.from(arrayBuffer), mimeType: res.headers.get('content-type') || null };
}

// Free-form text - only deliverable inside the 24h customer service window
// (i.e. the contact messaged in within the last 24h). Meta rejects it
// outside that window with a real API error; callers should check
// messagingService's session-window logic first rather than relying on that
// error path, so the UI can explain *why* instead of showing a raw failure.
// `contextMessageId` (optional) is the Meta wamid of a message in this same
// chat to reply to - Meta's documented `context: { message_id }` field,
// stable across the Cloud API's message-send shapes for a long time (not
// one of this codebase's "unconfirmed payload" cases like Coexistence
// echoes). Renders as a quoted reply in WhatsApp on both sides.
async function sendTextMessage(phoneNumberId, accessToken, toPhone, body, contextMessageId) {
  const data = await graphFetch(`/${phoneNumberId}/messages`, {
    method: 'POST',
    accessToken,
    body: {
      messaging_product: 'whatsapp',
      ...recipientFields(toPhone),
      type: 'text',
      text: { body },
      ...(contextMessageId ? { context: { message_id: contextMessageId } } : {}),
    },
  });
  return data.messages?.[0]?.id;
}

// A plain image/video/document message (Meta's `type: 'image' | 'video' |
// 'document'` shape), sent by an uploaded media id - free-form, so only
// inside the 24h customer service window (messagingService enforces it).
// `caption` is optional on all three; `filename` (documents only) is what
// the recipient sees instead of an opaque name.
async function sendMediaMessage(phoneNumberId, accessToken, toPhone, { kind, mediaId, caption, filename }) {
  const media = { id: mediaId };
  if (caption) media.caption = caption;
  if (kind === 'document' && filename) media.filename = filename;
  const data = await graphFetch(`/${phoneNumberId}/messages`, {
    method: 'POST',
    accessToken,
    body: { messaging_product: 'whatsapp', ...recipientFields(toPhone), type: kind, [kind]: media },
  });
  return data.messages?.[0]?.id;
}

// Sends an emoji reaction to a specific message (Meta's documented
// `type: 'reaction'` message shape) - messageId is the target's wamid.
// An empty-string emoji REMOVES a previously-sent reaction (Meta's own
// documented convention, not this app's invention). There is no reaction
// "text" to validate/escape - Meta accepts any single emoji and silently
// ignores/rejects anything else on its own side.
async function sendReaction(phoneNumberId, accessToken, toPhone, messageId, emoji) {
  const data = await graphFetch(`/${phoneNumberId}/messages`, {
    method: 'POST',
    accessToken,
    body: {
      messaging_product: 'whatsapp',
      ...recipientFields(toPhone),
      type: 'reaction',
      reaction: { message_id: messageId, emoji: emoji || '' },
    },
  });
  return data.messages?.[0]?.id;
}

// Free-form interactive reply buttons - like sendTextMessage, only
// deliverable inside the 24h customer service window (no template approval
// needed, but same window constraint). Meta caps free-form button messages
// at 3 buttons, 20 chars each - enforced at the schema level for the one
// caller that takes untrusted external input (validate.js's
// apiMessageSendSchema, for the Hub API); the flow engine's own caller
// builds `buttons` from a flow node's own config, authored through the flow
// editor UI, not re-validated here either way, matching how sendTextMessage
// doesn't re-validate body length. `buttons` is [{ id, title }]; `id` is
// what comes back in the webhook's interactive.button_reply.id on click -
// this is the value flow branching matches against, never the (editable)
// title. `header`/`footer` are optional text-only additions (Meta also
// supports image/video/document headers on button messages; not built here
// - no caller has asked for a media header on an interactive message yet,
// unlike template headers which mediaHeaderService.js already handles).
async function sendInteractiveMessage(phoneNumberId, accessToken, toPhone, { bodyText, buttons, header, footer }) {
  const interactive = {
    type: 'button',
    body: { text: bodyText },
    action: {
      buttons: buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })),
    },
  };
  if (header) interactive.header = { type: 'text', text: header };
  if (footer) interactive.footer = { text: footer };

  const data = await graphFetch(`/${phoneNumberId}/messages`, {
    method: 'POST',
    accessToken,
    body: {
      messaging_product: 'whatsapp',
      ...recipientFields(toPhone),
      type: 'interactive',
      interactive,
    },
  });
  return data.messages?.[0]?.id;
}

// Interactive list message - Meta's other interactive.type shape, alongside
// sendInteractiveMessage's "button" above. Deliberately its own function,
// not a branch inside sendInteractiveMessage: the object shape
// (action.button + action.sections[].rows[] vs action.buttons[]) and limits
// (10 rows total across every section combined vs 3 buttons) are different
// enough that sharing one function would mean an internal if/else
// duplicating the decision validate.js's apiMessageSendSchema already makes
// by which fields are present (buttons vs sections). Row/section counts and
// lengths, including the combined-10-rows-total limit, are enforced there,
// not re-validated here - same as sendInteractiveMessage not re-validating
// body length. `sections` is [{ title?, rows: [{ id, title, description? }] }].
async function sendListMessage(phoneNumberId, accessToken, toPhone, { bodyText, buttonText, sections, header, footer }) {
  const interactive = {
    type: 'list',
    body: { text: bodyText },
    action: {
      button: buttonText,
      sections: sections.map((s) => ({
        ...(s.title ? { title: s.title } : {}),
        rows: s.rows.map((r) => ({
          id: r.id,
          title: r.title,
          ...(r.description ? { description: r.description } : {}),
        })),
      })),
    },
  };
  if (header) interactive.header = { type: 'text', text: header };
  if (footer) interactive.footer = { text: footer };

  const data = await graphFetch(`/${phoneNumberId}/messages`, {
    method: 'POST',
    accessToken,
    body: {
      messaging_product: 'whatsapp',
      ...recipientFields(toPhone),
      type: 'interactive',
      interactive,
    },
  });
  return data.messages?.[0]?.id;
}

// Builds the `components` array for sending a template whose BODY uses
// named parameters - `paramValues` is { [param_name]: value }. Unlike the
// old positional shape (an ordered array), each object here carries its own
// `parameter_name`, so order doesn't matter. Pass {} (or omit) for a
// template with no variables - sendTemplateMessage defaults `components` to [].
//
// A template approved with classic positional placeholders ({{1}}, {{2}}, …)
// rejects a send that uses the named form (`parameter_name`) - Meta expects
// plain positional `{type:'text', text}` entries, in order, with no
// parameter_name at all. The keys themselves say which form is needed
// unambiguously: a named placeholder can never be "1"/"2"/... and a
// positional one can never be "customer_name" - so detect purely numeric
// keys and emit the positional shape for them instead of guessing from a
// client/category flag.
function buildNamedBodyComponents(paramValues) {
  const names = Object.keys(paramValues || {});
  if (names.length === 0) return [];
  const positional = names.every((n) => /^[1-9][0-9]*$/.test(n));
  if (positional) {
    return [{
      type: 'body',
      parameters: names
        .slice()
        .sort((a, b) => Number(a) - Number(b))
        .map((n) => ({ type: 'text', text: String(paramValues[n]) })),
    }];
  }
  return [{
    type: 'body',
    parameters: names.map((parameter_name) => ({
      type: 'text',
      parameter_name,
      text: String(paramValues[parameter_name]),
    })),
  }];
}

// Same shape as buildNamedBodyComponents, for a template's HEADER - Meta
// caps a text header at one named parameter (see templateParams.js's
// validateHeaderText), but this doesn't re-enforce that; it just builds
// whatever's passed. Pass {} (or omit) for a template with no header
// variable.
function buildNamedHeaderComponents(paramValues) {
  const names = Object.keys(paramValues || {});
  if (names.length === 0) return [];
  return [{
    type: 'header',
    parameters: names.map((parameter_name) => ({
      type: 'text',
      parameter_name,
      text: String(paramValues[parameter_name]),
    })),
  }];
}

// Builds the `components` array for SENDING an Authentication template
// (OTP / Copy code button). Meta requires the one-time code twice: once as
// the body's parameter and once as the button's parameter (sub_type 'url',
// index '0' - Meta's documented shape for both COPY_CODE and ONE_TAP
// authentication buttons; a send with only the body fails with "(#131008)
// Required parameter is missing"). Unlike buildNamedBodyComponents, the body
// parameter carries no `parameter_name` - Authentication bodies are Meta-
// generated with a positional {{1}}, not a named parameter.
function buildAuthenticationSendComponents(code) {
  const value = String(code);
  return [
    { type: 'body', parameters: [{ type: 'text', text: value }] },
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: value }] },
  ];
}

// Extracts the one-time code from a caller's raw `params` for an
// Authentication template send - strictly: exactly one entry, whose value is
// a non-empty (after trimming) string or a finite number. Returns
// { code } (always a string; a number is converted) or { error } with a
// message saying what was wrong. Runs on the RAW params, before
// buildNamedBodyComponents, because that function stringifies everything
// (null -> "null") and its key order (integer-like keys first) would make
// "pick one of several" arbitrary - so anything ambiguous is rejected
// instead of guessed at. Length is checked separately in
// messagingService.sendChatMessage, which every caller passes through.
function extractAuthenticationCode(params) {
  const entries = params && typeof params === 'object' && !Array.isArray(params) ? Object.entries(params) : [];
  if (entries.length !== 1) {
    return { error: `Authentication templates take exactly one parameter (the code); received ${entries.length}.` };
  }
  const [key, value] = entries[0];
  const isValidString = typeof value === 'string' && value.trim() !== '';
  const isValidNumber = typeof value === 'number' && Number.isFinite(value);
  if (!isValidString && !isValidNumber) {
    return { error: `${key} must be a non-empty string or number.` };
  }
  return { code: String(value) };
}

// Template messages - deliverable any time (business-initiated), required
// outside the 24h window and for all broadcast/campaign sends. `components`
// follows Meta's template component array shape - build it with
// buildNamedBodyComponents() for a template with named body parameters, or
// pass [] for a template with no variables.
//
// route 'mm_api': a Marketing template sent through the Marketing Messages
// API (marketing-messages-api.md). Same payload; product_policy
// CLOUD_API_FALLBACK makes Meta deliver it via Cloud API when the business
// isn't onboarded. message_activity_sharing is the client's own choice
// (Settings > WhatsApp, default false), always sent so Meta's business-level
// default (share) never applies silently.
async function sendTemplateMessage(phoneNumberId, accessToken, toPhone, { name, language = 'en_US', components = [], route, activitySharing = false, productPolicy = 'CLOUD_API_FALLBACK' } = {}) {
  const mm = route === 'mm_api';
  const data = await graphFetch(`/${phoneNumberId}/${mm ? 'marketing_messages' : 'messages'}`, {
    method: 'POST',
    accessToken,
    version: mm ? MM_GRAPH_VERSION : undefined,
    body: {
      messaging_product: 'whatsapp',
      ...recipientFields(toPhone),
      type: 'template',
      template: { name, language: { code: language }, components },
      ...(mm ? { product_policy: productPolicy, message_activity_sharing: activitySharing === true } : {}),
    },
  });
  return data.messages?.[0]?.id;
}

// The WABA's Marketing Messages API onboarding status (e.g. ELIGIBLE,
// ONBOARDED). Meta documents it as a WABA field; read defensively whether it
// comes back as a string or as an object with a status.
async function getMarketingMessagesStatus(wabaId, accessToken) {
  const data = await graphFetch(`/${wabaId}?fields=marketing_messages_onboarding_status`, { accessToken, version: MM_GRAPH_VERSION });
  const v = data.marketing_messages_onboarding_status;
  if (v == null) return null;
  return typeof v === 'string' ? v : (v.status || JSON.stringify(v));
}

// Builds the Meta Graph API request body for template creation - separated
// from the actual fetch call so it's unit-testable without a real Meta App
// (see server/test/templateParams.test.js). Throws TemplateValidationError
// if any piece fails validation. Category-branched: Authentication's shape
// is fundamentally different (Meta generates the body, not the author), so
// it's a genuinely separate builder, not a variant of the same one.
function buildTemplateCreatePayload(templateData) {
  if (templateData.category.toUpperCase() === 'AUTHENTICATION') {
    return buildAuthenticationPayload(templateData);
  }
  return buildUtilityMarketingPayload(templateData);
}

function buildUtilityMarketingPayload({ name, category, language = 'en_US', body, bodyParamExamples, header, footer, buttons, limitedTimeOffer, cards }) {
  const bodyValidation = validateTemplateText(body, { label: 'Body' });
  if (!bodyValidation.valid) throw new TemplateValidationError(bodyValidation.errors);

  // Carousel templates (build-docs/features/carousel-templates.md) are a
  // genuinely separate shape per Meta's own "Media card carousel
  // templates" doc, not a variant of the header/body/footer/buttons
  // shape below: lowercase component type strings (confirmed in Meta's
  // own examples - "type": "body"/"carousel", not "BODY"/"CAROUSEL"),
  // and no top-level header/footer/buttons at all (validate.js's
  // superRefine already rejects those alongside cards - this is the
  // payload-building side of that same rule). Built and returned
  // separately rather than folded into the branches below, which stay
  // exactly as they were for every other (non-carousel) template.
  if (cards) {
    return buildCarouselPayload({ name, category, language, body, bodyParamExamples, cards });
  }

  const components = [];

  if (header && header.type && header.type !== 'NONE') {
    if (header.type === 'TEXT') {
      const headerValidation = validateHeaderText(header.text || '');
      if (!headerValidation.valid) throw new TemplateValidationError(headerValidation.errors);
      const headerComponent = { type: 'HEADER', format: 'TEXT', text: header.text };
      if (headerValidation.params.length > 0) {
        const paramName = headerValidation.params[0];
        headerComponent.example = {
          header_text_named_params: [{
            param_name: paramName,
            example: (bodyParamExamples && bodyParamExamples[paramName]) || defaultExampleFor(paramName),
          }],
        };
      }
      components.push(headerComponent);
    } else if (['IMAGE', 'VIDEO', 'GIF', 'DOCUMENT'].includes(header.type)) {
      // `handle` is resolved by routes/templates.js via
      // metaClient.createUploadSession/uploadFileBytes BEFORE this is ever
      // called - Meta requires the Resumable Upload API's one-time handle
      // here, not the reusable media id services/mediaHeaderService.js
      // resolves separately for sending. Defensive, not reachable through
      // the normal route: that route always resolves a handle first.
      if (!header.handle) {
        throw new TemplateValidationError([`Header type "${header.type}" requires an uploaded media handle.`]);
      }
      components.push({
        type: 'HEADER',
        format: header.type,
        example: { header_handle: [header.handle] },
      });
    } else {
      throw new TemplateValidationError([`Header type "${header.type}" isn't supported.`]);
    }
  }

  const bodyComponent = { type: 'BODY', text: body };
  if (bodyValidation.params.length > 0) {
    bodyComponent.example = {
      body_text_named_params: bodyValidation.params.map((param_name) => ({
        param_name,
        // Author-supplied sample value is now the source of truth - Meta
        // requires a real example, not just any placeholder (validate.js's
        // messageTemplateCreateSchema enforces one exists per parameter
        // before this is ever reached). defaultExampleFor is only a
        // fallback here in case that guard is ever bypassed.
        example: (bodyParamExamples && bodyParamExamples[param_name]) || defaultExampleFor(param_name),
      })),
    };
  }
  components.push(bodyComponent);

  if (footer) components.push({ type: 'FOOTER', text: footer });

  // validate.js's messageTemplateCreateSchema already rejects a header
  // alongside this, and rejects category !== Marketing - this is the
  // payload-building side of that same rule, not a second enforcement of
  // it (TemplateValidationError here would mean that guard was bypassed).
  if (limitedTimeOffer) {
    components.push({
      type: 'LIMITED_TIME_OFFER',
      limited_time_offer: { text: limitedTimeOffer.text, has_expiration: limitedTimeOffer.hasExpiration },
    });
  }

  // A COPY_CODE button at index 0 AND a URL button at index 1 are BOTH
  // REQUIRED alongside LIMITED_TIME_OFFER, not author-optional - confirmed
  // live against Meta, one rejection each ("COPY_CODE is required at
  // index 0...", then "URL is required at index 1..."). COPY_CODE's
  // example is the literal coupon code (limitedTimeOffer.code), NOT the
  // strip's marketing text - a still-earlier attempt passed the
  // sentence-like `text` here and Meta rejected that too ("Button example
  // provided is invalid"). Any further author-supplied buttons follow
  // these two in the same single BUTTONS component.
  const effectiveButtons = limitedTimeOffer
    ? [
        { type: 'COPY_CODE', example: limitedTimeOffer.code },
        { type: 'URL', text: 'Shop Now', url: limitedTimeOffer.url },
        ...(buttons || []),
      ]
    : buttons;

  if (effectiveButtons && effectiveButtons.length > 0) {
    components.push({
      type: 'BUTTONS',
      buttons: effectiveButtons.map((b) => {
        if (b.type === 'COPY_CODE') return { type: 'COPY_CODE', example: b.example };
        if (b.type === 'URL') return { type: 'URL', text: b.text, url: b.url };
        if (b.type === 'PHONE_NUMBER') return { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone_number };
        return { type: 'QUICK_REPLY', text: b.text };
      }),
    });
  }

  const payload = { name, category: category.toUpperCase(), language, components };
  // Omitted entirely for a template with no variables - Meta defaults to
  // "positional" when absent, which is irrelevant with zero parameters.
  if (bodyValidation.paramFormat === 'named') payload.parameter_format = 'named';
  return payload;
}

// Carousel templates - see buildUtilityMarketingPayload's own comment for
// why this is a separate function rather than another branch inside that
// one. Each card's `headerHandle` must already be resolved (the Resumable
// Upload API handle, same as a single media header - routes/templates.js
// resolves one per card before this is ever called); defensive, not
// reachable through the normal route, same treatment as the single-header
// `header.handle` check above.
function buildCarouselPayload({ name, category, language, body, bodyParamExamples, cards }) {
  const bodyValidation = validateTemplateText(body, { label: 'Body' });
  if (!bodyValidation.valid) throw new TemplateValidationError(bodyValidation.errors);

  const bodyComponent = { type: 'body', text: body };
  if (bodyValidation.params.length > 0) {
    bodyComponent.example = {
      body_text: [bodyValidation.params.map((param_name) =>
        (bodyParamExamples && bodyParamExamples[param_name]) || defaultExampleFor(param_name)
      )],
    };
  }

  const cardComponents = cards.map((card) => {
    if (!card.headerHandle) {
      throw new TemplateValidationError([`Card header type "${card.headerType}" requires an uploaded media handle.`]);
    }
    const components = [
      { type: 'header', format: card.headerType, example: { header_handle: [card.headerHandle] } },
    ];
    if (card.bodyText) components.push({ type: 'body', text: card.bodyText });
    if (card.buttons && card.buttons.length > 0) {
      components.push({
        type: 'buttons',
        buttons: card.buttons.map((b) => {
          if (b.type === 'URL') return { type: 'url', text: b.text, url: b.url };
          if (b.type === 'PHONE_NUMBER') return { type: 'phone_number', text: b.text, phone_number: b.phone_number };
          return { type: 'quick_reply', text: b.text };
        }),
      });
    }
    return { components };
  });

  const payload = {
    name,
    category: category.toUpperCase(),
    language,
    components: [bodyComponent, { type: 'carousel', cards: cardComponents }],
  };
  if (bodyValidation.paramFormat === 'named') payload.parameter_format = 'named';
  return payload;
}

// Authentication templates don't take an author-written body/header/footer
// at all - Meta generates that text itself from these fixed options. Shape
// per Meta's Authentication Templates docs (not doc-confirmed live the way
// BODY's named-parameter format was - flag same as header/button shapes
// below if Meta rejects this): BODY carries add_security_recommendation,
// FOOTER carries code_expiration_minutes, and exactly one OTP button is
// required. Only COPY_CODE is implemented - Meta also has ONE_TAP, not
// built, wasn't asked for.
function buildAuthenticationPayload({ name, language = 'en_US', codeExpirationMinutes, addSecurityDisclaimer, otpButtonType }) {
  const components = [
    { type: 'BODY', add_security_recommendation: Boolean(addSecurityDisclaimer) },
  ];
  if (codeExpirationMinutes) {
    components.push({ type: 'FOOTER', code_expiration_minutes: codeExpirationMinutes });
  }
  components.push({
    type: 'BUTTONS',
    buttons: [{ type: 'OTP', otp_type: otpButtonType || 'COPY_CODE' }],
  });

  return { name, category: 'AUTHENTICATION', language, components };
}

// GIF headers belong to the Marketing Messages API, so they use its Graph version.
const templateGraphVersion = (t) => (t.header?.type === 'GIF' ? MM_GRAPH_VERSION : undefined);

// Submits a message template to Meta for approval. Approval status arrives
// asynchronously via the `message_template_status_update` webhook field
// (already handled in metaWebhook.js) - this call just registers it.
async function createMessageTemplate(wabaId, accessToken, templateData) {
  const payload = buildTemplateCreatePayload(templateData);
  const data = await graphFetch(`/${wabaId}/message_templates`, {
    method: 'POST',
    accessToken,
    version: templateGraphVersion(templateData),
    body: payload,
  });
  return data; // { id, status, category }
}

// Meta Official Template Library (wasi-master-plan.md §2b) - fetches
// Meta's OWN global catalog, not a WABA-scoped resource (confirmed: the
// documented endpoint is GET /message_template_library, not
// /{waba-id}/message_template_library). Any currently-connected WABA's
// access token is sufficient - services/metaTemplateLibraryRefreshRunner.js
// picks one, since this catalog is identical regardless of which WABA asks
// for it. Bypasses graphFetch (same reasoning as listTemplates above: needs
// its own query-param building, not graphFetch's single access_token-only
// GET shape) - pagination is not implemented since Meta's own docs don't
// document a paging.next for this endpoint (unlike message_templates); if
// that changes, add the same paging loop listTemplates already has.
async function listTemplateLibraryCatalog(accessToken, { search, topic, usecase, industry, language, name } = {}) {
  const url = new URL(`${GRAPH_BASE}/message_template_library`);
  url.searchParams.set('access_token', accessToken);
  if (search) url.searchParams.set('search', search);
  if (topic) url.searchParams.set('topic', topic);
  if (usecase) url.searchParams.set('usecase', usecase);
  if (industry) url.searchParams.set('industry', industry);
  if (language) url.searchParams.set('language', language);
  if (name) url.searchParams.set('name', name);

  const res = await fetchWithTimeout(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data?.error?.message || `Meta Graph API error (${res.status})`;
    const error = new Error(message);
    error.metaError = data?.error || null;
    throw error;
  }
  return data.data || [];
}

// Creates a template from Meta's own pre-approved library content -
// SAME endpoint as createMessageTemplate (confirmed via Meta's docs: "same
// endpoint as standard template creation, but with specialized fields"),
// just a different payload shape. category is hardcoded 'UTILITY' - the
// only value Meta's own docs confirm this flow supports ("Must be UTILITY
// for use with Template Library"), not a caller-supplied option, so this
// function can never accidentally submit a non-Utility library template.
// buttonInputs arrives here in the FLAT shape routes/templateLibrary.js's
// libraryButtonInputSchema validates ({ type, base_url } / { type,
// phone_number }) - this function is the one place that reshapes it into
// Meta's own documented library_template_button_inputs wire format, which
// nests the URL type's destination under a `url` object
// ({ type: 'URL', url: { base_url } }) but keeps PHONE_NUMBER flat
// ({ type: 'PHONE_NUMBER', phone_number }). Independent audit finding: an
// earlier version of this function forwarded the flat shape straight
// through unchanged, silently contradicting this exact comment - Meta
// would have received a malformed URL button on every real submission.
// Only sent if the library entry actually has buttons; omitted key, not an
// empty array, for a button-free entry (matches this project's general
// "don't send a field Meta doesn't need" convention elsewhere in this file).
function buildLibraryButtonInputs(buttonInputs) {
  return buttonInputs.map((b) =>
    b.type === 'URL' ? { type: 'URL', url: { base_url: b.base_url } } : { type: 'PHONE_NUMBER', phone_number: b.phone_number }
  );
}

async function createTemplateFromLibrary(wabaId, accessToken, { name, libraryTemplateName, language = 'en_US', buttonInputs }) {
  const payload = {
    name,
    category: 'UTILITY',
    language,
    library_template_name: libraryTemplateName,
  };
  if (buttonInputs && buttonInputs.length) {
    payload.library_template_button_inputs = buildLibraryButtonInputs(buttonInputs);
  }
  const data = await graphFetch(`/${wabaId}/message_templates`, {
    method: 'POST',
    accessToken,
    body: payload,
  });
  return data; // { id, status, category }
}

// Edits an ALREADY-SUBMITTED template in place. Unlike createMessageTemplate,
// this targets the template's own numeric id (not the WABA) - Meta re-
// reviews the new content while the CURRENTLY-APPROVED content keeps
// sending until that review resolves (Meta's own documented "Edit Message
// Templates" behavior), so there's no sendability gap the way there would
// be with delete + recreate. name/language can't be changed this way (the
// id already identifies both); the destructure below just discards the two
// fields Meta's edit endpoint doesn't accept, reusing the exact same
// category/components builder createMessageTemplate uses so create and
// edit can never validate a template's content differently.
async function updateMessageTemplate(templateId, accessToken, templateData) {
  const { name, language, ...editPayload } = buildTemplateCreatePayload(templateData);
  const data = await graphFetch(`/${templateId}`, {
    method: 'POST',
    accessToken,
    version: templateGraphVersion(templateData),
    body: editPayload,
  });
  return data;
}

// Fetches every template on a WABA, not just the first page - Meta
// paginates this endpoint, and a client with 30+ templates would silently
// lose the tail on a naive single fetch (see services/templateSyncService.js).
// paging.next is a full URL but, confirmed against a real response, does
// NOT carry access_token - re-appended on every page, not just the first.
// MAX_TEMPLATE_PAGES is a safety backstop against a malformed/looping
// paging.next, not a real-world cap (50 pages is thousands of templates).
const LIST_TEMPLATES_FIELDS = 'id,name,status,category,language,components,rejected_reason';
// previous_category / correct_category (Meta's recategorisation fields,
// whats-app-business-hsm reference) are documented for current Graph
// versions but not confirmed on the version this app pins. If Meta rejects
// them as unknown fields, the list is fetched again without them, so a
// sync never fails over the extra fields.
const CATEGORY_CHANGE_FIELDS = ',previous_category,correct_category';
const MAX_TEMPLATE_PAGES = 50;

// One template's current review status on Meta (APPROVED, PENDING, REJECTED,
// PAUSED, DISABLED...). Used when a send hits a template whose local status
// says it isn't approved, in case the local row is stale.
async function getTemplateStatus(metaTemplateId, accessToken) {
  const data = await graphFetch(`/${encodeURIComponent(metaTemplateId)}?fields=status`, { accessToken });
  return data.status || null;
}

async function listTemplates(wabaId, accessToken) {
  try {
    return await listTemplatesWithFields(wabaId, accessToken, LIST_TEMPLATES_FIELDS + CATEGORY_CHANGE_FIELDS);
  } catch (err) {
    if (!/previous_category|correct_category/.test(err.message || '')) throw err;
    console.error('metaClient.listTemplates: Meta rejected the category-change fields, retrying without them:', err.message);
    return listTemplatesWithFields(wabaId, accessToken, LIST_TEMPLATES_FIELDS);
  }
}

async function listTemplatesWithFields(wabaId, accessToken, fields) {
  const all = [];
  let url = new URL(`${GRAPH_BASE}/${wabaId}/message_templates`);
  url.searchParams.set('fields', fields);
  url.searchParams.set('access_token', accessToken);

  for (let page = 0; page < MAX_TEMPLATE_PAGES; page++) {
    const res = await fetchWithTimeout(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = data?.error?.message || `Meta Graph API error (${res.status})`;
      const error = new Error(message);
      error.metaError = data?.error || null;
      throw error;
    }
    all.push(...(data.data || []));
    if (!data.paging?.next) return all;
    url = new URL(data.paging.next);
    if (!url.searchParams.get('access_token')) url.searchParams.set('access_token', accessToken);
  }
  console.error(
    `metaClient.listTemplates: hit the ${MAX_TEMPLATE_PAGES}-page safety cap for WABA ${wabaId} - ` +
    `paging.next kept returning more pages than expected; returning what was fetched so far, not looping forever.`
  );
  return all;
}

// Deletes a template on Meta. Unlike createMessageTemplate/listTemplates,
// Meta targets this by query params, not id-in-path or a JSON body - `name`
// alone deletes EVERY language variant sharing that name on the WABA, so
// callers should also pass hsm_id (the template's own meta_template_id) to
// scope the delete to just this one language, matching this app's local
// (name, language) row granularity. Returns { success: true } on Meta's side.
async function deleteMessageTemplate(wabaId, accessToken, name, hsmId) {
  const url = new URL(`${GRAPH_BASE}/${wabaId}/message_templates`);
  url.searchParams.set('name', name);
  if (hsmId) url.searchParams.set('hsm_id', hsmId);
  url.searchParams.set('access_token', accessToken);

  const res = await fetchWithTimeout(url, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data?.error?.message || `Meta Graph API error (${res.status})`;
    const error = new Error(message);
    error.metaError = data?.error || null;
    throw error;
  }
  return data;
}

// Inverse of buildUtilityMarketingPayload's component construction - turns
// Meta's real `components` array (as returned by listTemplates) into this
// app's local column shape. Deliberately permissive, unlike the authoring
// path: a template synced FROM Meta was already accepted by Meta, so this
// must never throw or reject it - not on numbered {{1}} parameters (older
// templates on a client's WABA will have them; stored as-is, never
// converted or rejected the way authoring through this app's own form
// would be), and not on a component with no `example` at all (a template
// with no variables legitimately has none).
function parseTemplateComponents(components) {
  const list = Array.isArray(components) ? components : [];
  // Case-insensitive match - every other component type here is uppercase
  // in both what this app submits and what Meta echoes back, but carousel
  // templates are the one feature whose create-time shape is documented
  // lowercase (build-docs/features/carousel-templates.md); GET's actual
  // casing for a synced-in carousel is unconfirmed, so this doesn't assume
  // either case.
  const carouselComponent = list.find((c) => String(c.type).toUpperCase() === 'CAROUSEL');
  const bodyComponent = list.find((c) => c.type === 'BODY');
  const headerComponent = list.find((c) => c.type === 'HEADER');
  const footerComponent = list.find((c) => c.type === 'FOOTER');
  const buttonsComponent = list.find((c) => c.type === 'BUTTONS');

  const bodyParamExamples = {};
  const namedParams = bodyComponent?.example?.body_text_named_params;
  const positionalParams = bodyComponent?.example?.body_text;
  if (Array.isArray(namedParams)) {
    for (const p of namedParams) {
      if (p?.param_name) bodyParamExamples[p.param_name] = p.example;
    }
  } else if (Array.isArray(positionalParams) && Array.isArray(positionalParams[0])) {
    // Positional/numbered-style example ({{1}}, {{2}}, ...): Meta returns
    // example.body_text as [["value1", "value2"]], lined up with body
    // order, not param names - keyed by position (matching the {{N}}
    // numbering in the body text itself) since there's no name to key by.
    positionalParams[0].forEach((example, i) => {
      bodyParamExamples[String(i + 1)] = example;
    });
  }

  let headerType = 'NONE';
  let headerContent = null;
  if (headerComponent) {
    headerType = headerComponent.format || 'TEXT';
    headerContent = headerType === 'TEXT' ? (headerComponent.text || null) : null;
  }

  let buttons = null;
  if (buttonsComponent?.buttons?.length) {
    buttons = buttonsComponent.buttons.map((b) => ({
      type: b.type,
      text: b.text || null,
      url: b.url || null,
      phone_number: b.phone_number || null,
    }));
  }

  // Best-effort, text/buttons only - no media id (a synced-in carousel has
  // no cached media at all until someone uploads real assets per card,
  // same gap/fix pattern templateMediaAssets.test.js already covers for a
  // single media header).
  let cards = null;
  if (carouselComponent?.cards?.length) {
    cards = carouselComponent.cards.map((card) => {
      const cardComponents = Array.isArray(card.components) ? card.components : [];
      const cardHeader = cardComponents.find((c) => String(c.type).toUpperCase() === 'HEADER');
      const cardBody = cardComponents.find((c) => String(c.type).toUpperCase() === 'BODY');
      const cardButtons = cardComponents.find((c) => String(c.type).toUpperCase() === 'BUTTONS');
      return {
        headerType: String(cardHeader?.format || 'IMAGE').toUpperCase(),
        bodyText: cardBody?.text || null,
        buttons: cardButtons?.buttons?.length
          ? cardButtons.buttons.map((b) => ({ type: String(b.type).toUpperCase(), text: b.text || null, url: b.url || null, phone_number: b.phone_number || null }))
          : null,
      };
    });
  }

  return {
    body: bodyComponent?.text || null,
    bodyParamExamples: Object.keys(bodyParamExamples).length > 0 ? bodyParamExamples : null,
    headerType,
    headerContent,
    footerText: footerComponent?.text || null,
    buttons,
    cards,
  };
}

// --- WhatsApp Flows ("Forms") - build-docs/features/whatsapp-flows.md ---
// Shapes from Meta's Flows API reference (checked 2026-11-23). Static flows
// only: no endpoint_uri, so no encryption key is needed.

// Creates the flow as a DRAFT with its JSON inline. Meta returns
// { id, success, validation_errors } - success can be true even when the
// JSON has validation errors, so callers must check that list.
async function createFlow(wabaId, accessToken, { name, categories, flowJson, endpointUri }) {
  return graphFetch(`/${wabaId}/flows`, {
    method: 'POST', accessToken,
    body: { name, categories, flow_json: JSON.stringify(flowJson), ...(endpointUri ? { endpoint_uri: endpointUri } : {}) },
  });
}

// Forms with live data: the public half of the key Meta encrypts endpoint
// calls with. Meta requires a form-urlencoded body here, not JSON.
async function uploadFlowsPublicKey(phoneNumberId, accessToken, publicKeyPem) {
  const res = await fetchWithTimeout(`${GRAPH_BASE}/${phoneNumberId}/whatsapp_business_encryption`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ business_public_key: publicKeyPem }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data?.error?.message || `Meta key upload failed (${res.status})`);
    error.metaError = data?.error || null;
    throw error;
  }
  return data;
}

// Replaces a DRAFT flow's JSON (published flows can't be changed).
async function updateFlowJson(flowId, accessToken, flowJson) {
  const form = new FormData();
  form.append('file', new Blob([JSON.stringify(flowJson)], { type: 'application/json' }), 'flow.json');
  form.append('name', 'flow.json');
  form.append('asset_type', 'FLOW_JSON');
  const res = await fetchWithTimeout(`${GRAPH_BASE}/${flowId}/assets`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: form,
  }, UPLOAD_TIMEOUT_MS);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data?.error?.message || `Meta flow upload failed (${res.status})`);
    error.metaError = data?.error || null;
    throw error;
  }
  return data; // { success, validation_errors }
}

const publishFlow = (flowId, accessToken) => graphFetch(`/${flowId}/publish`, { method: 'POST', accessToken });
const deprecateFlow = (flowId, accessToken) => graphFetch(`/${flowId}/deprecate`, { method: 'POST', accessToken });
const deleteFlow = (flowId, accessToken) => graphFetch(`/${flowId}`, { method: 'DELETE', accessToken });
const getFlow = (flowId, accessToken) => graphFetch(`/${flowId}?fields=id,name,status,validation_errors,preview`, { accessToken });

// Interactive flow message - free-form, so only inside the 24h window
// (messagingService enforces it). flow_message_version "3" is required.
// mode 'draft' lets an unpublished flow be tested; it shows a draft banner.
// action 'data_exchange' (live forms): WhatsApp asks Wasi's endpoint for the
// first screen (INIT) instead of opening a fixed screen.
async function sendFlowMessage(phoneNumberId, accessToken, toPhone, { bodyText, cta, flowId, flowToken, screen, mode, action = 'navigate' }) {
  const parameters = {
    flow_message_version: '3', flow_token: flowToken, flow_id: flowId, flow_cta: cta, flow_action: action,
    ...(action === 'navigate' ? { flow_action_payload: { screen } } : {}),
  };
  if (mode === 'draft') parameters.mode = 'draft';
  const data = await graphFetch(`/${phoneNumberId}/messages`, {
    method: 'POST', accessToken,
    body: {
      messaging_product: 'whatsapp', ...recipientFields(toPhone), type: 'interactive',
      interactive: { type: 'flow', body: { text: bodyText }, action: { name: 'flow', parameters } },
    },
  });
  return data.messages?.[0]?.id;
}

// --- WhatsApp quick wins - build-docs/features/whatsapp-quick-wins.md ---
// Shapes from Meta's Cloud API docs, checked 2026-11-23.

// Marks an inbound message read (blue ticks). With typing: true it also shows
// "typing..." for up to 25 s or until the next reply. Meta: typing always
// marks read, and should only be sent when a reply is coming.
async function markReadAndTyping(phoneNumberId, accessToken, messageId, { typing = false } = {}) {
  const body = { messaging_product: 'whatsapp', status: 'read', message_id: messageId };
  if (typing) body.typing_indicator = { type: 'text' };
  return graphFetch(`/${phoneNumberId}/messages`, { method: 'POST', accessToken, body });
}

// Block or unblock. Meta answers 200 even when some users failed, with the
// failures in block_users.failed_users, so callers must read both lists.
async function setBlockedUsers(phoneNumberId, accessToken, phones, { unblock = false } = {}) {
  const data = await graphFetch(`/${phoneNumberId}/block_users`, {
    method: unblock ? 'DELETE' : 'POST', accessToken,
    body: { messaging_product: 'whatsapp', block_users: phones.map((p) => (isUserId(p) ? { user_id: p } : { user: `+${String(p).replace(/^\+/, '')}` })) },
  });
  const lists = data.block_users || {};
  return { done: lists.added_users || lists.removed_users || [], failed: lists.failed_users || [] };
}

// QR codes / short links (message_qrdls). The image URL is only returned on create.
const createQrCode = (phoneNumberId, accessToken, prefilledMessage) => graphFetch(`/${phoneNumberId}/message_qrdls`, {
  method: 'POST', accessToken, body: { prefilled_message: prefilledMessage, generate_qr_image: 'PNG' },
});
const updateQrCode = (phoneNumberId, accessToken, code, prefilledMessage) => graphFetch(`/${phoneNumberId}/message_qrdls`, {
  method: 'POST', accessToken, body: { code, prefilled_message: prefilledMessage },
});
// Every QR code on the number, with the text Meta holds now (it can be changed in WhatsApp Manager).
const listQrCodes = async (phoneNumberId, accessToken) => (await graphFetch(`/${phoneNumberId}/message_qrdls`, { accessToken })).data || [];
const deleteQrCode = (phoneNumberId, accessToken, code) => graphFetch(`/${phoneNumberId}/message_qrdls/${encodeURIComponent(code)}`, {
  method: 'DELETE', accessToken,
});

// Ice breakers ("prompts"), /commands and the welcome-message switch.
async function getConversationalAutomation(phoneNumberId, accessToken) {
  const data = await graphFetch(`/${phoneNumberId}?fields=conversational_automation`, { accessToken });
  return data.conversational_automation || {};
}
const setConversationalAutomation = (phoneNumberId, accessToken, { enableWelcomeMessage, prompts, commands }) => graphFetch(
  `/${phoneNumberId}/conversational_automation`,
  { method: 'POST', accessToken, body: { enable_welcome_message: enableWelcomeMessage, prompts, commands } }
);

// Official Business Account (green tick).
async function getOfficialBusinessAccount(phoneNumberId, accessToken) {
  const data = await graphFetch(`/${phoneNumberId}?fields=official_business_account`, { accessToken });
  return data.official_business_account || {};
}
const applyOfficialBusinessAccount = (phoneNumberId, accessToken, fields) => graphFetch(
  `/${phoneNumberId}/official_business_account`, { method: 'POST', accessToken, body: fields }
);

// --- Meta analytics - build-docs/features/meta-analytics.md ---
// pricing_analytics replaced conversation_analytics (removed 2026-11-01).
// start/end are unix seconds. Returns the flat list of data points.
async function getPricingAnalytics(wabaId, accessToken, { start, end }) {
  const field = `pricing_analytics.start(${start}).end(${end}).granularity(DAILY).dimensions(PRICING_CATEGORY,PRICING_TYPE)`;
  const data = await graphFetch(`/${wabaId}?fields=${encodeURIComponent(field)}`, { accessToken });
  return (data.pricing_analytics?.data || []).flatMap((d) => d.data_points || []);
}

// The WABA's billing currency (ISO code, e.g. INR or USD). pricing_analytics
// costs are in this currency.
async function getWabaCurrency(wabaId, accessToken) {
  const data = await graphFetch(`/${wabaId}?fields=currency`, { accessToken });
  return typeof data.currency === 'string' ? data.currency : null;
}

// One-way switch: Meta says template insights cannot be disabled again.
const enableTemplateInsights = (wabaId, accessToken) => graphFetch(`/${wabaId}`, {
  method: 'POST', accessToken, body: { is_enabled_for_insights: true },
});

// Max 10 template ids per call, daily only, 90-day lookback.
async function getTemplateAnalytics(wabaId, accessToken, { start, end, templateIds }) {
  const q = new URLSearchParams({
    start: String(start), end: String(end), granularity: 'daily',
    metric_types: 'sent,delivered,read,clicked,cost', template_ids: JSON.stringify(templateIds),
  });
  const data = await graphFetch(`/${wabaId}/template_analytics?${q}`, { accessToken });
  return (data.data || []).flatMap((d) => d.data_points || []);
}

// --- Conversions API for Business Messaging - build-docs/features/ctwa-conversions.md ---
// POST /{WABA_ID}/dataset is idempotent (returns the existing dataset). The
// response field name isn't confirmed in Meta's docs, so read id or dataset_id.
async function getOrCreateCtwaDataset(wabaId, accessToken) {
  const data = await graphFetch(`/${wabaId}/dataset`, { method: 'POST', accessToken });
  const id = data.id || data.dataset_id || data.data?.[0]?.id;
  if (!id) throw new Error('Meta did not return a dataset id');
  return String(id);
}

// One event for a chat that started from a Click-to-WhatsApp ad. ctwa_clid
// is sent as-is (not hashed). Meta does not deduplicate - the caller must.
async function sendCtwaConversion(datasetId, accessToken, { wabaId, ctwaClid, eventName, value, currency, eventTime }) {
  const event = {
    event_name: eventName,
    event_time: eventTime || Math.floor(Date.now() / 1000),
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: { whatsapp_business_account_id: wabaId, ctwa_clid: ctwaClid },
  };
  if (value != null) event.custom_data = { currency, value };
  return graphFetch(`/${datasetId}/events`, { method: 'POST', accessToken, body: { data: [event], partner_agent: 'wasi' } });
}

// --- Product messages - build-docs/features/catalog-product-messages.md ---
// Listing catalogs may need catalog_management (Meta lists it for this
// edge); callers fall back to a typed-in catalog id if this fails.
async function listWabaCatalogs(wabaId, accessToken) {
  const data = await graphFetch(`/${wabaId}/product_catalogs?fields=id,name`, { accessToken });
  return data.data || [];
}

// interactive is built and validated by utils/productMessages.js.
async function sendProductMessage(phoneNumberId, accessToken, toPhone, interactive) {
  const data = await graphFetch(`/${phoneNumberId}/messages`, {
    method: 'POST', accessToken,
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', ...recipientFields(toPhone), type: 'interactive', interactive },
  });
  return data.messages?.[0]?.id;
}

// Forms phase 3: a template whose button opens a form, so the form can be
// sent outside the 24h window. Live forms open with data_exchange (the
// endpoint serves the first screen); others navigate to their first screen.
async function createFlowTemplate(wabaId, accessToken, { name, category, language, body, buttonText, flowId, screen, endpoint }) {
  const button = { type: 'FLOW', text: buttonText, flow_id: flowId, flow_action: endpoint ? 'data_exchange' : 'navigate' };
  if (!endpoint) button.navigate_screen = screen;
  return graphFetch(`/${wabaId}/message_templates`, {
    method: 'POST', accessToken,
    body: { name, category, language, components: [{ type: 'BODY', text: body }, { type: 'BUTTONS', buttons: [button] }] },
  });
}

// --- Ad account metrics - build-docs/features/ctwa-ad-metrics.md ---
// Facebook Login for Business (redirect flow) with an ads_read config.
// redirect_uri must exactly match the one in the dialog URL and be listed
// under Valid OAuth Redirect URIs in the App Dashboard.
async function exchangeAdsCode(code, redirectUri) {
  assertConfigured();
  const url = new URL(`${GRAPH_BASE}/oauth/access_token`);
  url.searchParams.set('client_id', process.env.META_APP_ID);
  url.searchParams.set('client_secret', process.env.META_APP_SECRET);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('code', code);
  const res = await fetchWithTimeout(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Token exchange failed (${res.status})`);
  return data.access_token;
}

async function listAdAccounts(accessToken) {
  const data = await graphFetch('/me/adaccounts?fields=id,name,currency,account_status&limit=100', { accessToken });
  return data.data || [];
}

// Per-ad spend, impressions and clicks (the stable Insights fields). Ads are
// matched to chats by ad id = referral.source_id.
async function getAdInsights(adAccountId, accessToken, { since, until }) {
  const q = new URLSearchParams({
    level: 'ad',
    fields: 'ad_id,ad_name,spend,impressions,clicks',
    time_range: JSON.stringify({ since, until }),
    limit: '500',
  });
  const data = await graphFetch(`/${adAccountId}/insights?${q}`, { accessToken });
  return data.data || [];
}

// ---------- WhatsApp Calling (whatsapp-calling.md) ----------
// Calling settings live under the phone number's settings. GET returns the
// whole settings object; only `calling` is used.
async function getCallingSettings(phoneNumberId, accessToken) {
  const data = await graphFetch(`/${phoneNumberId}/settings`, { accessToken, version: CALLING_GRAPH_VERSION });
  return data.calling || {};
}
const setCallingStatus = (phoneNumberId, accessToken, enabled) => graphFetch(
  `/${phoneNumberId}/settings`,
  { method: 'POST', accessToken, version: CALLING_GRAPH_VERSION, body: { calling: { status: enabled ? 'ENABLED' : 'DISABLED' } } }
);
// action: pre_accept | accept (both need the SDP answer) | reject | terminate.
const CALL_ACTIONS = new Set(['pre_accept', 'accept', 'reject', 'terminate']);
function callAction(phoneNumberId, accessToken, callId, action, sdp) {
  if (!CALL_ACTIONS.has(action)) throw new Error(`Unknown call action: ${action}`);
  const body = { messaging_product: 'whatsapp', call_id: callId, action };
  if (action === 'pre_accept' || action === 'accept') body.session = { sdp_type: 'answer', sdp };
  return graphFetch(`/${phoneNumberId}/calls`, { method: 'POST', accessToken, version: CALLING_GRAPH_VERSION, body });
}

// Phase 2 (whatsapp-calling-phase2.md). A customer who calls the business
// gives it temporary permission to call back, when this setting is on.
const setCallbackPermission = (phoneNumberId, accessToken, enabled) => graphFetch(
  `/${phoneNumberId}/settings`,
  { method: 'POST', accessToken, version: CALLING_GRAPH_VERSION, body: { calling: { callback_permission_status: enabled ? 'ENABLED' : 'DISABLED' } } }
);

// Whether this customer lets the business call, and Meta's per-action limits
// (send_call_permission_request, start_call). Meta is the source of truth:
// the customer can revoke at any time and expiry sends no webhook.
function getCallPermission(phoneNumberId, accessToken, waId) {
  return graphFetch(`/${phoneNumberId}/call_permissions?${isUserId(waId) ? 'recipient' : 'user_wa_id'}=${encodeURIComponent(waId)}`, { accessToken, version: CALLING_GRAPH_VERSION });
}

// The permission request message. Free-form, so only inside the 24-hour
// window; only the body text can be chosen.
async function sendCallPermissionRequest(phoneNumberId, accessToken, toPhone, bodyText) {
  const data = await graphFetch(`/${phoneNumberId}/messages`, {
    method: 'POST', accessToken, version: CALLING_GRAPH_VERSION,
    body: {
      messaging_product: 'whatsapp', recipient_type: 'individual', ...recipientFields(toPhone), type: 'interactive',
      interactive: { type: 'call_permission_request', action: { name: 'call_permission_request' }, ...(bodyText ? { body: { text: bodyText } } : {}) },
    },
  });
  return data.messages?.[0]?.id;
}

// Place a call with the browser's SDP offer. Returns Meta's call id; Meta's
// SDP answer arrives later in the `calls` webhook.
async function startCall(phoneNumberId, accessToken, toPhone, sdp) {
  const data = await graphFetch(`/${phoneNumberId}/calls`, {
    method: 'POST', accessToken, version: CALLING_GRAPH_VERSION,
    body: { messaging_product: 'whatsapp', ...recipientFields(toPhone), action: 'connect', session: { sdp_type: 'offer', sdp } },
  });
  const id = data.calls?.[0]?.id;
  if (!id) throw new Error('WhatsApp did not return a call id');
  return id;
}

module.exports = {
  // Shared with utils/socialMeta.js (second Meta app), same error shape.
  graphFetch,
  getCallingSettings,
  setCallingStatus,
  callAction,
  setCallbackPermission,
  getCallPermission,
  sendCallPermissionRequest,
  startCall,
  sendMediaMessage,
  exchangeAdsCode,
  listAdAccounts,
  getAdInsights,
  createFlowTemplate,
  listWabaCatalogs,
  sendProductMessage,
  getOrCreateCtwaDataset,
  sendCtwaConversion,
  getPricingAnalytics,
  getWabaCurrency,
  enableTemplateInsights,
  getTemplateAnalytics,
  markReadAndTyping,
  setBlockedUsers,
  createQrCode,
  updateQrCode,
  deleteQrCode,
  listQrCodes,
  getConversationalAutomation,
  setConversationalAutomation,
  getOfficialBusinessAccount,
  applyOfficialBusinessAccount,
  createFlow,
  uploadFlowsPublicKey,
  updateFlowJson,
  publishFlow,
  deprecateFlow,
  deleteFlow,
  getFlow,
  sendFlowMessage,
  exchangeCodeForToken,
  exchangeForLongLivedToken,
  debugToken,
  listPhoneNumbers,
  subscribeAppToWaba,
  registerPhoneNumber,
  getDisplayNameStatus,
  requestDisplayNameChange,
  setTwoStepPin,
  getPhoneNumberDetails,
  getMessagingLimit,
  probeSendability,
  SENDABILITY_PROBE_TO,
  SENDABILITY_PROBE_TEMPLATE_NAME,
  messagingTierCap,
  getBusinessProfile,
  updateBusinessProfile,
  createUploadSession,
  uploadFileBytes,
  uploadMedia,
  getMediaUrl,
  downloadMediaBytes,
  sendTextMessage,
  sendReaction,
  sendInteractiveMessage,
  sendListMessage,
  sendTemplateMessage,
  getMarketingMessagesStatus,
  buildNamedHeaderComponents,
  buildNamedBodyComponents,
  buildAuthenticationSendComponents,
  extractAuthenticationCode,
  buildTemplateCreatePayload,
  createMessageTemplate,
  updateMessageTemplate,
  deleteMessageTemplate,
  listTemplates,
  getTemplateStatus,
  listTemplateLibraryCatalog,
  createTemplateFromLibrary,
  parseTemplateComponents,
  TemplateValidationError,
};
