// Instagram (Unified Login) ingest + sends (build-docs/features/instagram-automation.md).
// Webhook entries arrive via routes/socialWebhook.js (object 'instagram').
// Privileged pool: webhooks have no client session; every query names client_id.
const { pool } = require('../db/pool');
const { PERSON_ACTED_SQL } = require('./aiAgent/handoverOffer');
const { linkMessage } = require('../utils/igLinkButtons');
const igLinks = require('./igLinks');
const socialMeta = require('../utils/socialMeta');
const partnerPlan = require('./partnerPlan');
const { decrypt } = require('../utils/encryption');
const crypto = require('crypto');
const objectStorage = require('../utils/objectStorage');
const inboundMedia = require('./igInboundMedia');
const igLive = require('./igLive');
const { isComment } = require('../utils/igMatch');
const contactFlowStateRepo = require('../repositories/contactFlowStateRepo');

const DM_WINDOW_MS = 24 * 60 * 60 * 1000;
const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// public = characters (comment replies); private/dm = UTF-8 BYTES (Meta: "1000 bytes
// or less"), so a Tamil DM fits about 330 characters.
const LIMITS = { public: 2200, private: 1000, dm: 1000 };
const BYTE_LIMITED = new Set(['private', 'dm']);
const MB = 1024 * 1024;
// What an Instagram DM can carry (Meta Send Messages docs, read 2026-12-12).
const FILE_KINDS = {
  image: { label: 'An image', max: 8 * MB, exts: ['png', 'jpg', 'jpeg'] },
  video: { label: 'A video', max: 25 * MB, exts: ['mp4', 'ogg', 'avi', 'mov', 'webm'] },
  audio: { label: 'An audio file', max: 25 * MB, exts: ['aac', 'm4a', 'wav'] },
  file: { label: 'A PDF', max: 25 * MB, exts: ['pdf'] },
};
const EXT_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', mp4: 'video/mp4', ogg: 'video/ogg', avi: 'video/x-msvideo',
  mov: 'video/quicktime', webm: 'video/webm', aac: 'audio/aac', m4a: 'audio/mp4', wav: 'audio/wav', pdf: 'application/pdf',
};
// File signatures for the types where one is reliable; a renamed file fails here, not at Meta.
const MAGIC = { pdf: [0x25, 0x50, 0x44, 0x46], png: [0x89, 0x50, 0x4e, 0x47], jpg: [0xff, 0xd8, 0xff], jpeg: [0xff, 0xd8, 0xff] };

// { kind, ext, mime } for a file Instagram accepts, or { error } saying why not.
function checkFile(file) {
  if (!file || !file.buffer || !file.size) return { error: 'The file is empty.' };
  const ext = String(file.originalname || '').toLowerCase().split('.').pop();
  const kind = Object.keys(FILE_KINDS).find((k) => FILE_KINDS[k].exts.includes(ext));
  if (!kind) return { error: 'Instagram DMs accept PDF, PNG or JPEG images, MP4/MOV/WEBM/OGG/AVI video, and AAC/M4A/WAV audio.' };
  const rule = FILE_KINDS[kind];
  if (file.size > rule.max) return { error: `${rule.label} can be at most ${rule.max / MB} MB on Instagram.` };
  const magic = MAGIC[ext];
  if (magic && !magic.every((b, i) => file.buffer[i] === b)) return { error: `This file is not a real .${ext} file.` };
  return { kind, ext, mime: EXT_MIME[ext] };
}
const MESSAGING_KINDS = new Set(['dm', 'story_reply', 'story_mention', 'link_open']);
// Rich DMs (phase D; Meta docs read 2026-12-12). Quick replies and cards do not show on
// Instagram on a computer, so a rule with cards also sends its text.
const QUICK_REPLY = { max: 13, title: 20 };
// A quick reply is a label, or { title, payload } when a flow needs the button id
// back (mc-6); the payload arrives as message.quick_reply.payload on a tap.
const qrTitle = (q) => (typeof q === 'string' ? q : q?.title);
const CARDS = { max: 10, title: 80, subtitle: 80, buttons: 3, label: 20, value: 1000 };
const SIGNED_LINK_FOR_META_S = 60 * 60; // Meta downloads it right away

// Stores a checked file privately (Supabase Storage) and records it. Returns the ig_files row.
async function storeFile(clientId, file, checked, createdBy = null) {
  const path = `ig/${clientId}/${crypto.randomUUID()}.${checked.ext}`;
  await objectStorage.put(path, file.buffer, checked.mime);
  // multer reads multipart file names as latin1; browsers send UTF-8 (Tamil names).
  const name = Buffer.from(String(file.originalname || `file.${checked.ext}`), 'latin1').toString('utf8')
    .replace(/[\u0000-\u001f/\\]/g, '_').slice(0, 200);
  const { rows } = await pool.query(
    'insert into ig_files (client_id, storage_path, file_name, mime, kind, bytes, created_by) values ($1, $2, $3, $4, $5, $6, $7) returning *',
    [clientId, path, name, checked.mime, checked.kind, file.size, createdBy]
  );
  return rows[0];
}

