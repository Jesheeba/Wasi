// Resolves the `media id` a media-header template (IMAGE/VIDEO/DOCUMENT)
// needs at SEND time - a different Meta object than the `header_handle`
// used at template CREATION time (Resumable Upload API, see
// routes/templates.js). Shared by every send path (broadcastRunner,
// flowEngine, the one-off chat send) via messagingService.sendChatMessage,
// the single place that already holds a decrypted access token.
//
// Design (see migration 028_template_media_cache.js and the media-header
// investigation this was scoped from): a media id is reusable across many
// messages but expires 30 days after upload. Rather than persisting the
// original file ourselves (explicitly out of scope - no media library),
// Meta is the file store: before a cached id's 30-day window closes, this
// downloads the media back via GET /{media-id} and re-uploads it to mint a
// fresh id. One resolve serves an entire broadcast run AND every flow
// execution that hits the same template, not one upload per recipient/
// contact - that reuse is the whole point of caching by template_id rather
// than resolving fresh on every send.
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const metaClient = require('../utils/metaClient');
const templateMediaCacheRepo = require('../repositories/templateMediaCacheRepo');

// Refresh before the real 30-day expiry, not at the edge of it - a
// broadcast or flow send that straddles the threshold should never race a
// download against Meta actually deleting the media.
const REFRESH_THRESHOLD_MS = 25 * 24 * 60 * 60 * 1000;

const MEDIA_HEADER_TYPES = new Set(['IMAGE', 'VIDEO', 'GIF', 'DOCUMENT']);
function isMediaHeaderType(headerType) {
  return MEDIA_HEADER_TYPES.has(headerType);
}

// Single source of truth for header-media constraints - originally lived in
// routes/templates.js only; exported from here now that resolveMediaIdFromUrl
// (below) needs the same limits to validate a CRM-supplied URL, and
// routes/templates.js imports this instead of keeping its own copy.
const MEDIA_HEADER_LIMITS = {
  IMAGE: { maxBytes: 5 * 1024 * 1024, mimeTypes: { 'image/jpeg': 'image/jpeg', 'image/jpg': 'image/jpeg', 'image/png': 'image/png' } },
  VIDEO: { maxBytes: 16 * 1024 * 1024, mimeTypes: { 'video/mp4': 'video/mp4' } },
  // Meta's "gif" is an MP4 of at most 3.5MB; it shows a larger one as a video.
  GIF: { maxBytes: 3_500_000, maxMb: 3.5, mimeTypes: { 'video/mp4': 'video/mp4' } },
  DOCUMENT: { maxBytes: 100 * 1024 * 1024, mimeTypes: { 'application/pdf': 'application/pdf' } },
};

const limitMb = (limits) => limits.maxMb || Math.round(limits.maxBytes / (1024 * 1024));

// GIF headers work only through Meta's Marketing Messages API
// (build-docs/features/gif-templates.md): Marketing templates, on a number
// with that switch on. Returns why this one can't be used, or null.
function gifProblem(headerType, category, waba) {
  if (headerType !== 'GIF') return null;
  if (category !== 'Marketing') return 'GIF headers work only on Marketing templates. Use a video or image header instead.';
  if (!waba?.mm_api_enabled) return 'GIF headers need Marketing Messages, which is not switched on for this account. Ask the Wasi team to switch it on, or use a video header.';
  return null;
}

// Distinct from a Meta rejection (MessagingError 'send_failed') - this
// means the send never reached Meta at all because there was no valid media
// id to send with. messagingService wraps this as MessagingError
// 'media_resolution_failed' so every existing caller (chats route,
// broadcastRunner, flowEngine) surfaces err.message without needing to know
// this error type exists.
class MediaResolutionError extends Error {}

// What a picture really is, from its first bytes. A file name and its stated
// type can be wrong: a WebP renamed .jpg uploads fine, then Meta refuses every
// message with 131053 (build-docs/features/picture-type-check.md).
function realPictureType(buffer) {
  const text = (from, to) => buffer.toString('latin1', from, to);
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'WebP';
  if (text(0, 4) === 'GIF8') return 'GIF';
  if (text(4, 8) === 'ftyp') return /^avi[fs]$/.test(text(8, 12)) ? 'AVIF' : /^(hei|hev|mif1|msf1)/.test(text(8, 12)) ? 'HEIC' : null;
  return null;
}

