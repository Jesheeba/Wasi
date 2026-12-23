// Meta Lead Ads: connect Facebook Pages, list/export leads, import past
// leads (build-docs/features/lead-ads.md). Runs on the social Meta app
// (utils/socialMeta.js), not the WhatsApp app.
//
// `router` is tenant-scoped (Admin/Manager, like routes/ads.js). The
// `callbackRouter` is public: Meta redirects the browser there with
// ?code&state, and state is the same HMAC-signed, expiring client token
// routes/ads.js uses.
const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const { encrypt, decrypt } = require('../utils/encryption');
const { toCsv } = require('../utils/csvExport');
const socialMeta = require('../utils/socialMeta');
const leadAdsService = require('../services/leadAdsService');
const partnerPlan = require('../services/partnerPlan');
const { signState, readStateData } = require('./ads');

const SCOPES = 'pages_show_list,pages_manage_metadata,pages_read_engagement,leads_retrieval,business_management,pages_manage_ads';
const PAGE_LIMIT = 50;
const baseUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');
const redirectUri = () => `${baseUrl()}/api/lead-ads/callback`;
const isConfigured = () => socialMeta.isConfigured() && baseUrl().startsWith('https://');

const pageView = (p) => ({
  pageId: p.page_id, pageName: p.page_name, isEnabled: p.is_enabled, subscribed: p.subscribed,
  lastError: p.last_error, connectedAt: p.connected_at,
});

const router = Router();
router.use(requireRole('Admin', 'Manager'));
// Same answers as Instagram's gate (routes/instagram.js), but a partner plan (Zeedra)
// also switches Lead Ads on (build-docs/features/partner-plan.md).
router.use(asyncHandler(async (req, res, next) => {
  if (await partnerPlan.leadAdsAllowed(req.clientId)) return next();
  if (req.method === 'GET' && req.path === '/status') return res.json({ enabled: false });
  return res.status(403).json({ error: 'Lead Ads and Instagram are not switched on for this account yet.', code: 'social_not_enabled' });
}));

router.get('/status', asyncHandler(async (req, res) => {
  const { rows } = await req.db.query('select * from meta_lead_pages where client_id = $1 order by connected_at', [req.clientId]);
  res.json({ enabled: true, configured: isConfigured(), pages: rows.map(pageView) });
}));

router.post('/connect', asyncHandler(async (req, res) => {
  if (!isConfigured()) return res.status(409).json({ error: 'Lead Ads is not set up on this Wasi server yet (Meta app configuration needed).' });
  res.json({ url: oauthUrl(req.clientId) });
}));

// Meta's Login dialog for Pages. linkId: a partner one-time link
// (partner-action-links.md); the callback then returns to that link's page.
function oauthUrl(clientId, linkId) {
  const url = new URL(`https://www.facebook.com/${socialMeta.config().graphVersion}/dialog/oauth`);
  url.searchParams.set('client_id', socialMeta.config().appId);
  url.searchParams.set('redirect_uri', redirectUri());
  url.searchParams.set('scope', SCOPES);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('auth_type', 'rerequest');
  url.searchParams.set('state', signState(clientId, linkId ? { l: linkId } : {}));
  return url.toString();
}

async function ownPage(req) {
  const { rows } = await req.db.query('select * from meta_lead_pages where client_id = $1 and page_id = $2', [req.clientId, req.params.pageId]);
  return rows[0] || null;
}