// What send() needs for one stored file: { id, kind, url } with a fresh 1-hour link, or null.
async function fileForSend(clientId, fileId) {
  if (!fileId) return null;
  const { rows } = await pool.query('select id, kind, file_name, storage_path from ig_files where client_id = $1 and id = $2', [clientId, fileId]);
  if (!rows[0]) return null;
  return { id: rows[0].id, kind: rows[0].kind, name: rows[0].file_name, url: await objectStorage.signedUrl(rows[0].storage_path, SIGNED_LINK_FOR_META_S) };
}

const str = (v) => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);
// Webhook times are seconds (entry.time) or milliseconds (messaging.timestamp).
function toDate(v) {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  if (typeof n === 'number' && Number.isFinite(n) && n > 0) return new Date(n > 1e12 ? n : n * 1000);
  return null;
}

// How they got here: a link with a name in it (ig.me/m/<username>?ref=<name>) or an ad.
// Returns { type, key, ... } or null. An ad without an id still counts as "any ad".
function parseReferral(r) {
  if (!r || typeof r !== 'object') return null;
  const adId = str(r.ad_id);
  if (adId || r.source === 'ADS') {
    const ad = r.ads_context_data || {};
    return { type: 'ad', key: adId, title: str(ad.ad_title)?.slice(0, 200) || null, photo: str(ad.photo_url) || str(ad.video_url) };
  }
  const ref = str(r.ref);
  return ref ? { type: 'link', key: ref.toLowerCase().slice(0, 200) } : null;
}
// The link or ad was opened in a chat that already exists, and nothing was written (yet).
function parseLinkOpen(igUserId, m, fallbackTime) {
  const sender = str(m.sender?.id);
  const referral = parseReferral(m.referral);
  if (!sender || sender === igUserId || !referral) return null;
  const at = m.timestamp ?? fallbackTime;
  return {
    kind: 'link_open', providerId: `open:${sender}:${at}`, authorId: sender, authorHandle: null,
    text: null, attachments: null, mediaId: null, parentId: null, occurredAt: toDate(at), raw: m, referral,
  };
}

function parseMessage(igUserId, m, fallbackTime) {
  const message = m?.message;
  if (!message || message.is_echo === true) return null; // echoes are our own sends
  const mid = str(message.mid);
  const sender = str(m.sender?.id);
  if (!mid || !sender || sender === igUserId) return null;
  const storyMention = (message.attachments || []).some((a) => a?.type === 'story_mention');
  return {
    kind: storyMention ? 'story_mention' : message.reply_to?.story ? 'story_reply' : 'dm',
    providerId: mid,
    authorId: sender,
    authorHandle: null,
    text: str(message.text),
    attachments: inboundMedia.parseAttachments(message.attachments),
    mediaId: str(message.reply_to?.story?.id),
    parentId: null,
    occurredAt: toDate(m.timestamp ?? fallbackTime),
    raw: m,
    referral: parseReferral(message.referral || m.referral),
  };
}

// A tap on a card button or an ice breaker arrives as a postback. It is kept as a DM whose
// text is the button label (what the person saw), so rules and the AI treat it like typing it.
function parsePostback(igUserId, m, fallbackTime) {
  const sender = str(m.sender?.id);
  const pb = m.postback;
  const text = str(pb.title) || str(pb.payload);
  if (!sender || sender === igUserId || !text) return null;
  const at = m.timestamp ?? fallbackTime;
  return {
    kind: 'dm', providerId: str(pb.mid) || `postback:${sender}:${at}`, authorId: sender, authorHandle: null,
    text, attachments: null, mediaId: null, parentId: null, occurredAt: toDate(at), raw: m,
    referral: parseReferral(pb.referral || m.referral),
  };
}

// Pure: reactions in one webhook entry -> [{ mid, emoji|null, by }]. Unreact = emoji null.
function parseReactions(entry) {
  const igUserId = str(entry?.id);
  const out = [];
  for (const m of Array.isArray(entry?.messaging) ? entry.messaging : []) {
    const r = m?.reaction;
    const mid = str(r?.mid);
    const by = str(m.sender?.id);
    if (!mid || !by || by === igUserId) continue;
    out.push({ mid, by, emoji: r.action === 'unreact' ? null : (str(r.emoji) || str(r.reaction) || 'love').slice(0, 16) });
  }
  return out;
}

// Pure: the account's own messages coming back (is_echo). Wasi's sends echo
// too; handleInstagramEntry tells them apart by ig_sends.provider_id.
function parseEchoes(entry) {
  const igUserId = str(entry?.id);
  const out = [];
  for (const m of Array.isArray(entry?.messaging) ? entry.messaging : []) {
    const mid = str(m?.message?.mid);
    const to = str(m?.recipient?.id);
    if (m?.message?.is_echo === true && mid && to && str(m.sender?.id) === igUserId) out.push({ mid, to });
  }
  return out;
}

