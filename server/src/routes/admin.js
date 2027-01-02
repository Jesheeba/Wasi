const { Router } = require('express');
const crypto = require('crypto');
const { pool } = require('../db/pool');
const clientsRepo = require('../repositories/clientsRepo');
const wabasRepo = require('../repositories/wabasRepo');
const subscriptionsRepo = require('../repositories/subscriptionsRepo');
const plansRepo = require('../repositories/plansRepo');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const supportTicketsRepo = require('../repositories/supportTicketsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const adminUsersRepo = require('../repositories/adminUsersRepo');
const dataDeletionRequestsRepo = require('../repositories/dataDeletionRequestsRepo');
const apiKeysRepo = require('../repositories/apiKeysRepo');
const apiRejectionsRepo = require('../repositories/apiRejectionsRepo');
const chatsRepo = require('../repositories/chatsRepo');
const { describeMessageFailure } = require('../utils/metaMessageErrorMessages');
const metaTemplateLibraryRepo = require('../repositories/metaTemplateLibraryRepo');
const metaTemplateLibraryRefreshRunner = require('../services/metaTemplateLibraryRefreshRunner');
const paymentNotificationsRepo = require('../repositories/paymentNotificationsRepo');
const paymentReminderRunner = require('../services/paymentReminderRunner');
const reminderAudience = require('../services/reminderAudience');
const billingRules = require('../services/billingRules');
const clientNotifier = require('../services/clientNotifier');
const paymentReminderSchedulesRepo = require('../repositories/paymentReminderSchedulesRepo');
const alertNotifier = require('../services/alertNotifier');
const { getAlertingConfigStatus } = require('../utils/alertingConfig');
const messagingTierRefreshRunner = require('../services/messagingTierRefreshRunner');
const sendabilityMonitorRunner = require('../services/sendabilityMonitorRunner');
const metaClient = require('../utils/metaClient');
const { completeWabaConnection } = require('../services/wabaConnectionService');
const { decrypt } = require('../utils/encryption');
const { hashPassword } = require('../utils/auth');
const { sendEmail, isReady: emailReady } = require('../utils/emailService');
const { asyncHandler } = require('../utils/asyncHandler');
const { ticketStatusUpdateSchema, hubForwardConfigSchema, resolveWabaSchema } = require('../utils/validate');
const { requireAdminRole } = require('../middleware/requireAdminAuth');
const { z } = require('zod');
const paymentProblem = require('../services/paymentProblem');

const router = Router();

// Role policy (CLAUDE.md Known Gaps, closed here) - agreed with the account
// owner, not guessed: super_admin/platform_admin keep full access to every
// route unchanged. support gets client/operational visibility and actions;
// billing gets billing/payment visibility and actions; neither gets
// admin-user management, API key minting/revocation, webhook secret
// regeneration, test alerts, data-deletion completion, or the Meta template
// library's admin-triggered refresh - every one of those either grants
// durable access, mints/rotates a credential, or can destroy data.
const FULL_ROLES = ['super_admin', 'platform_admin'];
const SUPPORT_ROLES = [...FULL_ROLES, 'support'];
const BILLING_ROLES = [...FULL_ROLES, 'billing'];
const fullOnly = requireAdminRole(...FULL_ROLES);
const supportOrFull = requireAdminRole(...SUPPORT_ROLES);
const billingOrFull = requireAdminRole(...BILLING_ROLES);

// Strips both secrets a wabas row can carry (Meta access token, hub-forward
// signing secret) from any response - used by every route that returns a
// waba row so a future added field can't reintroduce a leak by accident.
function maskWaba(waba) {
  if (!waba) return null;
  const { access_token_encrypted, forward_secret, ...rest } = waba;
  return { ...rest, has_forward_secret: !!forward_secret, forward_secret_last4: forward_secret ? forward_secret.slice(-4) : null };
}

// --- Overview / KPIs ---
router.get('/overview', asyncHandler(async (req, res) => {
  const [{ rows: clientCounts }, { rows: msgToday }, { rows: failedOnboardings }, templateCategoryChanges, paymentProblems] = await Promise.all([
    pool.query(`select status, count(*)::int as count from clients group by status`),
    pool.query(`select coalesce(sum(messages_sent), 0)::int as sent, coalesce(sum(messages_received), 0)::int as received
                from usage_logs where date = current_date`),
    pool.query(`select count(*)::int as count from wabas where status = 'failed'`),
    messageTemplatesRepo.countRecentCategoryChanges(pool),
    paymentProblem.listOpen(),
  ]);

  res.json({
    clientsByStatus: clientCounts,
    messagesToday: msgToday[0],
    failedOnboardings: failedOnboardings[0].count,
    templateCategoryChanges,
    paymentProblems,
  });
}));

// --- Onboarding queue: anyone not yet fully active ---
router.get('/onboarding-queue', supportOrFull, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`
    select c.id, c.name, c.email, c.status as client_status, c.created_at,
           s.status as subscription_status, s.plan,
           w.status as waba_status, w.quality_rating
    from clients c
    left join lateral (
      select * from subscriptions where client_id = c.id order by created_at desc limit 1
    ) s on true
    left join lateral (
      select * from wabas where client_id = c.id order by created_at desc limit 1
    ) w on true
    where c.status != 'active'
    order by c.created_at desc
  `);

  const withStuckStep = rows.map((r) => {
    let stuckAt = 'signup';
    if (r.client_status === 'pending_setup') stuckAt = 'awaiting_payment';
    else if (r.client_status === 'payment_confirmed' && (!r.waba_status || r.waba_status === 'failed')) stuckAt = 'awaiting_whatsapp_connection';
    else if (r.waba_status === 'connecting') stuckAt = 'whatsapp_connection_in_progress';
    return { ...r, stuck_at: stuckAt };
  });

  res.json(withStuckStep);
}));

// --- WABA health monitor across all tenants ---
router.get('/wabas', supportOrFull, asyncHandler(async (req, res) => {
  const rows = await wabasRepo.listAllWithClient();
  res.json(rows.map(maskWaba));
}));

