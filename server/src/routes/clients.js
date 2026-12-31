const crypto = require('crypto');
const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const clientsRepo = require('../repositories/clientsRepo');
const apiKeysRepo = require('../repositories/apiKeysRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const renewalCheck = require('../services/renewalCheck');
const featureGrants = require('../services/featureGrants');
const { UNPAID_CLEARED } = require('../services/unpaidCountdown');
const { inTransaction } = require('../utils/transaction');
const { istDate } = require('../utils/istDate');
const { asyncHandler } = require('../utils/asyncHandler');
const { uuid, clientCreateSchema, clientUpdateSchema } = require('../utils/validate');
const { hashPassword } = require('../utils/auth');
const { slugify } = require('../utils/slug');
const { requireAdminRole } = require('../middleware/requireAdminAuth');

const router = Router();

const APP_URL = process.env.APP_URL || 'http://localhost:3000';

// Role policy, same decision as routes/admin.js: client visibility, creation
// and status management is routine support/operational work; resetting a
// client's login password and deleting a client outright are the two most
// destructive actions on this router (credential issuance and irreversible
// data loss, respectively), restricted to the full-access roles; marking a
// client paid/unpaid is billing policy.
const supportOrFull = requireAdminRole('super_admin', 'platform_admin', 'support');
const billingOrFull = requireAdminRole('super_admin', 'platform_admin', 'billing');
const fullOnly = requireAdminRole('super_admin', 'platform_admin');

// clientsRepo.findById/create/update already exclude password_hash from
// what they select/return (see clientsRepo.js) - this is now a no-op
// safety net, not the only guard.
const omitPasswordHash = ({ password_hash, ...safe }) => safe;

// Base64 rather than hex so a 12-char result carries more entropy per
// character; strip the punctuation base64 can introduce so it stays easy
// to read/type back if handed over verbally.
function generatePassword() {
  return crypto.randomBytes(9).toString('base64').replace(/[+/=]/g, '').slice(0, 12);
}

router.get('/', supportOrFull, asyncHandler(async (req, res) => {
  res.json((await clientsRepo.list(pool)).map(omitPasswordHash));
}));

router.get('/:id', supportOrFull, asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const client = await clientsRepo.findById(pool, req.params.id);
  if (!client) return res.status(404).json({ error: 'Not found' });
  res.json(omitPasswordHash(client));
}));

// Admin-created client. Unlike self-signup (routes/auth.js's /register), an
// admin only supplies name/email - no tenant_slug (auto-derived from name,
// same collision-suffix loop /register uses) and no password is required
// (auto-generated if omitted). The plaintext password is returned exactly
// once in this response, never stored or logged, so the admin can hand it
// to the client immediately.
router.post('/', supportOrFull, asyncHandler(async (req, res) => {
  const data = clientCreateSchema.parse(req.body);

  const existing = await clientsRepo.findByEmail(pool, data.email);
  if (existing) return res.status(409).json({ error: 'An account with this email already exists' });

  let tenant_slug = data.tenant_slug;
  if (!tenant_slug) {
    const baseSlug = slugify(data.name) || 'client';
    tenant_slug = baseSlug;
    let suffix = 1;
    while (await clientsRepo.slugExists(pool, tenant_slug)) {
      tenant_slug = `${baseSlug}-${suffix++}`;
    }
  }

  const temporaryPassword = data.password || generatePassword();
  const password_hash = await hashPassword(temporaryPassword);

  const client = await clientsRepo.create(pool, {
    name: data.name,
    email: data.email,
    tenant_slug,
    status: data.status,
    password_hash,
    contact_person_name: data.contact_person_name,
    contact_phone: data.contact_phone,
    company_details: data.company_details,
    developer_name: data.developer_name,
    developer_phone: data.developer_phone,
    developer_email: data.developer_email,
    integration_requirements: data.integration_requirements,
    additional_notes: data.additional_notes,
  });

  // Every client gets a Hub API key (build plan Phase 5) at creation time,
  // not as a separate manual step - so their CRM/dev team can integrate
  // (POST /api/v1/messages, /api/v1/templates) from day one. Same
  // "generate, hash, persist only the hash, return raw key once" contract
  // as the manual /api/admin/api-keys route; see apiKeysRepo.js.
  const { record: apiKeyRecord, rawKey: apiKey } = await apiKeysRepo.create(pool, client.id, 'CRM Integration');
  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'api_key_created', target: `${client.id}: ${apiKeyRecord.app_name} (auto, on client creation)` });

  res.status(201).json({
    ...omitPasswordHash(client),
    temporaryPassword,
    loginUrl: `${APP_URL}/index.html`,
    apiKey,
  });
}));

// Admin-triggered reset for an EXISTING client (e.g. they're locked out and
// have no working forgot-password email flow available). Same contract as
// creation's temporary password: generated here, hashed before it touches
// clientsRepo.update, returned in plaintext exactly once in this response,
// never stored or logged anywhere. Deliberately its own route rather than a
// field on PATCH - clientUpdateSchema has no password_hash column to set
// (see validate.js) and this should never be reachable by silently including
// a password in an otherwise-unrelated update.
router.post('/:id/reset-password', fullOnly, asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const existing = await clientsRepo.findById(pool, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });

  const temporaryPassword = generatePassword();
  const password_hash = await hashPassword(temporaryPassword);
  const client = await clientsRepo.update(pool, req.params.id, { password_hash });
  await clientsRepo.bumpTokenVersion(pool, req.params.id);

  await auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action: 'client_password_reset', target: `${client.id}: ${client.email}` });

  res.json({ ...omitPasswordHash(client), temporaryPassword, loginUrl: `${APP_URL}/index.html` });
}));

