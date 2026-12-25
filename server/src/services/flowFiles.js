// Files uploaded for a flow's Send Media step
// (build-docs/features/flow-media-upload.md). Stored like Instagram files:
// bytes in private storage, one ig_files row; a send gets a fresh signed link.
const multer = require('multer');
const objectStorage = require('../utils/objectStorage');
const instagram = require('./instagramService');

const MB = 1024 * 1024;
const starts = (...bytes) => (b) => bytes.every((x, i) => b[i] === x);
// WhatsApp's own limits, except PDF: WhatsApp allows 100 MB, our storage 25 MB.
const TYPES = {
  pdf: { mediaType: 'document', kind: 'file', mime: 'application/pdf', label: 'A PDF', max: 25 * MB, real: starts(0x25, 0x50, 0x44, 0x46) },
  jpg: { mediaType: 'image', kind: 'image', mime: 'image/jpeg', label: 'A photo', max: 5 * MB, real: starts(0xff, 0xd8, 0xff) },
  png: { mediaType: 'image', kind: 'image', mime: 'image/png', label: 'A photo', max: 5 * MB, real: starts(0x89, 0x50, 0x4e, 0x47) },
  mp4: { mediaType: 'video', kind: 'video', mime: 'video/mp4', label: 'A video', max: 16 * MB, real: (b) => b.toString('latin1', 4, 8) === 'ftyp' },
};
TYPES.jpeg = TYPES.jpg;
const KIND_BY_MEDIA_TYPE = { document: 'file', image: 'image', video: 'video' };

function checkFile(file) {
  if (!file?.size) return { error: 'The file is empty.' };
  const ext = String(file.originalname || '').toLowerCase().split('.').pop();
  const type = Object.hasOwn(TYPES, ext) ? TYPES[ext] : null;
  if (!type) return { error: 'Choose a PDF, a JPG or PNG photo, or an MP4 video.' };
  if (file.size > type.max) return { error: `${type.label} can be at most ${type.max / MB} MB.` };
  if (!type.real(file.buffer)) return { error: `This file is not a real .${ext} file.` };
  return { ext, kind: type.kind, mime: type.mime, mediaType: type.mediaType };
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: objectStorage.MAX_FILE_BYTES, files: 1 } }).single('file');
const parseUpload = (req, res, next) => upload(req, res, (err) => {
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Files can be at most 25 MB.' : 'Could not read the file.' });
  next();
});

async function handleUpload(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Choose a file.' });
  const checked = checkFile(req.file);
  if (checked.error) return res.status(400).json({ error: checked.error });
  if (!objectStorage.isConfigured()) return res.status(409).json({ error: 'File upload is not set up on this Wasi server yet. Use a file link instead.' });
  await req.commitAndRelease(); // the upload to storage can be slow
  try {
    const row = await instagram.storeFile(req.clientId, req.file, checked, req.actorId || null);
    return res.status(201).json({ id: row.id, name: row.file_name, mediaType: checked.mediaType, bytes: row.bytes });
  } catch (err) {
    console.error('flowFiles: storing a file failed', { clientId: req.clientId, error: err.message });
    return res.status(502).json({ error: 'Could not store the file. Please try again.' });
  }
}

// The step's file for one send: { kind, url }, an uploaded file (scoped to
// this client) or the link typed in.
async function mediaForSend(clientId, config) {
  if (!config.file_id) return { kind: KIND_BY_MEDIA_TYPE[config.media_type], url: config.media_url };
  const file = await instagram.fileForSend(clientId, config.file_id);
  if (!file) throw new Error('The file of this Send Media step no longer exists. Upload it again.');
  return { kind: file.kind, url: file.url };
}

// Activation check: null, or what is wrong with the uploaded file.
async function fileProblem(db, clientId, config) {
  const { rows: [file] } = await db.query('select kind from ig_files where client_id = $1 and id::text = $2', [clientId, String(config.file_id)]);
  if (!file) return 'The file of this step no longer exists. Upload it again.';
  return file.kind === KIND_BY_MEDIA_TYPE[config.media_type] ? null : 'The uploaded file does not match the type chosen. Upload it again.';
}

module.exports = { checkFile, parseUpload, handleUpload, mediaForSend, fileProblem };