// --- Rich client detail: client + subscription + waba + templates + audit trail ---
router.get('/clients/:id', asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const client = await clientsRepo.findById(pool, id);
  if (!client) return res.status(404).json({ error: 'Not found' });

  const [subscription, waba, templates, auditTrail, apiKeys, hubApiActivity, hubApiRejections, failedSendRows, mmDeliveryByRoute, payment_problem] = await Promise.all([
    subscriptionsRepo.findByClientId(pool, id),
    wabasRepo.findByClientId(id),
    messageTemplatesRepo.listByClientId(pool, id),
    auditLogRepo.list({ clientId: id, limit: 50 }),
    apiKeysRepo.listByClientId(pool, id),
    // Which of this client's own API keys actually sent what, and when -
    // previously the only way to answer this was correlating
    // messages.sent_at against api_keys.last_used_at by hand (see migration
    // 090_messages_api_key_id.js's header comment for the real investigation
    // that surfaced this gap, 2026-11-11).
    chatsRepo.listRecentApiSends(pool, id, 20),
    // Requests Wasi refused before Meta (migration 112) - the other half of
    // "why did their integration fail?".
    apiRejectionsRepo.listRecent(pool, id, 30),
    // Sends Meta (or the send path) failed, grouped by template + error, so
    // "why did their campaign fail" is one glance (admin-failed-sends-summary.md).
    chatsRepo.failedSendsSummary(pool, id, 7),
    // Marketing template delivery by route, last 30 days: checks Meta's
    // "more reach" claim on this client's own data (marketing-messages-api.md).
    chatsRepo.marketingDeliveryByRoute(pool, id, 30),
    paymentProblem.forClientOrNull(id),
  ]);
  const failedSends = failedSendRows.map((r) => ({
    ...r,
    explanation: describeMessageFailure({ metaErrorCode: r.meta_error_code, errorReason: r.error_reason }),
  }));

  const { password_hash, ...safeClient } = client;

  res.json({ client: safeClient, subscription, waba: waba && { ...maskWaba(waba), payment_problem }, templates, auditTrail, apiKeys, hubApiActivity, hubApiRejections, failedSends, mmDeliveryByRoute });
}));

// --- Manual retry: re-pull phone number status from Meta for a connected WABA ---
router.post('/clients/:id/retry-provisioning', supportOrFull, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const waba = await wabasRepo.findByClientId(id);

  // PLAN.md item 25, Part B/A - these two states are structurally different
  // from both "never attempted" and "connected": Meta linked *something*
  // real on its side, but this route's own mechanism (re-pull details for
  // an already-connected number) can't act on either. Distinct, honest
  // messages instead of the generic one, which used to read identically for
  // "never even started" and "Meta actually linked it" - precisely the
  // invisible-failure pattern this item exists to close.
  if (waba?.status === 'incomplete_meta_linked') {
    return res.status(400).json({
      error: 'Meta linked this account but never handed back an authorization code to this app - there is nothing to retry from admin.',
      detail: `WABA id on file: ${waba.waba_id || 'unknown'}. The client needs to reconnect via Settings > WhatsApp.`,
    });
  }
  if (waba?.status === 'needs_manual_resolution') {
    return res.status(400).json({
      error: 'This connection needs manual resolution (multiple WhatsApp accounts or numbers were found), not a retry.',
      detail: 'Use "Resolve" on this Client Detail page to pick the correct one.',
    });
  }
  if (!waba || !waba.access_token_encrypted) {
    return res.status(400).json({ error: 'No WhatsApp connection to retry - client must complete Embedded Signup first' });
  }

  try {
    const accessToken = decrypt(waba.access_token_encrypted);
    const details = await metaClient.getPhoneNumberDetails(waba.phone_number_id, accessToken);
    const updated = await wabasRepo.upsertForClient(id, {
      display_name: details.verified_name || waba.display_name,
      quality_rating: details.quality_rating || waba.quality_rating,
      status: 'connected',
    });
    await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'retry_provisioning', target: id });
    res.json({ retried: true, waba: maskWaba(updated) });
  } catch (err) {
    res.status(502).json({ error: 'Retry failed', detail: err.message });
  }
}));

// --- Manual refresh: pull the real messaging tier from Meta right now ---
router.post('/clients/:id/refresh-messaging-tier', supportOrFull, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const waba = await wabasRepo.findByClientId(id);
  if (!waba || !waba.access_token_encrypted) {
    return res.status(400).json({ error: 'No WhatsApp connection to check - client must complete Embedded Signup first' });
  }

  const result = await messagingTierRefreshRunner.refreshOne(waba);
  if (!result.ok) {
    return res.status(502).json({ error: 'Messaging tier check failed', detail: result.reason });
  }
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'messaging_tier_refreshed', target: `${id}: ${result.tier}` });
  const updated = await wabasRepo.findByClientId(id);
  res.json({ refreshed: true, waba: maskWaba(updated) });
}));

// --- Marketing Messages API (build-docs/features/marketing-messages-api.md) ---
// Read Meta's onboarding status for this client's WABA.
router.post('/clients/:id/mm-api/check', supportOrFull, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const waba = await wabasRepo.findByClientId(id);
  if (!waba || !waba.access_token_encrypted) {
    return res.status(400).json({ error: 'No WhatsApp connection to check - client must complete Embedded Signup first' });
  }
  let status;
  try {
    status = await metaClient.getMarketingMessagesStatus(waba.waba_id, decrypt(waba.access_token_encrypted));
  } catch (err) {
    return res.status(502).json({ error: 'Marketing Messages API status check failed', detail: err.message });
  }
  await pool.query('update wabas set mm_api_status = $1, mm_api_checked_at = now() where id = $2', [status || 'NOT_RETURNED', waba.id]);
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'mm_api_status_checked', target: `${id}: ${status || 'NOT_RETURNED'}` });
  res.json({ waba: maskWaba(await wabasRepo.findByClientId(id)) });
}));

