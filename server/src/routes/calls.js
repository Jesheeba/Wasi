// WhatsApp Calling, phase 1 (build-docs/features/whatsapp-calling.md).
// A customer calls the business number; the `calls` webhook stores it as
// ringing (routes/metaWebhook.js handleCalls). Every logged-in browser polls
// GET /ringing, and one person answers it in the browser over WebRTC:
//   answer (claim + Meta pre_accept) -> connected (Meta accept) -> hangup.
// Audio flows browser <-> Meta directly; this server only signals.
const { Router } = require('express');
const { z } = require('zod');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const wabasRepo = require('../repositories/wabasRepo');
const whatsappCallsRepo = require('../repositories/whatsappCallsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const metaClient = require('../utils/metaClient');
const { decrypt } = require('../utils/encryption');

const router = Router();
// Answering calls is inbox work: every role that can see chats.
const anyRole = requireRole('Admin', 'Manager', 'Agent');

const uuid = z.string().uuid();
// An SDP answer from the browser's RTCPeerConnection. Size-capped so a bad
// client can't store megabytes; must look like SDP (RFC 8866 starts "v=0").
const sdpSchema = z.object({
  sdp: z.string().min(10).max(20000).refine((v) => v.trimStart().startsWith('v=0'), 'Not a valid SDP answer'),
});

async function connection(req, res) {
  const waba = await wabasRepo.findByClientId(req.clientId);
  if (!waba || waba.status !== 'connected' || !waba.access_token_encrypted) {
    res.status(409).json({ error: 'Connect your WhatsApp number first.' });
    return null;
  }
  return { waba, token: decrypt(waba.access_token_encrypted) };
}

function metaDetail(err) {
  const m = err.metaError;
  if (m && (m.error_user_title || m.error_user_msg)) return [m.error_user_title, m.error_user_msg].filter(Boolean).join(' - ');
  return m?.message || err.message;
}

// The person answering, for "answered by" in the timeline. The owner has no
// team_members row: answered_by_id stays null for them (consent_events'
// actor convention).
async function actorFor(req) {
  if (req.actorType === 'team_member') {
    const { rows } = await req.db.query('select name from team_members where id = $1 and client_id = $2', [req.actorId, req.clientId]);
    return { type: 'team_member', id: req.actorId, name: rows[0]?.name || 'Team member' };
  }
  const { rows } = await req.db.query('select name from clients where id = $1', [req.clientId]);
  return { type: 'owner', id: null, name: rows[0]?.name || 'Owner' };
}

function isClaimer(call, req) {
  if (req.actorType === 'team_member') return call.answered_by_type === 'team_member' && call.answered_by_id === req.actorId;
  return call.answered_by_type === 'owner';
}

async function loadCall(req, res) {
  if (!uuid.safeParse(req.params.id).success) {
    res.status(404).json({ error: 'Call not found' });
    return null;
  }
  const call = await whatsappCallsRepo.findById(req.db, req.clientId, req.params.id);
  if (!call) {
    res.status(404).json({ error: 'Call not found' });
    return null;
  }
  return call;
}

// Calls waiting to be answered, with the SDP offer the browser needs. Also
// closes calls nobody answered whose terminate webhook never arrived.
router.get('/ringing', anyRole, asyncHandler(async (req, res) => {
  await whatsappCallsRepo.expireStale(req.db, req.clientId);
  const rows = await whatsappCallsRepo.listRinging(req.db, req.clientId);
  // A call Meta sent without an offer cannot be answered; it ends as missed.
  res.json(rows.filter((c) => c.offer_sdp));
}));

// Call history for one chat (no SDP).
router.get('/', anyRole, asyncHandler(async (req, res) => {
  const chatId = uuid.safeParse(req.query.chat_id);
  if (!chatId.success) return res.status(400).json({ error: 'chat_id is required' });
  await whatsappCallsRepo.expireStale(req.db, req.clientId);
  res.json(await whatsappCallsRepo.listByChat(req.db, req.clientId, chatId.data));
}));

router.post('/:id/answer', anyRole, asyncHandler(async (req, res) => {
  const { sdp } = sdpSchema.parse(req.body || {});
  const call = await loadCall(req, res);
  if (!call) return;
  const c = await connection(req, res);
  if (!c) return;
  const actor = await actorFor(req);
  const claimed = await whatsappCallsRepo.claimForAnswer(req.db, req.clientId, call.id, {
    sdp, actorType: actor.type, actorId: actor.id, actorName: actor.name,
  });
  if (!claimed) {
    return res.status(409).json({
      error: call.status === 'ringing' ? 'Someone else is answering this call.' : 'This call was already answered or has ended.',
      status: call.status,
    });
  }
  // Commit the claim now (so other browsers see it) and don't hold a tenant
  // connection through the Meta call.
  await req.commitAndRelease();
  try {
    await metaClient.callAction(c.waba.phone_number_id, c.token, claimed.meta_call_id, 'pre_accept', sdp);
  } catch (err) {
    req.db = await req.reacquireDb();
    await whatsappCallsRepo.releaseClaim(req.db, req.clientId, call.id);
    // A 5xx answer rolls the tenant transaction back; commit the release first.
    await req.commitAndRelease();
    return res.status(502).json({ error: 'WhatsApp did not let us answer this call.', detail: metaDetail(err) });
  }
  res.json({ id: call.id, status: 'connecting' });
}));

// The browser's WebRTC connection is up: tell Meta to accept with the same
// SDP that was pre-accepted (Meta requires them to match).
router.post('/:id/connected', anyRole, asyncHandler(async (req, res) => {
  const call = await loadCall(req, res);
  if (!call) return;
  if (call.status !== 'connecting' || !isClaimer(call, req)) {
    return res.status(409).json({ error: 'This call is not waiting for you to connect.', status: call.status });
  }
  const c = await connection(req, res);
  if (!c) return;
  await req.commitAndRelease();
  try {
    await metaClient.callAction(c.waba.phone_number_id, c.token, call.meta_call_id, 'accept', call.answer_sdp);
  } catch (err) {
    req.db = await req.reacquireDb();
    await whatsappCallsRepo.markEnded(req.db, req.clientId, call.id, { status: 'failed', reason: `WhatsApp refused to connect: ${metaDetail(err)}` });
    await req.commitAndRelease();
    metaClient.callAction(c.waba.phone_number_id, c.token, call.meta_call_id, 'terminate').catch(() => {});
    return res.status(502).json({ error: 'WhatsApp did not connect this call.', detail: metaDetail(err) });
  }
  req.db = await req.reacquireDb();
  await whatsappCallsRepo.markInProgress(req.db, req.clientId, call.id);
  res.json({ id: call.id, status: 'in_progress' });
}));

// Decline a ringing call: the customer sees it declined. Ends it for the
// whole team, not only for the person who pressed Decline.
router.post('/:id/reject', anyRole, asyncHandler(async (req, res) => {
  const call = await loadCall(req, res);
  if (!call) return;
  if (call.status !== 'ringing') return res.status(409).json({ error: 'This call is no longer ringing.', status: call.status });
  const c = await connection(req, res);
  if (!c) return;
  const actor = await actorFor(req);
  await req.commitAndRelease();
  try {
    await metaClient.callAction(c.waba.phone_number_id, c.token, call.meta_call_id, 'reject');
  } catch (err) {
    return res.status(502).json({ error: 'WhatsApp did not decline this call.', detail: metaDetail(err) });
  }
  req.db = await req.reacquireDb();
  await whatsappCallsRepo.markEnded(req.db, req.clientId, call.id, { status: 'rejected', reason: `Declined by ${actor.name}`, declinedBy: actor });
  res.json({ id: call.id, status: 'rejected' });
}));

// Hang up, or report that the browser could not connect. Only the person who
// answered, or the Owner/Admin, can end someone's call.
const hangupSchema = z.object({ reason: z.enum(['hangup', 'connection_failed']).default('hangup') });
router.post('/:id/hangup', anyRole, asyncHandler(async (req, res) => {
  const { reason } = hangupSchema.parse(req.body || {});
  const call = await loadCall(req, res);
  if (!call) return;
  if (!['connecting', 'in_progress'].includes(call.status)) {
    return res.json({ id: call.id, status: call.status });
  }
  if (!isClaimer(call, req) && !['Owner', 'Admin'].includes(req.actorRole)) {
    return res.status(403).json({ error: 'Only the person on this call can hang up.' });
  }
  const c = await connection(req, res);
  if (!c) return;
  await req.commitAndRelease();
  let warning = null;
  try {
    await metaClient.callAction(c.waba.phone_number_id, c.token, call.meta_call_id, 'terminate');
  } catch (err) {
    // The browser has already dropped the audio; record the end regardless.
    // Meta's own terminate webhook settles the final duration.
    warning = metaDetail(err);
  }
  req.db = await req.reacquireDb();
  const failed = reason === 'connection_failed' || call.status === 'connecting';
  await whatsappCallsRepo.markEnded(req.db, req.clientId, call.id, {
    status: failed ? 'failed' : 'completed',
    reason: failed ? 'Call did not connect (network)' : 'Hung up',
  });
  res.json({ id: call.id, status: failed ? 'failed' : 'completed', ...(warning ? { warning } : {}) });
}));

// ---------- calling on/off for the number (Owner/Admin) ----------
router.get('/settings', requireRole('Admin'), asyncHandler(async (req, res) => {
  const c = await connection(req, res);
  if (!c) return;
  await req.commitAndRelease();
  try {
    const calling = await metaClient.getCallingSettings(c.waba.phone_number_id, c.token);
    res.json({
      status: calling.status || 'DISABLED',
      restrictions: calling.restrictions?.restrictions_list || [],
      coexistence: c.waba.registration_is_on_biz_app !== false,
    });
  } catch (err) {
    res.status(502).json({ error: 'Could not read calling settings from WhatsApp.', detail: metaDetail(err) });
  }
}));

router.put('/settings', requireRole('Admin'), asyncHandler(async (req, res) => {
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body || {});
  const c = await connection(req, res);
  if (!c) return;
  await req.commitAndRelease();
  try {
    await metaClient.setCallingStatus(c.waba.phone_number_id, c.token, enabled);
  } catch (err) {
    return res.status(502).json({ error: enabled ? 'WhatsApp did not turn on calling for this number.' : 'WhatsApp did not turn off calling.', detail: metaDetail(err) });
  }
  await auditLogRepo.record({
    actor_type: req.actorType === 'team_member' ? 'team_member' : 'client',
    actor_id: req.actorType === 'team_member' ? req.actorId : req.clientId,
    action: enabled ? 'whatsapp_calling_enabled' : 'whatsapp_calling_disabled',
    target: `${req.clientId}: ${c.waba.phone_number_id}`,
  });
  res.json({ status: enabled ? 'ENABLED' : 'DISABLED' });
}));

// The live state of one call, polled by the browser on the call so it learns
// when the customer hangs up (Meta's terminate webhook). Declared after
// /settings so that path is never read as an id. No SDP.
router.get('/:id', anyRole, asyncHandler(async (req, res) => {
  const call = await loadCall(req, res);
  if (!call) return;
  res.json({ id: call.id, status: call.status, ended_at: call.ended_at, duration_seconds: call.duration_seconds, end_reason: call.end_reason });
}));

module.exports = router;