// An echo no ig_sends row claims is a person replying from the Instagram app:
// that conversation's bot flow ends (fix plan A3, decision D1). Checked after a
// pause, because the echo of our own send can arrive before its provider_id
// is stored.
const ECHO_CHECK = { delayMs: 5000, pending: new Set() };
function checkEchoLater(account, echo) {
  const p = new Promise((resolve) => setTimeout(resolve, ECHO_CHECK.delayMs).unref?.()).then(async () => {
    const ours = await pool.query('select 1 from ig_sends where account_id = $1 and provider_id = $2', [account.id, echo.mid]);
    if (ours.rowCount) return;
    const { rows: [conv] } = await pool.query(
      `update ig_conversations set last_human_reply_at = now() where account_id = $1 and ig_user_id = $2 returning id`,
      [account.id, echo.to]
    );
    if (conv) await contactFlowStateRepo.endActive(pool, account.client_id, { igConversationId: conv.id }, 'person_replied_from_instagram');
  }).catch((err) => console.error('[instagram] echo check failed:', err.message)).finally(() => ECHO_CHECK.pending.delete(p));
  ECHO_CHECK.pending.add(p);
}

// Pure: one webhook entry -> events. Unknown shapes are skipped, never thrown on.
function parseEntry(entry) {
  const igUserId = str(entry?.id);
  if (!igUserId) return [];
  const out = [];
  for (const m of Array.isArray(entry.messaging) ? entry.messaging : []) {
    const ev = m?.postback ? parsePostback(igUserId, m, entry.time)
      : m?.referral && !m.message ? parseLinkOpen(igUserId, m, entry.time) : parseMessage(igUserId, m, entry.time);
    if (ev) out.push(ev);
  }
  for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
    const value = change?.value;
    if (!value || typeof value !== 'object') continue;
    if (change.field === 'messages') {
      const ev = parseMessage(igUserId, value, entry.time);
      if (ev) out.push(ev);
    } else if (change.field === 'comments' || change.field === 'live_comments') {
      const id = str(value.id) || str(value.comment_id);
      if (!id) continue;
      out.push({
        // Some setups send live comments under "comments" too (Meta's docs).
        kind: change.field === 'live_comments' || value.media?.media_product_type === 'LIVE' ? 'live_comment' : 'comment', providerId: id, authorId: str(value.from?.id), authorHandle: str(value.from?.username),
        text: str(value.text), mediaId: str(value.media?.id), parentId: str(value.parent_id),
        occurredAt: toDate(entry.time), raw: value,
      });
    } else if (change.field === 'mentions') {
      const id = str(value.comment_id) || str(value.media_id);
      if (!id) continue;
      out.push({
        kind: 'mention', providerId: id, authorId: null, authorHandle: null, text: null,
        mediaId: str(value.media_id), parentId: null, occurredAt: toDate(entry.time), raw: value,
        mention: { commentId: str(value.comment_id), mediaId: str(value.media_id) },
      });
    }
  }
  return out.map((e) => ({ ...e, igUserId }));
}

const igGraph = (path, opts = {}) => socialMeta.graph(path, { version: socialMeta.config().igGraphVersion, ...opts });

// Graph error 190 = the token no longer works: stop using the account.
async function markIfTokenDead(account, err) {
  if (err?.metaError?.code !== 190) return;
  await pool.query(
    "update ig_accounts set status = 'expired', last_error = 'Instagram sign-in expired. Reconnect.' where id = $1",
    [account.id]
  );
}

// Mentions arrive as ids only; fetch text/author with the account token. Best effort.
async function fillMention(account, token, ev) {
  try {
    const field = ev.mention.commentId
      ? `mentioned_comment.comment_id(${ev.mention.commentId}){text,username,timestamp,media{id}}`
      : `mentioned_media.media_id(${ev.mention.mediaId}){caption,username,timestamp}`;
    const r = await igGraph(`/${account.ig_user_id}?fields=${encodeURIComponent(field)}`, { accessToken: token });
    const m = r.mentioned_comment || r.mentioned_media || {};
    ev.text = m.text || m.caption || null;
    ev.authorHandle = m.username || null;
    ev.mediaId = m.media?.id || ev.mediaId;
  } catch (err) { await markIfTokenDead(account, err); }
}

async function fetchHandle(account, token, igsid) {
  try { return (await igGraph(`/${igsid}?fields=username`, { accessToken: token })).username || null; } catch { return null; }
}

// Does this person follow the account? true / false, or null when Instagram won't say
// (it answers only once they have sent a DM). Callers must not block on null.
async function isFollower(account, igsid) {
  try {
    const r = await igGraph(`/${igsid}?fields=is_user_follow_business`, { accessToken: decrypt(account.access_token_encrypted) });
    return typeof r.is_user_follow_business === 'boolean' ? r.is_user_follow_business : null;
  } catch (err) {
    console.warn('instagram: follow check failed', { igUserId: account.ig_user_id, error: err.message });
    return null;
  }
}

async function upsertConversation(account, ev) {
  if (!ev.authorId) return null;
  // Opening a link opens Instagram's 24 hours too (Meta's ig.me page says so). For an ad opened
  // without a message Meta does not, so that alone allows no DM.
  const messaging = MESSAGING_KINDS.has(ev.kind) && !(ev.kind === 'link_open' && ev.referral.type === 'ad');
  const { rows } = await pool.query(
    `insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_inbound_at, last_activity_at)
     values ($1, $2, $3, $4, $5, now())
     on conflict (account_id, ig_user_id) do update set
       handle = coalesce(excluded.handle, ig_conversations.handle),
       last_inbound_at = greatest(ig_conversations.last_inbound_at, excluded.last_inbound_at),
       remind_at = case when excluded.last_inbound_at is null then ig_conversations.remind_at end, -- they wrote: no reminder
       last_activity_at = now()
     returning *`,
    [account.client_id, account.id, ev.authorId, ev.authorHandle, messaging ? (ev.occurredAt || new Date()) : null]
  );
  return rows[0];
}

