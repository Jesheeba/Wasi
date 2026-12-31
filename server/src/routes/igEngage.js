// The Instagram Comments page (build-docs/features/instagram-comments-workspace.md). Mounted by
// routes/instagram.js, behind its "Instagram is on for this account" check. Tenant-scoped (req.db);
// after req.commitAndRelease() the privileged pool, with the client named in every query.
const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const auditLogRepo = require('../repositories/auditLogRepo');
const socialMeta = require('../utils/socialMeta');
const { LIMITS } = require('../services/instagramService');
const engage = require('../services/igEngage');
const igSuggest = require('../services/igSuggest');

const router = Router();
const anyRole = requireRole('Admin', 'Manager', 'Agent');
const managers = requireRole('Admin', 'Manager');
const DISCONNECTED = 'Instagram is disconnected. Reconnect it first.';
const onOff = z.object({ on: z.boolean() });
const mediaId = z.string().regex(/^\d{1,30}$/);

const listQuery = z.object({
  show: z.enum(Object.keys(engage.SHOW)).default('todo'),
  before: z.string().datetime({ offset: true }).optional(),
  beforeId: z.string().uuid().optional(),
  media: mediaId.optional(),
}).refine((q) => Boolean(q.before) === Boolean(q.beforeId), 'Give before and beforeId together.');

router.get('/engage', anyRole, asyncHandler(async (req, res) => {
  const page = await engage.list(req.db, req.clientId, listQuery.parse(req.query));
  const can = { like: socialMeta.likesOpen(req.clientId), ai: await igSuggest.availability(req.db, req.clientId) };
  const missing = engage.missingLinks(page.items);
  const accounts = missing.length ? await engage.accountsOf(req.db, req.clientId, missing) : [];
  await req.commitAndRelease();
  await engage.addLinks(accounts, page.items);
  res.json({ ...page, can });
}));

router.get('/engage/counts', anyRole, asyncHandler(async (req, res) => res.json(await engage.counts(req.db, req.clientId))));

// One comment or mention of this client: run(req, event, account) returns null or { status, error }.
function act(run) {
  return asyncHandler(async (req, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    const { rows: [event] } = id.success ? await req.db.query(`select * from ig_events where client_id = $1 and id = $2 and kind in ${engage.KINDS} and not is_own`, [req.clientId, id.data]) : { rows: [] };
    if (!event) return res.status(404).json({ error: 'Comment not found' });
    if (event.deleted_at) return res.status(409).json({ error: 'This comment was deleted.' });
    const { rows: [account] } = await req.db.query('select * from ig_accounts where client_id = $1 and id = $2', [req.clientId, event.account_id]);
    const failed = await run(req, event, account);
    if (failed) return res.status(failed.status).json({ error: failed.error, item: failed.item });
    return res.json({ item: await engage.item(pool, req.clientId, event.id) });
  });
}

router.post('/engage/:id/reply', anyRole, act(async (req, event, account) => {
  const { text, suggestionId, answered } = z.object({ text: z.string().transform((t) => t.replaceAll('\0', '').trim()), suggestionId: z.string().uuid().nullish(), answered: z.boolean().optional() }).parse(req.body);
  if (!text) return { status: 400, error: 'Write a reply first.' };
  if (text.length > LIMITS.public) return { status: 400, error: `Too long: Instagram allows ${LIMITS.public} characters here.` };
  if (account.status !== 'active') return { status: 409, error: DISCONNECTED };
  if (!(await engage.lock(req.db, req.clientId, event.id))) return { status: 409, error: 'Somebody is answering this comment right now. Look again in a few seconds.' };
  await req.commitAndRelease(); // Meta can be slow; do not hold the connection
  // answered: what the person saw. false, and somebody else was faster: they decide again.
  const failed = (answered === false && await engage.answeredMeanwhile(req.clientId, event.id)) || await engage.reply(account, event, text, req.actorId);
  if (!failed && suggestionId) {
    // The reply is out: a failure here must not look like a failed reply.
    try { await igSuggest.markSent(pool, req.clientId, event.id, suggestionId, text); } catch (err) {
      console.error('igEngage: marking a suggestion as sent failed', { suggestionId, error: err.message });
    }
  }
  return failed;
}));

router.post('/engage/:id/done', anyRole, act(async (req, event) => {
  const { on } = onOff.parse(req.body);
  await req.db.query('update ig_events set done_at = case when $3 then coalesce(done_at, now()) end where client_id = $1 and id = $2', [req.clientId, event.id, on]);
  await req.commitAndRelease();
  return null;
}));

const likesOpen = (req, res, next) => (socialMeta.likesOpen(req.clientId) ? next()
  : res.status(403).json({ error: 'Instagram has not allowed Wasi to like comments yet.', code: 'likes_not_open' }));
router.post('/engage/:id/like', anyRole, likesOpen, act(async (req, event, account) => {
  const { on } = onOff.parse(req.body);
  if (account.status !== 'active') return { status: 409, error: DISCONNECTED };
  await req.commitAndRelease();
  return engage.like(account, event, on);
}));

// --- Posts ---

const activeAccounts = async (req) => (await req.db.query("select * from ig_accounts where client_id = $1 and status = 'active' order by connected_at", [req.clientId])).rows;

// The posts of the (first) connected account, as in the post picker; or, with ids, these posts.
router.get('/posts', anyRole, asyncHandler(async (req, res) => {
  const { after, ids } = z.object({
    after: z.string().max(1000).optional(),
    ids: z.string().max(2000).transform((v) => [...new Set(v.split(','))]).pipe(z.array(mediaId).max(50)).optional(),
  }).parse(req.query);
  const accounts = ids ? await engage.accountsOf(req.db, req.clientId, ids) : await activeAccounts(req);
  await req.commitAndRelease();
  try {
    if (ids) return res.json({ items: await engage.postsByIds(req.clientId, accounts, ids) });
    return res.json(accounts[0] ? await engage.posts(accounts[0], after) : { items: [], next: null });
  } catch (err) {
    console.warn('igEngage: loading posts failed', { clientId: req.clientId, error: err.message });
    return res.status(502).json({ error: 'Could not load your Instagram posts. Try again, or reconnect Instagram.' });
  }
}));

router.put('/posts/:mediaId/comments', managers, asyncHandler(async (req, res) => {
  const { on } = onOff.parse(req.body);
  if (!mediaId.safeParse(req.params.mediaId).success) return res.status(404).json({ error: 'Post not found' });
  const accounts = await activeAccounts(req);
  if (!accounts.length) return res.status(409).json({ error: DISCONNECTED });
  await req.commitAndRelease();
  let r;
  for (const account of accounts) {
    r = await engage.setComments(account, req.params.mediaId, on);
    if (r.status !== 404 && r !== engage.NOT_SAID) break; // else it may be a post of the next account
  }
  if (r.error) return res.status(r.status).json({ error: r.error });
  await auditLogRepo.record({
    actor_type: 'client', actor_id: req.clientId, action: on ? 'ig_post_comments_on' : 'ig_post_comments_off',
    target: `${req.clientId}: Instagram post ${req.params.mediaId}${req.actorType === 'team_member' ? `, by team member ${req.actorId}` : ''}`,
  });
  return res.json({ id: req.params.mediaId, on: r.on });
}));

module.exports = router;