router.patch('/pages/:pageId', asyncHandler(async (req, res) => {
  const { isEnabled } = z.object({ isEnabled: z.boolean() }).parse(req.body);
  const { rows } = await req.db.query(
    'update meta_lead_pages set is_enabled = $3 where client_id = $1 and page_id = $2 returning *',
    [req.clientId, req.params.pageId, isEnabled]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Page not found' });
  res.json(pageView(rows[0]));
}));

router.delete('/pages/:pageId', asyncHandler(async (req, res) => {
  const page = await ownPage(req);
  if (!page) return res.status(404).json({ error: 'Page not found' });
  // Meta sends a linked Instagram account's events only while the app stays on its Page.
  const { rows: usedByIg } = await pool.query("select 1 from ig_accounts where page_id = $1 and status = 'active' limit 1", [page.page_id]);
  try {
    if (!usedByIg.length) await socialMeta.graph(`/${page.page_id}/subscribed_apps`, { method: 'DELETE', accessToken: decrypt(page.access_token_encrypted) });
  } catch (err) {
    // The Page may already have removed the app; the row goes either way.
    console.warn('leadAds: unsubscribing the Page failed', { pageId: page.page_id, error: err.message });
  }
  await req.db.query('delete from meta_lead_pages where client_id = $1 and page_id = $2', [req.clientId, page.page_id]);
  res.status(204).send();
}));

router.post('/pages/:pageId/import', asyncHandler(async (req, res) => {
  const page = await ownPage(req);
  if (!page) return res.status(404).json({ error: 'Page not found' });
  // Release the tenant transaction: the import makes many Graph calls and
  // writes through the privileged pool (same as the webhook).
  await req.commitAndRelease();
  try {
    res.json(await leadAdsService.importPastLeads(page));
  } catch (err) {
    res.status(502).json({ error: 'Meta did not return this Page\'s past leads. Reconnect the Page and try again.', detail: err.message });
  }
}));

const listQuery = z.object({
  before: z.string().datetime({ offset: true }).optional(),
  formId: z.string().regex(/^\d{1,30}$/).optional(),
});

function leadFilter(clientId, { before, formId }) {
  const where = ['client_id = $1'];
  const params = [clientId];
  if (formId) { params.push(formId); where.push(`form_id = $${params.length}`); }
  if (before) { params.push(before); where.push(`created_at < $${params.length}`); }
  return { where: where.join(' and '), params };
}

router.get('/leads', asyncHandler(async (req, res) => {
  const q = listQuery.parse(req.query);
  const { where, params } = leadFilter(req.clientId, q);
  const { rows } = await req.db.query(`select *, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor from leads where ${where} order by created_at desc limit ${PAGE_LIMIT + 1}`, params);
  const more = rows.length > PAGE_LIMIT;
  const page = rows.slice(0, PAGE_LIMIT);
  const leads = page.map(leadAdsService.toApi);
  const { rows: forms } = await req.db.query(
    'select form_id, max(form_name) as form_name, count(*)::int as count from leads where client_id = $1 and form_id is not null group by form_id order by 2',
    [req.clientId]
  );
  res.json({ leads, nextBefore: more ? page[page.length - 1].cursor : null, forms });
}));

router.get('/leads/export', asyncHandler(async (req, res) => {
  const { formId } = listQuery.parse(req.query);
  const { where, params } = leadFilter(req.clientId, { formId });
  const { rows } = await req.db.query(`select * from leads where ${where} order by created_at desc limit 50000`, params);
  const columns = [
    { key: 'created_at', label: 'Received' }, { key: 'source', label: 'Source' }, { key: 'form_name', label: 'Form' },
    { key: 'ad_name', label: 'Ad' }, { key: 'campaign_name', label: 'Campaign' }, { key: 'name', label: 'Name' },
    { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'status', label: 'Status' },
    { key: 'answers', label: 'Answers' },
  ];
  const data = rows.map(leadAdsService.toApi).map((l) => ({
    ...l,
    created_at: new Date(l.created_at).toISOString(),
    answers: Object.entries(l.answers).map(([k, v]) => `${k}: ${v}`).join('; '),
  }));
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="leads.csv"');
  res.send(toCsv(columns, data));
}));

// Public: Meta's redirect after Facebook Login. Always redirects back to the
// Ads page with a short result code the page turns into a message.
const callbackRouter = Router();
callbackRouter.get('/', asyncHandler(async (req, res) => {
  const state = readStateData(req.query.state);
  const clientId = state?.c || null;
  const linkId = typeof state?.l === 'string' ? state.l : null;
  const back = async (result, n) => {
    if (!linkId) return res.redirect(`${baseUrl()}/app?leadads=${encodeURIComponent(result)}${n != null ? `&n=${n}` : ''}#ctwa`);
    if (result === 'connected') {
      await pool.query('update partner_action_links set used_at = coalesce(used_at, now()) where id = $1 and client_id = $2', [linkId, clientId]);
    }
    return res.redirect(`${baseUrl()}/marketing/partner-action.html#fb=${encodeURIComponent(result)}${n != null ? `&n=${n}` : ''}`);
  };
  if (!clientId) return back('expired');
  if (!(await partnerPlan.leadAdsAllowed(clientId))) return back('not_enabled');
  if (req.query.error || !req.query.code) return back('cancelled');
  if (!socialMeta.isConfigured()) return back('failed');
  try {
    const userToken = await socialMeta.exchangeCodeForLongLivedToken(String(req.query.code), redirectUri());
    const me = await socialMeta.graph('/me?fields=id', { accessToken: userToken });
    const pages = await socialMeta.graphAll('/me/accounts?fields=id,name,access_token&limit=100', userToken, 200);
    let connected = 0;
    let taken = 0;
    for (const p of pages) {
      if (!p.access_token) continue;
      // A Page owned by another client is never moved: its leads stay there.
      const { rows } = await pool.query(
        `insert into meta_lead_pages (client_id, page_id, page_name, access_token_encrypted, fb_user_id)
         values ($1, $2, $3, $4, $5)
         on conflict (page_id) do update set page_name = excluded.page_name,
           access_token_encrypted = excluded.access_token_encrypted, fb_user_id = excluded.fb_user_id,
           last_error = null, connected_at = now()
         where meta_lead_pages.client_id = excluded.client_id
         returning *`,
        [clientId, String(p.id), p.name || null, encrypt(p.access_token), String(me.id)]
      );
      if (!rows[0]) { taken += 1; continue; }
      try {
        await socialMeta.graph(`/${p.id}/subscribed_apps?subscribed_fields=leadgen`, { method: 'POST', accessToken: p.access_token });
        await pool.query('update meta_lead_pages set subscribed = true where page_id = $1', [String(p.id)]);
      } catch (err) {
        await pool.query('update meta_lead_pages set subscribed = false, last_error = $2 where page_id = $1', [String(p.id), err.message.slice(0, 500)]);
      }
      connected += 1;
    }
    if (connected) return back('connected', connected);
    return back(taken ? 'taken' : 'no_pages');
  } catch (err) {
    console.error('leadAds: connecting Pages failed', { clientId, error: err.message });
    return back('failed');
  }
}));

module.exports = { router, callbackRouter, SCOPES, oauthUrl, isConfigured };