// Hooks run on each NEW, not-own event (rules, then AI). Filled in by the
// automation steps; kept as a list so ingest does not depend on them.
const NEW_EVENT_HOOKS = [];

// A hook that goes on after the webhook returns BACKGROUND and calls finishEvent itself.
const BACKGROUND = 'background';
// Nothing more to do for this event (ig_events.auto_state, migration 164). One that was
// put in the waiting line meanwhile stays there.
const finishEvent = (eventId) => pool.query("update ig_events set auto_state = null where id = $1 and auto_state = 'handling'", [eventId]);

// Webhook entry for object 'instagram'. Idempotent on (account, provider_id).
async function handleInstagramEntry(entry) {
  const events = parseEntry(entry);
  const reactions = parseReactions(entry);
  const echoes = parseEchoes(entry);
  if (!events.length && !reactions.length && !echoes.length) return;
  const { rows } = await pool.query("select * from ig_accounts where ig_user_id = $1 and status = 'active'", [str(entry.id)]);
  const account = rows[0];
  // Ids only, never message text: shows an id mismatch instead of a silent drop.
  if (!account) console.warn('[instagram] event for an unknown account', { entryId: str(entry.id), events: events.length });
  if (!account || !(await partnerPlan.instagramAllowed(account.client_id))) return;
  // A reaction to one of our messages: shown on that message in the thread.
  for (const r of reactions) {
    await pool.query('update ig_sends set customer_reaction = $3 where account_id = $1 and provider_id = $2', [account.id, r.mid, r.emoji]);
  }
  for (const e of echoes) checkEchoLater(account, e);
  if (!events.length) return;
  const token = decrypt(account.access_token_encrypted);
  for (const ev of events) {
    const exists = await pool.query('select 1 from ig_events where account_id = $1 and provider_id = $2', [account.id, ev.providerId]);
    if (exists.rowCount) continue;
    if (ev.kind === 'mention') await fillMention(account, token, ev);
    if (MESSAGING_KINDS.has(ev.kind) && !ev.authorHandle) ev.authorHandle = await fetchHandle(account, token, ev.authorId);
    const isOwn = ev.authorId === account.ig_user_id || (ev.authorHandle && ev.authorHandle === account.username);
    const conversation = isOwn ? null : await upsertConversation(account, ev);
    const inserted = await pool.query(
      `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text,
         media_id, parent_id, is_own, occurred_at, raw, attachments, auto_state, referral)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       on conflict (account_id, provider_id) do nothing returning *`,
      [account.client_id, account.id, conversation?.id || null, ev.kind, ev.providerId, ev.authorId, ev.authorHandle,
        ev.text, ev.mediaId, ev.parentId, Boolean(isOwn), ev.occurredAt, JSON.stringify(ev.raw ?? null),
        ev.attachments ? JSON.stringify(ev.attachments) : null, conversation ? 'new' : null,
        ev.referral ? JSON.stringify(ev.referral) : null]
    );
    const row = inserted.rows[0];
    if (!row || row.is_own) continue;
    inboundMedia.startCopy(row); // background: Meta's media links expire
    if (row.kind === 'live_comment') { if (conversation) igLive.later(row, () => handleNew(account, conversation, row)); } else await handleNew(account, conversation, row);
  }
}
async function handleNew(account, conversation, row) {
  // Taken once: if the process stops before this, igWaitingLine picks the event up.
  if (conversation && !(await pool.query("update ig_events set auto_state = 'handling', auto_at = now() where id = $1 and auto_state = 'new'", [row.id])).rowCount) return;
  let background = false;
  for (const hook of NEW_EVENT_HOOKS) {
    // A failing automation must never lose the event or make Meta retry it.
    try { if ((await hook({ account, conversation, event: row })) === BACKGROUND) background = true; } catch (err) {
      console.error('instagram: automation hook failed', { eventId: row.id, error: err.message });
    }
  }
  if (!background) await finishEvent(row.id);
}