// Turn the route on or off for one client. Full admins only: it changes how
// Meta bills this client's marketing messages.
router.patch('/clients/:id/mm-api', fullOnly, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
  const waba = await wabasRepo.findByClientId(id);
  if (!waba) return res.status(400).json({ error: 'No WhatsApp connection - client must complete Embedded Signup first' });
  await pool.query('update wabas set mm_api_enabled = $1 where id = $2', [enabled, waba.id]);
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: enabled ? 'mm_api_enabled' : 'mm_api_disabled', target: `${id}: waba ${waba.waba_id}` });
  res.json({ waba: maskWaba(await wabasRepo.findByClientId(id)) });
}));

// --- Manual check: all three sendability layers plus the combined verdict
// (registration, health, the send probe, and computeSendableVerdict - see
// migration 074/075/076_wabas_*.js and sendabilityMonitorRunner.js).
// refreshOne runs the sub-checks independently and never throws past the
// pre-flight guard/a token-decrypt failure below, so `!result.ok` here means
// the check couldn't even be attempted, not that any sub-check found a
// problem - a found problem (not registered, probe denied, health blocked)
// is still a 200, visible in the returned waba's own columns
// (wabas.sendable is the combined verdict; wabas.probe_sendable is the raw
// probe result alone - see migration 076's header comment for why both
// exist). ---
router.post('/clients/:id/check-sendability', supportOrFull, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const waba = await wabasRepo.findByClientId(id);
  if (!waba || !waba.access_token_encrypted) {
    return res.status(400).json({ error: 'No WhatsApp connection to check - client must complete Embedded Signup first' });
  }

  const result = await sendabilityMonitorRunner.refreshOne(waba);
  if (!result.ok) {
    return res.status(502).json({ error: 'Sendability check failed', detail: result.reason });
  }
  await auditLogRepo.record({
    actor_type: 'admin',
    actor_id: req.adminId,
    action: 'sendability_checked_manually',
    target: `${id}: sendable=${result.verdict?.sendable} reason=${result.verdict?.reason || 'n/a'} probe_sendable=${result.probe.sendable} is_on_biz_app=${result.registration.isOnBizApp}`,
  });
  const updated = await wabasRepo.findByClientId(id);
  res.json({ checked: true, waba: maskWaba(updated) });
}));

// --- Resolve a needs_manual_resolution WABA (PLAN.md item 25, Part A) ---
// The access token from the original discovery attempt was persisted
// (encrypted) specifically so this doesn't require the client to redo
// signup - admin picks the correct candidate from connect_diagnostics,
// this route completes the connection with the SAME completion logic the
// normal client-facing route uses (wabaConnectionService.completeWabaConnection),
// just fed admin-chosen ids instead of discovered/popup-supplied ones.
router.post('/clients/:id/resolve-waba', supportOrFull, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { wabaId, phoneNumberId } = resolveWabaSchema.parse(req.body);

  const waba = await wabasRepo.findByClientId(id);
  if (!waba || waba.status !== 'needs_manual_resolution' || !waba.access_token_encrypted) {
    return res.status(400).json({ error: 'This client has no pending ambiguous WhatsApp connection to resolve.' });
  }

  const accessToken = decrypt(waba.access_token_encrypted);

  // phoneNumberId not yet known (the "multiple WABAs" case - admin has only
  // picked a WABA so far, phone numbers under it were never enumerated).
  // Look them up now: exactly one resolves immediately below; still more
  // than one means a second round-trip, same shape as the original
  // discovery response so the admin UI can reuse its own picker for it.
  let resolvedPhoneNumberId = phoneNumberId;
  if (!resolvedPhoneNumberId) {
    let phoneNumbers;
    try {
      phoneNumbers = await metaClient.listPhoneNumbers(wabaId, accessToken);
    } catch (err) {
      return res.status(502).json({ error: 'Could not look up phone numbers for this WhatsApp Business Account', detail: err.message });
    }
    if (phoneNumbers.length === 0) {
      return res.status(400).json({ error: `No phone numbers are registered under WhatsApp Business Account ${wabaId} yet.` });
    }
    if (phoneNumbers.length > 1) {
      const diagnostics = {
        ...waba.connect_diagnostics,
        reason: 'multiple_phone_numbers',
        wabaId,
        candidatePhoneNumbers: phoneNumbers.map((p) => ({ id: p.id, display_phone_number: p.display_phone_number })),
      };
      // Explicit JSON.stringify - pg does NOT auto-serialize a raw JS object
      // for a jsonb column (it applies Postgres-array-literal serialization
      // instead, which Postgres rejects as invalid JSON). This exact mistake
      // is documented in CLAUDE.md as having once wiped the production
      // template-library cache; not repeating it here. (waba.connect_diagnostics,
      // spread above, IS already a parsed object - pg's jsonb type parser
      // auto-parses on SELECT - this only applies to the outbound write.)
      await wabasRepo.upsertForClient(id, { waba_id: wabaId, status: 'needs_manual_resolution', connect_diagnostics: JSON.stringify(diagnostics) });
      return res.status(409).json({
        error: 'This WhatsApp Business Account has more than one phone number - pick one to finish.',
        code: 'needs_manual_resolution',
        reason: 'multiple_phone_numbers',
        wabaId,
        candidatePhoneNumbers: diagnostics.candidatePhoneNumbers,
      });
    }
    resolvedPhoneNumberId = phoneNumbers[0].id;
  }

  try {
    // via_coexistence isn't recoverable from connect_diagnostics (Meta's
    // FINISH event is the only signal for it, and by definition this state
    // means we never confidently resolved past that point) - passing
    // `false` here used to matter a lot (see git history), but as of
    // 2026-09-08 completeWabaConnection no longer trusts this flag as its
    // primary signal: it checks Meta's own `is_on_biz_app` for the resolved
    // phone number directly and only falls back to this flag if that
    // number can't be found in its WABA's own phone list at all (shouldn't
    // happen in practice). Confirmed live: this exact "admin resolves an
    // ambiguous Coexistence WABA" path used to hard-fail every time with
    // "Register endpoint is not available for SMB businesses" (WABA
    // 998094716164113, TNPSC Mentors) because of this hardcoded `false` -
    // that's now fixed at the source, so `false` here is inert in the
    // common case, only a defensive fallback.
    const { waba: updated, templateSync } = await completeWabaConnection(pool, id, {
      waba_id: wabaId,
      phone_number_id: resolvedPhoneNumberId,
      accessToken,
      via_coexistence: false,
    });
    await auditLogRepo.record({
      actor_type: 'admin',
      actor_id: req.adminId,
      action: 'whatsapp_resolve_waba',
      target: `${id}: waba_id ${wabaId}, phone_number_id ${resolvedPhoneNumberId}`,
    });
    res.json({ resolved: true, waba: maskWaba(updated), templateSync });
  } catch (err) {
    res.status(502).json({ error: 'Resolve failed', detail: err.message });
  }
}));

