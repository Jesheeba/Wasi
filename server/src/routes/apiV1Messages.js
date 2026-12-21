// Hub send API (build plan Phase 5) - lets other Sirah applications send
// through Wasi's Meta connection without holding a Meta token themselves.
// Runs entirely on the privileged `pool` connection (see
// middleware/requireApiKey.js's module comment) and reuses
// messagingService.sendChatMessage exactly as chats.js's internal send
// route does - the plan-limit, 24-hour-window, and Phase 4 opt-in checks
// all live inside that one function, so calling it here is what makes this
// endpoint subject to the same guards as the CRM UI, not a second copy of
// them that could drift out of sync.
const { Router } = require('express');
const { pool } = require('../db/pool');
const contactsRepo = require('../repositories/contactsRepo');
const chatsRepo = require('../repositories/chatsRepo');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const messagingService = require('../services/messagingService');
const metaClient = require('../utils/metaClient');
const { asyncHandler } = require('../utils/asyncHandler');
const { apiMessageSendSchema, uuid } = require('../utils/validate');
const { requireApiKey } = require('../middleware/requireApiKey');
const { sendApiError } = require('../utils/apiError');
const { idempotency } = require('../middleware/idempotency');
const consentRepo = require('../repositories/consentRepo');
const wabasRepo = require('../repositories/wabasRepo');
const { decrypt } = require('../utils/encryption');
const { normalizePhone, isValidPhone, invalidPhoneMessage } = require('../utils/csvContacts');
const { checkSendParams } = require('../utils/templateParams');
const { recordHubApiConsent } = require('../services/hubApiConsent');

const router = Router();
router.use(requireApiKey);

// get_message_status (MCP tool inventory) - id is this app's own message
// row id, returned as `id` in the POST / response below, not Meta's
// message id. Scoped to the caller's own client_id via
// chatsRepo.findMessageByIdForClient regardless of which chat it landed in.
router.get('/:id/status', asyncHandler(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const message = await chatsRepo.findMessageByIdForClient(pool, req.clientId, id);
  if (!message) return sendApiError(res, 404, 'message_not_found', 'Not found.');
  res.json({
    id: message.id,
    chat_id: message.chat_id,
    direction: message.direction,
    status: message.status,
    error_reason: message.error_reason,
    meta_error_code: message.meta_error_code,
    meta_message_id: message.meta_message_id,
    sent_at: message.sent_at,
    // Set while a send is queued for retry (status stays 'pending').
    next_retry_at: message.next_retry_at || null,
    retry_count: message.retry_count || 0,
  });
}));

// A customer's photo, video, voice note, sticker or document
// (partner-api-fixes.md #4). id is Wasi's message id or Meta's
// (message.received's message_id). The file is fetched from Meta on each
// call and never stored by Wasi; Meta keeps it about 30 days.
const MEDIA_KEPT_BY_META_MS = 29 * 24 * 60 * 60 * 1000;