// { mimeType } (the real one, so a PNG named .jpg is sent as a PNG), or { error, detail }.
function checkPicture(buffer) {
  const type = realPictureType(buffer);
  if (type?.startsWith('image/')) return { mimeType: type };
  return {
    error: 'Not a JPG or PNG picture',
    detail: `${type ? `This picture is really a ${type} file, whatever its name says.` : 'This file is not a real JPG or PNG picture.'} WhatsApp accepts only JPG and PNG. Open it, save it as JPG or PNG (renaming it is not enough), and upload it again.`,
  };
}

// Checks a header file against Meta's per-type limits. Returns
// { mimeType } when valid, or { error, detail } to send back as a 400.
// file: { mimetype, size, buffer } (a multer file). A picture's mimetype is
// corrected to its real type, which is what callers then give Meta.
function checkHeaderFile(headerType, file) {
  const limits = MEDIA_HEADER_LIMITS[headerType];
  const mimeType = limits.mimeTypes[file.mimetype];
  if (!mimeType) {
    return { error: 'Unsupported file type', detail: `${headerType} headers accept: ${Object.keys(limits.mimeTypes).join(', ')}.` };
  }
  if (file.size > limits.maxBytes) {
    return { error: 'File too large', detail: `${headerType} headers are limited to ${limitMb(limits)}MB.` };
  }
  if (headerType !== 'IMAGE') return { mimeType };
  const picture = checkPicture(file.buffer);
  if (picture.mimeType) file.mimetype = picture.mimeType;
  return picture;
}

// The two uploads a media-header template needs from the same bytes, both
// done at creation/edit time (handle lifetime is undocumented, so never
// deferred): 1) a Resumable Upload API handle, the template's
// creation-time example; 2) a standard Media API id this app sends with,
// seeded into template_media_cache by the caller once the template row
// exists. Throws on any Meta failure (err.metaError attached by graphFetch).
// Used by routes/templates.js (create + edit) and routes/apiV1Templates.js.
async function uploadTemplateHeaderMedia(waba, accessToken, headerType, file, mimeType) {
  if (!process.env.META_APP_ID) throw new Error('META_APP_ID is not configured for this environment');
  const session = await metaClient.createUploadSession(process.env.META_APP_ID, accessToken, {
    fileName: file.originalname || headerType.toLowerCase(),
    fileLength: file.size,
    fileType: mimeType,
  });
  const uploadedHandle = await metaClient.uploadFileBytes(session.id, accessToken, file.buffer);
  if (!uploadedHandle.h) throw new Error('Meta did not return an upload handle');
  const uploadedMedia = await metaClient.uploadMedia(waba.phone_number_id, accessToken, file.buffer, mimeType, file.originalname);
  return {
    handle: uploadedHandle.h,
    seededMedia: { mediaId: uploadedMedia.id, filename: headerType === 'DOCUMENT' ? (file.originalname || null) : null },
  };
}

// Downloads a caller-supplied public https file (SSRF-guarded, size- and
// type-checked against the header type) into a multer-shaped object:
// { buffer, mimetype, size, originalname }. Throws MediaResolutionError.
// label: the request field name used in error messages (headerMediaUrl for a
// template header, mediaUrl for a plain media message).
async function fetchPublicMediaFile(mediaUrl, headerType, label = 'headerMediaUrl') {
  const parsed = await assertPublicHttpsUrl(mediaUrl, label);
  const limits = MEDIA_HEADER_LIMITS[headerType];
  const tooLarge = () => new MediaResolutionError(
    `${label}'s file is too large for ${headerType.toLowerCase()} ${label === 'headerMediaUrl' ? 'headers' : 'messages'} (limit ${limitMb(limits)}MB).`
  );

  let res;
  try {
    res = await fetch(parsed, { signal: AbortSignal.timeout(15000) });
  } catch (err) {
    throw new MediaResolutionError(`Could not fetch ${label}: ${err.message}`);
  }
  if (!res.ok) {
    throw new MediaResolutionError(`${label} responded with ${res.status} ${res.statusText}.`);
  }
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength && contentLength > limits.maxBytes) throw tooLarge();
  const rawContentType = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (!limits.mimeTypes[rawContentType]) {
    throw new MediaResolutionError(
      `${label}'s Content-Type ("${rawContentType || 'unknown'}") isn't accepted for ${headerType.toLowerCase()} - expected: ${Object.keys(limits.mimeTypes).join(', ')}.`
    );
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > limits.maxBytes) throw tooLarge();
  const picture = headerType === 'IMAGE' ? checkPicture(buffer) : {};
  if (picture.error) throw new MediaResolutionError(`${label}: ${picture.detail}`);
  const originalname = decodeURIComponent(parsed.pathname.split('/').pop() || '') || null;
  return { buffer, mimetype: picture.mimeType || rawContentType, size: buffer.length, originalname };
}