// --- Meta data-deletion requests (spec §10 compliance) ---
router.get('/data-deletion-requests', fullOnly, asyncHandler(async (req, res) => {
  res.json(await dataDeletionRequestsRepo.listPending());
}));

router.post('/data-deletion-requests/:code/complete', fullOnly, asyncHandler(async (req, res) => {
  const request = await dataDeletionRequestsRepo.markCompleted(req.params.code);
  if (!request) return res.status(404).json({ error: 'Unknown confirmation code' });
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'data_deletion_completed', target: req.params.code });
  res.json(request);
}));

// --- Audit log ---
router.get('/audit-log', asyncHandler(async (req, res) => {
  const clientId = req.query.client_id ? z.string().uuid().parse(req.query.client_id) : undefined;
  res.json(await auditLogRepo.list({ clientId, limit: 200 }));
}));

// --- Admin team management ---
router.get('/admin-users', fullOnly, asyncHandler(async (req, res) => {
  res.json(await adminUsersRepo.list());
}));

router.post('/admin-users', fullOnly, asyncHandler(async (req, res) => {
  const schema = z.object({
    name: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(8),
    role: z.enum(['super_admin', 'support', 'billing', 'platform_admin']),
  });
  const { name, email, password, role } = schema.parse(req.body);
  const password_hash = await hashPassword(password);
  const admin = await adminUsersRepo.create({ name, email, role, password_hash });
  // Creating an admin account grants durable, high-privilege access - this is
  // exactly the action that must be traceable after the fact (see migration
  // 021_audit_log_actor_ip.js's module comment for why actor_ip exists at all).
  await auditLogRepo.record({
    actor_type: 'admin',
    actor_id: req.adminId,
    action: 'admin_user_created',
    target: `${admin.id}: ${email} (${role})`,
    actor_ip: req.ip,
  });
  const loginUrl = `<a href="${process.env.APP_URL || 'http://localhost:3000'}/admin/index.html">${process.env.APP_URL || 'http://localhost:3000'}/admin</a>`;
  await sendEmail({
    to: email,
    subject: 'You’ve been added to Wasi CRM admin',
    html: `<p>${name}, you now have <strong>${role}</strong> access to the Wasi CRM admin panel.</p><p>Log in at ${loginUrl} with the email/password your admin gave you.</p>`,
  });
  res.status(201).json(admin);
}));

// --- Billing (spec §5 "Billing" row) ---
router.get('/billing/overview', billingOrFull, asyncHandler(async (req, res) => {
  const [subscriptions, plans] = await Promise.all([subscriptionsRepo.listAllWithClient(pool), plansRepo.list()]);
  const priceByPlan = Object.fromEntries(plans.map((p) => [p.id, p.price_inr]));
  const active = subscriptions.filter((s) => s.status === 'active');
  const estimatedMrr = active.reduce((sum, s) => sum + (priceByPlan[s.plan] || 0), 0);
  const byPlan = active.reduce((acc, s) => {
    acc[s.plan] = (acc[s.plan] || 0) + 1;
    return acc;
  }, {});

  res.json({
    estimatedMrr,
    activeCount: active.length,
    failedOrPendingCount: subscriptions.length - active.length,
    byPlan,
    subscriptions,
  });
}));

// Everything else under /billing (admin-billing-spec.md).
router.use('/billing', billingOrFull, require('./adminBilling'));

// --- Templates Review (spec §5 "Templates Review" row) ---
// View-only. A template's status comes from Meta only (status webhook, sync,
// the live check before a send). The old PATCH /templates/:id changed Wasi's
// copy without telling Meta, so a misclick showed a template as approved that
// Meta never approved; removed 2026-11-30
// (build-docs/features/remove-admin-template-approve.md).
const TEMPLATE_STATUSES = ['approved', 'pending', 'rejected', 'paused', 'disabled', 'pending_deletion', 'in_appeal'];

router.get('/templates', supportOrFull, asyncHandler(async (req, res) => {
  const status = TEMPLATE_STATUSES.includes(req.query.status) ? req.query.status : null;
  res.json(await messageTemplatesRepo.listAll(pool, status, req.query.categoryChanged === 'true'));
}));

// --- Support / Tickets (spec §5 "Support / Tickets" row) ---
router.get('/tickets', supportOrFull, asyncHandler(async (req, res) => {
  const status = ['open', 'in_progress', 'resolved', 'closed'].includes(req.query.status) ? req.query.status : null;
  res.json(await supportTicketsRepo.listAll(pool, status));
}));

router.patch('/tickets/:id', supportOrFull, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { status } = ticketStatusUpdateSchema.parse(req.body);
  const ticket = await supportTicketsRepo.updateStatus(pool, id, status);
  if (!ticket) return res.status(404).json({ error: 'Not found' });
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: `ticket_${status}`, target: id });
  res.json(ticket);
}));

