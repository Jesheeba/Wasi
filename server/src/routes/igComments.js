// Instagram comments: hide, show again, delete, and the clean-up page
// (build-docs/features/instagram-comment-clean-up.md). Mounted by routes/instagram.js,
// behind its "Instagram is on for this account" check. Tenant-scoped (req.db).
const { Router } = require('express');
const { z } = require('zod');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const auditLogRepo = require('../repositories/auditLogRepo');
const cleanup = require('../services/igCommentCleanup');

const router = Router();
const anyRole = requireRole('Admin', 'Manager', 'Agent');
const managers = requireRole('Admin', 'Manager');
const LOOK_AT = 200; // comments the preview reads
const PAGE = 50;

// --- One comment ---

async function ownComment(req) {
  const id = z.string().uuid().safeParse(req.params.eventId);
  if (!id.success) return {};
  const { rows: [event] } = await req.db.query("select * from ig_events where client_id = $1 and id = $2 and kind = 'comment' and not is_own", [req.clientId, id.data]);
  if (!event) return {};
  const { rows: [account] } = await req.db.query('select * from ig_accounts where client_id = $1 and id = $2', [req.clientId, event.account_id]);
  return { event, account };
}

function act(action, run) {
  return asyncHandler(async (req, res) => {
    const { event, account } = await ownComment(req);
    if (!event) return res.status(404).json({ error: 'Comment not found' });
    if (event.deleted_at) return res.status(409).json({ error: 'This comment was deleted.' });
    if (account?.status !== 'active') return res.status(409).json({ error: 'Instagram is disconnected. Reconnect it first.' });
    await req.commitAndRelease(); // Meta can be slow; do not hold the connection
    const by = String(req.actorId || req.clientId);
    const failed = await run(account, event, by);
    if (failed?.noAnswer) return res.status(502).json({ error: 'Instagram did not answer. Look at the post before you try again.' });
    if (failed) return res.status(failed.gone ? 409 : 502).json({ error: failed.gone ? failed.error : `Instagram refused: ${failed.error}` });
    await auditLogRepo.record({
      actor_type: 'client', actor_id: req.clientId, action: `ig_comment_${action}`,
      target: `${req.clientId}: comment ${event.provider_id} by @${event.author_handle || event.author_id || 'unknown'}${req.actorId ? `, by team member ${req.actorId}` : ''}`,
    });
    return res.json({ ok: true });
  });
}
router.post('/comments/:eventId/hide', anyRole, act('hidden', (a, e, by) => cleanup.setHidden(a, e, true, { by })));
router.post('/comments/:eventId/show', anyRole, act('shown', (a, e) => cleanup.setHidden(a, e, false)));
router.delete('/comments/:eventId', managers, act('deleted', (a, e) => cleanup.remove(a, e)));

// --- Clean-up settings ---

const uniq = (list) => [...new Set(list)];
const words = (max) => z.array(z.string().trim().min(1).max(60).refine((w) => /[\p{L}\p{N}]/u.test(w), 'Use whole words, not only signs.')).max(max).transform(uniq);
const cleanupSchema = z.object({
  on: z.boolean(),
  badWords: z.boolean(),
  badWordList: words(300),
  words: words(200),
  links: z.boolean(),
  sites: z.array(z.string().max(200).transform(cleanup.cleanHost).refine((s) => /^[^\s.]+(\.[^\s.]+)+$/.test(s), 'Write a website like myshop.com')).max(20).transform(uniq),
  phones: z.boolean(),
  trusted: z.array(z.string().max(60).transform(cleanup.handleOf).refine((h) => /^[a-z0-9._]{1,30}$/.test(h), 'Write an Instagram username like priya.k')).max(200).transform(uniq),
});
const current = async (req) => cleanup.settingsOf((await req.db.query('select cleanup from ig_settings where client_id = $1', [req.clientId])).rows[0]);

router.get('/cleanup', managers, asyncHandler(async (req, res) => res.json(await current(req))));

router.put('/cleanup', managers, asyncHandler(async (req, res) => {
  const next = cleanupSchema.parse(req.body);
  const was = await current(req);
  // Without a row the limits come from igAutomation.DEFAULT_SETTINGS, not the column defaults: write the same.
  const { DEFAULT_SETTINGS: d } = require('../services/igAutomation');
  await req.db.query(
    `insert into ig_settings (client_id, hourly_cap, daily_cap, cleanup) values ($1, $2, $3, $4)
     on conflict (client_id) do update set cleanup = excluded.cleanup, updated_at = now()`,
    [req.clientId, d.hourly_cap, d.daily_cap, JSON.stringify(next)]
  );
  if (was.on !== next.on) {
    await auditLogRepo.record({ actor_type: 'client', actor_id: req.clientId, action: next.on ? 'ig_cleanup_on' : 'ig_cleanup_off', target: `${req.clientId}: Instagram comment clean-up` });
  }
  res.json(next);
}));

// "Would have hidden 7 of your last 200": reads only, nothing goes to Instagram.
router.post('/cleanup/try', managers, asyncHandler(async (req, res) => {
  const settings = cleanupSchema.parse(req.body);
  const { rows } = await req.db.query(
    `select id, author_handle, text, coalesce(occurred_at, created_at) as at from ig_events
      where client_id = $1 and kind = 'comment' and not is_own and deleted_at is null order by created_at desc limit ${LOOK_AT}`,
    [req.clientId]
  );
  const hits = [];
  for (const e of rows) {
    const why = cleanup.reasonToHide(settings, { text: e.text, handle: e.author_handle });
    if (why) hits.push({ id: e.id, handle: e.author_handle, text: e.text, at: e.at, ...why });
  }
  res.json({ looked: rows.length, hits });
}));

// Hidden now, newest first; and what clean-up could not hide.
router.get('/cleanup/hidden', managers, asyncHandler(async (req, res) => {
  const offset = z.coerce.number().int().min(0).max(100000).catch(0).parse(req.query.offset);
  const { rows } = await req.db.query(
    `select id, conversation_id, author_handle, text, hidden_at, hidden_reason, hidden_detail, hidden_by, hide_error, coalesce(occurred_at, created_at) as at
       from ig_events where client_id = $1 and deleted_at is null and (hidden_at is not null or hide_error is not null)
      order by coalesce(hidden_at, created_at) desc, id limit ${PAGE + 1} offset $2`,
    [req.clientId, offset]
  );
  res.json({
    more: rows.length > PAGE,
    items: rows.slice(0, PAGE).map((e) => ({
      id: e.id, conversationId: e.conversation_id, handle: e.author_handle, text: e.text, at: e.at, hiddenAt: e.hidden_at,
      reason: e.hidden_reason, detail: e.hidden_detail, byPerson: Boolean(e.hidden_by), error: e.hidden_at ? null : e.hide_error,
    })),
  });
}));

module.exports = router;
