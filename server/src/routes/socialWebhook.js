// Webhook for the social Meta app (Lead Ads + Instagram), mounted at
// /webhooks/meta-social (build-docs/features/meta-social-foundation.md).
// The WhatsApp webhook (routes/metaWebhook.js) is untouched by this file.
const { Router } = require('express');
const auditLogRepo = require('../repositories/auditLogRepo');
const { pool } = require('../db/pool');
const socialMeta = require('../utils/socialMeta');
const leadAdsService = require('../services/leadAdsService');
const instagramService = require('../services/instagramService');
require('../services/igAutomation'); // registers rules + AI on new Instagram events
const { createDataDeletionRouter, parseSignedRequest } = require('./metaDataDeletion');
const { asyncHandler } = require('../utils/asyncHandler');

const router = Router();

// One handler per webhook `object`, each called with (entry).
const HANDLERS = { page: leadAdsService.handlePageEntry, instagram: instagramService.handleInstagramEntry };

router.get('/', (req, res) => {
  const { verifyToken } = socialMeta.config();
  if (verifyToken && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === verifyToken) {
    return res.status(200).send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});

// Callbacks Meta requires on every app that touches user data. Mounted before
// POST / so their paths are matched first.
router.use('/data-deletion', createDataDeletionRouter(() => socialMeta.config().appSecret));

router.post('/deauthorize', asyncHandler(async (req, res) => {
  const secret = socialMeta.config().appSecret;
  if (!secret) return res.status(503).json({ error: 'Social Meta app not configured' });
  const payload = parseSignedRequest(req.body?.signed_request, secret);
  if (!payload) return res.status(401).json({ error: 'Invalid signed_request' });
  await auditLogRepo.record({
    actor_type: 'meta_social_deauthorize',
    actor_id: null,
    action: 'social_app_deauthorized',
    target: `fb_user:${payload.user_id}`,
  });
  // The person removed the app: their Page tokens stop working, so stop
  // using them (the client reconnects from Settings).
  await pool.query(
    "update meta_lead_pages set subscribed = false, last_error = 'App removed in Facebook settings. Reconnect.' where fb_user_id = $1",
    [String(payload.user_id)]
  );
  res.json({ ok: true });
}));

router.post('/', asyncHandler(async (req, res) => {
  if (!socialMeta.isConfigured()) return res.status(503).json({ error: 'Social Meta app not configured' });
  const signedBy = socialMeta.verifySignature(req.rawBody, req.get('x-hub-signature-256'));
  if (!signedBy) return res.status(401).json({ error: 'Invalid webhook signature' });
  const { object, entry } = req.body || {};
  // One line per delivery, ids and field names only (no message text), so "did Meta
  // send it, and for which account" is answerable from the logs.
  if (Array.isArray(entry)) {
    console.log('[social-webhook] received', JSON.stringify({ object, signedBy, entries: entry.map((e) => ({
      id: e?.id,
      fields: [...(Array.isArray(e?.changes) ? e.changes.map((c) => c?.field) : []), ...(Array.isArray(e?.messaging) ? ['messaging'] : [])],
      echoes: Array.isArray(e?.messaging) ? e.messaging.filter((m) => m?.message?.is_echo).length : 0,
    })) }));
  }
  relay(signedBy === 'instagram' ? 'instagram_login' : object, req.rawBody, req.get('x-hub-signature-256'));
  const handler = HANDLERS[object];
  if (!handler || !Array.isArray(entry)) {
    console.warn(`[social-webhook] unhandled payload object=${object}`);
    return res.sendStatus(200);
  }
  // Any handler error -> 500 so Meta retries; handlers are idempotent.
  for (const e of entry) await handler(e);
  res.sendStatus(200);
}));

// Pass-on while other systems still use this Meta app (one webhook address per
// app): every signed payload goes, unchanged with Meta's own signature, to the
// address set for its object. SOCIAL_RELAY_PAGE_URL / SOCIAL_RELAY_INSTAGRAM_URL, and
// SOCIAL_RELAY_IG_LOGIN_URL for events signed with the Instagram app secret (the
// other system checks that signature at a different address); unset = no pass-on.
// Not awaited: Wasi's own handling and Meta's 200 never wait on, or fail because
// of, the other system. A failed pass-on is logged.
const RELAY_ENV = { page: 'SOCIAL_RELAY_PAGE_URL', instagram: 'SOCIAL_RELAY_INSTAGRAM_URL', instagram_login: 'SOCIAL_RELAY_IG_LOGIN_URL' };
function relay(object, rawBody, signature) {
  const url = process.env[RELAY_ENV[object]];
  if (!url || !url.startsWith('https://')) return null;
  const sent = fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature },
    body: rawBody,
    signal: AbortSignal.timeout(10000),
  }).then((r) => {
    if (!r.ok) console.warn('[social-webhook] pass-on answered', { object, status: r.status });
  }).catch((err) => console.warn('[social-webhook] pass-on failed', { object, error: err.message }));
  router.lastRelay = sent;
  return sent;
}

// Exposed for features to register handlers and for tests.
router.HANDLERS = HANDLERS;

module.exports = router;
