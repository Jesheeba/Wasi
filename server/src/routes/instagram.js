// Instagram page API (build-docs/features/instagram-automation.md, IG1).
// `router`: tenant-scoped. Viewing and replying: Admin/Manager/Agent (it is
// an inbox). Connect/disconnect: Admin/Manager. `callbackRouter` is public:
// Meta redirects the browser there (signed state, as routes/ads.js).
const { Router } = require('express');
const multer = require('multer');
const { z } = require('zod');
const { pool } = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const { encrypt, decrypt } = require('../utils/encryption');
const socialMeta = require('../utils/socialMeta');
const instagram = require('../services/instagramService');
const objectStorage = require('../utils/objectStorage');
const inboundMedia = require('../services/igInboundMedia');
const { signState, readState } = require('./ads');
const igOutcome = require('../services/igOutcome');
const { postView } = require('../services/igEngage');
const igNextPost = require('../services/igNextPost');
const { isNext } = require('../utils/igMatch');
const auditLogRepo = require('../repositories/auditLogRepo');
const contactFlowStateRepo = require('../repositories/contactFlowStateRepo');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const igAutomationDrafts = require('../services/igAutomationDrafts');
const igAutomationChecks = require('../services/igAutomationChecks');
const partnerPlan = require('../services/partnerPlan');

const LIST_LIMIT = 50;
const baseUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');
const redirectUri = () => `${baseUrl()}/api/instagram/callback`;
const isConfigured = () => socialMeta.isConfigured() && Boolean(socialMeta.config().igConfigId) && baseUrl().startsWith('https://');
const anyRole = requireRole('Admin', 'Manager', 'Agent');
const managers = requireRole('Admin', 'Manager');

const accountView = (a) => ({
  igUserId: a.ig_user_id, username: a.username, status: a.status,
  webhookSubscribed: a.webhook_subscribed, lastError: a.last_error, connectedAt: a.connected_at,
  webhookCurrent: instagram.fieldsCurrent(a.webhook_fields),
  // Whether the app is installed on the linked Facebook Page. Kept for reference only: comments
  // and DMs arrived for an account with no Page (2026-12-14), so the card no longer warns on it.
  pageCheck: a.page_check,
  // Last comment or DM someone else sent (not our own replies); null = nothing received yet.
  lastEventAt: a.last_event_at || null,
  dmBlocked: a.dm_blocked_at ? { at: a.dm_blocked_at } : null, // Instagram refuses our private messages
});

const router = Router();
// Off when an admin switched it off (instagram-admin-switch.md): GET /status
// answers { enabled: false, inPlan } so the app can explain it; everything else 403.
router.use(asyncHandler(async (req, res, next) => {
  if (await partnerPlan.instagramAllowed(req.clientId)) return next();
  if (req.method === 'GET' && req.path === '/status') {
    return res.json({ enabled: false, inPlan: await partnerPlan.channelPaid(req.clientId, 'instagram', await partnerPlan.activePlan(req.clientId)) });
  }
  return res.status(403).json({ error: 'Instagram is switched off for this account. Contact the Wasi team, or choose a plan with Instagram in Settings, Subscription.', code: 'social_not_enabled' });
}));

router.use('/automations', require('./igAutomations'));
router.use(require('./igComments')); // hide, delete, clean-up
router.use(require('./igEngage')); // the Comments page
router.use(require('./igSuggest')); // AI reply suggestions

