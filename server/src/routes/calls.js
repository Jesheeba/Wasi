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
const chatsRepo = require('../repositories/chatsRepo');
const { pool } = require('../db/pool');
const { canSendFreeform } = require('../services/messagingService');
const callingAccess = require('../utils/callingAccess');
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

// Plain words for Meta's calling errors (codes from Meta's Calling docs).
const CALL_ERRORS = {
  138006: 'The customer has not allowed calls from you, or withdrew it. Ask them first.',
  138037: 'The calling limit for this number has been reached. Try again later.',
  // Seen on production 2026-12-08 when switching calling on for a number
  // that is also in the WhatsApp Business app (Coexistence).
  141000: 'WhatsApp calling works only on numbers that use the Cloud API alone. This number is also in the WhatsApp Business app, so WhatsApp does not allow calling on it. Customers can still call it in the WhatsApp Business app.',
};

function metaDetail(err) {
  const known = CALL_ERRORS[err.metaError?.code];
  if (known) return known;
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
  if (req.clientWhatsapp === false) return res.json([]); // switched off: nobody can answer it here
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
  if (call.direction !== 'inbound') return res.status(409).json({ error: 'This is an outgoing call.', status: call.status });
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
  // A call we placed: the customer answered and the audio is up. Meta needs
  // no accept for these; Meta's ACCEPTED status may already have set it.
  if (call.direction === 'outbound') {
    if (!isClaimer(call, req)) return res.status(409).json({ error: 'This is not your call.', status: call.status });
    if (call.status === 'in_progress') return res.json({ id: call.id, status: 'in_progress' });
    const done = await whatsappCallsRepo.markOutboundAnswered(req.db, req.clientId, { id: call.id });
    if (!done) return res.status(409).json({ error: 'This call has ended.', status: call.status });
    return res.json({ id: call.id, status: 'in_progress' });
  }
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
  if (call.direction !== 'inbound') return res.status(409).json({ error: 'Use hang up to cancel an outgoing call.', status: call.status });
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
  // An outgoing call can also be cancelled while it rings.
  const live = call.direction === 'outbound' ? ['ringing', 'connecting', 'in_progress'] : ['connecting', 'in_progress'];
  if (!live.includes(call.status)) {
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
  let end;
  if (call.direction === 'outbound' && call.status !== 'in_progress') {
    // Never picked up: cancelled, or the audio could not be set up.
    end = reason === 'connection_failed'
      ? { status: 'failed', reason: 'Call did not connect (network)' }
      : { status: 'missed', reason: 'Cancelled before the customer answered' };
  } else {
    const failed = reason === 'connection_failed' || call.status === 'connecting';
    end = failed ? { status: 'failed', reason: 'Call did not connect (network)' } : { status: 'completed', reason: 'Hung up' };
  }
  await whatsappCallsRepo.markEnded(req.db, req.clientId, call.id, end);
  res.json({ id: call.id, status: end.status, ...(warning ? { warning } : {}) });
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
      callback: calling.callback_permission_status || 'DISABLED',
      agentsCanCall: c.waba.calling_agents_can_call === true,
      restrictions: calling.restrictions?.restrictions_list || [],
      coexistence: c.waba.registration_is_on_biz_app !== false,
    });
  } catch (err) {
    res.status(502).json({ error: 'Could not read calling settings from WhatsApp.', detail: metaDetail(err) });
  }
}));