// Real, previously-existing gap: this route never wrote an audit_log entry
// at all - the only automatic clients.status transition anywhere in this
// codebase (razorpayWebhook.js's pending_setup -> payment_confirmed) is
// logged, but every MANUAL admin status change (including suspend/
// reactivate - the "Service" toggle in admin) was silently untracked.
// Fixed alongside this feature since it directly matters here: an admin
// flipping Service off/on is exactly the kind of action that needs a paper
// trail (see this feature's own visible-not-just-reachable requirement for
// pending suspensions).
router.patch('/:id', supportOrFull, asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const data = clientUpdateSchema.parse(req.body);
  const { existing, client } = await inTransaction((db) => updateClient(db, req.params.id, data));
  if (!client) return res.status(404).json({ error: 'Not found' });

  if (data.status && data.status !== existing.status) {
    await auditLogRepo.record({
      actor_type: 'admin', actor_id: req.adminId,
      action: 'client_status_changed',
      target: `${client.id}: ${existing.status} -> ${data.status}`,
    });
    if (existing.payment_status === 'unpaid' && client.payment_status === 'paid') {
      const since = existing.payment_marked_unpaid_at ? ` (unpaid since ${istDate(existing.payment_marked_unpaid_at)})` : '';
      await auditLogRepo.record({
        actor_type: 'admin', actor_id: req.adminId, action: 'unpaid_countdown_cleared',
        target: `${client.id}: Service was switched on, so the Unpaid countdown stopped${since}`,
      });
    }
  }
  for (const channel of ['instagram', 'whatsapp']) {
    const enabled = data[`${channel}_enabled`];
    if (enabled === undefined || enabled === existing[`${channel}_enabled`]) continue;
    await auditLogRepo.record({
      actor_type: 'admin', actor_id: req.adminId,
      action: `${channel}_${enabled ? 'enabled' : 'disabled'}`, target: client.id,
    });
    // An admin's own choice replaces free days from a coupon.
    if (channel === 'instagram') await featureGrants.closeForClient(client.id);
  }

  res.json(omitPasswordHash(client));
}));

// The client row is locked first, so a payment or the hourly check at the same
// moment is either fully seen or waits. Returns { existing, client } (before, after).
async function updateClient(db, id, data) {
  const existing = await clientsRepo.lockById(db, id);
  if (!existing) return {};

  // activated_at is set exactly once, the moment status genuinely
  // transitions TO 'active' - this is the "date they started using the
  // application" the payment reminder's monthly cycle anchors to
  // (paymentReminderRunner.js). Never overwritten on a later active-again
  // transition (e.g. reactivated after a suspension) - the original
  // activation date stays the billing-cycle anchor, not a reset one.
  const fields = { ...data };
  if (data.status === 'active' && existing.status !== 'active' && !existing.activated_at) {
    fields.activated_at = new Date().toISOString();
  }
  // A manual status change always supersedes whatever the auto-suspend
  // mechanism was tracking - an admin explicitly setting status here (to
  // ANY value, not just back to active) means this client is no longer in
  // the auto-suspend flow's territory, so it shouldn't later auto-reactivate
  // them based on a stale flag.
  if (data.status) {
    fields.auto_suspended_for_nonpayment = false;
  }
  // Turning an account on by hand moves it to offline billing: the renewal
  // check (renewal-check.md) would otherwise suspend it again within the hour.
  if (data.status === 'active') await renewalCheck.stopChecking(db, id);
  // So does the Unpaid countdown (admin-billing-spec.md B2).
  if (data.status === 'active' && existing.status !== 'active') Object.assign(fields, UNPAID_CLEARED);
  // Any switch is newer than an earlier Paid, which can then not be put back.
  if (data.status && data.status !== existing.status) fields.paid_undo = null;

  return { existing, client: await clientsRepo.update(db, id, fields) };
}

// The "Paid"/"Unpaid" toggle (admin UI) - separate from the generic status
// PATCH above since it has its own side effects beyond a raw column set
// (starting/clearing the nonpayment countdown, and auto-reactivating
// Service if THIS mechanism, not an unrelated manual suspension, was what
// suspended it - see auto_suspended_for_nonpayment's own comment above and
// in migration 068).
router.post('/:id/payment-status', billingOrFull, asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const paid = z.boolean().parse(req.body.paid);
  const { client, unchanged } = await inTransaction(async (db) => {
    const existing = await clientsRepo.lockById(db, req.params.id);
    if (!existing) return {};
    if (paid) return { client: await renewalCheck.markPaidOffline(db, existing) };
    // Pressed twice, Unpaid keeps the first date (admin-billing-spec.md B5).
    if (existing.payment_status === 'unpaid' && existing.payment_marked_unpaid_at) return { client: existing, unchanged: true };
    return {
      client: await clientsRepo.update(db, req.params.id, {
        payment_status: 'unpaid', payment_marked_unpaid_at: new Date().toISOString(),
        payment_warning_sent_at: null, payment_last_step_day: 0, payment_told_at: null, paid_confirmed_on: null, paid_undo: null,
      }),
    };
  });
  if (!client) return res.status(404).json({ error: 'Not found' });
  if (unchanged) return res.json(omitPasswordHash(client));

  await auditLogRepo.record({
    actor_type: 'admin', actor_id: req.adminId,
    action: paid ? 'client_marked_paid' : 'client_marked_unpaid',
    target: `${client.id}: ${client.name}`,
  });

  res.json(omitPasswordHash(client));
}));

// NOTE: deletes cascade to every tenant table for this client (contacts, chats,
// messages, everything). Fine for a dev scaffold - a real admin panel needs a
// soft-delete/confirmation gate before this ships.
router.delete('/:id', fullOnly, asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const deleted = await clientsRepo.remove(pool, req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Not found' });
  res.status(204).send();
}));

module.exports = router;
