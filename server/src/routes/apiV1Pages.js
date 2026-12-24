// Hub API: a client's connected Facebook Pages, and pulling the leads Meta
// already holds for one (build-docs/features/partner-lead-pages.md).
// Same requireApiKey + privileged pool shape as apiV1Leads.js; every query is
// scoped to the key's client. The Page token is never returned.
const { Router } = require('express');
const { pool } = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireApiKey } = require('../middleware/requireApiKey');
const leadAdsService = require('../services/leadAdsService');
const partnerPlan = require('../services/partnerPlan');
const { sendApiError } = require('../utils/apiError');

const router = Router();
router.use(requireApiKey);
router.use(asyncHandler(async (req, res, next) => ((await partnerPlan.leadAdsAllowed(req.clientId)) ? next()
  : sendApiError(res, 403, 'social_not_enabled', 'Lead Ads is not switched on for this account yet.'))));

function importView(p) {
  if (!p.import_status) return null;
  const stale = p.import_status === 'running' && p.import_stale;
  return {
    status: stale ? 'failed' : p.import_status,
    imported: p.import_imported,
    skipped: p.import_skipped,
    error: stale ? 'The import was interrupted. Start it again.' : p.import_error,
    updated_at: p.import_updated_at,
  };
}

const pageView = (p) => ({
  page_id: p.page_id,
  name: p.page_name,
  enabled: p.is_enabled,
  subscribed: p.subscribed,
  last_error: p.last_error,
  connected_at: p.connected_at,
  import: importView(p),
});

router.get('/', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `select *, import_updated_at < now() - make_interval(mins => $2) as import_stale
       from meta_lead_pages where client_id = $1 order by connected_at, page_id`,
    [req.clientId, leadAdsService.IMPORT_STALE_MINUTES]
  );
  res.json({ pages: rows.map(pageView) });
}));

router.post('/:id/import-leads', asyncHandler(async (req, res) => {
  const result = await leadAdsService.startImport(req.clientId, req.params.id);
  if (result === 'not_found') return sendApiError(res, 404, 'page_not_found', 'This Facebook Page is not connected to this account.');
  if (result === 'running') return sendApiError(res, 409, 'import_running', 'Past leads are already being pulled for this Page.');
  res.status(202).json({ page: pageView(result) });
}));

module.exports = router;