router.get('/:id/media', asyncHandler(async (req, res) => {
  const byUuid = uuid.safeParse(req.params.id);
  const { rows: [message] } = await pool.query(
    `select id, media, sent_at from messages
      where client_id = $1 and direction = 'in' and ${byUuid.success ? 'id = $2' : 'meta_message_id = $2'}`,
    [req.clientId, byUuid.success ? byUuid.data : String(req.params.id).slice(0, 200)]);
  if (!message) return sendApiError(res, 404, 'message_not_found', 'No message from a customer with this id.');
  if (!message.media?.id) return sendApiError(res, 404, 'media_not_found', 'This message has no photo, video, voice note or document.');

  const waba = await wabasRepo.findByClientId(req.clientId);
  let file;
  try {
    const accessToken = decrypt(waba.access_token_encrypted);
    const { url } = await metaClient.getMediaUrl(message.media.id, accessToken);
    file = await metaClient.downloadMediaBytes(url, accessToken);
  } catch (err) {
    console.warn(`[apiV1Messages] media download failed for message ${message.id}: ${err.message}`);
    if (Date.now() - new Date(message.sent_at).getTime() > MEDIA_KEPT_BY_META_MS) {
      return sendApiError(res, 410, 'media_expired', 'WhatsApp no longer has this file (kept about 30 days).');
    }
    return sendApiError(res, 502, 'media_download_failed', 'WhatsApp did not return the file. Try again in a minute.');
  }
  const name = (message.media.filename || `${message.media.kind}-${message.id}`).replace(/["\\\r\n]/g, '_');
  res.set('Content-Type', message.media.mime_type || file.mimeType || 'application/octet-stream');
  res.set('Content-Disposition', `attachment; filename="${name}"`);
  res.set('Cache-Control', 'private, no-store');
  res.send(file.buffer);
}));

// Idempotency-Key (optional): a retry with the same key and body gets the
// first answer back instead of sending twice (hub-api-idempotency.md).
router.post('/', idempotency, asyncHandler(async (req, res) => {
  const data = apiMessageSendSchema.parse(req.body);

  if (data.client_id !== undefined && data.client_id !== req.clientId) {
    return sendApiError(res, 403, 'client_id_mismatch', 'client_id does not match this API key\'s client.');
  }

  // A bad `to` used to be stored as-is - production had contacts with phone
  // "undefined" (an n8n field that didn't exist) and "not-a-number". Clean it
  // like the CSV import does and refuse anything that isn't a phone number,
  // before any contact, chat or message row exists.
  const to = normalizePhone(data.to);
  if (!isValidPhone(to)) return sendApiError(res, 400, 'invalid_phone', invalidPhoneMessage('to', data.to));
  const contact = await contactsRepo.upsertByPhone(pool, req.clientId, { phone: to });
  const chat = await chatsRepo.findOrCreateByContact(pool, req.clientId, contact);

  // Real bug, fixed: this used to hardcode 'en_US' for every template send
  // regardless of what language the template was actually approved under -
  // Meta rejects a send whose language doesn't match the approved
  // (name, language) pair, so any client with a non-en_US template (e.g.
  // plain 'en', or any other locale) had every Hub API template send
  // silently fail. The real approved language lives on the local
  // message_templates row (synced from Meta) - same lookup
  // routes/broadcasts.js already uses for this exact purpose. If no local
  // row exists, this fails clearly (400) rather than guessing a language
  // and risking the identical class of silent Meta rejection this fix is
  // closing - a client with a missing/unsynced template should sync it
  // first (POST /api/templates/sync), not have this endpoint guess for them.
  let templateLanguage;
  let templateComponents = [];
  if (data.type === 'template') {
    const template = await messageTemplatesRepo.findByNameAndClient(pool, req.clientId, data.template);
    if (!template) {
      return sendApiError(res, 404, 'template_not_found',
        `No local record of template "${data.template}" - sync templates (POST /api/templates/sync) so its real approved language can be resolved, then retry.`);
    }
    templateLanguage = template.language;

    if (template.category === 'Authentication') {
      // OTP template: params must be exactly one code value, validated on the
      // raw input (see metaClient.extractAuthenticationCode). The body +
      // Copy code button pair is built here; sendChatMessage re-checks the
      // length and rebuilds the same shape for callers that don't come
      // through this route.
      const extracted = metaClient.extractAuthenticationCode(data.params);
      if (extracted.error) return sendApiError(res, 409, 'auth_code_invalid', extracted.error);
      templateComponents = metaClient.buildAuthenticationSendComponents(extracted.code);
    } else {
      // Checked against the template's own body before anything reaches
      // Meta, which would otherwise answer with a cryptic #132000. Skipped
      // when no body is stored locally (nothing reliable to compare with).
      const mismatch = template.body ? checkSendParams(template.name, template.body, data.params) : null;
      if (mismatch) return sendApiError(res, 400, 'params_mismatch', mismatch);
      templateComponents = metaClient.buildNamedBodyComponents(data.params);
    }
  }

  // optIn (build-docs/features/marketing-consent-attestation.md): the caller
  // asserts it collected this contact's marketing opt-in. Recorded after the
  // request is otherwise valid and before the send, so the consent gate in
  // sendChatMessage sees it. An opted-out contact is refused, nothing sent.
  if (data.optIn) {
    try {
      await recordHubApiConsent(req.clientId, contact.id, {
        status: 'opted_in', method: data.optIn.method, note: data.optIn.note, apiKeyId: req.apiKeyId,
      });
    } catch (err) {
      if (err instanceof consentRepo.ConsentBlockedError) {
        return sendApiError(res, 409, 'contact_opted_out', 'This contact has opted out of marketing messages - only the contact can undo that (e.g. by replying START). Nothing was sent.');
      }
      throw err;
    }
  }

  try {
    const message = await messagingService.sendChatMessage(pool, req.clientId, chat, {
      type: data.type,
      body: data.body,
      mediaUrl: data.mediaUrl,
      caption: data.caption,
      filename: data.filename,
      templateName: data.template,
      templateLanguage,
      templateComponents,
      headerMediaUrl: data.headerMediaUrl,
      limitedTimeOfferExpirationMs: data.limitedTimeOfferExpirationMs,
      // interactive (type: 'interactive') only - buttons routes through
      // sendChatMessage -> metaClient.sendInteractiveMessage, the same path
      // the flow engine's "Send Interactive Buttons" node already uses
      // (flowEngine.js's executeNode); sections routes to the new
      // sendListMessage. Nothing here duplicates either function's
      // Meta-object-building logic. All of these are undefined for
      // text/template sends, matching current behavior exactly for those types.
      header: data.header,
      footer: data.footer,
      buttons: data.buttons,
      button: data.button,
      sections: data.sections,
      // Attribution (migration 090) - which of the client's own API keys
      // made this call, so the client dashboard and admin panel can show
      // "sent via <app_name>" instead of nothing at all.
      apiKeyId: req.apiKeyId,
    });
    // queued: Meta could not be reached (network / temporary error); Wasi
    // keeps the message and retries it in the background
    // (build-docs/features/send-retry-queue.md). Check GET /:id/status.
    res.status(message.queued ? 202 : 201).json(message);
  } catch (err) {
    if (err instanceof messagingService.MessagingError) {
      const status = err.code === 'send_failed' ? 502 : 409;
      // metaError (see metaClient.js/messagingService.js) is Meta's actual
      // error body, not just the message string - omitted when there isn't
      // one (e.g. a plan-limit or consent rejection never reached Meta).
      return sendApiError(res, status, err.code, err.message, { metaError: err.metaError || undefined });
    }
    throw err;
  }
}));

module.exports = router;