router.get('/status', anyRole, asyncHandler(async (req, res) => {
  const { rows } = await req.db.query(
    `select a.*, (select max(e.created_at) from ig_events e where e.account_id = a.id and not e.is_own
         and not coalesce(e.raw ? 'wasi_imported', false)) as last_event_at
     from ig_accounts a where a.client_id = $1 order by a.connected_at`, [req.clientId]);
  res.json({ enabled: true, configured: isConfigured(), accounts: rows.map(accountView) });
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

// Ask Meta again for every webhook field (button taps, reactions) on an account, and
// check the linked Facebook Page again.
router.post('/accounts/:igUserId/resubscribe', managers, asyncHandler(async (req, res) => {
  const { rows } = await req.db.query("select * from ig_accounts where client_id = $1 and ig_user_id = $2 and status = 'active'", [req.clientId, req.params.igUserId]);
  if (!rows[0]) return res.status(404).json({ error: 'Account not found' });
  await req.commitAndRelease();
  const token = decrypt(rows[0].access_token_encrypted);
  const r = await instagram.subscribeAccount(rows[0].id, rows[0].ig_user_id, token);
  const page = await instagram.ensurePage(rows[0], token);
  if (r.error) return res.status(502).json({ error: `Instagram refused: ${r.error}` });
  res.json({ fields: r.fields, current: instagram.fieldsCurrent(r.fields), pageCheck: page.check });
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
       (select e.attachments from ig_events e where e.conversation_id = c.id order by e.created_at desc limit 1) as last_attachments,
       (select e.kind from ig_events e where e.conversation_id = c.id order by e.created_at desc limit 1) as last_kind
     from ig_conversations c join ig_accounts a on a.id = c.account_id
     where ${where} order by c.last_activity_at desc limit ${LIST_LIMIT + 1}`,
    params
  );
  const page = rows.slice(0, LIST_LIMIT);
  res.json({
    conversations: page.map((c) => ({
      id: c.id, handle: c.handle, igUserId: c.ig_user_id, account: c.account_username,
      lastText: c.last_text || inboundMedia.attachmentLabel(c.last_attachments) || '', lastKind: c.last_kind,
      lastActivityAt: c.last_activity_at, needsPerson: c.ai_handover_reason, aiMuted: c.ai_muted,
      dmOpen: isDmOpen(c),
    })),
    nextBefore: rows.length > LIST_LIMIT ? page[page.length - 1].cursor : null,
  });
}));

// Stored media opens through /files/:id; links (shared posts, reels) and not-yet-copied
// media keep Meta's URL (media URLs expire, so a copy failure says so).
const attachmentsView = (list) => (Array.isArray(list) && list.length ? list.map((a) => ({
  type: a.type, fileId: a.fileId || null, kind: a.kind || null,
  url: a.fileId ? null : a.url || null, error: a.fileId ? null : a.error || null,
})) : null);

// A real Instagram message id (not a synthesized postback id) on a DM-type event.
const canReactTo = (e) => ['dm', 'story_reply', 'story_mention'].includes(e.kind) && Boolean(e.provider_id) && !e.provider_id.startsWith('postback:');

async function ownConversation(req) {
  if (!z.string().uuid().safeParse(req.params.id).success) return null;
  const { rows } = await req.db.query('select * from ig_conversations where client_id = $1 and id = $2', [req.clientId, req.params.id]);
  return rows[0] || null;
}

const isDmOpen = (c) => Boolean(c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < instagram.DM_WINDOW_MS);
// With the DM box closed: the newest comment of this person that a DM can still answer, or
// null. The send itself decides (instagram.refusal), so the screen never offers what it refuses.
async function dmComment(db, conversation) {
  if (isDmOpen(conversation)) return null;
  const { rows } = await db.query(
    `select * from ig_events e where e.conversation_id = $1 and e.kind in ('comment', 'live_comment') and not e.is_own and e.deleted_at is null
        and coalesce(e.occurred_at, e.created_at) > now() - interval '7 days'
        and not exists (select 1 from ig_sends s where s.event_id = e.id and s.channel = 'private' and s.status = 'sent')
      order by e.created_at desc limit 20`, [conversation.id]);
  for (const event of rows) {
    if (!(await instagram.refusal({ channel: 'private', body: 'x', event, conversation }))) return { eventId: event.id, text: event.text };
  }
  return null;
}

router.get('/conversations/:id', anyRole, asyncHandler(async (req, res) => {
  const c = await ownConversation(req);
  if (!c) return res.status(404).json({ error: 'Conversation not found' });
  const [outcomes, events, sends, canAnswer] = await Promise.all([
    igOutcome.forConversation(req.db, req.clientId, c.id),
    req.db.query('select id, kind, text, media_id, attachments, our_reaction, liked_at, provider_id, referral, occurred_at, created_at, hidden_at, hidden_reason, hidden_detail, deleted_at from ig_events where conversation_id = $1 order by created_at limit 500', [c.id]),
    req.db.query(`select s.id, s.event_id, s.channel, s.body, s.source, s.status, s.reason, s.created_at, s.extra, s.customer_reaction, r.name as rule_name,
       f.id as file_id, f.file_name, f.kind as file_kind, f.bytes as file_bytes,
       (select min(l.first_opened_at) from ig_links l where l.client_id = s.client_id and s.extra->'links' ? l.id::text) as link_opened_at
     from ig_sends s left join ig_rules r on r.id = s.rule_id left join ig_files f on f.id = s.file_id
     where s.conversation_id = $1 order by s.created_at limit 500`, [c.id]),
    dmComment(req.db, c),
  ]);
  const timeline = [
    ...events.rows.map((e) => ({
      type: 'in', id: e.id, kind: e.kind, text: e.text, at: e.occurred_at || e.created_at, attachments: attachmentsView(e.attachments),
      ourReaction: e.our_reaction, liked: Boolean(e.liked_at), canReact: canReactTo(e), from: e.referral ? { type: e.referral.type, name: e.referral.type === 'ad' ? e.referral.title : e.referral.key } : null,
      hidden: e.hidden_at ? { reason: e.hidden_reason, detail: e.hidden_detail } : null, deleted: Boolean(e.deleted_at), outcome: outcomes.get(e.id) || null,
    })),
    // A message that never went out and has no text: the line at the comment says it.
    ...sends.rows.filter((s) => s.body || s.file_id || s.extra?.cards || s.status !== 'skipped' || !outcomes.get(s.event_id)).map((s) => ({
      type: 'out', id: s.id, eventId: s.event_id, channel: s.channel, text: s.body, source: s.source, ruleName: s.rule_name, status: s.status, reason: socialMeta.plainReason(s.reason), at: s.created_at,
      file: s.file_id ? { id: s.file_id, name: s.file_name, kind: s.file_kind, bytes: s.file_bytes } : null,
      // A file the team offered in its DM to a comment: 'open' until they fetched it.
      offer: s.file_id && s.channel === 'private' && s.status === 'sent' ? (sends.rows.some((d) => d.channel === 'dm' && d.file_id === s.file_id && d.status === 'sent') ? 'sent' : 'open') : null,
      extra: s.extra || null, linkOpenedAt: s.link_opened_at, customerReaction: s.customer_reaction,
    })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  res.json({
    id: c.id, handle: c.handle, needsPerson: c.ai_handover_reason, aiMuted: c.ai_muted,
    optedOut: Boolean(c.opted_out_at), // wrote STOP
    aiPausedUntilPerson: c.ai_cooldown_until === Infinity, // 'infinity' would arrive as null in JSON
    dmOpen: isDmOpen(c),
    dmComment: canAnswer,
    ...(await linkView(req, c)),
    can: { like: socialMeta.likesOpen(req.clientId) }, // the heart on comments
    timeline,
  });
}));

// mc-6b: the WhatsApp contact this person is linked to, the number they gave
// (with the contact it belongs to, offered as a link when not linked), and the
// bot flow they are in.
const contactView = (r) => (r ? { id: r.id, name: r.name, phone: r.phone } : null);
async function linkView(req, c) {
  const one = async (sql, params) => (await req.db.query(sql, params)).rows[0] || null;
  const linked = c.contact_id ? await one('select id, name, phone from contacts where client_id = $1 and id = $2', [req.clientId, c.contact_id]) : null;
  const phone = c.whatsapp_phone;
  const suggested = !linked && phone
    ? await one('select id, name, phone from contacts where client_id = $1 and phone = any($2) order by phone = $3 desc limit 1',
      [req.clientId, /^91\d{10}$/.test(phone) ? [phone, phone.slice(2)] : [phone], phone])
    : null;
  const flow = await one(
    `select f.id, f.name from contact_flow_state s join automation_flows f on f.id = s.flow_id
      where s.client_id = $1 and s.ig_conversation_id = $2 and s.status in ('active', 'processing')`,
    [req.clientId, c.id]
  );
  return { contact: contactView(linked), whatsappPhone: phone || null, email: c.email || null, suggestedContact: contactView(suggested), flow };
}

// Link this Instagram person to a WhatsApp contact (a person confirms it, e.g.
// after they gave a number that already belongs to a contact), or unlink.
router.put('/conversations/:id/contact', anyRole, asyncHandler(async (req, res) => {
  const { contactId } = z.object({ contactId: z.string().uuid().nullable() }).parse(req.body);
  const c = await ownConversation(req);
  if (!c) return res.status(404).json({ error: 'Conversation not found' });
  let contact = null;
  if (contactId) {
    contact = (await req.db.query('select id, name, phone from contacts where client_id = $1 and id = $2', [req.clientId, contactId])).rows[0];
    if (!contact) return res.status(404).json({ error: 'Contact not found' });
  }
  await req.db.query('update ig_conversations set contact_id = $2 where id = $1', [c.id, contact?.id || null]);
  await auditLogRepo.record({
    actor_type: 'client', actor_id: req.clientId, action: contact ? 'ig_contact_linked' : 'ig_contact_unlinked',
    target: `${req.clientId}: Instagram @${c.handle || c.ig_user_id}${contact ? ` linked to contact ${contact.id}` : ' unlinked'}`,
  });
  res.json({ contact: contactView(contact) });
}));

// Take this person out of the flow they are in. Nothing is sent to them.
router.post('/conversations/:id/flow/cancel', managers, asyncHandler(async (req, res) => {
  const c = await ownConversation(req);
  if (!c) return res.status(404).json({ error: 'Conversation not found' });
  const ended = await contactFlowStateRepo.endActive(req.db, req.clientId, { igConversationId: c.id }, 'taken_out_by_team');
  if (ended) {
    await auditLogRepo.record({
      actor_type: 'client', actor_id: req.clientId, action: 'ig_flow_run_cancelled',
      target: `${req.clientId}: Instagram @${c.handle || c.ig_user_id} taken out of the flow`,
    });
  }
  res.json({ ended: ended > 0 });
}));

router.patch('/conversations/:id', anyRole, asyncHandler(async (req, res) => {
  const body = z.object({ aiMuted: z.boolean().optional(), resolved: z.literal(true).optional() }).parse(req.body);
  const c = await ownConversation(req);
  if (!c) return res.status(404).json({ error: 'Conversation not found' });
  await req.db.query(
    `update ig_conversations set ai_muted = coalesce($2, ai_muted),
       ai_handover_reason = case when $3 then null else ai_handover_reason end,
       ai_handover_at = case when $3 then null else ai_handover_at end,
       ai_cooldown_until = case when $3 and ai_cooldown_until = 'infinity' then null else ai_cooldown_until end,
       ai_offer_sent_at = case when $3 then null else ai_offer_sent_at end
     where id = $1`,
    [c.id, body.aiMuted ?? null, Boolean(body.resolved)]
  );
  res.json({ ok: true });
}));

const replyBody = z.object({
  channel: z.enum(['dm', 'public', 'private']),
  text: z.string().trim().max(2200).default(''),
  eventId: z.string().uuid().optional(),
  quickReplies: z.array(z.string().trim().min(1).max(instagram.QUICK_REPLY.title)).max(instagram.QUICK_REPLY.max).optional(),
  replyToEventId: z.string().uuid().optional(),
  heart: z.boolean().optional(),
  mediaShareId: z.string().regex(/^\d{1,30}$/).optional(),
});
// One file per DM (phase A); multer leaves JSON requests alone.
const uploadFile = multer({ storage: multer.memoryStorage(), limits: { fileSize: objectStorage.MAX_FILE_BYTES, files: 1 } }).single('file');
const parseUpload = (req, res, next) => uploadFile(req, res, (err) => {
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Files can be at most 25 MB.' : 'Could not read the file.' });
  next();
});
const SIGNED_LINK_FOR_VIEW_S = 10 * 60;
const fileView = (f) => (f ? { id: f.id, name: f.file_name, kind: f.kind, bytes: f.bytes } : null);

router.post('/conversations/:id/reply', anyRole, parseUpload, asyncHandler(async (req, res) => {
  const { channel, text, eventId, quickReplies, replyToEventId, heart, mediaShareId } = replyBody.parse({
    ...req.body, eventId: req.body?.eventId || undefined, replyToEventId: req.body?.replyToEventId || undefined,
  });
  const conversation = await ownConversation(req);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
  if (req.file && (quickReplies?.length || heart || mediaShareId)) return res.status(400).json({ error: 'Send the file on its own.' });
  // Quoting one of their messages: Instagram needs its message id.
  let replyToMid = null;
  if (replyToEventId) {
    if (channel !== 'dm') return res.status(400).json({ error: 'Only a direct message can quote a message.' });
    const { rows } = await req.db.query('select kind, provider_id from ig_events where id = $1 and conversation_id = $2', [replyToEventId, conversation.id]);
    if (!rows[0] || !canReactTo(rows[0])) return res.status(400).json({ error: 'That message cannot be quoted.' });
    replyToMid = rows[0].provider_id;
  }
  const rich = { quickReplies, heart: heart || undefined, mediaShareId, replyToEventId, replyToMid };
  let event = null;
  if (channel !== 'dm') {
    const { rows } = await req.db.query('select * from ig_events where id = $1 and conversation_id = $2', [eventId || null, conversation.id]);
    event = rows[0] || null;
    if (!event) return res.status(400).json({ error: 'Pick the comment to reply to.' });
  }
  if (req.file) {
    const checked = instagram.checkFile(req.file);
    if (checked.error) return res.status(400).json({ error: checked.error });
    // Instagram takes no file in the DM to a comment: it goes when they tap the button or write the word.
    const offer = channel === 'private' ? igAutomation.fileOffer(igAutomation.teamOffer(event.id), checked.kind, text || 'Here is the file for you.') : null;
    const why = await instagram.refusal({ channel, body: offer?.body ?? text, event, conversation, file: true, quickReplies: offer?.quickReplies });
    if (why) return res.status(409).json({ error: why });
    if (!objectStorage.isConfigured()) return res.status(409).json({ error: 'Sending files is not set up on this Wasi server yet.' });
    const { rows: acc } = await req.db.query('select * from ig_accounts where id = $1', [conversation.account_id]);
    await req.commitAndRelease();
    let file;
    try {
      const row = await instagram.storeFile(req.clientId, req.file, checked, req.actorId || null);
      file = await instagram.fileForSend(req.clientId, row.id);
    } catch (err) {
      console.error('instagram: storing a file failed', { clientId: req.clientId, error: err.message });
      return res.status(502).json({ error: 'Could not store the file. Please try again.' });
    }
    if (offer) {
      const { body, quickReplies: button } = offer;
      const sent = await instagram.send(acc[0], { channel, body, quickReplies: button, file: { id: file.id }, event, conversation, source: 'human', sentBy: req.actorId });
      if (sent.status !== 'sent') return res.status(sent.status === 'skipped' ? 409 : 502).json({ error: sent.reason });
      return res.json({ id: sent.id, status: sent.status });
    }
    const sent = await instagram.send(acc[0], { channel: 'dm', body: '', file, conversation, source: 'human', sentBy: req.actorId, replyToEventId, replyToMid });
    if (sent.status !== 'sent') return res.status(sent.status === 'skipped' ? 409 : 502).json({ error: sent.reason });
    // A caption goes as its own message right after the file.
    let caption = null;
    if (text) caption = await instagram.send(acc[0], { channel: 'dm', body: text, conversation, source: 'human', sentBy: req.actorId });
    return res.json({ id: sent.id, status: sent.status, caption: caption ? { id: caption.id, status: caption.status, reason: caption.reason } : null });
  }
  const { rows: acc } = await req.db.query('select * from ig_accounts where id = $1', [conversation.account_id]);
  // The Graph call and its record use the privileged pool; free this connection first.
  await req.commitAndRelease();
  const result = await instagram.send(acc[0], { channel, body: text, event, conversation, source: 'human', sentBy: req.actorId, ...(channel === 'dm' ? rich : {}) });
  if (result.status !== 'sent') return res.status(result.status === 'skipped' ? 409 : 502).json({ error: result.reason });
  res.json({ id: result.id, status: result.status });
}));

// "Seen" when someone opens the conversation and "typing..." from the reply box. Best
// effort: the inbox never waits on or reports these.
router.post('/conversations/:id/:action(seen|typing)', anyRole, asyncHandler(async (req, res) => {
  const conversation = await ownConversation(req);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
  const { rows: acc } = await req.db.query('select * from ig_accounts where id = $1', [conversation.account_id]);
  await req.commitAndRelease();
  const why = await instagram.senderAction(acc[0], conversation, req.params.action === 'seen' ? 'mark_seen' : 'typing_on');
  res.json({ ok: !why, reason: why });
}));

// Heart one of their messages, or take it back.
router.post('/conversations/:id/react', anyRole, asyncHandler(async (req, res) => {
  const { eventId, on } = z.object({ eventId: z.string().uuid(), on: z.boolean() }).parse(req.body);
  const conversation = await ownConversation(req);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
  const { rows } = await req.db.query('select * from ig_events where id = $1 and conversation_id = $2', [eventId, conversation.id]);
  if (!rows[0] || !canReactTo(rows[0])) return res.status(400).json({ error: 'You can react only to a direct message.' });
  const { rows: acc } = await req.db.query('select * from ig_accounts where id = $1', [conversation.account_id]);
  await req.commitAndRelease();
  const why = await instagram.react(acc[0], conversation, rows[0], on);
  if (why) return res.status(409).json({ error: why });
  res.json({ ok: true, ourReaction: on ? 'love' : null });
}));

// Upload a file to use in a rule (Owner/Admin/Manager). Stored once, reused by every send.
router.post('/files', managers, parseUpload, asyncHandler(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a file.' });
  const checked = instagram.checkFile(req.file);
  if (checked.error) return res.status(400).json({ error: checked.error });
  if (!objectStorage.isConfigured()) return res.status(409).json({ error: 'Sending files is not set up on this Wasi server yet.' });
  await req.commitAndRelease();
  try {
    res.status(201).json(fileView(await instagram.storeFile(req.clientId, req.file, checked, req.actorId || null)));
  } catch (err) {
    console.error('instagram: storing a rule file failed', { clientId: req.clientId, error: err.message });
    res.status(502).json({ error: 'Could not store the file. Please try again.' });
  }
}));

// A short-lived link to view a file this client sent.
router.get('/files/:id', anyRole, asyncHandler(async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(404).json({ error: 'File not found' });
  const { rows } = await req.db.query('select * from ig_files where client_id = $1 and id = $2', [req.clientId, req.params.id]);
  const f = rows[0];
  if (!f) return res.status(404).json({ error: 'File not found' });
  if (!objectStorage.isConfigured()) return res.status(409).json({ error: 'File storage is not set up on this Wasi server.' });
  res.json({ url: await objectStorage.signedUrl(f.storage_path, SIGNED_LINK_FOR_VIEW_S), name: f.file_name, kind: f.kind, mime: f.mime });
}));

// --- IG2/IG3: rules, settings (Owner/Admin/Manager) ---
const igAutomation = require('../services/igAutomation');
const { isSource } = require('../utils/igMatch');
const igReadyMade = require('../services/igReadyMade');
const igPastComments = require('../services/igPastComments');
const aiConfig = require('../services/aiAgent/config');
const aiAgentRepo = require('../repositories/aiAgentRepo');

const COMMENT_ACTIONS = ['public_reply', 'private_reply', 'both'];
const optText = (max) => z.string().trim().max(max).nullish().transform((v) => v || null);
// Extra replies that take turns with the first (instagram-rotating-replies.md).
const variants = (max) => z.array(z.string().trim().min(1).max(max)).max(9).nullish().transform((v) => (v && v.length ? v : null));
const ruleBody = z.object({
  name: z.string().trim().min(1).max(80),
  appliesTo: z.enum(['comment', 'dm', 'story', 'story_mention']),
  mediaId: z.string().regex(/^(\d{1,30}|next:\d{1,15})$/).nullish().transform((v) => v || null), // next: sent back unchanged (igNextPost.js)
  keywords: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
  action: z.enum(['public_reply', 'private_reply', 'both', 'dm_reply', 'start_flow']),
  flowId: z.string().uuid().nullish().transform((v) => v || null), // start_flow (mc-6)
  replyText: optText(2200),
  dmText: optText(1000),
  replyVariants: variants(2200),
  dmVariants: variants(1000),
  inviteFollow: z.boolean().default(false),
  inviteText: optText(600),
  reminderHours: z.number().int().min(1).max(22).nullish().transform((v) => v || null),
  reminderText: optText(1000),
  askWhatsapp: z.boolean().default(false),
  whatsappText: optText(600),
  fileId: z.string().uuid().nullish().transform((v) => v || null),
  quickReplies: z.array(z.string().trim().min(1).max(instagram.QUICK_REPLY.title)).max(instagram.QUICK_REPLY.max).nullish()
    .transform((v) => (v && v.length ? [...new Set(v)] : null)),
  cards: z.array(z.object({
    title: z.string().trim().min(1).max(instagram.CARDS.title),
    subtitle: optText(instagram.CARDS.subtitle),
    imageFileId: z.string().uuid().nullish().transform((v) => v || null),
    buttons: z.array(z.object({
      label: z.string().trim().min(1).max(instagram.CARDS.label),
      value: z.string().trim().min(1).max(instagram.CARDS.value),
    })).max(instagram.CARDS.buttons).default([]),
  })).max(instagram.CARDS.max).nullish().transform((v) => (v && v.length ? v : null)),
  enabled: z.boolean().default(true),
  priority: z.number().int().min(-100).max(100).default(0),
}).superRefine((r, ctx) => {
  const issue = (path, message) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  const forComment = r.appliesTo === 'comment';
  if (!forComment && r.mediaId) issue('mediaId', 'Only comment rules can be limited to one post.');
  if (r.action === 'start_flow') {
    // The flow sends everything (mc-6); a rule's own reply fields don't apply.
    if (!r.flowId) issue('flowId', 'Choose the Instagram flow this rule starts.');
    return;
  }
  if (r.flowId) issue('flowId', 'Only a "Start a flow" rule has a flow.');
  if (forComment ? !COMMENT_ACTIONS.includes(r.action) : r.action !== 'dm_reply') {
    issue('action', forComment ? 'A comment rule replies publicly, privately, or both, or starts a flow.' : 'A DM, story or mention rule replies by DM or starts a flow.');
  }
  if (r.action === 'public_reply' && r.fileId) issue('fileId', 'A file goes by DM. Choose a reply that includes a DM.');
  if (forComment && r.quickReplies) issue('quickReplies', 'Quick-reply buttons work only in DM and story-reply rules.');
  if (forComment && r.cards && !r.fileId) issue('cards', 'On a comment rule, cards go out after the file. Attach a file first.');
  if ((r.inviteFollow || r.askWhatsapp || r.reminderHours) && !(forComment && r.fileId)) issue('fileId', 'Attach a file: the number question, follow invitation and reminder go around it.');
  if (!forComment && r.quickReplies && !r.replyText) issue('quickReplies', 'Quick-reply buttons need a reply text to go with.');
  // Cards do not show on Instagram on a computer: the text is what those people see.
  if (!forComment && r.cards && !r.replyText) issue('replyText', 'Write a reply text too: cards do not show on Instagram on a computer.');
  for (const [i, c] of (r.cards || []).entries()) {
    for (const b of c.buttons) {
      if (/^http:\/\//i.test(b.value)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cards', i], message: `Card ${i + 1}: links must start with https://` });
    }
  }
  if (['public_reply', 'both'].includes(r.action) && !r.replyText) issue('replyText', 'Write the reply.');
  if (r.action === 'dm_reply' && !r.replyText && !r.fileId) issue('replyText', 'Write the reply or attach a file.');
  if (['private_reply', 'both'].includes(r.action) && !r.dmText) issue('dmText', 'Write the private reply (sent by DM).');
  const tooLong = (t) => t && Buffer.byteLength(t, 'utf8') > instagram.LIMITS.dm;
  // The invitation also carries the profile link.
  if (tooLong(r.whatsappText) || tooLong(r.reminderText) || tooLong(r.inviteText && `${r.inviteText}${'x'.repeat(70)}`)) issue('reminderText', `A message is too long: Instagram allows ${instagram.LIMITS.dm} bytes in a DM (about 330 Tamil characters).`);
  if (r.replyVariants && !r.replyText) issue('replyText', 'Write the first reply too.');
  if (r.replyVariants && r.action === 'private_reply') issue('replyVariants', 'This rule sends no public reply.');
  if (r.dmVariants && !['private_reply', 'both'].includes(r.action)) issue('dmVariants', 'This rule sends no DM after a comment.');
  if (r.action === 'dm_reply' && [r.replyText, ...(r.replyVariants || [])].some(tooLong)) issue('replyText', `A DM can be at most ${instagram.LIMITS.dm} bytes (about 330 Tamil characters).`);
  if ([r.dmText, ...(r.dmVariants || [])].some(tooLong)) issue('dmText', `A DM can be at most ${instagram.LIMITS.dm} bytes (about 330 Tamil characters).`);
});
// `old`: the rule before this edit.
// A "Start a flow" rule (mc-6): the flow must be this client's Instagram flow,
// and a comment's flow can't begin with buttons or media (a comment gets one
// text-only private reply).
async function checkRuleFlow(req, b, old) {
  if (b.action !== 'start_flow') return null;
  const { rows: [flow] } = await req.db.query('select * from automation_flows where client_id = $1 and id = $2', [req.clientId, b.flowId]);
  if (!flow) return 'That flow was not found.';
  if (flow.channel !== 'instagram') return `"${flow.name}" is a WhatsApp flow. Choose an Instagram flow.`;
  if (flow.published_at) { // made in Automations: its checks, and its public reply lives on the rule
    // This form does not show that reply, so "none" does not mean "take it away".
    if (b.appliesTo === 'comment' && !b.replyText && old?.flow_id === flow.id) Object.assign(b, { replyText: old.reply_text, replyVariants: old.reply_variants });
    if (!b.enabled) return null;
    const start = igAutomationDrafts.startOf({ applies_to: b.appliesTo, media_id: b.mediaId, keywords: b.keywords, action: b.action, reply_text: b.replyText, reply_variants: b.replyVariants });
    const problem = igAutomationChecks.startProblem(await igAutomationDrafts.liveDoc(req.db, req.clientId, flow), start);
    return problem && `"${flow.name}" cannot start this way. ${problem}`;
  }
  Object.assign(b, { replyText: null, replyVariants: null });
  if (b.appliesTo === 'comment' && flow.entry_node_id) {
    const { rows: [entry] } = await req.db.query('select type from flow_nodes where client_id = $1 and id = $2', [req.clientId, flow.entry_node_id]);
    if (entry && ['send_interactive_buttons', 'send_media'].includes(entry.type)) {
      return `"${flow.name}" begins with ${entry.type === 'send_media' ? 'a media step' : 'buttons'}, but a comment's private reply can only be text. Start the flow with Send Text or Ask Question.`;
    }
  }
  return null;
}

// Rule fields a rule's kind doesn't use are stored empty: story mentions match
// any mention ('*'); a flow rule keeps only its flow, and the public reply of a comment
// (dropped again in checkRuleFlow when the flow was never published from Automations).
function normaliseRule(b) {
  const out = { ...b };
  if (out.appliesTo === 'story_mention') out.keywords = ['*'];
  if (out.action === 'start_flow') Object.assign(out, { ...(out.appliesTo !== 'comment' && { replyText: null, replyVariants: null }), dmText: null, dmVariants: null, inviteFollow: false, askWhatsapp: false, reminderHours: null, fileId: null, quickReplies: null, cards: null });
  else out.flowId = null;
  return out;
}

// The file must be this client's own.
async function checkRuleFile(req, b) {
  if (b.fileId) {
    const { rows } = await req.db.query('select id, kind from ig_files where client_id = $1 and id = $2', [req.clientId, b.fileId]);
    if (!rows[0]) return 'That file was not found. Upload it again.';
    if (b.appliesTo === 'comment') {
      const offers = [b.dmText, ...(b.dmVariants || [])].map((t) => igAutomation.fileOffer('', rows[0].kind, t));
      const { word } = offers[0];
      if (offers.some((o) => Buffer.byteLength(o.body, 'utf8') > instagram.LIMITS.dm)) return `The DM is too long: Wasi adds a line telling people how to get the file. Shorten it, or mention the word "${word}" in it yourself.`;
    }
  }
  const images = (b.cards || []).map((c) => c.imageFileId).filter(Boolean);
  if (images.length) {
    const { rows } = await req.db.query("select id from ig_files where client_id = $1 and id = any($2::uuid[]) and kind = 'image'", [req.clientId, images]);
    if (rows.length !== new Set(images).size) return 'A card picture was not found or is not a PNG/JPEG image. Upload it again.';
  }
  return null;
}
const RULES_SQL = `select r.*, f.file_name, f.kind as file_kind, f.bytes as file_bytes, fl.name as flow_name, fl.status as flow_status
  from ig_rules r left join ig_files f on f.id = r.file_id left join automation_flows fl on fl.id = r.flow_id where r.client_id = $1`;
const ruleView = (r) => ({
  id: r.id, name: r.name, appliesTo: r.applies_to, mediaId: r.media_id, keywords: r.keywords, action: r.action,
  replyText: r.reply_text, dmText: r.flow_id ? null : r.dm_text, replyVariants: r.reply_variants, dmVariants: r.dm_variants, inviteFollow: r.invite_follow, inviteText: r.invite_text, reminderHours: r.reminder_hours, reminderText: r.reminder_text, askWhatsapp: r.ask_whatsapp, whatsappText: r.whatsapp_text, enabled: r.enabled, priority: r.priority,
  quickReplies: r.quick_replies || null, cards: r.cards || null,
  flowId: r.flow_id || null, // sent back unchanged by the list's on/off switch
  flow: r.flow_id ? { id: r.flow_id, name: r.flow_name, status: r.flow_status } : null,
  file: r.file_id && !r.flow_id ? { id: r.file_id, name: r.file_name, kind: r.file_kind, bytes: r.file_bytes } : null,
});
const ruleParams = (b) => [b.name, b.appliesTo, b.mediaId, b.keywords, b.action, b.replyText, b.dmText, b.enabled, b.priority, b.fileId,
  b.quickReplies, b.cards ? JSON.stringify(b.cards) : null, b.flowId, b.replyVariants, b.dmVariants, b.inviteFollow, b.inviteText, b.askWhatsapp, b.whatsappText, b.reminderHours, b.reminderText];
async function parseRule(req, old = null) {
  const b = normaliseRule(ruleBody.parse(req.body));
  return { b, error: (await checkRuleFile(req, b)) || (await checkRuleFlow(req, b, old)) };
}
// A rule that starts an Instagram flow is part of that automation: with unpublished changes it is
// edited there only, otherwise the automation gets a new version. True when it was refused.
async function startsClosed(req, res, ...flowIds) {
  for (const id of new Set(flowIds.filter(Boolean))) {
    if (await automationFlowsRepo.allowLiveEdit(req.db, req.clientId, id)) continue;
    await req.db.query('rollback'); // the version of the other flow
    res.status(409).json({
      error: 'This automation has changes that are not published yet. Open it in Instagram, Automations to publish them or throw them away first.',
      code: 'has_unpublished_changes',
    });
    return true;
  }
  return false;
}
// The start of a published automation does not become a plain rule here: an old tab may still
// show the plain rule it was before (igAutomationDrafts.takeOverRule).
const IN_AUTOMATION = { error: 'This rule is part of an automation now. Load the page again, then change it in Instagram, Automations.', code: 'is_automation' };
const isPublished = async (req, flowId) => Boolean(flowId) && Boolean((await automationFlowsRepo.findById(req.db, req.clientId, flowId))?.published_at);
// Nothing was written because the rule changed hands, or went, after it was read.
const ruleMoved = async (req, res) => ((await oneRule(req, req.params.id))
  ? res.status(409).json(IN_AUTOMATION) : res.status(404).json({ error: 'Rule not found' }));
const oneRule = async (req, id) => (await req.db.query(`${RULES_SQL} and r.id = $2`, [req.clientId, id])).rows[0];

router.get('/rules', managers, asyncHandler(async (req, res) => {
  const { rows } = await req.db.query(`${RULES_SQL} order by r.priority desc, r.created_at`, [req.clientId]);
  res.json({ rules: rows.map(ruleView) });
}));

// Ready-made flows (instagram-ready-made.md): a filled-in form becomes an active flow; the
// page then opens the rule that starts it.
const dmText = (max) => z.string().trim().min(1).max(max).refine((t) => Buffer.byteLength(t, 'utf8') <= max, 'A message is too long for Instagram (about 330 Tamil characters).');
const readyBody = z.object({
  kind: z.enum(Object.keys(igReadyMade.KINDS)),
  intro: dmText(1000), question: dmText(900), numberText: dmText(1000), thanks: dmText(1000),
  options: z.array(z.object({ title: z.string().trim().min(1).max(instagram.QUICK_REPLY.title), text: dmText(1000).nullish() })).min(1).max(3),
}).superRefine((b, ctx) => {
  const bad = (message) => ctx.addIssue({ code: 'custom', path: ['options'], message });
  if (new Set(b.options.map((o) => o.title.toLowerCase())).size !== b.options.length) bad('Two choices have the same name.');
  if (b.kind === 'fees' && b.options.some((o) => !o.text)) bad('Write the fees for every choice.');
});
router.post('/ready-made', managers, asyncHandler(async (req, res) => {
  res.status(201).json({ flow: await igReadyMade.create(req.db, req.clientId, readyBody.parse(req.body)) });
}));

router.post('/rules', managers, asyncHandler(async (req, res) => {
  const { b, error } = await parseRule(req);
  if (error) return res.status(400).json({ error });
  const { rows: [{ n }] } = await req.db.query('select count(*)::int as n from ig_rules where client_id = $1', [req.clientId]);
  if (n >= 100) return res.status(409).json({ error: 'You can have up to 100 Instagram rules.' });
  if (await startsClosed(req, res, b.flowId)) return;
  const { rows } = await req.db.query(
    `insert into ig_rules (client_id, name, applies_to, media_id, keywords, action, reply_text, dm_text, enabled, priority, file_id, quick_replies, cards, flow_id, reply_variants, dm_variants, invite_follow, invite_text, ask_whatsapp, whatsapp_text, reminder_hours, reminder_text)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) returning id`,
    [req.clientId, ...ruleParams(b)]
  );
  res.status(201).json(ruleView(await oneRule(req, rows[0].id)));
}));

router.put('/rules/:id', managers, asyncHandler(async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(404).json({ error: 'Rule not found' });
  const old = await oneRule(req, req.params.id);
  if (!old) return res.status(404).json({ error: 'Rule not found' });
  if (isSource(old.applies_to) || old.applies_to === 'live') return res.status(409).json(IN_AUTOMATION); // this form has none of these
  const { b, error } = await parseRule(req, old);
  if (!b.flowId && await isPublished(req, old.flow_id)) return res.status(409).json(IN_AUTOMATION);
  if (error) return res.status(400).json({ error });
  if (await startsClosed(req, res, old.flow_id, b.flowId)) return;
  if (isNext(b.mediaId)) b.mediaId = old.enabled ? old.media_id : igNextPost.waitFromNow(); // found meanwhile, or waits from now
  if (old.flow_id && b.flowId) b.fileId = old.file_id; // promised by the rule before it became a start
  const { rows } = await req.db.query(
    `update ig_rules set name = $3, applies_to = $4, media_id = $5, keywords = $6, action = $7, reply_text = $8,
       dm_text = $9, enabled = $10, priority = $11, file_id = $12, quick_replies = $13, cards = $14, flow_id = $15, reply_variants = $16, dm_variants = $17,
       invite_follow = $18, invite_text = $19, ask_whatsapp = $20, whatsapp_text = $21, reminder_hours = $22, reminder_text = $23, updated_at = now()
     where client_id = $1 and id = $2 and flow_id is not distinct from $24 returning id`,
    [req.clientId, req.params.id, ...ruleParams(b), old.flow_id]
  );
  if (!rows[0]) return ruleMoved(req, res);
  res.json(ruleView(await oneRule(req, rows[0].id)));
}));

router.delete('/rules/:id', managers, asyncHandler(async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(404).json({ error: 'Rule not found' });
  const old = await oneRule(req, req.params.id);
  if (!old) return res.status(404).json({ error: 'Rule not found' });
  if (await startsClosed(req, res, old.flow_id)) return;
  const { rowCount } = await req.db.query('delete from ig_rules where client_id = $1 and id = $2 and flow_id is not distinct from $3', [req.clientId, req.params.id, old.flow_id]);
  if (!rowCount) return ruleMoved(req, res);
  res.status(204).send();
}));