// --- Hub API keys (build plan Phase 5) --- consuming apps (GV Mart, Sirah
// CRM, etc.) don't self-serve keys - issuing one is a Sirah-team action,
// same trust tier as creating an admin user above. Full list of keys across
// every tenant, since this is inherently a cross-tenant admin view (spec
// §6 "API keys - which app, which tenant, revoke").
router.get('/api-keys', fullOnly, asyncHandler(async (req, res) => {
  const clientId = req.query.client_id ? z.string().uuid().parse(req.query.client_id) : null;
  if (clientId) return res.json(await apiKeysRepo.listByClientId(pool, clientId));
  const { rows } = await pool.query(`
    select k.id, k.client_id, k.app_name, k.last_used_at, k.revoked_at, k.created_at, c.name as client_name
    from api_keys k join clients c on c.id = k.client_id
    where k.deleted_at is null
    order by k.created_at desc
  `);
  res.json(rows);
}));

// Raw key is returned exactly once, here - never retrievable again after
// this response, same "show once" rule as everything else that generates a
// secret in this codebase.
router.post('/api-keys', fullOnly, asyncHandler(async (req, res) => {
  const schema = z.object({ client_id: z.string().uuid(), app_name: z.string().min(1) });
  const { client_id, app_name } = schema.parse(req.body);
  const client = await clientsRepo.findById(pool, client_id);
  if (!client) return res.status(404).json({ error: 'Unknown client_id' });

  const { record, rawKey } = await apiKeysRepo.create(pool, client_id, app_name);
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'api_key_created', target: `${client_id}: ${app_name}` });
  // key_hash is internal (the lookup value requireApiKey.js hashes an
  // incoming bearer key against) - the intended secret to reveal here is
  // rawKey, given separately below; key_hash has no reason to ever leave
  // this process.
  const { key_hash, ...safeRecord } = record;
  res.status(201).json({ ...safeRecord, key: rawKey });
}));

// Bulk-issue a Hub API key for every client that doesn't already have an
// active one - the admin-panel button for onboarding the whole existing
// client base onto the CRM integration at once, not just new clients
// (the /api/clients auto-issue only covers clients created from here on).
// Idempotent by construction: a client with any non-revoked key is skipped,
// so clicking this twice (or after some clients already got one manually)
// never creates a second live key for someone who's already covered.
router.post('/api-keys/backfill', fullOnly, asyncHandler(async (req, res) => {
  const { rows: allClients } = await pool.query(`select id, name from clients order by created_at asc`);
  const { rows: withActiveKey } = await pool.query(`select distinct client_id from api_keys where revoked_at is null`);
  const haveKey = new Set(withActiveKey.map((r) => r.client_id));
  const missing = allClients.filter((c) => !haveKey.has(c.id));

  const issued = [];
  for (const client of missing) {
    const { record, rawKey } = await apiKeysRepo.create(pool, client.id, 'CRM Integration');
    await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'api_key_created', target: `${client.id}: ${record.app_name} (backfill)` });
    issued.push({ client_id: client.id, client_name: client.name, app_name: record.app_name, key: rawKey });
  }

  res.json({ issued, alreadyHadKey: allClients.length - missing.length });
}));

router.post('/api-keys/:id/revoke', fullOnly, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const schema = z.object({ client_id: z.string().uuid() });
  const { client_id } = schema.parse(req.body);
  const revoked = await apiKeysRepo.revoke(pool, id, client_id);
  if (!revoked) return res.status(404).json({ error: 'Not found, or already revoked' });
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'api_key_revoked', target: id });
  const { key_hash, ...safeRevoked } = revoked;
  res.json(safeRevoked);
}));

// Delete works on a key in any state - see apiKeysRepo.softDelete's comment.
// Soft tombstone, not a row delete, so it's a DELETE verb over an endpoint
// that never actually removes the row; that's intentional (see migration
// 034_api_key_soft_delete.js) - DELETE is still the correct HTTP semantics
// from the caller's point of view, since the key permanently leaves the list.
router.delete('/api-keys/:id', fullOnly, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const schema = z.object({ client_id: z.string().uuid() });
  const { client_id } = schema.parse(req.body);
  const deleted = await apiKeysRepo.softDelete(pool, id, client_id);
  if (!deleted) return res.status(404).json({ error: 'Not found, or already deleted' });
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'api_key_deleted', target: id });
  res.json({ ok: true });
}));

// --- Hub inbound forwarding config (build plan Phase 5) - sets
// wabas.forward_to_url/forward_events for a client's connected WABA. Was
// missing entirely until now: the columns existed (migration
// 014_hub_capability.js) and metaWebhook.js already read them, but nothing
// ever wrote them outside a test's direct repo call - this is the actual
// configuration point. Admin-provisioned, same trust tier as api-keys
// above, since a hub-connected consuming app is set up by Sirah's own
// team, not self-served. events is required (hubForwardConfigSchema),
// not defaulted - see migration 015_explicit_forward_events.js.
router.post('/clients/:id/hub-forward', supportOrFull, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { forward_to_url, events } = hubForwardConfigSchema.parse(req.body);

  const existing = await wabasRepo.findByClientId(id);
  if (!existing) return res.status(404).json({ error: 'No WABA connected for this client yet' });

  const isNewSecret = !existing.forward_secret;
  const forward_secret = existing.forward_secret || crypto.randomBytes(24).toString('hex');
  const updated = await wabasRepo.upsertForClient(id, { forward_to_url, forward_secret, forward_events: events });
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'hub_forward_configured', target: id });
  // Only a genuinely new secret (first-time setup) is ever returned raw -
  // saving the URL/events on top of an existing secret must not re-expose it.
  res.json(isNewSecret ? { ...maskWaba(updated), forward_secret } : maskWaba(updated));
}));