// Why a send is not allowed right now, or null. Checked again at send time.
async function refusal({ channel, body, event, conversation, file, heart, mediaShareId, cards, quickReplies }, now = new Date()) {
  const text = String(body || '').trim();
  // A comment's DM carries no file, only the offer of one: then `file` is its id without a link.
  const offered = channel === 'private' && file && !file.url;
  const rich = Boolean((file && !offered) || heart || mediaShareId || cards?.length);
  if ((rich && channel !== 'dm') || (quickReplies?.length && channel === 'public')) return 'Files, buttons, cards, hearts and shared posts can be sent only in a direct message.';
  if (!text && !rich) return 'Write a message first.';
  if (quickReplies?.length) {
    if (!text || rich) return 'Quick-reply buttons go with a text message.';
    if (quickReplies.length > QUICK_REPLY.max) return `Instagram allows at most ${QUICK_REPLY.max} quick-reply buttons.`;
    if (quickReplies.some((q) => !qrTitle(q) || qrTitle(q).length > QUICK_REPLY.title)) return `Each quick-reply button can be at most ${QUICK_REPLY.title} characters.`;
  }
  if (cards && cards.length > CARDS.max) return `Instagram allows at most ${CARDS.max} cards.`;
  if (BYTE_LIMITED.has(channel) && Buffer.byteLength(text, 'utf8') > LIMITS[channel]) {
    return `Too long: Instagram allows ${LIMITS[channel]} bytes in a DM (about ${LIMITS[channel]} English or 330 Tamil characters).`;
  }
  if (!BYTE_LIMITED.has(channel) && text.length > LIMITS[channel]) return `Too long: Instagram allows ${LIMITS[channel]} characters here.`;
  if (channel === 'dm') {
    const at = conversation?.last_inbound_at ? new Date(conversation.last_inbound_at).getTime() : null;
    if (at === null || now.getTime() - at >= DM_WINDOW_MS) return 'More than 24 hours since this person last messaged you. Instagram only allows a DM inside that window.';
  }
  if (channel === 'private' || channel === 'public') {
    if (event?.deleted_at) return 'This comment was deleted.';
    if (!event || !(isComment(event.kind) || event.kind === 'mention')) return 'Pick a comment to reply to.';
    if (channel === 'public' && event.kind === 'live_comment') return 'Wasi answers a comment on a live video only with a private message.';
  }
  if (channel === 'private') {
    if (!isComment(event.kind)) return 'A private reply works only on a comment on your own post.';
    if (event.kind === 'live_comment' && igLive.isOver(event.media_id)) return igLive.ENDED;
    const at = new Date(event.occurred_at || event.created_at).getTime();
    if (now.getTime() - at >= PRIVATE_REPLY_WINDOW_MS) return 'More than 7 days since this comment. Instagram no longer allows a private reply.';
    const sent = await pool.query("select 1 from ig_sends where event_id = $1 and channel = 'private' and status = 'sent'", [event.id]);
    if (sent.rowCount) return 'This comment already got its one private reply.';
  }
  return null;
}

// What a send carried besides text and a file, for the thread view (no signed links).
function richExtra(req) {
  const x = {};
  if (req.quickReplies?.length) x.quickReplies = req.quickReplies.map(qrTitle);
  if (req.linkButton) x.linkButton = true;
  if (req.links?.length) x.links = req.links; // ig_links rows, for who opened them
  if (req.heart) x.heart = true;
  if (req.mediaShareId) x.mediaShareId = req.mediaShareId;
  if (req.cards?.length) x.cards = req.cards.map((c) => ({ title: c.title, subtitle: c.subtitle || null, buttons: (c.buttons || []).map((b) => b.label) }));
  if (req.replyToEventId) x.replyToEventId = req.replyToEventId;
  return Object.keys(x).length ? x : null;
}

const OPTED_OUT = 'This person wrote STOP, so they get no automatic messages. Your team can still reply.';
// Read fresh: a STOP counts from the moment it is stored, also for a reply already under way.
async function optedOut(conversationId) {
  if (!conversationId) return false;
  const { rows: [c] } = await pool.query('select opted_out_at from ig_conversations where id = $1', [conversationId]);
  return Boolean(c?.opted_out_at);
}

async function record(account, req, status, extra = {}) {
  const { channel, body, event, conversation, source, ruleId = null, sentBy = null, model = null, costPaise = null, file = null } = req;
  // noAnswer: Meta never replied (timeout, network), so the message may be out.
  // waiting: held back by a sending limit; igWaitingLine replaces this row by the outcome.
  // code: the reason, for programs.
  // live: the live video this belongs to, apart from the hourly and daily limits.
  const live = req.live || (event?.kind === 'live_comment' ? igLive.keyOf(event) : null);
  const rich = { ...richExtra(req), ...(live ? { live } : {}), ...(extra.noAnswer ? { noAnswer: true } : {}), ...(extra.waiting ? { waiting: true } : {}), ...(extra.code ? { code: extra.code } : {}) };
  const { rows } = await pool.query(
    `insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, rule_id, status, reason, provider_id, sent_by, model, cost_paise, file_id, extra)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) returning *`,
    [account.client_id, account.id, conversation?.id || event?.conversation_id || null, event?.id || null, channel, String(body ?? ''),
      source, ruleId, status, extra.reason || null, extra.providerId || null, sentBy, model, costPaise, file?.id || null, Object.keys(rich).length ? JSON.stringify(rich) : null]
  );
  return rows[0];
}

// Pure: the Graph `message` for a DM. Card images and files must already be signed links.
function dmMessage(req) {
  if (req.file?.url) return { attachment: { type: req.file.kind, payload: { url: req.file.url } } };
  if (req.heart) return { attachment: { type: 'like_heart' } };
  if (req.mediaShareId) return { attachment: { type: 'MEDIA_SHARE', payload: { id: req.mediaShareId } } };
  if (req.cards?.length) {
    return { attachment: { type: 'template', payload: { template_type: 'generic', elements: req.cards.map((c) => ({
      title: c.title,
      ...(c.subtitle ? { subtitle: c.subtitle } : {}),
      ...(c.imageUrl ? { image_url: c.imageUrl } : {}),
      ...(c.buttons?.length ? { buttons: c.buttons.map((b) => (/^https:\/\//i.test(b.value)
        ? { type: 'web_url', url: b.value, title: b.label }
        : { type: 'postback', title: b.label, payload: b.value || b.label })) } : {}),
    })) } } };
  }
  const message = { text: req.body };
  if (req.quickReplies?.length) {
    message.quick_replies = req.quickReplies.map((q) => ({ content_type: 'text', title: qrTitle(q), payload: typeof q === 'string' ? q : String(q.payload || q.title) }));
  }
  return message;
}

