// The one place that fetches a customer's photo, video, voice note, sticker or
// document from Meta, for the inbox (routes/chats.js) and the Hub API
// (routes/apiV1Messages.js). Fetched on each call, never stored by Wasi.
const { pool } = require('../db/pool');
const metaClient = require('../utils/metaClient');
const { decrypt } = require('../utils/encryption');

const KEPT_BY_META_MS = 29 * 24 * 60 * 60 * 1000; // Meta keeps a file about 30 days

function mediaError(code, message) {
  return Object.assign(new Error(message), { code });
}

// message: a messages row with id, media and sent_at.
async function fetchInboundMedia(clientId, message) {
  // messages doesn't record which number received it, and a file is only
  // readable with that number's token, so each connected one is tried.
  const { rows } = await pool.query(
    `select access_token_encrypted from wabas
      where client_id = $1 and access_token_encrypted is not null
      order by (status = 'connected') desc, created_at desc`, [clientId]);
  let lastError = new Error('no connected WhatsApp number');
  for (const waba of rows) {
    try {
      const token = decrypt(waba.access_token_encrypted);
      const { url } = await metaClient.getMediaUrl(message.media.id, token);
      const file = await metaClient.downloadMediaBytes(url, token);
      return {
        buffer: file.buffer,
        mimeType: message.media.mime_type || file.mimeType || 'application/octet-stream',
        name: message.media.filename || `${message.media.kind}-${message.id}`,
      };
    } catch (err) { lastError = err; }
  }
  console.warn(`[inboundMediaFile] download failed for message ${message.id}: ${lastError.message}`);
  if (Date.now() - new Date(message.sent_at).getTime() > KEPT_BY_META_MS) {
    throw mediaError('media_expired', 'WhatsApp no longer has this file (kept about 30 days).');
  }
  throw mediaError('media_download_failed', 'WhatsApp did not return the file. Try again in a minute.');
}

// Always an attachment: a customer's file must never render on Wasi's origin.
// res.attachment encodes non-English file names safely.
function sendMediaFile(res, file) {
  res.attachment(file.name);
  res.set('Content-Type', file.mimeType);
  res.set('Cache-Control', 'private, no-store');
  res.send(file.buffer);
}

module.exports = { fetchInboundMedia, sendMediaFile };
