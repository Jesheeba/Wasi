// Inbound media (build-docs/features/partner-api-fixes.md #4). Meta sends a
// media id with every customer photo, video, voice note, document or sticker;
// it is stored in messages.media so GET /api/v1/messages/{id}/media can fetch
// the file later (Meta keeps it about 30 days). Meta's id stays internal: the
// forwarded webhook gets only what a partner needs to show and fetch it.
const MEDIA_KINDS = ['image', 'video', 'audio', 'document', 'sticker'];

function inboundMedia(msg) {
  const kind = msg?.type;
  if (!MEDIA_KINDS.includes(kind)) return null;
  const m = msg[kind];
  if (!m?.id) return null;
  return {
    kind,
    id: String(m.id),
    mime_type: m.mime_type || null,
    sha256: m.sha256 || null,
    filename: m.filename || null,
    caption: m.caption || null,
  };
}

function publicMedia(media) {
  return { kind: media.kind, mime_type: media.mime_type, filename: media.filename, caption: media.caption };
}

module.exports = { inboundMedia, publicMedia, MEDIA_KINDS };