// Whether Instagram refuses our private messages; the page shows a warning meanwhile. Never
// throws: this must not turn a message that went out into a failed one.
const setDmBlocked = (account, on) => pool.query('update ig_accounts set dm_blocked_at = case when $2 then now() end where id = $1 and (dm_blocked_at is null) = $2', [account.id, on])
  .catch((err) => console.error('instagram: noting refused private messages failed', { accountId: account.id, error: err.message }));

// Token, permission or window, limits, and Meta's own trouble (which may have sent it).
const NOT_THE_BUTTON = new Set([-1, 1, 2, 4, 10, 17, 32, 190, 200, 613]);

// Sends one reply and records it. Never throws for a Meta refusal: returns
// the ig_sends row (status sent / skipped / failed) so callers can report it.
async function send(account, original) {
  let req = original;
  const { channel, body, event } = req;
  // instagramAllowed also refuses a blocked account (A2, TC-0746), whoever sends.
  const why = account.status !== 'active' ? 'This Instagram account is disconnected. Reconnect it in Wasi.'
    : !(await partnerPlan.instagramAllowed(account.client_id)) ? 'Instagram is off for this account, or the account is not active.'
      // Every automatic send, whoever makes it (rule, flow, AI, reminder, past comments).
      : req.source !== 'human' && !req.stopNotice && await optedOut(req.conversation?.id || event?.conversation_id) ? OPTED_OUT
        : await refusal(req);
  if (why) return record(account, req, 'skipped', { reason: why });
  const token = decrypt(account.access_token_encrypted);
  // Links go as buttons. null when there is none, or when Meta refused it: then the text goes.
  const withLinkButton = async (post) => {
    const plain = req.plainLink || req.file || req.heart || req.mediaShareId || req.cards?.length;
    const message = plain ? null : linkMessage(String(body || ''), req.quickReplies, account.username);
    if (!message) return null;
    const { message: withCount, ids } = await igLinks.counted(account.client_id, message);
    req = { ...req, links: ids };
    try {
      const sent = await post(withCount);
      req = { ...req, linkButton: true };
      return sent;
    } catch (err) {
      // Only when the button can be the reason; after anything else the text would fail too.
      if (!err.metaError || NOT_THE_BUTTON.has(err.metaError.code) || socialMeta.isDmBlocked(err)) throw err;
      await igLinks.drop(ids); // only now: after any other trouble the message may be out
      req = { ...req, links: [] };
      console.warn('instagram: link button refused, sending the text', { code: err.metaError.code, error: err.message });
      return null;
    }
  };
  try {
    let r;
    if (channel === 'dm') {
      // A file goes by a short-lived signed link that Meta downloads (req.file.url).
      const post = (message) => igGraph(`/${account.ig_user_id}/messages`, { method: 'POST', accessToken: token, body: { recipient: { id: req.conversation.ig_user_id }, message, ...(req.replyToMid ? { reply_to: { mid: req.replyToMid } } : {}) } });
      r = await withLinkButton(post) || await post(dmMessage(req));
    } else if (channel === 'private') {
      const post = (message) => igGraph(`/${account.ig_user_id}/messages`, { method: 'POST', accessToken: token, body: { recipient: { comment_id: event.provider_id }, message } });
      try { r = await withLinkButton(post) || await post(dmMessage(req)); } catch (err) {
        // Meta doesn't document buttons in a private reply: if it refuses, the text goes alone.
        // Only on Meta's own refusal; after a timeout the message may already be out.
        if (!req.quickReplies?.length || !err.metaError || err.metaError.code === 190 || socialMeta.isDmBlocked(err)) throw err;
        console.warn('instagram: private reply with a button refused, sending text only', { code: err.metaError.code, error: err.message });
        req = { ...req, quickReplies: null };
        r = await post(dmMessage(req));
      }
    } else if (event.kind === 'mention') {
      // A mention in a caption has no comment: Meta then wants the post alone.
      const where = event.raw?.comment_id ? { comment_id: event.provider_id, media_id: event.media_id || '' } : { media_id: event.media_id || event.provider_id };
      r = await igGraph(`/${account.ig_user_id}/mentions?${new URLSearchParams({ ...where, message: body })}`, { method: 'POST', accessToken: token });
    } else {
      r = await igGraph(`/${event.provider_id}/replies?${new URLSearchParams({ message: body })}`, { method: 'POST', accessToken: token });
    }
    const row = await record(account, req, 'sent', { providerId: String(r.id || r.message_id || '') || null });
    if (channel !== 'public') await setDmBlocked(account, false);
    const convId = row.conversation_id;
    if (convId && req.source === 'human' && !req.promised) { // promised: they fetched a file the team offered before
      await pool.query(`update ig_conversations set last_human_reply_at = now(), remind_at = null, ai_handover_reason = null, ai_handover_at = null, ${PERSON_ACTED_SQL} where id = $1`, [convId]);
      await contactFlowStateRepo.endActive(pool, account.client_id, { igConversationId: convId }, 'person_replied'); // A3, D1
    }
    return row;
  } catch (err) {
    await markIfTokenDead(account, err);
    if (err.code === '23505') return record(account, req, 'skipped', { reason: 'This comment already got its one private reply.' });
    if (event?.kind === 'live_comment' && err.metaError && await igLive.checkOver(account, event.media_id, igGraph, token)) return record(account, req, 'failed', { reason: igLive.ENDED, code: 'live_ended' });
    if (channel !== 'public' && socialMeta.isDmBlocked(err)) {
      await setDmBlocked(account, true);
      return record(account, req, 'failed', { reason: socialMeta.DM_BLOCKED, code: 'dm_blocked' });
    }
    return record(account, req, 'failed', { reason: err.message.slice(0, 500), noAnswer: !err.metaError });
  }
}

