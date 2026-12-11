// Instagram page API (build-docs/features/instagram-automation.md, IG1).
// `router`: tenant-scoped. Viewing and replying: Admin/Manager/Agent (it is
// an inbox). Connect/disconnect: Admin/Manager. `callbackRouter` is public:
// Meta redirects the browser there (signed state, as routes/ads.js).
const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const { encrypt, decrypt } = require('../utils/encryption');
const socialMeta = require('../utils/socialMeta');
const instagram = require('../services/instagramService');
const { signState, readState } = require('./ads');

const IG_FIELDS = 'comments,mentions,messages';
const LIST_LIMIT = 50;
const baseUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');
const redirectUri = () => `${baseUrl()}/api/instagram/callback`;
const isConfigured = () => socialMeta.isConfigured() && Boolean(socialMeta.config().igConfigId) && baseUrl().startsWith('https://');
const anyRole = requireRole('Admin', 'Manager', 'Agent');
const managers = requireRole('Admin', 'Manager');

const accountView = (a) => ({
  igUserId: a.ig_user_id, username: a.username, status: a.status,
  webhookSubscribed: a.webhook_subscribed, lastError: a.last_error, connectedAt: a.connected_at,
});

const router = Router();

router.get('/status', anyRole, asyncHandler(async (req, res) => {
  const { rows } = await req.db.query('select * from ig_accounts where client_id = $1 order by connected_at', [req.clientId]);
  res.json({ configured: isConfigured(), accounts: rows.map(accountView) });
}));

router.post('/connect', managers, asyncHandler(async (req, res) => {
  if (!isConfigured()) return res.status(409).json({ error: 'Instagram is not set up on this Wasi server yet (Meta app configuration needed).' });
  const url = new URL('https://www.facebook.com/dialog/oauth');
  url.searchParams.set('client_id', socialMeta.config().appId);
  url.searchParams.set('config_id', socialMeta.config().igConfigId);
  url.searchParams.set('redirect_uri', redirectUri());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', signState(req.clientId));
  res.json({ url: url.toString() });
}));

router.delete('/accounts/:igUserId', managers, asyncHandler(async (req, res) => {
  const { rows } = await req.db.query('select * from ig_accounts where client_id = $1 and ig_user_id = $2', [req.clientId, req.params.igUserId]);
  const account = rows[0];
  if (!account) return res.status(404).json({ error: 'Account not found' });
  if (account.status === 'active') {
    try {
      await instagram.igGraph(`/${account.ig_user_id}/subscribed_apps`, { method: 'DELETE', accessToken: decrypt(account.access_token_encrypted) });
    } catch (err) {
      console.warn('instagram: unsubscribing failed', { igUserId: account.ig_user_id, error: err.message });
    }
  }
  // History stays (conversations, what was sent); the token is wiped.
  await req.db.query(
    "update ig_accounts set status = 'revoked', access_token_encrypted = '', webhook_subscribed = false where id = $1",
    [account.id]
  );
  res.status(204).send();
}));

const listQuery = z.object({
  filter: z.enum(['all', 'needs_person']).default('all'),
  before: z.string().datetime({ offset: true }).optional(),
});
const CURSOR = `to_char(c.last_activity_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor`;

router.get('/conversations', anyRole, asyncHandler(async (req, res) => {
  const { filter, before } = listQuery.parse(req.query);
  const params = [req.clientId];
  let where = 'c.client_id = $1';
  if (filter === 'needs_person') where += ' and c.ai_handover_reason is not null';
  if (before) { params.push(before); where += ` and c.last_activity_at < $${params.length}`; }
  const { rows } = await req.db.query(
    `select c.*, ${CURSOR}, a.username as account_username,
       (select coalesce(e.text, '') from ig_events e where e.conversation_id = c.id order by e.created_at desc limit 1) as last_text,
       (select e.kind from ig_events e where e.conversation_id = c.id order by e.created_at desc limit 1) as last_kind
     from ig_conversations c join ig_accounts a on a.id = c.account_id
     where ${where} order by c.last_activity_at desc limit ${LIST_LIMIT + 1}`,
    params
  );
  const page = rows.slice(0, LIST_LIMIT);
  res.json({
    conversations: page.map((c) => ({
      id: c.id, handle: c.handle, igUserId: c.ig_user_id, account: c.account_username, lastText: c.last_text, lastKind: c.last_kind,
      lastActivityAt: c.last_activity_at, needsPerson: c.ai_handover_reason, aiMuted: c.ai_muted,
      dmOpen: Boolean(c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < instagram.DM_WINDOW_MS),
    })),
    nextBefore: rows.length > LIST_LIMIT ? page[page.length - 1].cursor : null,
  });
}));

async function ownConversation(req) {
  if (!z.string().uuid().safeParse(req.params.id).success) return null;
  const { rows } = await req.db.query('select * from ig_conversations where client_id = $1 and id = $2', [req.clientId, req.params.id]);
  return rows[0] || null;
}

