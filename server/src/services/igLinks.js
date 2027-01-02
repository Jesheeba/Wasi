// Counts who opened a link in an Instagram message (build-docs/features/instagram-link-clicks.md).
// The button carries <APP_URL>/l/<id>, which sends the person on to the real address.
// Rule for all of it: counting never costs anybody the message or the link.
const crypto = require('crypto');
const { Router } = require('express');
const { pool } = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { countable, OWN_PROFILE } = require('../utils/igLinkButtons');
const { page } = require('../routes/publicFile');

// -> { message, ids }: the same message with counted addresses, and their ids. Unchanged, with
// no ids, when nothing can be counted or the rows cannot be saved.
async function counted(clientId, message) {
  const site = String(process.env.APP_URL || '').replace(/\/+$/, '');
  const { payload } = message.attachment;
  const links = [];
  const buttons = payload.buttons.map((b) => {
    if (b.type !== 'web_url' || b.title === OWN_PROFILE || !countable(b.url)) return b;
    const id = crypto.randomUUID();
    links.push({ id, url: b.url });
    return { ...b, url: `${site}/l/${id}` };
  });
  if (!links.length || !/^https:\/\//i.test(site)) return { message, ids: [] };
  try {
    await pool.query('insert into ig_links (id, client_id, url) select id, $1, url from unnest($2::uuid[], $3::text[]) as l(id, url)', [clientId, links.map((l) => l.id), links.map((l) => l.url)]);
  } catch (err) {
    console.error('igLinks: not counted, the real link goes out', { clientId, error: err.message });
    return { message, ids: [] };
  }
  return { message: { attachment: { ...message.attachment, payload: { ...payload, buttons } } }, ids: links.map((l) => l.id) };
}

// The message was refused, so nobody has these links.
const drop = (ids) => (ids.length ? pool.query('delete from ig_links where id = any($1)', [ids]).catch((err) => console.error('igLinks: drop failed', err.message)) : null);

// Programs that look at links, not people. (CUBOT is a phone.)
const ROBOT = /(?<!cu)bot\b|crawl|spider|facebookexternalhit|facebookcatalog|meta-external|preview|slurp|headless|^(curl|wget|python|go-http|java|okhttp)/i;
const isPerson = (req) => req.method === 'GET' && Boolean(req.get('user-agent')) && !ROBOT.test(req.get('user-agent'))
  && !/prefetch|preview/i.test(`${req.get('sec-purpose') || ''} ${req.get('purpose') || ''} ${req.get('x-moz') || ''}`);

const router = Router();
router.get('/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const link = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? (await pool.query('select url, first_opened_at from ig_links where id = $1', [id])).rows[0] : null;
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  if (!link) return res.status(404).send(page({ title: 'Link not found', body: '<header><img src="/img/wasi-mark.svg" alt="Wasi"><div><h1>Link not found</h1><p>This link is not valid any more. Ask the business to send it again.</p></div></header>' }));
  if (!link.first_opened_at && isPerson(req)) {
    await pool.query('update ig_links set first_opened_at = now() where id = $1 and first_opened_at is null', [id]).catch((err) => console.error('igLinks: click not counted', { id, error: err.message }));
  }
  res.removeHeader('Referrer-Policy'); // the client's own website statistics still see Instagram
  return res.redirect(302, link.url);
}));

module.exports = { router, counted, drop };