// "Try a message": which rule would answer it (nothing is sent).
router.post('/rules/test', managers, asyncHandler(async (req, res) => {
  const { appliesTo, text, mediaId } = z.object({
    appliesTo: z.enum(['comment', 'dm', 'story', 'story_mention']), text: z.string().max(2200), mediaId: z.string().max(30).nullish(),
  }).parse(req.body);
  const settings = await igAutomation.getSettings(req.clientId, req.db);
  const blocked = igAutomation.blockedWord(settings.blocklist, text);
  const rows = await igAutomation.enabledRules(req.clientId, req.db);
  const kind = { comment: 'comment', dm: 'dm', story: 'story_reply', story_mention: 'story_mention' }[appliesTo];
  // No post picked: post-limited rules count too (the reply says which post).
  const candidates = mediaId ? rows : rows.map((r) => ({ ...r, media_id: null }));
  const match = blocked ? null : igAutomation.matchRule(candidates, { kind, text, media_id: mediaId || null }, { catchAll: true });
  const rule = match && rows.find((r) => r.id === match.id);
  res.json({ blocked, rule: rule ? ruleView(rule) : null });
}));

// Send a comment rule to people who already commented (instagram-past-comments.md).
// The service uses the privileged pool, so this connection is freed first.
const isUuid = (v) => z.string().uuid().safeParse(v).success;
async function pastRule(req, res) {
  const rule = isUuid(req.params.id) ? await igPastComments.findRule(req.clientId, req.params.id) : null;
  await req.commitAndRelease();
  if (!rule) res.status(404).json({ error: 'Rule not found' });
  return rule;
}
const auditPast = (req, action, detail) => auditLogRepo.record({ actor_type: 'client', actor_id: req.clientId, action, target: `${req.clientId}: ${detail}` });