// assetId (optional): points at a specific non-default asset row (see
// templateMediaCacheRepo.insertAsset / migration 030) uploaded just for one
// send - a chat message, a broadcast, a flow node - instead of the
// template's approval-time default. Omitted, this resolves the default
// exactly as before.
// cardIndex (optional, carousel templates - migration 093): which card's
// default media to resolve, instead of the template's own (null-card_index)
// default. Ignored when assetId is given - a specific asset id is already
// unambiguous about which card it belongs to.
async function resolveMediaId(db, clientId, waba, accessToken, template, assetId, cardIndex = null) {
  const cached = assetId
    ? await templateMediaCacheRepo.findAssetById(db, clientId, assetId)
    : await templateMediaCacheRepo.findByTemplateId(db, clientId, template.id, cardIndex);
  if (!cached) {
    if (assetId) {
      throw new MediaResolutionError(
        `The selected media for "${template.name}" could not be found (it may have been removed) - choose a file again before sending.`
      );
    }
    // Distinguishing "no default, but other media exists" from "nothing was
    // ever uploaded" matters: a template synced in from Meta (see
    // templateSyncService.createFromMetaSync) starts with zero cache rows
    // regardless of what's actually been uploaded through this app since -
    // "was never uploaded through this app" is simply false once at least
    // one asset exists, and was found to actively mislead someone
    // troubleshooting a template that already has usable media, just none
    // marked as the default.
    const others = (await templateMediaCacheRepo.listByTemplateId(db, clientId, template.id))
      .filter((a) => a.card_index === cardIndex);
    const label = cardIndex !== null ? `card ${cardIndex + 1} of "${template.name}"` : `"${template.name}"`;
    if (others.length > 0) {
      const list = others.map((a) => `"${a.filename || a.media_id}"`).join(', ');
      throw new MediaResolutionError(
        `${label} has no default header media set, so a plain send/broadcast has nothing to use. ` +
        `${others.length} uploaded file${others.length > 1 ? 's' : ''} already exist (${list}) - ` +
        `set one as the default, or point this send at one of them directly.`
      );
    }
    throw new MediaResolutionError(
      `${label}'s header media was never uploaded through this app - upload it before this can be sent.`
    );
  }

  const ageMs = Date.now() - new Date(cached.resolved_at).getTime();
  if (ageMs < REFRESH_THRESHOLD_MS) {
    return { mediaId: cached.media_id, filename: cached.filename };
  }

  try {
    const { url } = await metaClient.getMediaUrl(cached.media_id, accessToken);
    const { buffer, mimeType } = await metaClient.downloadMediaBytes(url, accessToken);
    const uploaded = await metaClient.uploadMedia(
      waba.phone_number_id, accessToken, buffer, mimeType, cached.filename || undefined
    );
    const updated = assetId
      ? await templateMediaCacheRepo.updateAsset(db, clientId, assetId, { mediaId: uploaded.id, filename: cached.filename })
      : await templateMediaCacheRepo.upsert(db, clientId, template.id, { mediaId: uploaded.id, filename: cached.filename, cardIndex });
    return { mediaId: updated.media_id, filename: updated.filename };
  } catch (err) {
    // Refresh failing means the cached id itself is at or past 30 days and
    // Meta no longer has it to hand back - no local copy to fall back to,
    // by design (see module comment). Rare: only reachable if a send
    // legitimately sat unresolved for the entire refresh margin, or the
    // cache row's resolved_at is stale relative to reality.
    throw new MediaResolutionError(
      `"${template.name}"'s header media could not be refreshed - its copy on Meta's side has likely expired. Re-upload the header media for this template before it can be sent. (${err.message})`
    );
  }
}

