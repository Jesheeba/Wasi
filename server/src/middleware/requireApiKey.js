// Authenticates server-to-server hub API calls (build plan Phase 5) - GV
// Mart, Sirah CRM, RD Interlocks, Fortune Innovatives authenticate with a
// Wasi-issued API key, never a Meta token.
//
// Always runs on the privileged `pool` connection, like admin.js and
// metaWebhook.js, never req.db/withTenantContext - documented decision, not
// an oversight, for two independent reasons: (1) this is exactly the same
// "resolve identity from an opaque credential before any client_id is known"
// shape as wabasRepo.findByWabaId and clientsRepo.findByEmail - there's no
// client_id to set app.current_client_id to until the key has already been
// looked up, so the restricted role's RLS policy has nothing to key off of
// yet; (2) these are first-party, trusted server-to-server callers (Sirah's
// own other applications), the same trust tier as the admin panel, not
// arbitrary tenant-authenticated browser traffic.
const { pool } = require('../db/pool');
const apiKeysRepo = require('../repositories/apiKeysRepo');
const { asyncHandler } = require('../utils/asyncHandler');
const { sendApiError } = require('../utils/apiError');
const { serviceBlockReason } = require('../services/serviceAccess');

// allowBlocked: only for POST /api/v1/account/links, the one call an unpaid
// or suspended account needs so it can pay (partner-action-links.md).
const apiKeyAuth = ({ allowBlocked = false } = {}) => asyncHandler(async (req, res, next) => {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return sendApiError(res, 401, 'missing_bearer_token', 'Missing bearer API key.');
  }

  const record = await apiKeysRepo.findActiveByHash(pool, token);
  if (!record) {
    return sendApiError(res, 401, 'invalid_api_key', 'Invalid or revoked API key.');
  }

  // An unpaid or suspended account's keys stop working too, not just the app.
  const blocked = serviceBlockReason(record.client_status);
  if (blocked && !allowBlocked) {
    return sendApiError(res, 402, blocked, blocked === 'payment_required'
      ? 'This Wasi account has not been paid for yet. Complete payment in Wasi to use the API.'
      : 'This Wasi account is suspended. Renew the subscription in Wasi to use the API.');
  }

  // WhatsApp switched off (whatsapp-admin-switch.md): reading still works.
  if (record.client_whatsapp === false && req.method !== 'GET' && ['/api/v1/messages', '/api/v1/templates'].includes(req.baseUrl)) {
    return sendApiError(res, 403, 'whatsapp_off', 'WhatsApp is switched off for this Wasi account. Contact the Wasi team to switch it on.');
  }

  req.clientId = record.client_id;
  req.apiKeyId = record.id;
  // Not awaited: last_used_at is a diagnostic, not part of the auth
  // decision - a slow or failed update must never delay or fail the
  // request it's attached to.
  apiKeysRepo.touchLastUsed(pool, record.id).catch((err) => {
    console.error('apiKeysRepo: touchLastUsed failed (non-fatal):', err.message);
  });

  next();
});

const requireApiKey = apiKeyAuth();
const requireApiKeyAllowBlocked = apiKeyAuth({ allowBlocked: true });

module.exports = { requireApiKey, requireApiKeyAllowBlocked };