router.get('/rules/:id/past-comments', managers, asyncHandler(async (req, res) => {
  const rule = await pastRule(req, res);
  if (rule) res.json(await igPastComments.overview(req.clientId, rule, { refresh: req.query.refresh === '1' }));
}));

router.post('/rules/:id/past-comments', managers, asyncHandler(async (req, res) => {
  const rule = await pastRule(req, res);
  if (!rule) return undefined;
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Confirm that you want to send this first.' });
  const ids = z.array(z.string().uuid()).min(1).max(igPastComments.MAX_PEOPLE).safeParse(req.body.eventIds);
  if (!ids.success) return res.status(400).json({ error: `Choose between 1 and ${igPastComments.MAX_PEOPLE} comments.` });
  const r = await igPastComments.startRun(req.clientId, rule, ids.data, req.body.version, req.actorId || null);
  if (r.error) return res.status(r.status).json({ error: r.error });
  await auditPast(req, 'ig_past_run_started', `Instagram rule "${rule.name}" to ${r.run.total} past comment(s), run ${r.run.id}`);
  return res.status(201).json(r.run);
}));

router.get('/past-runs', managers, asyncHandler(async (req, res) => {
  await req.commitAndRelease();
  res.json({ runs: await igPastComments.listRuns(req.clientId) });
}));

