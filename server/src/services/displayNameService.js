// WhatsApp display name: read it live, request a change, finish it after
// Meta approves (build-docs/features/display-name-change.md).
//
// Only numbers that are NOT also on the WhatsApp Business app can be changed
// here: finishing a change means re-registering the number, and Meta refuses
// /register for those ("Register endpoint is not available for SMB
// businesses", seen live 2026-09-08). Unknown counts as "on the app" - the
// safe direction, since a wrong /register call is the one thing that hurts.
const crypto = require('crypto');
const { pool } = require('../db/pool');
const wabasRepo = require('../repositories/wabasRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const metaClient = require('../utils/metaClient');
const { decrypt } = require('../utils/encryption');

const FINISH_WINDOW_DAYS = 14;

class DisplayNameError extends Error {
  constructor(status, message, detail) { super(message); this.status = status; this.detail = detail; }
}

const sameName = (a, b) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase() === String(b || '').trim().replace(/\s+/g, ' ').toLowerCase();
const digits = (v) => String(v || '').replace(/\D/g, '');
const tokenOf = (waba) => decrypt(waba.access_token_encrypted);

function metaDetail(err) {
  const m = err.metaError;
  return m && (m.error_user_title || m.error_user_msg) ? [m.error_user_title, m.error_user_msg].filter(Boolean).join(' - ') : err.message;
}

// Approved but not yet re-registered since that approval.
function needsFinish(waba) {
  return waba.display_name_decision === 'APPROVED' && Boolean(waba.display_name_decided_at)
    && (!waba.display_name_reregistered_at || new Date(waba.display_name_reregistered_at) < new Date(waba.display_name_decided_at));
}

function view(waba, meta) {
  const onBusinessApp = meta.is_on_biz_app === false ? false : true;
  const finish = needsFinish(waba);
  return {
    connected: true,
    name: meta.verified_name || waba.display_name || null,
    nameStatus: meta.name_status || null,
    pendingName: meta.new_display_name || null,
    pendingStatus: meta.new_name_status || null,
    onBusinessApp,
    editable: !onBusinessApp,
    requested: waba.display_name_requested || null,
    decision: waba.display_name_decision || null,
    rejectionReason: waba.display_name_rejection_reason || null,
    decidedAt: waba.display_name_decided_at || null,
    needsFinish: finish && !onBusinessApp,
    finishBy: finish ? new Date(new Date(waba.display_name_decided_at).getTime() + FINISH_WINDOW_DAYS * 86400000).toISOString() : null,
    error: waba.display_name_error || null,
  };
}

async function connectedWaba(clientId) {
  const waba = await wabasRepo.findByClientId(clientId);
  if (!waba || waba.status !== 'connected' || !waba.access_token_encrypted) {
    throw new DisplayNameError(409, 'Connect your WhatsApp number first.');
  }
  return waba;
}

async function liveStatus(waba) {
  try {
    return await metaClient.getDisplayNameStatus(waba.phone_number_id, tokenOf(waba));
  } catch (err) {
    throw new DisplayNameError(502, 'Could not load the display name from WhatsApp', metaDetail(err));
  }
}

// Also stores the live name, so other screens stop showing a placeholder.
async function getDisplayName(clientId) {
  const waba = await connectedWaba(clientId);
  const meta = await liveStatus(waba);
  if (meta.verified_name && meta.verified_name !== waba.display_name) {
    await pool.query('update wabas set display_name = $1 where id = $2', [meta.verified_name, waba.id]);
  }
  return view(waba, meta);
}

async function requestChange(clientId, name, actor) {
  const waba = await connectedWaba(clientId);
  const meta = await liveStatus(waba);
  if (meta.is_on_biz_app !== false) {
    throw new DisplayNameError(409, 'This number also uses the WhatsApp Business app. Change the name in the app: Settings > Business tools > Profile.');
  }
  if (sameName(name, meta.verified_name)) throw new DisplayNameError(400, 'That is already your display name.');
  if (meta.new_name_status === 'PENDING_REVIEW' && sameName(name, meta.new_display_name)) {
    throw new DisplayNameError(400, 'This name is already waiting for Meta\'s review.');
  }
  try {
    await metaClient.requestDisplayNameChange(waba.phone_number_id, tokenOf(waba), name);
  } catch (err) {
    throw new DisplayNameError(502, 'WhatsApp did not accept the new name', metaDetail(err));
  }
  const { rows } = await pool.query(
    `update wabas set display_name_requested = $1, display_name_decision = 'PENDING', display_name_rejection_reason = null,
       display_name_decided_at = null, display_name_error = null where id = $2 returning *`,
    [name, waba.id]
  );
  await auditLogRepo.record({ ...actor, action: 'display_name_requested', target: `${clientId}: ${waba.phone_number_id} -> ${name}` });
  return view(rows[0], { ...meta, new_display_name: name, new_name_status: 'PENDING_REVIEW' });
}

// Re-registers the number so an approved name goes live. Claims the work
// atomically first, so a webhook retry and a button click can't both run it.
async function finishChange(wabaRowId) {
  const { rows } = await pool.query(
    `update wabas set display_name_reregistered_at = now(), display_name_error = null
      where id = $1 and status = 'connected' and display_name_decision = 'APPROVED' and display_name_decided_at is not null
        and (display_name_reregistered_at is null or display_name_reregistered_at < display_name_decided_at)
      returning *`,
    [wabaRowId]
  );
  const waba = rows[0];
  if (!waba) return { finished: false, reason: 'nothing_to_finish' };

  const fail = async (message) => {
    await pool.query('update wabas set display_name_reregistered_at = null, display_name_error = $1 where id = $2', [message, waba.id]);
    await auditLogRepo.record({ actor_type: 'system', actor_id: null, action: 'display_name_finish_failed', target: `${waba.client_id}: ${waba.phone_number_id}: ${message}`.slice(0, 500) });
    console.error(`displayNameService: finishing the name change failed for waba ${waba.id}: ${message}`);
    return { finished: false, reason: 'failed', error: message };
  };

  let token;
  let meta;
  try {
    token = tokenOf(waba);
    meta = await metaClient.getDisplayNameStatus(waba.phone_number_id, token);
  } catch (err) {
    return fail(`Could not check the number with WhatsApp: ${metaDetail(err)}`);
  }
  if (meta.is_on_biz_app !== false) return fail('This number also uses the WhatsApp Business app, so it can\'t be re-registered from Wasi.');

  // Wasi registered the number with a random PIN it never kept, so set a new
  // one first. Meta is retiring the PIN for some numbers; if setting it fails,
  // still try /register and report that error if it is refused too.
  const pin = String(crypto.randomInt(100000, 1000000));
  let pinError = null;
  try {
    await metaClient.setTwoStepPin(waba.phone_number_id, token, pin);
  } catch (err) {
    pinError = metaDetail(err);
  }
  try {
    await metaClient.registerPhoneNumber(waba.phone_number_id, token, pin);
  } catch (err) {
    return fail(`WhatsApp refused to re-register the number: ${metaDetail(err)}${pinError ? ` (setting a new PIN also failed: ${pinError})` : ''}`);
  }

  let name = waba.display_name_requested;
  try {
    const after = await metaClient.getDisplayNameStatus(waba.phone_number_id, token);
    name = after.verified_name || name;
  } catch { /* the stored requested name is good enough */ }
  if (name) await pool.query('update wabas set display_name = $1 where id = $2', [name, waba.id]);
  await auditLogRepo.record({ actor_type: 'system', actor_id: null, action: 'display_name_finished', target: `${waba.client_id}: ${waba.phone_number_id} -> ${name || '?'}` });
  return { finished: true, name };
}

async function finishForClient(clientId) {
  const waba = await connectedWaba(clientId);
  const result = await finishChange(waba.id);
  if (result.reason === 'nothing_to_finish') throw new DisplayNameError(409, 'There is no approved name waiting to be finished.');
  if (!result.finished) throw new DisplayNameError(502, 'Could not finish the name change', result.error);
  return getDisplayName(clientId);
}

// phone_number_name_update webhook. Payload shape confirmed by live captures
// in production audit_log (2026-11-26/27): {display_phone_number, decision,
// requested_verified_name, rejection_reason} with rejection_reason "NONE"
// as a string. Returns the waba row to finish automatically, or null: only
// when the approved name is the one requested from Wasi. A name changed
// elsewhere (WhatsApp Manager) gets the "Finish" button instead, so Wasi
// never resets a PIN the client may have set themselves without being asked.
// Never calls Meta itself: the webhook must answer quickly.
async function recordDecision(waba, value) {
  const decision = typeof value?.decision === 'string' ? value.decision.toUpperCase() : null;
  if (!decision) return null;
  if (waba.display_phone_number && value.display_phone_number && digits(waba.display_phone_number) !== digits(value.display_phone_number)) return null;
  const requested = typeof value.requested_verified_name === 'string' ? value.requested_verified_name.trim() : null;
  const askedFromWasi = Boolean(requested && waba.display_name_requested && sameName(requested, waba.display_name_requested));
  const reason = value.rejection_reason && value.rejection_reason !== 'NONE' ? String(value.rejection_reason) : null;
  // Idempotent: Meta redelivers, and DEFERRED repeats (seen live, 3 times).
  const { rows } = await pool.query(
    `update wabas set display_name_decision = $2, display_name_rejection_reason = $3,
       display_name_requested = coalesce($4, display_name_requested), display_name_decided_at = now()
      where id = $1 and (display_name_decision is distinct from $2 or display_name_requested is distinct from coalesce($4, display_name_requested))
      returning *`,
    [waba.id, decision, reason, requested]
  );
  return decision === 'APPROVED' && askedFromWasi && rows[0] ? rows[0] : null;
}

module.exports = { getDisplayName, requestChange, finishChange, finishForClient, recordDecision, needsFinish, DisplayNameError, FINISH_WINDOW_DAYS };
