// "Suggest a reply" on the Instagram Comments page (services/igSuggest.js). Mounted by
// routes/instagram.js, behind its "Instagram is on for this account" check. Never sends.
const { Router } = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const igSuggest = require('../services/igSuggest');

const router = Router();
const limiter = rateLimit({
  windowMs: 60 * 1000, max: 20, keyGenerator: (req) => req.clientId, standardHeaders: true, legacyHeaders: false,
  message: { error: 'That was a lot of suggestions. Wait a minute, then try again.' },
});

router.post('/engage/:id/suggest', requireRole('Admin', 'Manager', 'Agent'), limiter, asyncHandler(async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const { rows: [event] } = id.success ? await req.db.query(
    "select * from ig_events where client_id = $1 and id = $2 and kind in ('comment', 'mention') and not is_own", [req.clientId, id.data]
  ) : { rows: [] };
  if (!event) return res.status(404).json({ error: 'Comment not found' });
  if (event.deleted_at) return res.status(409).json({ error: 'This comment was deleted.' });
  return res.json(await igSuggest.suggest(req.db, req.clientId, event, {
    askedBy: String(req.actorId || req.clientId), release: req.commitAndRelease, reacquire: req.reacquireDb,
  }));
}));

module.exports = router;