router.post('/past-runs/:id/stop', managers, asyncHandler(async (req, res) => {
  await req.commitAndRelease();
  const stopped = isUuid(req.params.id) && await igPastComments.endRun(req.clientId, req.params.id, 'Stopped by your team.');
  const [run] = isUuid(req.params.id) ? await igPastComments.listRuns(req.clientId, { id: req.params.id }) : [];
  if (!run) return res.status(404).json({ error: 'Run not found' });
  if (stopped) await auditPast(req, 'ig_past_run_stopped', `run ${run.id}, ${run.pending} not sent`);
  return res.json(run);
}));

const settingsBody = z.object({
  autoPaused: z.boolean(),
  hourlyCap: z.number().int().min(1).max(200),
  dailyCap: z.number().int().min(1).max(1000),
  blocklist: z.array(z.string().trim().min(1).max(60)).max(100),
  aiEnabled: z.boolean(),
  suggestReplies: z.boolean().optional(), // left out: unchanged
});

async function settingsView(req) {
  const s = await igAutomation.getSettings(req.clientId, req.db);
  const agent = await aiAgentRepo.findByClientId(req.db, req.clientId);
  return {
    autoPaused: s.auto_paused, hourlyCap: s.hourly_cap, dailyCap: s.daily_cap, blocklist: s.blocklist, aiEnabled: s.ai_enabled,
    suggestReplies: Boolean(s.suggest_replies),
    ai: {
      allowed: aiConfig.igPilotIncludes(req.clientId), // Wasi has opened AI on Instagram for this client
      agentReady: Boolean(agent && agent.is_enabled && agent.ai_consent_at),
      mode: agent?.mode || null,
    },
  };
}

