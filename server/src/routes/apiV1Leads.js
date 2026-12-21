// Hub API: pull Meta lead-form leads (build-docs/features/lead-ads.md).
// GET /api/v1/leads?since=<ISO>&limit=<1-500>, oldest first. Pass the
// returned next_since back as `since` to get the next batch; null = caught up.
// Same requireApiKey + privileged pool shape as the other Hub API reads.
// The cursor keeps Postgres' microseconds: a millisecond ISO string would
// re-match the last row of the previous batch.
const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireApiKey } = require('../middleware/requireApiKey');
const { toApi } = require('../services/leadAdsService');
const partnerPlan = require('../services/partnerPlan');
const { sendApiError } = require('../utils/apiError');

const router = Router();
router.use(requireApiKey);
router.use(asyncHandler(async (req, res, next) => ((await partnerPlan.leadAdsAllowed(req.clientId)) ? next()
  : sendApiError(res, 403, 'social_not_enabled', 'Lead Ads is not switched on for this account yet.'))));

const query = z.object({
  since: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

router.get('/', asyncHandler(async (req, res) => {
  const { since, limit } = query.parse(req.query);
  const { rows } = await pool.query(
    `select *, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor from leads where client_id = $1 and ($2::timestamptz is null or created_at > $2)
     order by created_at asc limit $3`,
    [req.clientId, since || null, limit]
  );
  const leads = rows.map(toApi);
  res.json({ leads, next_since: rows.length === limit ? rows[rows.length - 1].cursor : null });
}));

module.exports = router;