router.get('/conversations/:id', anyRole, asyncHandler(async (req, res) => {
  const c = await ownConversation(req);
  if (!c) return res.status(404).json({ error: 'Conversation not found' });
  const [events, sends] = await Promise.all([
    req.db.query('select id, kind, text, media_id, occurred_at, created_at from ig_events where conversation_id = $1 order by created_at limit 500', [c.id]),
    req.db.query('select id, event_id, channel, body, source, status, reason, created_at from ig_sends where conversation_id = $1 order by created_at limit 500', [c.id]),
  ]);
  const timeline = [
    ...events.rows.map((e) => ({ type: 'in', id: e.id, kind: e.kind, text: e.text, at: e.occurred_at || e.created_at })),
    ...sends.rows.map((s) => ({ type: 'out', id: s.id, eventId: s.event_id, channel: s.channel, text: s.body, source: s.source, status: s.status, reason: s.reason, at: s.created_at })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  res.json({
    id: c.id, handle: c.handle, needsPerson: c.ai_handover_reason, aiMuted: c.ai_muted,
    dmOpen: Boolean(c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < instagram.DM_WINDOW_MS),
    timeline,
  });
}));

router.patch('/conversations/:id', anyRole, asyncHandler(async (req, res) => {
  const body = z.object({ aiMuted: z.boolean().optional(), resolved: z.literal(true).optional() }).parse(req.body);
  const c = await ownConversation(req);
  if (!c) return res.status(404).json({ error: 'Conversation not found' });
  await req.db.query(
    `update ig_conversations set ai_muted = coalesce($2, ai_muted),
       ai_handover_reason = case when $3 then null else ai_handover_reason end,
       ai_handover_at = case when $3 then null else ai_handover_at end
     where id = $1`,
    [c.id, body.aiMuted ?? null, Boolean(body.resolved)]
  );
  res.json({ ok: true });
}));

const replyBody = z.object({
  channel: z.enum(['dm', 'public', 'private']),
  text: z.string().trim().min(1).max(2200),
  eventId: z.string().uuid().optional(),
});

router.post('/conversations/:id/reply', anyRole, asyncHandler(async (req, res) => {
  const { channel, text, eventId } = replyBody.parse(req.body);
  const conversation = await ownConversation(req);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
  let event = null;
  if (channel !== 'dm') {
    const { rows } = await req.db.query('select * from ig_events where id = $1 and conversation_id = $2', [eventId || null, conversation.id]);
    event = rows[0] || null;
    if (!event) return res.status(400).json({ error: 'Pick the comment to reply to.' });
  }
  const { rows: acc } = await req.db.query('select * from ig_accounts where id = $1', [conversation.account_id]);
  // The Graph call and its record use the privileged pool; free this connection first.
  await req.commitAndRelease();
  const result = await instagram.send(acc[0], { channel, body: text, event, conversation, source: 'human', sentBy: req.actorId });
  if (result.status !== 'sent') return res.status(result.status === 'skipped' ? 409 : 502).json({ error: result.reason });
  res.json({ id: result.id, status: result.status });
}));

// Public: Meta's redirect after the Instagram (Unified Login) sign-in.
const callbackRouter = Router();
callbackRouter.get('/', asyncHandler(async (req, res) => {
  const back = (result, n) => res.redirect(`${baseUrl()}/app?instagram=${encodeURIComponent(result)}${n != null ? `&n=${n}` : ''}#instagram`);
  const clientId = readState(req.query.state);
  if (!clientId) return back('expired');
  if (req.query.error || !req.query.code) return back('cancelled');
  if (!socialMeta.isConfigured()) return back('failed');
  try {
    const { appId, appSecret } = socialMeta.config();
    const q = new URLSearchParams({ client_id: appId, client_secret: appSecret, redirect_uri: redirectUri(), code: String(req.query.code) });
    // Unified Login returns a Business Integration System User token that does not expire.
    const { access_token: token } = await instagram.igGraph(`/oauth/access_token?${q}`);
    if (!token) throw new Error('Meta returned no access token');
    const accounts = (await socialMeta.graphAll('/me/assigned_instagram_accounts?fields=id,username&limit=100', token, 50, socialMeta.config().igGraphVersion))
      .filter((a) => a.id);
    let connected = 0;
    let taken = 0;
    for (const a of accounts) {
      const { rows } = await pool.query(
        `insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted)
         values ($1, $2, $3, $4)
         on conflict (ig_user_id) do update set username = excluded.username, status = 'active',
           access_token_encrypted = excluded.access_token_encrypted, last_error = null, connected_at = now()
         where ig_accounts.client_id = excluded.client_id
         returning *`,
        [clientId, String(a.id), a.username || null, encrypt(token)]
      );
      if (!rows[0]) { taken += 1; continue; }
      try {
        await instagram.igGraph(`/${a.id}/subscribed_apps?subscribed_fields=${IG_FIELDS}`, { method: 'POST', accessToken: token });
        await pool.query('update ig_accounts set webhook_subscribed = true where id = $1', [rows[0].id]);
      } catch (err) {
        await pool.query('update ig_accounts set webhook_subscribed = false, last_error = $2 where id = $1', [rows[0].id, err.message.slice(0, 500)]);
      }
      connected += 1;
    }
    if (connected) return back('connected', connected);
    return back(taken ? 'taken' : 'no_accounts');
  } catch (err) {
    console.error('instagram: connecting failed', { clientId, error: err.message });
    return back('failed');
  }
}));

module.exports = { router, callbackRouter };