router.get('/settings', managers, asyncHandler(async (req, res) => res.json(await settingsView(req))));

router.put('/settings', managers, asyncHandler(async (req, res) => {
  const b = settingsBody.parse(req.body);
  if (b.dailyCap < b.hourlyCap) return res.status(400).json({ error: 'The daily limit cannot be lower than the hourly limit.' });
  const blocklist = [...new Set(b.blocklist)];
  const wasOn = Boolean((await igAutomation.getSettings(req.clientId, req.db)).suggest_replies);
  const suggestReplies = b.suggestReplies ?? wasOn;
  if (suggestReplies && !wasOn && !(await aiAgentRepo.findByClientId(req.db, req.clientId))?.ai_consent_at) {
    return res.status(409).json({ error: 'Reply suggestions need your agreement to AI first. An owner or admin can give it in Settings, AI Assistant.' });
  }
  await req.db.query(
    `insert into ig_settings (client_id, auto_paused, hourly_cap, daily_cap, blocklist, ai_enabled, suggest_replies)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (client_id) do update set auto_paused = excluded.auto_paused, hourly_cap = excluded.hourly_cap,
       daily_cap = excluded.daily_cap, blocklist = excluded.blocklist, ai_enabled = excluded.ai_enabled,
       suggest_replies = excluded.suggest_replies, updated_at = now()`,
    [req.clientId, b.autoPaused, b.hourlyCap, b.dailyCap, blocklist, b.aiEnabled, suggestReplies]
  );
  res.json(await settingsView(req));
}));