// Our heart on one of their messages (on = true) or taking it back. Instagram's send API
// takes only the "love" reaction; same 24-hour window as a DM. Returns null or why not.
async function react(account, conversation, event, on, now = new Date()) {
  const at = conversation?.last_inbound_at ? new Date(conversation.last_inbound_at).getTime() : null;
  if (at === null || now.getTime() - at >= DM_WINDOW_MS) return 'More than 24 hours since this person last messaged you. Instagram only allows a reaction inside that window.';
  if (account.status !== 'active') return 'This Instagram account is disconnected. Reconnect it in Wasi.';
  try {
    await igGraph(`/${account.ig_user_id}/messages`, { method: 'POST', accessToken: decrypt(account.access_token_encrypted), body: {
      recipient: { id: conversation.ig_user_id }, sender_action: on ? 'react' : 'unreact',
      payload: on ? { message_id: event.provider_id, reaction: 'love' } : { message_id: event.provider_id },
    } });
  } catch (err) {
    await markIfTokenDead(account, err);
    return `Instagram refused: ${err.message}`.slice(0, 500);
  }
  await pool.query('update ig_events set our_reaction = $2 where id = $1', [event.id, on ? 'love' : null]);
  return null;
}

// typing_on / mark_seen on a DM conversation, inside the 24-hour window. Best effort:
// returns null, or why it was not sent (never throws). Not yet confirmed live for a
// Unified Login account (Meta documents sender actions with Page tokens).
async function senderAction(account, conversation, action, now = new Date()) {
  const at = conversation?.last_inbound_at ? new Date(conversation.last_inbound_at).getTime() : null;
  if (at === null || now.getTime() - at >= DM_WINDOW_MS) return 'outside the 24-hour window';
  if (account.status !== 'active') return 'account disconnected';
  try {
    await igGraph(`/${account.ig_user_id}/messages`, { method: 'POST', accessToken: decrypt(account.access_token_encrypted), body: {
      recipient: { id: conversation.ig_user_id }, sender_action: action,
    } });
    return null;
  } catch (err) {
    await markIfTokenDead(account, err);
    return err.message.slice(0, 300);
  }
}

// Conversation starters (up to 4 questions) and the persistent menu. A tap arrives as a
// postback (see parsePostback), so rules and the AI see the question or label as text.
// Endpoint for a Unified Login account is not confirmed: Meta's error is shown as is.
const PROFILE = { questions: 4, question: 80, menu: 5, label: 30 };
function profileBody({ iceBreakers, menu }) {
  const body = { platform: 'instagram' };
  if (iceBreakers.length) body.ice_breakers = [{ locale: 'default', call_to_actions: iceBreakers.map((q) => ({ question: q, payload: q })) }];
  if (menu.length) {
    body.persistent_menu = [{ locale: 'default', call_to_actions: menu.map((m) => (/^https:\/\//i.test(m.value)
      ? { type: 'web_url', title: m.label, url: m.value }
      : { type: 'postback', title: m.label, payload: m.value || m.label })) }];
  }
  return body;
}
async function setProfile(account, { iceBreakers, menu }) {
  const token = decrypt(account.access_token_encrypted);
  const path = `/${account.ig_user_id}/messenger_profile`;
  try {
    const clear = [!iceBreakers.length && 'ice_breakers', !menu.length && 'persistent_menu'].filter(Boolean);
    if (clear.length) await igGraph(path, { method: 'DELETE', accessToken: token, body: { platform: 'instagram', fields: clear } });
    if (iceBreakers.length || menu.length) await igGraph(path, { method: 'POST', accessToken: token, body: profileBody({ iceBreakers, menu }) });
  } catch (err) {
    await markIfTokenDead(account, err);
    return { error: err.message.slice(0, 500) };
  }
  await pool.query('update ig_accounts set ice_breakers = $2, persistent_menu = $3 where id = $1',
    [account.id, iceBreakers.length ? JSON.stringify(iceBreakers) : null, menu.length ? JSON.stringify(menu) : null]);
  return {};
}

