// The WhatsApp business profile (about, description, ...), read live from
// Meta and updated on Meta. One implementation for the Settings screen
// (routes/onboarding.js) and the setup assistant's cards (setupAgent.js).
const wabasRepo = require('../repositories/wabasRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const metaClient = require('../utils/metaClient');
const { decrypt } = require('../utils/encryption');

class BusinessProfileError extends Error {
  constructor(status, message, detail) { super(message); this.status = status; this.detail = detail; }
}

async function connectedWaba(clientId) {
  const waba = await wabasRepo.findByClientId(clientId);
  return waba && waba.status === 'connected' && waba.access_token_encrypted ? waba : null;
}

// Fetched live on every call, not cached: a client also edits it in WhatsApp
// Manager, so a cached copy would just be another way to show stale state.
async function getProfile(clientId) {
  const waba = await connectedWaba(clientId);
  if (!waba) return { connected: false };
  try {
    const data = await metaClient.getBusinessProfile(waba.phone_number_id, decrypt(waba.access_token_encrypted));
    // Meta wraps the single profile object in a one-element "data" array.
    return { connected: true, profile: data?.data?.[0] || null };
  } catch (err) {
    throw new BusinessProfileError(502, 'Could not fetch business profile', err.message);
  }
}

// `parsed` is businessProfileUpdateSchema output. Trimmed again and blank
// keys dropped as a backstop: a stray empty string must never overwrite real
// data on a live profile.
async function updateProfile(clientId, parsed) {
  const fields = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (Array.isArray(value)) {
      if (value.length) fields[key] = value;
    } else if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) fields[key] = trimmed;
    } else if (value !== undefined && value !== null) {
      fields[key] = value;
    }
  }
  const waba = await connectedWaba(clientId);
  if (!waba) throw new BusinessProfileError(400, 'No connected WhatsApp number for this client');
  if (!Object.keys(fields).length) throw new BusinessProfileError(400, 'No fields to update');
  try {
    await metaClient.updateBusinessProfile(waba.phone_number_id, decrypt(waba.access_token_encrypted), fields);
  } catch (err) {
    throw new BusinessProfileError(502, 'Could not update business profile', err.message);
  }
  await auditLogRepo.record({
    actor_type: 'client',
    actor_id: clientId,
    action: 'business_profile_updated',
    target: `${clientId}: ${Object.keys(fields).join(', ')}`,
  });
  return { fields: Object.keys(fields) };
}

module.exports = { getProfile, updateProfile, BusinessProfileError };