// One setting per request: { enabled } (calling on the number), { callback }
// (callback permission, phase 2) or { agentsCanCall } (Wasi's own switch).
const settingsSchema = z.union([
  z.object({ enabled: z.boolean() }).strict(),
  z.object({ callback: z.boolean() }).strict(),
  z.object({ agentsCanCall: z.boolean() }).strict(),
]);
function auditActor(req) {
  return {
    actor_type: req.actorType === 'team_member' ? 'team_member' : 'client',
    actor_id: req.actorType === 'team_member' ? req.actorId : req.clientId,
  };
}
router.put('/settings', requireRole('Admin'), asyncHandler(async (req, res) => {
  const input = settingsSchema.parse(req.body || {});
  const c = await connection(req, res);
  if (!c) return;
  if ('agentsCanCall' in input) {
    // wabas is written through the privileged pool (wabasRepo), like the
    // Marketing Messages sharing switch.
    await pool.query('update wabas set calling_agents_can_call = $1 where id = $2', [input.agentsCanCall, c.waba.id]);
    await auditLogRepo.record({
      ...auditActor(req),
      action: input.agentsCanCall ? 'calling_agents_can_call_on' : 'calling_agents_can_call_off',
      target: `${req.clientId}: ${c.waba.phone_number_id}`,
    });
    return res.json({ agentsCanCall: input.agentsCanCall });
  }
  if ('callback' in input) {
    await req.commitAndRelease();
    try {
      await metaClient.setCallbackPermission(c.waba.phone_number_id, c.token, input.callback);
    } catch (err) {
      return res.status(502).json({ error: 'WhatsApp did not change the call back setting.', detail: metaDetail(err) });
    }
    await auditLogRepo.record({
      ...auditActor(req),
      action: input.callback ? 'whatsapp_calling_callback_enabled' : 'whatsapp_calling_callback_disabled',
      target: `${req.clientId}: ${c.waba.phone_number_id}`,
    });
    return res.json({ callback: input.callback ? 'ENABLED' : 'DISABLED' });
  }
  const { enabled } = input;
  await req.commitAndRelease();
  try {
    await metaClient.setCallingStatus(c.waba.phone_number_id, c.token, enabled);
  } catch (err) {
    return res.status(502).json({ error: enabled ? 'WhatsApp did not turn on calling for this number.' : 'WhatsApp did not turn off calling.', detail: metaDetail(err) });
  }
  await auditLogRepo.record({
    ...auditActor(req),
    action: enabled ? 'whatsapp_calling_enabled' : 'whatsapp_calling_disabled',
    target: `${req.clientId}: ${c.waba.phone_number_id}`,
  });
  res.json({ status: enabled ? 'ENABLED' : 'DISABLED' });
}));

// ---------- phase 2: the business calls the customer (whatsapp-calling-phase2.md) ----------

function limitReason(action, label) {
  const hit = (action?.limits || []).find((l) => Number(l.current_usage) >= Number(l.max_allowed));
  if (!hit) return `WhatsApp does not allow ${label} right now.`;
  const period = { PT24H: 'today', P7D: 'this week' }[hit.time_period] || 'for now';
  return `Limit reached: ${hit.max_allowed} ${label} ${period}.`;
}

// What this person can do in this chat now: call, ask permission, or why
// neither. Meta's own answer, read live (it is the source of truth).
router.get('/permission', anyRole, asyncHandler(async (req, res) => {
  const chatId = uuid.safeParse(req.query.chat_id);
  if (!chatId.success) return res.status(400).json({ error: 'chat_id is required' });
  const chat = await chatsRepo.findById(req.db, req.clientId, chatId.data);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  const c = await connection(req, res);
  if (!c) return;
  const canPlace = callingAccess.canPlaceCalls(req, c.waba);
  const windowOpen = await canSendFreeform(req.db, req.clientId, chat.id);
  const base = { enabled: true, canPlace, windowOpen, permission: { status: 'unknown', expiresAt: null } };
  if (!chat.phone) return res.json({ ...base, call: { allowed: false, reason: 'This chat has no phone number.' }, request: { allowed: false, reason: 'This chat has no phone number.' } });
  if (!canPlace) return res.json({ ...base, call: { allowed: false, reason: callingAccess.NOT_ALLOWED }, request: { allowed: false, reason: callingAccess.NOT_ALLOWED } });
  await req.commitAndRelease();
  let data;
  let calling;
  try {
    // The setting first: while calling is not switched on (Meta's status is
    // NOT_SET or DISABLED) Meta refuses the permission read with 138000, so
    // that read is only made once calling is on. The browser hides the
    // Call button when it is off.
    calling = await metaClient.getCallingSettings(c.waba.phone_number_id, c.token);
    if (calling.status !== 'ENABLED') {
      const off = { allowed: false, reason: 'Voice calls are off for your WhatsApp number. An Owner or Admin can switch them on in Settings > WhatsApp > Voice calls.' };
      return res.json({ ...base, enabled: false, call: off, request: off });
    }
    data = await metaClient.getCallPermission(c.waba.phone_number_id, c.token, chat.phone);
  } catch (err) {
    return res.status(502).json({ error: 'Could not check call permission with WhatsApp.', detail: metaDetail(err) });
  }
  const status = data.permission?.status || 'no_permission';
  const exp = data.permission?.expiration_time ?? data.permission?.expiration ?? null;
  const action = (name) => (data.actions || []).find((a) => a.action_name === name);
  const startAction = action('start_call');
  const requestAction = action('send_call_permission_request');
  const granted = status === 'temporary' || status === 'permanent';

  let call;
  if (!granted) call = { allowed: false, reason: 'The customer has not allowed calls yet.' };
  else if (startAction && startAction.can_perform_action === false) call = { allowed: false, reason: limitReason(startAction, 'calls') };
  else call = { allowed: true };

  let request;
  if (granted) request = { allowed: false, reason: 'The customer already allows calls.' };
  else if (!windowOpen) request = { allowed: false, reason: 'You can ask only within 24 hours of the customer\'s last message.' };
  else if (requestAction && requestAction.can_perform_action === false) request = { allowed: false, reason: limitReason(requestAction, 'call requests') };
  else request = { allowed: true };

  res.json({
    ...base,
    permission: { status, expiresAt: exp ? new Date(Number(exp) * 1000).toISOString() : null },
    call,
    request,
  });
}));