// Webhook fields to ask for, best first. Meta's docs name the reactions field and the one for
// links and ads (referral) two ways, so each step changes or drops one field; whatever Meta
// accepts is stored on the account.
const LINK_SETS = [
  'comments,mentions,messages,messaging_postbacks,message_reactions,messaging_referral',
  'comments,mentions,messages,messaging_postbacks,message_reactions,messaging_referrals',
  'comments,mentions,messages,messaging_postbacks,messaging_reactions,messaging_referral',
  'comments,mentions,messages,messaging_postbacks,messaging_reactions,messaging_referrals',
];
const PLAIN_SETS = [
  'comments,mentions,messages,messaging_postbacks,message_reactions',
  'comments,mentions,messages,messaging_postbacks,messaging_reactions',
  'comments,mentions,messages,messaging_postbacks',
  'comments,mentions,messages',
];
const withLive = (sets) => sets.map((s) => `${s},live_comments`);
const FIELD_SETS = [...withLive(LINK_SETS), ...LINK_SETS, ...withLive(PLAIN_SETS), ...PLAIN_SETS];
// False when the account was subscribed before button taps and reactions were asked for.
const fieldsCurrent = (fields) => /message_reactions/.test(fields || '');
// Whether opening a link in a chat that already exists reaches Wasi.
const hearsLinks = (fields) => /messaging_referral/.test(fields || '');
// Whether comments on a live video reach Wasi.
const hearsLive = (fields) => /live_comments/.test(fields || '');
async function subscribeAccount(accountId, igUserId, token) {
  let lastError = null;
  for (const fields of FIELD_SETS) {
    try {
      await igGraph(`/${igUserId}/subscribed_apps?subscribed_fields=${fields}`, { method: 'POST', accessToken: token });
      await pool.query('update ig_accounts set webhook_subscribed = true, webhook_fields = $2, last_error = null where id = $1', [accountId, fields]);
      return { fields };
    } catch (err) { lastError = err; if (err?.metaError?.code === 190) break; }
  }
  await pool.query('update ig_accounts set webhook_subscribed = false, last_error = $2 where id = $1', [accountId, lastError.message.slice(0, 500)]);
  return { error: lastError.message };
}

// Meta sends an account's comments and DMs only when its linked Facebook Page has this app
// installed (any Page field). Find that Page with the tokens Wasi holds (the client's Lead Ads
// Pages first, then the Instagram connection's own), install the app if missing, and store the
// outcome (build-docs/features/instagram-page-subscribe.md). Never throws.
async function ensurePage(account, token) {
  const igUserId = String(account.ig_user_id);
  try {
    const tokensFor = new Map(); // page id -> tokens that can act on it
    let pageId = null;
    const consider = (id, pageToken, igId) => {
      if (!id || !pageToken) return;
      tokensFor.set(String(id), [...(tokensFor.get(String(id)) || []), pageToken]);
      if (!pageId && String(igId || '') === igUserId) pageId = String(id);
    };
    const { rows: leadPages } = await pool.query('select page_id, access_token_encrypted from meta_lead_pages where client_id = $1', [account.client_id]);
    for (const p of leadPages) {
      try {
        const pageToken = decrypt(p.access_token_encrypted);
        const r = await socialMeta.graph(`/${p.page_id}?fields=instagram_business_account`, { accessToken: pageToken });
        consider(p.page_id, pageToken, r.instagram_business_account?.id);
      } catch { /* dead Page token: try the others */ }
    }
    try {
      for (const p of await socialMeta.graphAll('/me/accounts?fields=id,access_token,instagram_business_account&limit=100', token, 200)) {
        consider(p.id, p.access_token, p.instagram_business_account?.id);
      }
    } catch { /* the Instagram token may not be allowed to list Pages */ }

    let check = 'no_page';
    if (pageId) {
      check = 'failed';
      const { appId } = socialMeta.config();
      for (const pageToken of tokensFor.get(pageId)) {
        try {
          const { data = [] } = await socialMeta.graph(`/${pageId}/subscribed_apps`, { accessToken: pageToken });
          // Already installed: leave it, because a POST replaces the field list (would drop leadgen).
          if (!data.some((a) => String(a.id) === String(appId))) {
            await socialMeta.graph(`/${pageId}/subscribed_apps?subscribed_fields=leadgen`, { method: 'POST', accessToken: pageToken });
          }
          check = 'subscribed';
          break;
        } catch (err) {
          console.warn('instagram: subscribing the linked Page failed', { igUserId, pageId, error: err.message });
        }
      }
    }
    await pool.query('update ig_accounts set page_id = $2, page_check = $3 where id = $1', [account.id, pageId, check]);
    return { pageId, check };
  } catch (err) {
    console.warn('instagram: checking the linked Page failed', { igUserId, error: err.message });
    return { pageId: null, check: null };
  }
}

module.exports = {
  parseEntry, parseReactions, parseEchoes, ECHO_CHECK, dmMessage, markIfTokenDead, isFollower, react, subscribeAccount, ensurePage, senderAction, setProfile, profileBody, PROFILE, FIELD_SETS, fieldsCurrent, hearsLinks, hearsLive, QUICK_REPLY, CARDS, handleInstagramEntry, send, record, refusal, optedOut, OPTED_OUT, finishEvent, BACKGROUND, igGraph, NEW_EVENT_HOOKS, checkFile, storeFile, fileForSend,
  DM_WINDOW_MS, PRIVATE_REPLY_WINDOW_MS, LIMITS, FILE_KINDS,
};