// Separate, explicit action - force-generates a new forward_secret even if
// one already exists, invalidating the old one immediately (deliveries
// already queued keep using their snapshotted target_secret - see migration
// 014_hub_capability.js's comment - only future deliveries are affected).
// The frontend must warn before calling this.
router.post('/clients/:id/hub-forward/regenerate-secret', fullOnly, asyncHandler(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const existing = await wabasRepo.findByClientId(id);
  if (!existing || !existing.forward_to_url) return res.status(404).json({ error: 'No hub forwarding configured for this client yet' });

  const forward_secret = crypto.randomBytes(24).toString('hex');
  const updated = await wabasRepo.upsertForClient(id, { forward_secret });
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'hub_forward_secret_regenerated', target: id });
  res.json({ ...maskWaba(updated), forward_secret });
}));

// --- Platform Overview: tenant, WABA, phone number, connection status, plan,
// connected date, in one row per client. Formerly the super-admin-only
// /api/super-admin/clients view - folded in here since there's now a single
// admin dashboard, not a separate cross-tenant one. Still queries via `pool`
// (not req.db) like the rest of this router; nothing about that changed. ---
// last_login_at and the two dormancy flags below back the "make a dormant
// client visible" fix - a client with 1,342 unanswered messages went 20
// days unnoticed because nothing here ever surfaced whether anyone was
// actually using (or responding through) the account. Computed directly
// here, not read from alert_events, so this is always live the moment the
// page loads rather than lagging alertRunner's own 5-minute tick - same two
// conditions as alertRunner.js's checkDormantNoOutbound/checkNeverLoggedIn,
// deliberately duplicated rather than shared: this is a read for display,
// that file's version is the one with real alerting/notification side
// effects, and keeping them structurally separate means a change to one
// can't accidentally suppress the other's alert.
router.get('/clients-overview', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`
    select c.id, c.name, c.email, c.status as client_status, c.tenant_slug, c.created_at as connected_date,
           c.last_login_at,
           w.waba_id, w.phone_number_id, w.status as waba_status, w.quality_rating,
           s.plan, s.status as subscription_status,
           (w.status = 'connected'
             and exists (select 1 from messages m where m.client_id = c.id and m.direction = 'in' and m.sent_at > now() - interval '7 days')
             and not exists (select 1 from messages m where m.client_id = c.id and m.direction = 'out' and m.sent_at > now() - interval '7 days')
           ) as dormant_no_outbound_7d,
           (w.status = 'connected' and c.last_login_at is null and w.verified_at is not null
             and w.verified_at < now() - interval '3 days'
           ) as never_logged_in_stale
    from clients c
    left join lateral (select * from wabas where client_id = c.id order by created_at desc limit 1) w on true
    left join lateral (select * from subscriptions where client_id = c.id order by created_at desc limit 1) s on true
    order by c.created_at desc
  `);
  res.json(rows);
}));

// --- Health per client: quality rating, restriction status, last successful
// webhook, forwarding failure count, messaging tier. The daily-check screen.
// messaging_tier/messaging_tier_checked_at now come from the real column
// (see messagingTierRefreshRunner.js) - 'unknown' means Meta was checked but
// didn't return the field, null means never checked yet; still never a
// guessed value. ---
router.get('/health', supportOrFull, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`
    select c.id as client_id, c.name as client_name, c.tenant_slug,
           w.id as waba_row_id, w.waba_id, w.status as waba_status,
           w.quality_rating, w.restriction_status,
           w.messaging_tier, w.messaging_tier_checked_at,
           w.registration_is_on_biz_app, w.registration_code_verification_status,
           w.registration_platform_type, w.registration_phone_status, w.registration_checked_at,
           w.health_status, w.health_status_checked_at,
           w.sendable, w.sendable_checked_at, w.sendable_reason,
           w.probe_sendable, w.probe_checked_at, w.probe_reason, w.probe_error_code, w.probe_error_data,
           (select max(received_at) from meta_webhook_log
             where success = true and w.id = any(waba_ids_touched)) as last_successful_webhook_at,
           (select count(*)::int from webhook_deliveries wd
             where wd.waba_id = w.id and wd.status = 'failed') as forwarding_failure_count
    from clients c
    join wabas w on w.client_id = c.id
    order by c.name asc
  `);
  res.json(rows);
}));

// --- Payment reminder audit ---
router.get('/payment-notifications', billingOrFull, asyncHandler(async (req, res) => {
  const { status, kind, clientId, limit } = req.query;
  const [rows, summary] = await Promise.all([
    paymentNotificationsRepo.list({ status, kind, clientId, limit }),
    paymentNotificationsRepo.summary(),
  ]);
  let senderConfigured = true;
  try { await clientNotifier.resolveSenderWaba(); } catch (_) { senderConfigured = false; }
  res.json({ rows, summary, senderConfigured });
}));

// Monthly schedules: "day N at hour H (India time), every month".
const scheduleCreateSchema = z.object({
  day_of_month: z.number().int().min(1).max(31),
  send_hour: z.number().int().min(0).max(23).default(10),
});

router.get('/payment-notifications/schedules', billingOrFull, asyncHandler(async (req, res) => {
  res.json(await paymentReminderSchedulesRepo.list());
}));

router.post('/payment-notifications/schedules', billingOrFull, asyncHandler(async (req, res) => {
  const body = scheduleCreateSchema.parse(req.body);
  const schedule = await paymentReminderSchedulesRepo.create({ ...body, created_by: req.adminId });
  await auditLogRepo.record({
    actor_type: 'admin', actor_id: req.adminId, action: 'payment_reminder_schedule_created',
    target: `day ${body.day_of_month} @ ${body.send_hour}:00 IST`,
  });
  res.status(201).json(schedule);
}));

router.patch('/payment-notifications/schedules/:id', billingOrFull, asyncHandler(async (req, res) => {
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  const existing = await paymentReminderSchedulesRepo.findById(req.params.id);
  const schedule = existing && await paymentReminderSchedulesRepo.update(existing, billingRules.planEdit(existing, { enabled }));
  if (!schedule) return res.status(404).json({ error: 'Schedule not found' });
  await auditLogRepo.record({
    actor_type: 'admin', actor_id: req.adminId, action: enabled ? 'payment_reminder_schedule_enabled' : 'payment_reminder_schedule_disabled',
    target: `day ${schedule.day_of_month} @ ${schedule.send_hour}:00 IST`,
  });
  res.json(schedule);
}));

