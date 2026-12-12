// Instagram DM files, phase B: copies media a person sent (photo, video, voice
// note, file, story that mentions the account) from Meta's expiring CDN link
// into private storage (utils/objectStorage.js), then points the event's
// attachment at the ig_files row. Runs after the webhook has answered Meta;
// tests await settle(). Privileged pool: every query names the client.
const crypto = require('crypto');
const { pool } = require('../db/pool');
const objectStorage = require('../utils/objectStorage');

const COPY_TYPES = { image: 'image', video: 'video', audio: 'audio', file: 'file', story_mention: null };
const LINK_TYPES = new Set(['share', 'ig_reel', 'reel']);
const MAX_BYTES = objectStorage.MAX_FILE_BYTES;
const MIME_EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/ogg': 'ogv',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/webm': 'weba',
  'application/pdf': 'pdf',
};
// Only Meta's own media hosts: never fetch a URL a webhook could point at our network.
const ALLOWED_HOST = /(^|\.)(fbcdn\.net|cdninstagram\.com|fbsbx\.com|facebook\.com|instagram\.com)$/i;

const LABEL = { image: 'Photo', video: 'Video', audio: 'Voice note', file: 'File', share: 'Shared post', story_mention: 'Mentioned you in a story', ig_reel: 'Reel', reel: 'Reel', ephemeral: 'View-once photo or video' };
const attachmentLabel = (list) => (Array.isArray(list) && list.length ? list.map((a) => LABEL[a.type] || 'Attachment').join(', ') : null);

// Pure: Meta's message.attachments -> what we store.
function parseAttachments(raw) {
  if (!Array.isArray(raw)) return null;
  const out = raw.filter((a) => a && typeof a.type === 'string').slice(0, 10).map((a) => {
    const url = typeof a.payload?.url === 'string' && a.payload.url.startsWith('https://') ? a.payload.url : null;
    return { type: a.type, url };
  });
  return out.length ? out : null;
}

const needsCopy = (a) => Object.prototype.hasOwnProperty.call(COPY_TYPES, a.type) && a.url && !a.fileId;

async function download(url) {
  let current = url;
  for (let hop = 0; hop < 4; hop += 1) {
    const u = new URL(current);
    if (u.protocol !== 'https:' || !ALLOWED_HOST.test(u.hostname)) throw new Error(`Not a Meta media link (${u.hostname}).`);
    const res = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { current = new URL(res.headers.get('location'), current).toString(); continue; }
    if (!res.ok) throw new Error(`Meta's media link answered ${res.status} (it may have expired).`);
    if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new Error('File is larger than 25 MB.');
    const chunks = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) { await reader.cancel(); throw new Error('File is larger than 25 MB.'); }
      chunks.push(value);
    }
    const mime = String(res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    return { buffer: Buffer.concat(chunks.map((c) => Buffer.from(c))), mime };
  }
  throw new Error('Too many redirects.');
}

function kindFor(type, mime) {
  if (COPY_TYPES[type]) return COPY_TYPES[type];
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';
  return 'file';
}

async function copyAttachments(event) {
  if (!objectStorage.isConfigured()) return;
  const list = (event.attachments || []).map((a) => ({ ...a }));
  let changed = false;
  for (const [i, a] of list.entries()) {
    if (!needsCopy(a)) continue;
    try {
      const { buffer, mime } = await download(a.url);
      const ext = MIME_EXT[mime] || 'bin';
      const path = `ig/${event.client_id}/in/${crypto.randomUUID()}.${ext}`;
      await objectStorage.put(path, buffer, mime);
      const kind = kindFor(a.type, mime);
      const { rows } = await pool.query(
        `insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes, created_by)
         values ($1, $2, $3, $4, $5, $6, 'instagram') returning id`,
        [event.client_id, path, `${LABEL[a.type] || 'Attachment'} ${i + 1}.${ext}`, mime, kind, buffer.length]
      );
      list[i] = { ...a, fileId: rows[0].id, kind };
      delete list[i].error;
    } catch (err) {
      list[i] = { ...a, error: err.message.slice(0, 200) };
    }
    changed = true;
  }
  if (changed) await pool.query('update ig_events set attachments = $3 where client_id = $1 and id = $2', [event.client_id, event.id, JSON.stringify(list)]);
}

const inFlight = new Set();
function startCopy(event) {
  if (!(event.attachments || []).some(needsCopy)) return;
  const p = copyAttachments(event)
    .catch((err) => console.error('instagram: copying attachments failed', { eventId: event.id, error: err.message }))
    .finally(() => inFlight.delete(p));
  inFlight.add(p);
}
const settle = () => Promise.all([...inFlight]);

module.exports = { parseAttachments, attachmentLabel, startCopy, settle, copyAttachments, LINK_TYPES, ALLOWED_HOST };
