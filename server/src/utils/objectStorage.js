// Private file storage on Supabase Storage (decision 2026-12-12, build-docs/MEMORY.md):
// files survive a rebuilt or lost VPS and never grow the database. The bucket
// is private; readers (Meta, the CRM) only ever get a signed link that expires.
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STORAGE_BUCKET (default wasi-media).
const MAX_FILE_BYTES = 25 * 1024 * 1024;

const baseUrl = () => String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const serviceKey = () => process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const bucket = () => process.env.STORAGE_BUCKET || 'wasi-media';
const isConfigured = () => baseUrl().startsWith('https://') && Boolean(serviceKey());
const headers = (extra = {}) => ({ Authorization: `Bearer ${serviceKey()}`, apikey: serviceKey(), ...extra });
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

async function failure(res, what) {
  const text = await res.text().catch(() => '');
  let detail = text;
  try { const j = JSON.parse(text); detail = j.message || j.error || text; } catch { /* plain text */ }
  return new Error(`File storage ${what} failed (${res.status}): ${String(detail).slice(0, 200)}`);
}

// Creates the private bucket once per process; "already exists" is fine.
let bucketReady = null;
function ensureBucket() {
  if (!bucketReady) {
    bucketReady = (async () => {
      const res = await fetch(`${baseUrl()}/storage/v1/bucket`, {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: bucket(), name: bucket(), public: false, file_size_limit: MAX_FILE_BYTES }),
      });
      if (res.ok) return;
      const text = await res.text().catch(() => '');
      if (res.status === 409 || /already exists|duplicate/i.test(text)) return;
      throw new Error(`File storage bucket setup failed (${res.status}): ${text.slice(0, 200)}`);
    })().catch((err) => { bucketReady = null; throw err; });
  }
  return bucketReady;
}

async function put(path, buffer, contentType) {
  if (!isConfigured()) throw new Error('File storage is not set up on this server.');
  await ensureBucket();
  const res = await fetch(`${baseUrl()}/storage/v1/object/${bucket()}/${encodePath(path)}`, {
    method: 'POST',
    headers: headers({ 'Content-Type': contentType, 'x-upsert': 'false', 'cache-control': '3600' }),
    body: buffer,
  });
  if (!res.ok) throw await failure(res, 'upload');
}

// A link to one file that stops working after `seconds`.
async function signedUrl(path, seconds) {
  if (!isConfigured()) throw new Error('File storage is not set up on this server.');
  const res = await fetch(`${baseUrl()}/storage/v1/object/sign/${bucket()}/${encodePath(path)}`, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!res.ok) throw await failure(res, 'link');
  const { signedURL } = await res.json();
  if (!signedURL) throw new Error('File storage returned no link.');
  return `${baseUrl()}/storage/v1${signedURL.startsWith('/') ? '' : '/'}${signedURL}`;
}

module.exports = { isConfigured, put, signedUrl, MAX_FILE_BYTES };
