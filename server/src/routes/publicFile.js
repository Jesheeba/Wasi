// Public page for a PDF sent on Instagram (build-docs/features/instagram-comment-rule-files.md).
// Instagram opens a raw PDF through a facebook.com redirect and only downloads it, so people
// get a link to this page. No login: the link itself is the key (file id + signature).
const crypto = require('crypto');
const { Router } = require('express');
const { pool } = require('../db/pool');
const objectStorage = require('../utils/objectStorage');
const { asyncHandler } = require('../utils/asyncHandler');

const LINK_SECONDS = 6 * 60 * 60; // the page can stay open while someone reads
const signature = (id) => crypto.createHmac('sha256', String(process.env.SERVER_SECRET)).update(`public-file:${id}`).digest('hex').slice(0, 32);
const publicFileUrl = (id) => `${String(process.env.APP_URL || '').replace(/\/+$/, '')}/f/${id}.${signature(id)}`;
const fileTitle = (name) => String(name || '').replace(/\.pdf$/i, '').replace(/[-_\s]+/g, ' ').trim() || 'Your PDF';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const page = ({ title, from, body }) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(from ? `PDF from @${from}` : 'PDF')}">
<style>
*{box-sizing:border-box}body{margin:0;background:#eef1ef;color:#17231d;font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:12px;padding:10px 16px;background:#fff;border-bottom:1px solid #d5dcd8}
header div{flex:1;min-width:0}h1{margin:0;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
p{margin:0;font-size:13px;color:#4a5a51}
a.download{flex:none;min-height:44px;display:inline-flex;align-items:center;padding:0 18px;border-radius:10px;background:#0f5c42;color:#fff;font-weight:600;text-decoration:none}
a.download:focus-visible{outline:3px solid #c39a3b;outline-offset:2px}
main{max-width:900px;margin:0 auto;padding:12px}.page a{position:absolute}.page{position:relative;margin:0 0 12px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.18);display:flex;align-items:center;justify-content:center}
canvas{display:block;width:100%;height:auto}
header img{flex:none;width:32px;height:32px}footer{padding:8px 16px 28px;text-align:center;font-size:14px;color:#4a5a51}footer a{color:#0f5c42;font-weight:600}
</style><link rel="icon" href="/img/favicon-32.png"></head><body>${body}
<footer>Shared with <a href="/" rel="noopener">Wasi</a>, WhatsApp and Instagram automation for business</footer></body></html>`;

const router = Router();
router.get('/:token', asyncHandler(async (req, res) => {
  const [id, sig = ''] = String(req.params.token).split('.');
  const good = /^[0-9a-f-]{36}$/.test(id) && /^[0-9a-f]{32}$/.test(sig) && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(signature(id)));
  const file = good ? (await pool.query(
    `select f.file_name, f.storage_path,
       (select a.username from ig_accounts a where a.client_id = f.client_id and a.status = 'active' order by a.connected_at limit 1) as username
     from ig_files f where f.id = $1 and f.kind = 'file'`, [id])).rows[0] : null;
  res.set('Cache-Control', 'no-store');
  if (!file) return res.status(404).send(page({ title: 'File not found', body: '<header><img src="/img/wasi-mark.svg" alt="Wasi"><div><h1>File not found</h1><p>This link is not valid any more. Ask the business to send it again.</p></div></header>' }));
  const url = await objectStorage.signedUrl(file.storage_path, LINK_SECONDS);
  const title = fileTitle(file.file_name);
  if (req.query.download) return res.redirect(302, `${url}&download=${encodeURIComponent(file.file_name)}`);
  return res.send(page({ title, from: file.username, body: `<header><img src="/img/wasi-mark.svg" alt="Wasi"><div><h1>${esc(title)}</h1><p>${file.username ? `@${esc(file.username)} · ` : ''}<span id="status" role="status">Opening the PDF...</span></p></div>
<a class="download" href="?download=1">Download</a></header>
<main id="pages" data-url="${esc(url)}"></main><script type="module" src="/marketing/pdf-viewer.js"></script>` }));
}));

module.exports = { router, page, publicFileUrl, fileTitle };