// Carousel templates (build-docs/features/carousel-templates.md) need one
// resolved media id PER CARD, not the single id every other media-header
// template needs - this loops resolveMediaId per card index rather than
// duplicating its cache/refresh logic. Card media isn't resolvable by URL
// (no resolveMediaIdFromUrl equivalent) or by a specific non-default
// asset id yet - out of scope for this feature's first build, same as a
// plain single-header template's own headerMediaAssetId support took a
// separate later pass to add.
async function resolveCarouselMediaIds(db, clientId, waba, accessToken, template) {
  const resolved = [];
  for (let i = 0; i < template.cards.length; i++) {
    resolved.push(await resolveMediaId(db, clientId, waba, accessToken, template, undefined, i));
  }
  return resolved;
}

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function inIpv4Range(ip, base, bits) {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

// Blocks the address ranges an SSRF payload would actually target: loopback,
// RFC1918 private space, link-local (which is also where cloud providers
// serve instance-metadata credentials - 169.254.169.254), and a few less
// common but still non-public blocks. Not an exhaustive IANA reservation
// list - just enough to keep a CRM-supplied "fetch this URL" from reaching
// this server's own network.
const BLOCKED_IPV4_RANGES = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

function isBlockedAddress(ip) {
  if (net.isIPv4(ip)) return BLOCKED_IPV4_RANGES.some(([base, bits]) => inIpv4Range(ip, base, bits));
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true; // link-local + unique local
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); // IPv4-mapped IPv6
    if (mapped) return isBlockedAddress(mapped[1]);
    return false;
  }
  return true; // couldn't classify it - fail closed
}

// Guards against sending this server fetching its own internal network (or
// a cloud metadata endpoint) on a CRM's behalf. Resolves the hostname itself
// rather than trusting fetch()'s own resolution, since the check has to run
// before any request goes out.
async function assertPublicHttpsUrl(rawUrl, label = 'headerMediaUrl') {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new MediaResolutionError(`"${rawUrl}" is not a valid URL.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new MediaResolutionError(`${label} must be an https:// URL.`);
  }
  let addresses;
  try {
    addresses = await dns.lookup(parsed.hostname, { all: true });
  } catch {
    throw new MediaResolutionError(`Could not resolve host "${parsed.hostname}".`);
  }
  if (addresses.some((a) => isBlockedAddress(a.address))) {
    throw new MediaResolutionError(`"${parsed.hostname}" resolves to a non-public address and can't be fetched.`);
  }
  return parsed;
}

// A CRM-supplied document/image/video URL for one send (Hub API's
// headerMediaUrl, see routes/apiV1Messages.js) - the alternative to
// resolveMediaId's asset-id lookup, for a caller that has never uploaded
// anything through this app's UI. Downloads the file itself (Meta's
// template `link` parameter is documented as less reliable than `id`, and
// every other send path here already goes through an uploaded media id -
// see the module comment), uploads it to Meta, and caches the resulting id
// as a new non-default asset so a retry of the same logical send can reuse
// it without a second fetch.
async function resolveMediaIdFromUrl(db, clientId, waba, accessToken, template, mediaUrl, filename) {
  const file = await fetchPublicMediaFile(mediaUrl, template.header_type);
  const buffer = file.buffer;
  const mimeType = MEDIA_HEADER_LIMITS[template.header_type].mimeTypes[file.mimetype];
  const resolvedFilename = template.header_type === 'DOCUMENT' ? (filename || file.originalname) : null;

  let uploaded;
  try {
    uploaded = await uploadOnce(waba, accessToken, buffer, mimeType, resolvedFilename || undefined);
  } catch (err) {
    throw new MediaResolutionError(`Could not upload headerMediaUrl's file to Meta: ${err.message}`);
  }
  // Same file already uploaded for this number (e.g. one poster to 500
  // people): reuse the id, no new asset row per recipient.
  if (!uploaded.fresh) return { mediaId: uploaded.mediaId, filename: resolvedFilename };

  const asset = await templateMediaCacheRepo.insertAsset(db, clientId, template.id, { mediaId: uploaded.mediaId, filename: resolvedFilename });
  return { mediaId: asset.media_id, filename: asset.filename };
}

