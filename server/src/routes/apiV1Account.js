// Hub API read endpoints (build plan Phase 5's MCP tool inventory) -
// get_account_status / get_rate_limit_status. Same requireApiKey +
// privileged `pool` shape as the rest of the Hub API. Never returns
// access_token_encrypted or any other secret column - only the fields an
// MCP client needs to self-diagnose "why did my send fail" (connection
// status, quality rating) per the plan doc's §3 rationale.
//
// `client_id` is included here specifically so the MCP server
// (mcp-server/src/hubClient.js) can resolve it once, from the API key
// alone, and inject it automatically into every POST /api/v1/messages call
// - apiMessageSendSchema accepts an optional client_id body field as a
// defense-in-depth check (see validate.js's comment), but that's an
// internal identifier no MCP tool caller (a model, or the person prompting
// it) has any reason to already know. Exposing it here keeps every tool's
// schema task-shaped, not plumbing-shaped.
const { Router } = require('express');
const { pool } = require('../db/pool');
const wabasRepo = require('../repositories/wabasRepo');
const { getMessagingLimitStatus } = require('../services/messagingLimitService');
const { asyncHandler } = require('../utils/asyncHandler');
const { z } = require('zod');
const { requireApiKey, requireApiKeyAllowBlocked } = require('../middleware/requireApiKey');
const { sendApiError } = require('../utils/apiError');
const partnerActionLinks = require('../services/partnerActionLinks');
const subscriptionsRepo = require('../repositories/subscriptionsRepo');
const partnerPlan = require('../services/partnerPlan');
const renewalCheck = require('../services/renewalCheck');
const leadAds = require('./leadAds');
const marketingConsentRepo = require('../repositories/marketingConsentRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const { ACCOUNT_CONSENT_VERSION, ACCOUNT_CONSENT_STATEMENT } = require('../utils/consentStatement');

const router = Router();

// One-time link for the tenant to pay or connect Facebook Pages without a
// Wasi login (partner-action-links.md). Defined before router.use(requireApiKey):
// it is the one Hub API call an unpaid or suspended account can make, so a
// 402 can be fixed.
router.post('/links', requireApiKeyAllowBlocked, asyncHandler(async (req, res) => {
  const { purpose } = z.object({ purpose: z.enum(partnerActionLinks.PURPOSES) }).parse(req.body || {});
  if (purpose === 'pay' && !(await subscriptionsRepo.findByClientId(pool, req.clientId))) {
    return sendApiError(res, 409, 'no_plan', 'This account has no plan to pay for yet. Finish signup first.');
  }
  if (purpose === 'facebook_pages') {
    if (!(await partnerPlan.leadAdsAllowed(req.clientId))) return sendApiError(res, 403, 'social_not_enabled', 'Lead Ads is not switched on for this account yet.');
    if (!leadAds.isConfigured()) return sendApiError(res, 409, 'lead_ads_unavailable', 'Connecting Facebook Pages is not available on this Wasi server right now.');
  }
  res.status(201).json(await partnerActionLinks.create(req.clientId, req.apiKeyId, purpose));
}));

router.use(requireApiKey);

async function messagingLimitForApi(clientId) {
  const s = await getMessagingLimitStatus(pool, clientId);
  return {
    tier: s.tier,
    unlimited: s.unlimited,
    limit_per_24h: s.capNumber,
    used_last_24h: s.usedToday,
    remaining: s.remaining,
    checked_at: s.tierCheckedAt,
    note: 'Estimate from messages sent through Wasi; Meta counts unique people reached outside an open 24-hour customer window. Sends over the limit are rejected by Meta.',
  };
}

// Marketing consent for accounts managed in a partner app
// (partner-marketing-consent.md). The statement is returned so the partner
// shows the exact text that gets stored.
function consentForApi(current) {
  const confirmed = current?.event === 'attested';
  return {
    confirmed,
    confirmed_at: confirmed ? current.created_at : null,
    statement: { version: ACCOUNT_CONSENT_VERSION, text: ACCOUNT_CONSENT_STATEMENT },
  };
}

const marketingConsentSchema = z.object({
  confirmed: z.boolean(),
  confirmed_by: z.string().trim().min(1).max(200),
  statement_version: z.string().max(40).optional(),
}).strict().refine((b) => !b.confirmed || b.statement_version, {
  path: ['statement_version'], message: 'Required when confirmed is true: the version of the statement the business accepted.',
});

router.put('/marketing-consent', asyncHandler(async (req, res) => {
  // It binds the business legally, so an ordinary API key is not enough: only
  // the key the business gave a partner through Connect with Wasi.
  const { rowCount } = await pool.query(
    'select 1 from partner_connections where api_key_id = $1 and client_id = $2 and revoked_at is null', [req.apiKeyId, req.clientId]);
  if (!rowCount) {
    return sendApiError(res, 403, 'partner_key_required', 'Only a partner app connected through Connect with Wasi can set this. Otherwise the account owner or an Admin confirms it in Settings > Marketing consent.');
  }
  const { confirmed, confirmed_by: actorName, statement_version: version } = marketingConsentSchema.parse(req.body);
  if (confirmed && version !== ACCOUNT_CONSENT_VERSION) {
    return sendApiError(res, 409, 'statement_outdated', 'The statement wording has changed. Show the current text from GET /api/v1/account and ask the business to accept it again.');
  }

  let current = await marketingConsentRepo.getCurrent(pool, req.clientId);
  const wasConfirmed = current?.event === 'attested';
  const unchanged = confirmed ? wasConfirmed && current.statement_version === version : !wasConfirmed;
  if (!unchanged) {
    current = await marketingConsentRepo.record(pool, req.clientId, {
      event: confirmed ? 'attested' : 'withdrawn',
      statementVersion: ACCOUNT_CONSENT_VERSION,
      statementText: ACCOUNT_CONSENT_STATEMENT,
      actorType: 'partner',
      actorName,
      apiKeyId: req.apiKeyId,
    });
    await auditLogRepo.record({
      actor_type: 'api_key', actor_id: req.apiKeyId,
      action: confirmed ? 'marketing_consent_attested' : 'marketing_consent_withdrawn',
      target: `${req.clientId}: partner, reported as ${actorName}, statement ${ACCOUNT_CONSENT_VERSION}`,
    });
  }
  res.json({ marketing_consent: consentForApi(current) });
}));

router.get('/', asyncHandler(async (req, res) => {
  const [waba, { rows: [client] }, renewal, consent] = await Promise.all([
    wabasRepo.findByClientId(req.clientId),
    pool.query('select status, trial_ends_at from clients where id = $1', [req.clientId]),
    renewalCheck.status(req.clientId),
    marketingConsentRepo.getCurrent(pool, req.clientId),
  ]);
  const marketingConsent = consentForApi(consent);
  // Partner trial (partner-trial.md): the end of the free days, null when not on trial.
  const trialEndsAt = client?.status === 'trial' ? client.trial_ends_at : null;
  // Renewal check (renewal-check.md): end of the paid month; the account is
  // blocked some days later (billing_settings) unless paid. Null for offline billing.
  const paidUntil = renewal ? renewal.paidUntil : null;
  if (!waba) {
    return res.json({ client_id: req.clientId, connected: false, status: 'not_connected', trial_ends_at: trialEndsAt, paid_until: paidUntil, marketing_consent: marketingConsent });
  }
  res.json({
    client_id: req.clientId,
    trial_ends_at: trialEndsAt,
    paid_until: paidUntil,
    marketing_consent: marketingConsent,
    connected: waba.status === 'connected',
    status: waba.status,
    display_name: waba.display_name || null,
    phone_number_id: waba.phone_number_id || null,
    // Meta's own id for the connected WhatsApp Business Account - not a
    // secret (unlike access_token_encrypted/forward_secret, still excluded
    // above), and already stamped onto every forwarded webhook event
    // (routes/metaWebhook.js's enqueueForwards) - exposing it here lets an
    // integrator look it up ahead of time instead of only discovering it
    // off the first webhook delivery.
    waba_id: waba.waba_id || null,
    quality_rating: waba.quality_rating || null,
    verified_at: waba.verified_at || null,
    // Meta's daily limit on unique people reached outside an open 24h
    // customer window. used_last_24h/remaining are Wasi's estimate from its
    // own send history (services/messagingLimitService.js), not Meta's live
    // count; null when the tier is unknown or unlimited.
    messaging_limit: await messagingLimitForApi(req.clientId),
  });
}));

// Static ceiling, documenting the same number middleware/rateLimit.js's
// apiLimiter actually enforces - kept as a stable, easy-to-fetch reference
// for a calling model, now that every /api/v1/* response (this one
// included) also carries live X-RateLimit-Limit/Remaining/Reset headers
// (see rateLimit.js's apiLimiter config) reflecting the real-time count.
// Scope: per API key since 2026-12-21 (rateLimit.js's apiKeyBucket), so one
// key's burst cannot use up another key's allowance from the same server.
router.get('/rate-limit', asyncHandler(async (req, res) => {
  res.json({
    limit_per_minute: 300,
    window_seconds: 60,
    scope: 'per API key, shared across every Hub API v1 endpoint (requests without a key are counted per source IP)',
    note: 'This is the account-wide ceiling. Live, real-time usage is reported via the X-RateLimit-Limit / X-RateLimit-Remaining / X-RateLimit-Reset headers on every /api/v1/* response, including this one - prefer those over polling this endpoint. Pace bursts (e.g. broadcast-style sends) comfortably under this number rather than relying on hitting a 429 to find the edge.',
  });
}));

module.exports = router;
