// Sends a WhatsApp template message FROM Wasi's own platform WABA TO one of
// Wasi's own clients - payment reminders, suspension warnings, suspension
// notices. Deliberately a separate module from alertNotifier.js, not a
// shared helper: alertNotifier sends internal-ops alerts to Wasi's own
// staff by repurposing whichever client's WABA happens to be connected
// (harmless there - nothing external ever sees it). This module reaches an
// EXTERNAL client, who would see the message arrive from a *different*
// Wasi client's business identity if the same "any connected WABA" shortcut
// were reused here - confusing, a quality-rating risk to an uninvolved
// third party, and a policy risk (see this file's env var comment below).
// PAYMENT_REMINDER_WABA_ID is therefore its own, separate config, expected
// to point at Wasi's own dedicated WABA once one exists - never at
// ALERT_WABA_ID's borrowed client number.
const metaClient = require('../utils/metaClient');
const wabasRepo = require('../repositories/wabasRepo');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const { decrypt } = require('../utils/encryption');
const contactsRepo = require('../repositories/contactsRepo');
const chatsRepo = require('../repositories/chatsRepo');
const { pool } = require('../db/pool');

class ClientNotifyError extends Error {}

// The number to message: the client's own contact_phone if one is on file,
// otherwise the WhatsApp number connected to their WABA (display_phone_number,
// e.g. "+91 99522 70424"). Returned as digits only, which is what Meta's
// `to` field expects. Null if neither exists.
async function resolveRecipientPhone(client) {
  if (client.contact_phone) return client.contact_phone;
  const waba = await wabasRepo.findByClientId(client.id);
  const digits = (waba?.display_phone_number || '').replace(/\D/g, '');
  return digits || null;
}

// Every billing message is sent FROM the Wasi Demo Client's WABA - by direct
// instruction, that account is Wasi's own sender identity. The default is that
// client's connected WABA, so a deployed server works with no extra config;
// PAYMENT_REMINDER_WABA_ID, when set, overrides it (to move the sender to a
// different Wasi-owned WABA later). Never falls back to any other client's WABA.
const WASI_SENDER_CLIENT_ID = process.env.DEV_CLIENT_ID || '00000000-0000-0000-0000-000000000001';

async function resolveSenderWaba() {
  const overrideId = process.env.PAYMENT_REMINDER_WABA_ID;
  const waba = overrideId
    ? await wabasRepo.findByWabaId(overrideId)
    : await wabasRepo.findByClientId(WASI_SENDER_CLIENT_ID);
  // Status, not just "has a token": a disconnected/failed row must never be
  // used as the sender (BUILD_PLAN 3.18). Callers that resolve a WABA by "has
  // a token" instead of "is connected" are the actual defect.
  if (!waba || waba.status !== 'connected' || !waba.access_token_encrypted) {
    throw new ClientNotifyError(overrideId
      ? 'PAYMENT_REMINDER_WABA_ID does not match a connected WABA.'
      : 'The Wasi Demo Client has no connected WhatsApp account to send from.');
  }
  return waba;
}

// Is this WABA the one resolveSenderWaba would send from?
function isSenderWaba(waba) {
  const overrideId = process.env.PAYMENT_REMINDER_WABA_ID;
  return overrideId ? waba.waba_id === overrideId : waba.client_id === WASI_SENDER_CLIENT_ID;
}

// Records the sent message in the sender account's (Wasi Demo Client's) own
// chat inbox, as an outbound message to the recipient, so it is visible on the
// Demo client's dashboard like any other send. Delivery/read then update on
// that message for free: metaWebhook's handleStatuses already updates
// messages by meta_message_id for the WABA's client. Best-effort - the
// message has already gone out, so a bookkeeping failure here must never be
// reported as a failed send. Phone is stored digits-only, the same format
// inbound webhooks use, so a client's reply lands in the same chat.
async function mirrorToSenderInbox(waba, client, to, templateName, metaMessageId) {
  try {
    const phone = String(to).replace(/\D/g, '');
    const contact = await contactsRepo.upsertByPhone(pool, waba.client_id, { phone, name: client.name });
    const chat = await chatsRepo.findOrCreateByContact(pool, waba.client_id, contact);
    const message = await chatsRepo.insertOutboundPending(pool, waba.client_id, chat.id, `[template: ${templateName}]`);
    await chatsRepo.markSent(pool, waba.client_id, message.id, metaMessageId);
  } catch (err) {
    console.error(`clientNotifier: sent ${templateName} to ${client.name} but could not record it in the sender inbox:`, err.message);
  }
}

// name/bodyParams describe an already-approved WhatsApp template (see this
// feature's 3 candidate templates, held for review - Part C). `language` is
// no longer a caller-supplied/defaulted field (see the real bug this fix
// closes, below) - it is always resolved from the template's own local row.
// Every caller in this feature is best-effort by design (a reminder/warning
// that fails to send should never abort the runner's tick for every other
// client) - callers catch and log, this function just throws with a clear
// reason so the caller's log line says something real.
//
// Real bug, fixed (same class as apiV1Messages.js/broadcastRunner.js/
// flowEngine.js): this used to accept a `language` option defaulting to
// 'en_US', and its one caller (paymentNotificationService.sendAndLog) never
// passed one - so every billing WhatsApp send (reminder/warning/suspension)
// was sent as 'en_US' regardless of what language the template is actually
// approved under. Resolved the same way as the other fixes: look up the
// real local row (scoped to the sender WABA's own client, since that is
// whose template this is - never the recipient client's) and use its
// `language` column. No local row means there is no reasonable language to
// guess, so this throws a clear local reason instead of attempting a send
// that would fail against Meta anyway, less specifically.
async function sendTemplateToClient(client, { name, bodyParams = {} }) {
  const to = await resolveRecipientPhone(client);
  if (!to) {
    throw new ClientNotifyError(`${client.name} (${client.id}) has no contact_phone and no connected WhatsApp number on file - nothing to send to.`);
  }

  const waba = await resolveSenderWaba();

  const template = await messageTemplatesRepo.findByNameAndClient(pool, waba.client_id, name);
  if (!template) {
    throw new ClientNotifyError(`Template "${name}" not found locally for the sender WABA's client - cannot determine its real approved language to send correctly.`);
  }

  const accessToken = decrypt(waba.access_token_encrypted);
  // Returns Meta's message id (wamid) so the caller can log it and match
  // later delivered/read webhooks back to this send.
  const metaMessageId = await metaClient.sendTemplateMessage(waba.phone_number_id, accessToken, to, {
    name,
    language: template.language,
    components: metaClient.buildNamedBodyComponents(bodyParams),
  });
  await mirrorToSenderInbox(waba, client, to, name, metaMessageId);
  return metaMessageId;
}

module.exports = { sendTemplateToClient, resolveRecipientPhone, resolveSenderWaba, isSenderWaba, mirrorToSenderInbox, ClientNotifyError };