router.delete('/payment-notifications/schedules/:id', billingOrFull, asyncHandler(async (req, res) => {
  const ok = await paymentReminderSchedulesRepo.remove(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Schedule not found' });
  await auditLogRepo.record({
    actor_type: 'admin', actor_id: req.adminId, action: 'payment_reminder_schedule_deleted', target: req.params.id,
  });
  res.status(204).end();
}));

// Sends the payment reminder now to everyone reminderAudience includes.
// Outward-facing, so the UI gates it behind an explicit confirm and this
// route refuses without { confirm: true }. Sequential, with a per-client
// failure boundary; every attempt (including a failed one) is logged.
// schedule_id: this makes up for that date's missed run, which is then done.
router.post('/payment-notifications/send-reminders', billingOrFull, asyncHandler(async (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Send requires { "confirm": true }.' });
  const scheduleId = z.string().uuid().nullish().parse(req.body.schedule_id);
  const schedule = scheduleId ? await paymentReminderSchedulesRepo.findById(scheduleId) : null;
  if (scheduleId && !schedule) return res.status(404).json({ error: 'Schedule not found' });

  const { included, left_out: leftOut } = await reminderAudience.forRun();
  const missed = schedule && billingRules.missedOn(schedule);
  if (missed) await paymentReminderSchedulesRepo.update(schedule, billingRules.planMissedDone(schedule, missed));
  const { sent, failed, skipped } = await paymentReminderRunner.remindAll(included, { trigger: 'manual_bulk', triggeredBy: req.adminId });
  const summary = `${sent} sent, ${failed} failed, ${leftOut.length + skipped} left out`;
  if (missed) await paymentReminderSchedulesRepo.recordSummary(schedule.id, summary);
  await auditLogRepo.record({
    actor_type: 'admin', actor_id: req.adminId, action: 'payment_reminders_bulk_sent',
    target: missed ? `${summary} (instead of the missed ${missed})` : summary,
  });
  res.json({ total: included.length, sent, failed, left_out: leftOut.length + skipped });
}));

// Backs the Health Monitor's "Alerts are not configured" banner -
// alertingConfig.js is the single source of truth this and index.js's
// startup warning both read, so they can never disagree. Pure env var
// presence check, no DB.
router.get('/alerting-status', asyncHandler(async (req, res) => {
  const status = getAlertingConfigStatus();
  res.json({ ...status, resendConfigured: status.resendConfigured || await emailReady() });
}));

// Admin-only "Send test alert" - bypasses alert_events entirely (no row
// written, real or fake) so a test click never clutters the real alert
// history or gets picked up as "already open" by alertRunner.js's own
// dedup logic. Calls alertNotifier.notify() directly with a synthetic,
// clearly-labeled alert and relays its real per-channel result - including
// Resend's or Meta's exact error text - back to the admin UI, rather than
// a bare success/failure toast.
router.post('/alerts/test', fullOnly, asyncHandler(async (req, res) => {
  const result = await alertNotifier.notify({
    alert_type: 'test_alert',
    severity: 'info',
    message: `Test alert, sent manually from the admin panel by admin ${req.adminId} to verify alerting is configured correctly.`,
    details: { triggeredBy: req.adminId, at: new Date().toISOString() },
  });
  res.json(result);
}));

// --- Volume: sends per client per day ---
router.get('/volume', supportOrFull, asyncHandler(async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
  const { rows } = await pool.query(
    `select u.client_id, c.name as client_name, u.date, u.messages_sent, u.messages_received, u.conversations_billed
     from usage_logs u
     join clients c on c.id = u.client_id
     where u.date >= current_date - $1::int
     order by u.date desc, c.name asc`,
    [days]
  );
  res.json(rows);
}));

// --- Statistics/Analytics: trend data for the admin Statistics view.
// Read-only aggregation over tables that already exist (messages, clients,
// webhook_deliveries, api_keys) - no new tables. `days` follows the same
// clamped rolling-window convention as /volume above, for consistency.
// Days are India time (chart-placement.md rule 9): the session time zone is
// UTC, so bare date_trunc/::date put anything before 05:30 IST on the
// previous day. Dates are returned as 'YYYY-MM-DD' text so the Node driver
// can't shift them through the server's own clock. Message volume reads
// messages, not usage_logs: usage_logs dates are UTC and also feed plan
// usage, so its write path is deliberately left alone. ---
const IST_DAY = (col) => `to_char((${col} at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD')`;
const IST_FROM = `(((now() at time zone 'Asia/Kolkata')::date - $1::int)::timestamp at time zone 'Asia/Kolkata')`;
router.get('/stats', supportOrFull, asyncHandler(async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);

  const [
    { rows: messageVolume },
    { rows: clientGrowth },
    { rows: webhookByStatus },
    { rows: webhookDaily },
    { rows: apiKeyTotals },
    { rows: apiKeyDaily },
    { rows: apiKeyActivity },
  ] = await Promise.all([
    pool.query(
      `select ${IST_DAY('sent_at')} as date,
              count(*) filter (where direction = 'out')::int as messages_sent,
              count(*) filter (where direction = 'in')::int as messages_received
       from messages where sent_at >= ${IST_FROM}
       group by 1 order by 1 asc`,
      [days]
    ),
    pool.query(
      `select ${IST_DAY('created_at')} as date, count(*)::int as new_clients
       from clients where created_at >= ${IST_FROM}
       group by 1 order by 1 asc`,
      [days]
    ),
    pool.query(
      `select status, count(*)::int as count from webhook_deliveries
       where created_at >= ${IST_FROM}
       group by status`,
      [days]
    ),
    pool.query(
      `select ${IST_DAY('created_at')} as date,
              count(*) filter (where status = 'delivered')::int as delivered,
              count(*) filter (where status = 'failed')::int as failed
       from webhook_deliveries where created_at >= ${IST_FROM}
       group by 1 order by 1 asc`,
      [days]
    ),
    pool.query(
      `select count(*) filter (where revoked_at is null and deleted_at is null)::int as active,
              count(*) filter (where revoked_at is not null and deleted_at is null)::int as revoked,
              count(*) filter (where deleted_at is not null)::int as deleted
       from api_keys`
    ),
    pool.query(
      `select ${IST_DAY('created_at')} as date, count(*)::int as keys_issued
       from api_keys where created_at >= ${IST_FROM} and deleted_at is null
       group by 1 order by 1 asc`,
      [days]
    ),
    // Most recently active keys, for a "which client/app is actually using
    // the Hub API" list that links into that client's detail page.
    pool.query(
      `select k.client_id, c.name as client_name, k.app_name, k.last_used_at
       from api_keys k join clients c on c.id = k.client_id
       where k.deleted_at is null and k.last_used_at is not null
       order by k.last_used_at desc limit 10`
    ),
  ]);

  res.json({
    days,
    messageVolume,
    clientGrowth,
    webhookDeliveries: { byStatus: webhookByStatus, daily: webhookDaily },
    apiKeys: { totals: apiKeyTotals[0], daily: apiKeyDaily, recentActivity: apiKeyActivity },
  });
}));