// Place a call. The browser sends its SDP offer; Meta's answer comes back in
// the `calls` webhook and is read by this browser from GET /:id.
const outboundSchema = z.object({
  chat_id: z.string().uuid(),
  sdp: z.string().min(10).max(20000).refine((v) => v.trimStart().startsWith('v=0'), 'Not a valid SDP offer'),
});
router.post('/outbound', anyRole, asyncHandler(async (req, res) => {
  const { chat_id: chatId, sdp } = outboundSchema.parse(req.body || {});
  const chat = await chatsRepo.findById(req.db, req.clientId, chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  if (!chat.phone) return res.status(400).json({ error: 'This chat has no phone number to call.' });
  const c = await connection(req, res);
  if (!c) return;
  if (!callingAccess.canPlaceCalls(req, c.waba)) return res.status(403).json({ error: callingAccess.NOT_ALLOWED });
  const actor = await actorFor(req);
  if (await whatsappCallsRepo.findLiveCallForActor(req.db, req.clientId, actor)) {
    return res.status(409).json({ error: 'You are already on a call.' });
  }
  const row = await whatsappCallsRepo.insertOutbound(req.db, {
    clientId: req.clientId, wabaId: c.waba.id, chatId: chat.id, contactId: chat.contact_id || null,
    phone: chat.phone, name: chat.name || chat.phone, offerSdp: sdp, actor,
  });
  if (!row) return res.status(409).json({ error: 'Someone is already calling this customer.' });
  // Commit the claim before the Meta call, and don't hold a connection.
  await req.commitAndRelease();
  let metaCallId;
  try {
    metaCallId = await metaClient.startCall(c.waba.phone_number_id, c.token, chat.phone, sdp);
  } catch (err) {
    req.db = await req.reacquireDb();
    await whatsappCallsRepo.markEnded(req.db, req.clientId, row.id, { status: 'failed', reason: `WhatsApp did not place the call: ${metaDetail(err)}` });
    // A 5xx answer rolls the tenant transaction back; commit the end first.
    await req.commitAndRelease();
    return res.status(502).json({ error: 'WhatsApp did not place this call.', detail: metaDetail(err) });
  }
  req.db = await req.reacquireDb();
  await whatsappCallsRepo.setOutboundCallId(req.db, req.clientId, row.id, metaCallId);
  res.status(201).json({ id: row.id, status: 'ringing' });
}));

// The live state of one call, polled by the browser on the call so it learns
// when the customer hangs up (Meta's terminate webhook). Declared after
// /settings so that path is never read as an id. No SDP.
router.get('/:id', anyRole, asyncHandler(async (req, res) => {
  const call = await loadCall(req, res);
  if (!call) return;
  res.json({
    id: call.id, direction: call.direction, status: call.status, ended_at: call.ended_at,
    duration_seconds: call.duration_seconds, end_reason: call.end_reason,
    // Meta's SDP answer for a call this person placed, so their browser can
    // finish the connection. Never to anyone else.
    ...(call.direction === 'outbound' && isClaimer(call, req) && call.answer_sdp ? { answer_sdp: call.answer_sdp } : {}),
  });
}));

module.exports = router;