// Conversation starters + menu of the (first) connected account (Owner/Admin/Manager).
const P = instagram.PROFILE;
const profileBodySchema = z.object({
  iceBreakers: z.array(z.string().trim().min(1).max(P.question)).max(P.questions),
  menu: z.array(z.object({ label: z.string().trim().min(1).max(P.label), value: z.string().trim().min(1).max(1000) })).max(P.menu),
}).superRefine((b, ctx) => {
  if (b.menu.some((m) => /^http:\/\//i.test(m.value))) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['menu'], message: 'Menu links must start with https://' });
});
const activeAccount = async (req) => (await req.db.query("select * from ig_accounts where client_id = $1 and status = 'active' order by connected_at limit 1", [req.clientId])).rows[0];

router.get('/profile', managers, asyncHandler(async (req, res) => {
  const a = await activeAccount(req);
  res.json({ connected: Boolean(a), iceBreakers: a?.ice_breakers || [], menu: a?.persistent_menu || [] });
}));

router.put('/profile', managers, asyncHandler(async (req, res) => {
  const b = profileBodySchema.parse(req.body);
  const a = await activeAccount(req);
  if (!a) return res.status(409).json({ error: 'Connect Instagram first.' });
  await req.commitAndRelease();
  const r = await instagram.setProfile(a, { iceBreakers: [...new Set(b.iceBreakers)], menu: b.menu });
  if (r.error) return res.status(502).json({ error: `Instagram refused: ${r.error}` });
  res.json({ iceBreakers: b.iceBreakers, menu: b.menu });
}));

// Posts and reels, newest first, for the rule's post picker and "Share a post" in the
// inbox. Instagram pages its answer (and may return fewer than `limit` per page), so
// follow every page, up to MEDIA_MAX (build-docs/features/instagram-post-picker.md).
const MEDIA_MAX = 500;
router.get('/media', anyRole, asyncHandler(async (req, res) => {
  const { rows } = await req.db.query("select * from ig_accounts where client_id = $1 and status = 'active' order by connected_at limit 1", [req.clientId]);
  if (!rows[0]) return res.json({ media: [] });
  await req.commitAndRelease();
  try {
    const items = await socialMeta.graphAll(`/${rows[0].ig_user_id}/media?fields=id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp&limit=100`,
      decrypt(rows[0].access_token_encrypted), MEDIA_MAX, socialMeta.config().igGraphVersion);
    // Automations that wait for "my next post": the page shows the post they got.
    const found = await igNextPost.settle(req.clientId, items).catch((err) => { console.error('igNextPost: settle failed', { clientId: req.clientId, error: err.message }); return {}; });
    res.json({ media: items.map(postView), found });
  } catch (err) {
    res.status(502).json({ error: 'Could not load your Instagram posts. Try again, or reconnect Instagram.' });
  }
}));

// Public: Meta's redirect after the Instagram (Unified Login) sign-in.
const callbackRouter = Router();
callbackRouter.get('/', asyncHandler(async (req, res) => {
  const back = (result, n) => res.redirect(`${baseUrl()}/app?instagram=${encodeURIComponent(result)}${n != null ? `&n=${n}` : ''}#instagram`);
  const clientId = readState(req.query.state);
  if (!clientId) return back('expired');
  if (!(await partnerPlan.instagramAllowed(clientId))) return back('not_enabled');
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
      await instagram.subscribeAccount(rows[0].id, String(a.id), token);
      await instagram.ensurePage(rows[0], token);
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