// --- Failures: failed sends with Meta error codes, webhook_deliveries in
// terminal failed state ---
router.get('/failures/sends', supportOrFull, asyncHandler(async (req, res) => {
  const authOnly = req.query.auth_only === 'true';
  const { rows } = await pool.query(
    `select m.id, m.client_id, c.name as client_name, m.chat_id, m.body, m.error_reason, m.meta_error_code, m.sent_at
     from messages m
     join clients c on c.id = m.client_id
     where m.status = 'failed' and ($1::boolean = false or m.meta_error_code in (190, 10))
     order by m.sent_at desc
     limit 200`,
    [authOnly]
  );
  res.json(rows);
}));

router.get('/failures/webhook-deliveries', supportOrFull, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`
    select wd.id, wd.client_id, c.name as client_name, wd.waba_id, wd.event, wd.target_url,
           wd.attempt_count, wd.last_error, wd.created_at
    from webhook_deliveries wd
    join clients c on c.id = wd.client_id
    where wd.status = 'failed'
    order by wd.created_at desc
    limit 200
  `);
  res.json(rows);
}));

// A flow that silently stopped is the same class of problem as a dropped
// webhook - visible here for the same reason failures/sends and
// failures/webhook-deliveries are: an operator shouldn't have to query the
// DB to find out automation broke for a client (flow_events'
// 'stalled' detail carries the actual MessagingError message/code, see
// flowEngine.js's runToRest).
router.get('/failures/stalled-flows', supportOrFull, asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`
    select cfs.id, cfs.client_id, c.name as client_name, ct.name as contact_name, ct.phone as contact_phone,
           af.name as flow_name, fn.type as node_type, cfs.updated_at, fe.detail as stall_detail
    from contact_flow_state cfs
    join clients c on c.id = cfs.client_id
    join contacts ct on ct.id = cfs.contact_id
    join automation_flows af on af.id = cfs.flow_id
    left join flow_nodes fn on fn.id = cfs.current_node_id
    left join lateral (
      select detail from flow_events
      where contact_id = cfs.contact_id and flow_id = cfs.flow_id and event_type = 'stalled'
      order by created_at desc
      limit 1
    ) fe on true
    where cfs.status = 'stalled'
    order by cfs.updated_at desc
    limit 200
  `);
  res.json(rows);
}));

// --- Settings (spec §5 "Settings" row) ---
// Read-only status, never the actual secret values - this is a platform
// config health check, not a way to edit secrets from a web form.
router.get('/settings', asyncHandler(async (req, res) => {
  const plans = await plansRepo.list();
  res.json({
    meta: {
      configured: Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_CONFIG_ID),
      graphApiVersion: process.env.META_GRAPH_API_VERSION || null,
      webhookVerifyTokenSet: Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN),
    },
    razorpay: {
      configured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      webhookSecretSet: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
    },
    secrets: {
      // Matches the actual placeholder text in .env.example
      // ("...-change-before-any-real-deploy") - a prior space-vs-hyphen
      // mismatch here meant this always reported "Rotated" even on a
      // freshly-cloned dev environment that never touched these values.
      jwtSecretIsDefault: /change-me|change.before/.test(process.env.JWT_SECRET || ''),
      serverSecretIsDefault: /change-me|change.before/.test(process.env.SERVER_SECRET || ''),
    },
    plans,
  });
}));

// Meta Official Template Library (wasi-master-plan.md §2b) - admin-facing
// refresh controls. GET /status is read-only (last refresh time, whether
// it errored, cached entry count); POST /refresh does the real Meta fetch
// synchronously and returns the result inline, same "await it, no queue"
// shape as every other admin-triggered action in this file - an admin
// clicking "Refresh Catalog" expects to see the outcome, not poll for it.
router.get('/template-library/meta/status', supportOrFull, asyncHandler(async (req, res) => {
  const meta = await metaTemplateLibraryRepo.getRefreshMeta(pool);
  const cached = await metaTemplateLibraryRepo.listCached(pool, { includeParameterized: true });
  res.json({
    last_refreshed_at: meta?.last_refreshed_at || null,
    last_refresh_entry_count: meta?.last_refresh_entry_count ?? null,
    last_refresh_error: meta?.last_refresh_error || null,
    cached_total_count: cached.length,
    cached_zero_variable_count: cached.filter((e) => (e.body_params || []).length === 0).length,
  });
}));

router.post('/template-library/meta/refresh', fullOnly, asyncHandler(async (req, res) => {
  try {
    const count = await metaTemplateLibraryRefreshRunner.refreshNow();
    await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'meta_template_library_refreshed', target: `${count} entries` });
    res.json({ ok: true, entry_count: count });
  } catch (err) {
    res.status(502).json({ error: 'Refresh failed', detail: err.message });
  }
}));

module.exports = router;