// Per-number upload cache keyed by the file's SHA-256, so the same poster
// sent to many people is uploaded to Meta once, not once per recipient.
// Keyed on content, not URL: a client who overwrites poster.jpg each day still
// gets the new image. In memory only (one app process); a restart just means
// one fresh upload. Meta media ids live 30 days; reuse is capped well below.
// Concurrent sends of the same file share one in-flight upload.
const UPLOAD_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const UPLOAD_CACHE_MAX = 500;
const uploadCache = new Map();

async function uploadOnce(waba, accessToken, buffer, mimeType, filename) {
  const key = `${waba.phone_number_id}:${crypto.createHash('sha256').update(buffer).digest('hex')}`;
  const hit = uploadCache.get(key);
  if (hit && Date.now() - hit.at < UPLOAD_CACHE_TTL_MS) {
    return { mediaId: await hit.promise, fresh: false };
  }
  const entry = {
    at: Date.now(),
    promise: metaClient.uploadMedia(waba.phone_number_id, accessToken, buffer, mimeType, filename).then((r) => {
      if (!r?.id) throw new Error('Meta did not return a media id');
      return r.id;
    }),
  };
  uploadCache.delete(key);
  uploadCache.set(key, entry);
  // A failed upload must not be served to the next caller.
  entry.promise.catch(() => { if (uploadCache.get(key) === entry) uploadCache.delete(key); });
  while (uploadCache.size > UPLOAD_CACHE_MAX) uploadCache.delete(uploadCache.keys().next().value);
  return { mediaId: await entry.promise, fresh: true };
}

// A plain image/video/document message's file (Hub API `mediaUrl`): fetched
// with the same SSRF guard and type/size limits as a template header, then
// uploaded once per number via uploadOnce. kind: 'image' | 'video' | 'document'.
async function resolveMessageMediaFromUrl(waba, accessToken, kind, mediaUrl) {
  const headerType = kind.toUpperCase();
  const file = await fetchPublicMediaFile(mediaUrl, headerType, 'mediaUrl');
  const mimeType = MEDIA_HEADER_LIMITS[headerType].mimeTypes[file.mimetype];
  try {
    const uploaded = await uploadOnce(waba, accessToken, file.buffer, mimeType, file.originalname || undefined);
    return { mediaId: uploaded.mediaId, originalname: file.originalname };
  } catch (err) {
    throw new MediaResolutionError(`Could not upload mediaUrl's file to Meta: ${err.message}`);
  }
}

// Meta's send-time header parameter shape - lowercase type key, matching a
// plain media message's shape (see metaClient.sendTemplateMessage's
// `components`). `filename` is Meta-recommended (not required) for a
// document header so it displays as something other than an opaque name.
function buildMediaHeaderComponent(headerType, mediaId, filename) {
  const key = headerType.toLowerCase();
  const mediaObject = { id: mediaId };
  if (key === 'document' && filename) mediaObject.filename = filename;
  return { type: 'header', parameters: [{ type: key, [key]: mediaObject }] };
}

module.exports = {
  gifProblem,
  limitMb,
  isMediaHeaderType,
  resolveMediaId,
  resolveCarouselMediaIds,
  resolveMediaIdFromUrl,
  resolveMessageMediaFromUrl,
  _uploadCache: uploadCache,
  checkHeaderFile,
  checkPicture,
  uploadTemplateHeaderMedia,
  fetchPublicMediaFile,
  buildMediaHeaderComponent,
  MediaResolutionError,
  REFRESH_THRESHOLD_MS,
  MEDIA_HEADER_LIMITS,
  // Exported for the SSRF-guard unit tests (test/mediaHeaderService.test.js)
  // - pure and DNS-free for IP-literal input, so testable without a network.
  isBlockedAddress,
  assertPublicHttpsUrl,
};
