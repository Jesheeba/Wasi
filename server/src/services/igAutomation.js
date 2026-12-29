// Instagram automation (build-docs/features/instagram-automation.md, IG2 + IG3).
// One hook on instagramService.NEW_EVENT_HOOKS, run once per new, not-own event:
//   comments: clean-up (igCommentCleanup) first; what it hides as spam or abuse is not answered
//   STOP / START -> blocklist -> "talk to a person" -> active flow (mc-6) -> rules (comment / DM / story reply / story
//   mention; a rule may start a flow) -> AI DM reply (only when no flow is waiting).
// Rules reply at once (inside the webhook). The AI reply runs after the
// webhook has answered Meta (a model call can take seconds); a restart in
// between loses that one reply; the DM is then flagged for the team (igWaitingLine).
// A sending limit never drops a rule's answer: the event waits in line (inLine).
// Privileged pool: no client session here; every query names the client.
const { pool } = require('../db/pool');
const instagram = require('./instagramService');
const { publicFileUrl, fileTitle } = require('../routes/publicFile');
const { matchesTrigger } = require('./automationEngine');
const cleanup = require('./igCommentCleanup');
const aiAgentRepo = require('../repositories/aiAgentRepo');
const aiConfig = require('./aiAgent/config');
const gates = require('./aiAgent/gates');
const handoverOffer = require('./aiAgent/handoverOffer');
const prompt = require('./aiAgent/prompt');
const model = require('./aiAgent/model');
const knowledge = require('./aiAgent/knowledge');
const { resolveApiKey } = require('./aiAgent/agentService');
const flowEngine = require('./flowEngine');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const contactFlowStateRepo = require('../repositories/contactFlowStateRepo');
const { isOptOutMessage, isOptInMessage, normalize } = require('../utils/optOutKeywords');

const DEFAULT_SETTINGS = { auto_paused: false, hourly_cap: 100, daily_cap: 600, blocklist: [], ai_enabled: false };
const RULE_TARGET = { comment: 'comment', dm: 'dm', story_reply: 'story', story_mention: 'story_mention' };
const FLOW_KINDS = new Set(['dm', 'story_reply']); // messages an active flow may take
const AI_KINDS = new Set(['dm', 'story_reply']);

async function getSettings(clientId, db = pool) {
  const { rows } = await db.query('select * from ig_settings where client_id = $1', [clientId]);
  return rows[0] || { client_id: clientId, ...DEFAULT_SETTINGS };
}

const blockedWord = (blocklist, text) => (text ? (blocklist || []).find((w) => matchesTrigger(w, text)) || null : null);

const isStar = (k) => k.trim() === '*';

// Pure: the first enabled rule for this event (rules already in priority order).
// Comments: '*' matches any comment, in priority order with keywords (unchanged).
// Story mentions: any rule for them (no text to match). DMs / story replies
// (mc-6): keyword rules first, then a '*' catch-all only when `catchAll` (the
// caller allows it: no flow waiting, not already used in the last 24 h).
//
// Rules that start an automation published from the Automations page (is_new, see RULES_SQL)
// also ignore how a letter or emoji is encoded and count the boosted copy of a post as the
// post; between two of them, one post beats any post. Every other rule matches as before.
const plain = (s) => String(s || '').normalize('NFC').replace(/[\uFE0E\uFE0F]/g, '');
const originalPost = (e) => String(e.original_media_id || e.raw?.media?.original_media_id || '') || null;
const onItsPost = (rule, e) => !rule.media_id || rule.media_id === e.media_id || Boolean(rule.is_new && rule.media_id === originalPost(e));
const hasWord = (rule, text) => rule.keywords.some((k) => !isStar(k) && (rule.is_new ? matchesTrigger(plain(k), plain(text)) : matchesTrigger(k, text)));
function firstOf(found) {
  const top = found[0] || null;
  return top?.is_new && !top.media_id ? found.find((r) => r.is_new && r.media_id) || top : top;
}
function matchRule(rules, event, { catchAll = false } = {}) {
  const target = RULE_TARGET[event.kind];
  if (!target) return null;
  const candidates = rules.filter((r) => r.enabled && r.applies_to === target && onItsPost(r, event));
  if (target === 'story_mention') return firstOf(candidates);
  if (target === 'comment') return firstOf(candidates.filter((r) => r.keywords.some(isStar) || hasWord(r, event.text)));
  const keyword = firstOf(candidates.filter((r) => hasWord(r, event.text)));
  if (keyword) return keyword;
  return catchAll ? firstOf(candidates.filter((r) => r.keywords.some(isStar))) : null;
}

const isCatchAll = (rule, event) => event.kind !== 'comment' && rule.applies_to !== 'story_mention' && !hasWord(rule, event.text);

// The DM '*' rule runs once per conversation per 24 h; claimed atomically so two
// DMs arriving together can't both use it.
// Given back when nothing went out (IGB-036), so a refused send does not use up the day.
// A flow that ran on without sending still counts; one whose first message failed does not.
const giveBackCatchAll = (conversationId, started) => pool.query(
  `update ig_conversations c set auto_reply_at = null where c.id = $1
     and not exists (select 1 from ig_sends s where s.conversation_id = c.id and s.created_at >= c.auto_reply_at
                       and (s.status = 'sent' or s.extra ? 'noAnswer'))
     and (not $2 or exists (select 1 from contact_flow_state f where f.ig_conversation_id = c.id and f.status = 'stalled' and f.created_at >= c.auto_reply_at))`,
  [conversationId, started]
);
async function claimCatchAll(conversationId) {
  const { rowCount } = await pool.query(
    "update ig_conversations set auto_reply_at = now() where id = $1 and (auto_reply_at is null or auto_reply_at < now() - interval '24 hours')",
    [conversationId]
  );
  return rowCount === 1;
}

// A comment gets one text-only private reply, so a comment rule's file is offered
// there and sent once the person answers by DM (opening Instagram's 24-hour window):
// by the button, or by typing the word (buttons don't show on a computer).
const OFFER_PREFIX = 'wasi_file:';
const OFFER_WORD = { file: 'PDF', image: 'photo', video: 'video', audio: 'audio' };
function fileOffer(ruleId, kind, dmText) {
  const word = OFFER_WORD[kind];
  return {
    word,
    body: matchesTrigger(word, dmText) ? dmText : `${dmText}\n\nTap the button or reply "${word}" to get it.`,
    quickReplies: [{ title: `Send me the ${word}`, payload: `${OFFER_PREFIX}${ruleId}` }],
  };
}

// The rule whose offered file this DM asks for, or null. A tap names the rule; a typed
// word counts only for the latest offer in this conversation, until its file was sent.
const tappedOffer = (event) => {
  const p = String(event.raw?.message?.quick_reply?.payload || '');
  return p.startsWith(OFFER_PREFIX) ? p.slice(OFFER_PREFIX.length) : null;
};
async function typedOffer(conversation, event) {
  if (!FLOW_KINDS.has(event.kind) || !event.text) return null;
  const { rows: [o] } = await pool.query(
    `select r.id, f.kind from ig_sends s join ig_rules r on r.id = s.rule_id join ig_files f on f.id = r.file_id
      where s.conversation_id = $1 and s.channel = 'private' and s.status = 'sent' and s.created_at > now() - interval '7 days'
        and r.applies_to = 'comment'
        and not exists (select 1 from ig_sends d where d.conversation_id = s.conversation_id and d.rule_id = r.id
                          and d.channel = 'dm' and d.file_id is not null and d.status = 'sent' and d.created_at > s.created_at)
      order by s.created_at desc limit 1`,
    [conversation.id]
  );
  return o && matchesTrigger(OFFER_WORD[o.kind], event.text) ? o.id : null;
}
// --- Around the file (build-docs/features/instagram-file-gates.md, instagram-ready-made.md) ---
const MAX_ASKS = 2; // then the file goes anyway: nobody gets stuck
const PENDING_MS = 24 * 3600 * 1000;
const pendingOffer = (conversation) => {
  const p = conversation.pending_offer;
  return p && Date.now() - new Date(p.at).getTime() < PENDING_MS ? p : null;
};
const setPending = (id, p) => pool.query('update ig_conversations set pending_offer = $2 where id = $1', [id, p ? JSON.stringify({ ...p, at: new Date() }) : null]);
const DEFAULT_WHATSAPP_TEXT = 'Please send your WhatsApp number to get your file. We may message you there.';
const DEFAULT_INVITE_TEXT = 'Follow us for more like this.';
const DEFAULT_REMINDER_TEXT = 'Did you get a chance to look at it? Reply here if you have any questions.';

// Asks for the WhatsApp number when the rule wants it, or null when the file can go.
async function askFirst(account, conversation, event, rule, req) {
  if (!rule.ask_whatsapp || conversation.whatsapp_phone || conversation.contact_id) return null;
  const pending = pendingOffer(conversation);
  const asks = pending?.ruleId === rule.id ? pending.asks : 0;
  const got = asks ? await igFlowSteps().captureWhatsappNumber(pool, account.client_id, conversation, event.text) : null;
  if ((got && got.outcome !== 'invalid') || asks >= MAX_ASKS) return null;
  const row = await instagram.send(account, { ...req, body: got ? igFlowSteps().DEFAULT_RETRY : rule.whatsapp_text || DEFAULT_WHATSAPP_TEXT });
  if (row.status === 'sent') await setPending(conversation.id, { ruleId: rule.id, step: 'whatsapp', asks: asks + 1 });
  return row;
}

// After the file: invite people who don't follow yet. Never a condition for the file:
// Meta's spam policy forbids requiring a follow to get content.
async function inviteToFollow(account, conversation, rule, req) {
  if (!rule.invite_follow || (await instagram.isFollower(account, conversation.ig_user_id)) === true) return;
  await instagram.send(account, { ...req, body: `${rule.invite_text || DEFAULT_INVITE_TEXT}\n\nhttps://www.instagram.com/${account.username}/` });
}

// One reminder to people who got the file and then went quiet. A message from them or a
// reply from the team clears remind_at (instagramService). Claimed before sending: at most once.
async function sendDueReminders() {
  const { rows } = await pool.query(
    `with due as (select id, remind_rule_id from ig_conversations where remind_at <= now() order by remind_at limit 20 for update skip locked)
     update ig_conversations c set remind_at = null, remind_rule_id = null from due where c.id = due.id returning c.*, due.remind_rule_id as rule_id`
  );
  for (const { rule_id: ruleId, ...conversation } of rows) {
    try {
      const { rows: [rule] } = await pool.query('select id, reminder_text from ig_rules where id = $1 and client_id = $2 and enabled and reminder_hours is not null', [ruleId, conversation.client_id]);
      const { rows: [account] } = await pool.query('select * from ig_accounts where id = $1', [conversation.account_id]);
      if (!rule || !account) continue;
      const req = { channel: 'dm', body: rule.reminder_text || DEFAULT_REMINDER_TEXT, conversation, source: 'rule', ruleId: rule.id };
      const why = await limitReason(account.client_id, await getSettings(account.client_id), conversation.id, { perAuthor: false });
      if (why) await instagram.record(account, req, 'skipped', { reason: why }); else await instagram.send(account, req);
    } catch (err) { console.error('instagram: reminder failed', { conversation: conversation.id, error: err.message }); }
  }
  return rows.length;
}

async function sendOfferedFile(account, conversation, event, ruleId, settings, { tapped }) {
  const { rows: [rule] } = await pool.query('select * from ig_rules where client_id = $1 and id::text = $2 and file_id is not null', [account.client_id, ruleId]);
  if (!rule) return flagForHuman(conversation.id, 'Asked for a file whose rule was removed');
  const req = { channel: 'dm', body: '', event, conversation, source: 'rule', ruleId: rule.id };
  // Not limited per person: this answers the offer sent a moment ago.
  const why = await inLine(await limitStop(account.client_id, settings, conversation.id, { perAuthor: false }), event, rule.id);
  let row = why ? await instagram.record(account, req, 'skipped', noCode(why)) : await askFirst(account, conversation, event, rule, req);
  if (!row) {
    row = await sendRuleFile(account, req, rule.file_id, { asPage: tapped ? 'card' : 'text' });
    if (row.status === 'sent') {
      await setPending(conversation.id, null);
      if (rule.cards?.length) await sendRuleCards(account, req, rule.cards);
      await inviteToFollow(account, conversation, rule, req);
      if (rule.reminder_hours) {
        await pool.query('update ig_conversations set remind_at = now() + make_interval(hours => $2::int), remind_rule_id = $3 where id = $1', [conversation.id, rule.reminder_hours, rule.id]);
      }
    }
  }
  return row.status === 'sent' || why?.later ? undefined : flagForHuman(conversation.id, 'Asked for a file that could not be sent');
}
async function sendRuleCards(account, req, cards) {
  let ready;
  try {
    ready = await Promise.all(cards.map(async (c) => {
      const img = c.imageFileId ? await instagram.fileForSend(account.client_id, c.imageFileId) : null;
      return { ...c, imageUrl: img?.url || null };
    }));
  } catch (err) {
    return instagram.record(account, { ...req, cards }, 'failed', { reason: `Could not prepare the card pictures: ${err.message}`.slice(0, 500) });
  }
  return instagram.send(account, { ...req, cards: ready });
}
// asPage: a PDF goes as a link to Wasi's own viewer page, because Instagram only downloads a
// raw PDF. A tap came from a phone, so it gets a card with a button; a typed word may come
// from a computer, where cards don't show, so it gets the link as text.
function pdfPage(file, how) {
  const url = file.kind === 'file' ? publicFileUrl(file.id) : '';
  if (!how || !/^https:/.test(url)) return null;
  const title = fileTitle(file.name);
  return { file: { id: file.id }, ...(how === 'card'
    ? { cards: [{ title: title.slice(0, instagram.CARDS.title), subtitle: 'Your PDF is ready', buttons: [{ label: 'Open PDF', value: url }] }] }
    : { body: `${title.slice(0, 200)}\n${url}` }) };
}
async function sendRuleFile(account, req, fileId, { asPage = null } = {}) {
  let file = null;
  try { file = await instagram.fileForSend(account.client_id, fileId); } catch (err) {
    return instagram.record(account, req, 'failed', { reason: `Could not prepare the file: ${err.message}`.slice(0, 500) });
  }
  if (!file) return instagram.record(account, req, 'skipped', { reason: 'The rule\'s file was deleted.' });
  const page = pdfPage(file, asPage);
  if (page) {
    const row = await instagram.send(account, { ...req, ...page });
    if (row.status !== 'failed') return row; // refused by Meta: send the file itself
  }
  return instagram.send(account, { ...req, file });
}

function actionsFor(rule) {
  if (rule.action === 'public_reply') return [{ channel: 'public', body: rule.reply_text }];
  if (rule.action === 'private_reply') return [{ channel: 'private', body: rule.dm_text }];
  if (rule.action === 'both') return [{ channel: 'public', body: rule.reply_text }, { channel: 'private', body: rule.dm_text }];
  return [{ channel: 'dm', body: rule.reply_text }];
}

// Why no automatic reply may go out now ({ reason, code, wait }), or null. wait: a sending limit,
// so there will be room later. Caps count rule + AI + flow sends.
async function limitStop(clientId, settings, conversationId, { perAuthor }) {
  if (await instagram.optedOut(conversationId)) return { reason: instagram.OPTED_OUT, code: 'opted_out' };
  if (settings.auto_paused) return { reason: 'Automatic replies are paused.', code: 'paused' };
  // Before the caps: a second comment within 10 minutes is not worth a place in line.
  if (perAuthor) {
    const r = await pool.query( // rule_id: the STOP confirmation has none
      "select 1 from ig_sends where conversation_id = $1 and source = 'rule' and rule_id is not null and status = 'sent' and created_at > now() - interval '10 minutes' limit 1",
      [conversationId]
    );
    if (r.rowCount) return { reason: 'Already auto-replied to this person in the last 10 minutes.', code: 'just_answered' };
  }
  const { rows: [n] } = await pool.query(
    `select count(*) filter (where created_at > now() - interval '1 hour')::int as hour, count(*)::int as day
       from ig_sends where client_id = $1 and source in ('rule', 'ai', 'flow') and status = 'sent' and created_at > now() - interval '1 day'`,
    [clientId]
  );
  if (n.hour >= settings.hourly_cap) return { reason: `Hourly limit reached (${settings.hourly_cap} automatic replies).`, code: 'hourly_limit', wait: true };
  if (n.day >= settings.daily_cap) return { reason: `Daily limit reached (${settings.daily_cap} automatic replies).`, code: 'daily_limit', wait: true };
  return null;
}
const noCode = ({ code, ...stop }) => stop; // codes are for starts of a flow
const limitReason = async (...args) => (await limitStop(...args))?.reason || null;

// Puts a live event in the waiting line when a limit stopped its answer; igWaitingLine sends
// it when there is room. Returns { reason, waiting?, later? } for the record, or null (go on).
// Past comments keep their own list, so their events (auto_state null) are not put in line.
async function inLine(stop, event, ruleId) {
  if (!stop?.wait) return stop;
  const { rowCount } = await pool.query(
    `update ig_events e set auto_state = 'waiting', auto_rule_id = $2, auto_at = now() where e.id = $1 and e.auto_state = 'handling'
       and not exists (select 1 from ig_events o where o.conversation_id = e.conversation_id and o.id <> e.id and o.auto_state = 'waiting' and o.auto_rule_id = $2)`,
    [event.id, ruleId]
  );
  if (rowCount) {
    await closeWaiting([event.id]); // back in line: one note is enough
    return { reason: `${stop.reason} This waits in line and goes out when there is room.`, code: stop.code, waiting: true, later: true };
  }
  const { rows: [e] } = await pool.query("select 1 from ig_events where id = $1 and auto_state = 'handling'", [event.id]);
  return e ? { reason: 'An earlier message by this person already waits in line for this answer.', code: 'already_in_line', later: true } : stop;
}
// The "waits in line" notes of these events: gone, or kept with why nothing was sent.
const closeWaiting = (eventIds, reason = null) => (reason
  ? pool.query("update ig_sends set reason = $2, extra = nullif(extra - 'waiting' - 'code', '{}'::jsonb) where event_id = any($1) and extra ? 'waiting'", [eventIds, reason])
  : pool.query("delete from ig_sends where event_id = any($1) and extra ? 'waiting'", [eventIds]));

async function flagForHuman(conversationId, reason, { cooldown = false } = {}) {
  await pool.query(
    `update ig_conversations set ai_handover_reason = $2, ai_handover_at = now(),
       ai_cooldown_until = case when $3 then ${handoverOffer.pauseUntilSql('ig_conversations.client_id')} else ai_cooldown_until end
     where id = $1`,
    [conversationId, reason, cooldown]
  );
}

// The same person and the same automation: once a day for each post, so ten "price" comments
// get one message. A start whose first message never went out does not count.
async function gotItToday(conversation, event, flowId) {
  if (event.kind !== 'comment') return false;
  return (await pool.query(
    `select 1 from contact_flow_state r join ig_events e on e.id = r.start_event_id
      where r.client_id = $1 and r.ig_conversation_id = $2 and e.kind = 'comment' and r.created_at > now() - interval '24 hours'
        and coalesce(e.raw->'media'->>'original_media_id', e.media_id) is not distinct from $4
        and (r.flow_id = $3 or exists (select 1 from flow_events f where f.client_id = $1 and f.flow_id = $3 and f.run_id = r.id))
        and (r.status in ('active', 'processing') or exists (select 1 from ig_sends s where s.client_id = $1 and s.event_id = e.id
               and s.channel = 'private' and (s.status = 'sent' or s.extra ? 'noAnswer'))) limit 1`,
    [conversation.client_id, conversation.id, flowId, originalPost(event) || event.media_id]
  )).rowCount > 0;
}

// Published automations: a new start ends the one this person is in, so they are never in
// two (flowEngine.startFlow, once the first message is accepted). Writing the word of the
// automation they are in changes nothing. Returns the run to leave.
async function runToLeave(clientId, conversation, event, flow) {
  const run = await contactFlowStateRepo.findActiveForIg(pool, clientId, conversation.id);
  if (!run || (run.flow_id === flow.id && event.kind !== 'comment')) return null;
  const other = await automationFlowsRepo.findById(pool, clientId, run.flow_id);
  return other?.published_at ? run.id : null;
}

// A rule that starts an Instagram flow (mc-6). A comment's flow sends its first
// message as the private reply. Anything that stops the start is recorded as
// a skipped send with the reason, like a rule reply.
async function startFlowFromRule(account, conversation, event, rule, why = null) {
  const req = { channel: event.kind === 'comment' ? 'private' : 'dm', body: '', event, conversation, source: 'rule', ruleId: rule.id };
  if (why) return [await instagram.record(account, req, 'skipped', why)];
  const flow = await automationFlowsRepo.findById(pool, account.client_id, rule.flow_id);
  const [reason, code] = !flow ? ['The flow this rule starts no longer exists.', 'flow_deleted']
    : flow.channel !== 'instagram' ? [`"${flow.name}" is not an Instagram flow.`, 'wrong_channel']
      : flow.status !== 'active' ? [`The flow "${flow.name}" is not active.`, 'not_active'] : [];
  if (reason) return [await instagram.record(account, req, 'skipped', { reason, code })];
  const contact = await igFlowSteps().contactFor(account.client_id, conversation);
  const chat = igFlowSteps().igChat(account, conversation, event.kind === 'comment' ? event : null);
  chat.startedBy = event.id;
  if (flow.published_at) {
    chat.left = await runToLeave(account.client_id, conversation, event, flow);
    chat.startRuleId = rule.id;
    chat.firstWaits = event.kind !== 'comment' && (await pool.query("select 1 from ig_rules where client_id = $1 and flow_id = $2 and applies_to = 'comment' and enabled limit 1", [account.client_id, flow.id])).rowCount > 0;
  }
  const started = await flowEngine.startFlow(pool, account.client_id, contact, chat, flow);
  // Refused by Instagram (e.g. the comment was deleted): that send is already recorded with the reason.
  if (started.reason === 'first_message_failed') return [];
  if (!started.started) {
    const stop = started.reason === 'already_active' ? { reason: 'This person is already in a flow.', code: 'already_inside' } : { reason: `The flow "${flow.name}" has no first step.`, code: 'no_first_step' };
    return [await instagram.record(account, req, 'skipped', stop)];
  }
  return [];
}
const igFlowSteps = () => require('./igFlowSteps'); // igFlowSteps requires this module

// Rules with extra replies take turns: person 1 gets the first, person 2 the second, then
// round again. Counted in one update, so two comments arriving together differ.
async function withTurn(rule) {
  if (!rule.reply_variants?.length && !rule.dm_variants?.length) return rule;
  const { rows: [r] } = await pool.query('update ig_rules set reply_turn = reply_turn + 1 where id = $1 returning reply_turn', [rule.id]);
  const pick = (first, more) => { const all = [first, ...(more || [])]; return all[(Number(r?.reply_turn || 1) - 1) % all.length]; };
  return { ...rule, reply_text: pick(rule.reply_text, rule.reply_variants), dm_text: pick(rule.dm_text, rule.dm_variants) };
}

// One automatic reply at a time per person, so the 10-minute check sees a send that
// is still going out (a live comment while past comments are sent). One server process.
const replyQueue = new Map(); // conversation id -> the last reply in line
async function runRule(account, conversation, ...rest) {
  const before = replyQueue.get(conversation.id);
  const mine = (async () => {
    await before?.catch(() => {}); // an error of the one before is its caller's
    return replyByRule(account, conversation, ...rest);
  })();
  replyQueue.set(conversation.id, mine);
  try { return await mine; } finally {
    if (replyQueue.get(conversation.id) === mine) replyQueue.delete(conversation.id);
  }
}

async function replyByRule(account, conversation, event, matched, settings) {
  let rule = matched;
  // A published automation has its own rule for the same person (gotItToday).
  const why = rule.is_new && await gotItToday(conversation, event, rule.flow_id)
    ? { reason: 'This person already got this automation in the last 24 hours.', code: 'already_got_it' }
    : await inLine(await limitStop(account.client_id, settings, conversation.id, { perAuthor: !rule.is_new }), event, rule.id);
  if (rule.action === 'start_flow') return startFlowFromRule(account, conversation, event, rule, why);
  if (!why) rule = await withTurn(rule); // a reply that is held back uses no turn
  const out = [];
  const actions = actionsFor(rule).filter((a) => a.body); // a DM rule may be file-only
  if (rule.applies_to !== 'comment') {
    // Text, then file, then cards. Quick-reply buttons disappear once another message
    // arrives, so a rule with buttons sends its text last.
    const text = actions.splice(0, actions.length);
    if (rule.file_id) actions.push({ channel: 'dm', body: '', fileId: rule.file_id });
    if (rule.cards?.length) actions.push({ channel: 'dm', body: '', cardsOf: rule.cards });
    const withButtons = text.map((t) => (rule.quick_replies?.length ? { ...t, quickReplies: rule.quick_replies } : t));
    if (rule.quick_replies?.length) actions.push(...withButtons); else actions.unshift(...withButtons);
  } else if (rule.file_id) {
    const { rows: [f] } = await pool.query('select kind from ig_files where client_id = $1 and id = $2', [account.client_id, rule.file_id]);
    const priv = actions.find((a) => a.channel === 'private');
    if (f && priv) {
      const { body, quickReplies } = fileOffer(rule.id, f.kind, priv.body);
      Object.assign(priv, { body, quickReplies });
    }
  }
  for (const { fileId, cardsOf, ...a } of actions) {
    const req = { ...a, event, conversation, source: 'rule', ruleId: rule.id };
    if (why) { if (cardsOf) req.cards = cardsOf; out.push(await instagram.record(account, req, 'skipped', noCode(why))); continue; }
    if (cardsOf) { out.push(await sendRuleCards(account, req, cardsOf)); continue; }
    out.push(fileId ? await sendRuleFile(account, req, fileId) : await instagram.send(account, req));
  }
  return out;
}

// --- IG3: AI DM replies (reuses the client's WhatsApp AI agent setup) ---

async function history(conversationId) {
  const { rows } = await pool.query(
    `select direction, body from (
       select 'in' as direction, text as body, coalesce(occurred_at, created_at) as at
         from ig_events where conversation_id = $1 and kind in ('dm', 'story_reply')
       union all
       select 'out', body, created_at from ig_sends where conversation_id = $1 and channel = 'dm' and status = 'sent'
     ) h order by at desc limit 12`,
    [conversationId]
  );
  return rows.reverse();
}

// During the pause after a handover: after N DMs in a row (since the handover
// and since our last DM), ask once whether the AI should help meanwhile. Only
// when every other gate would let the AI answer, so "Yes" can be honoured.
async function maybeOffer({ account, agent, conv, event, hasKey, recent, now }) {
  if (!handoverOffer.shouldOffer(agent, conv, Infinity)) return false;
  const others = gates.decide({
    agent, client: { status: conv.client_status }, chat: { ...conv, ai_cooldown_until: null, last_agent_reply_at: conv.last_human_reply_at },
    hasKey, recentRepliesInChat: recent, now, pilotAllowed: true,
  });
  if (!others.pass) return false;
  const { rows: [r] } = await pool.query(
    `select count(*)::int as n from ig_events
      where conversation_id = $1 and kind in ('dm', 'story_reply') and coalesce(occurred_at, created_at) > $2
        and coalesce(occurred_at, created_at) > coalesce((select max(created_at) from ig_sends where conversation_id = $1 and channel = 'dm' and status = 'sent'), '-infinity')`,
    [conv.id, conv.ai_handover_at]
  );
  if (!handoverOffer.shouldOffer(agent, conv, r.n)) return false;
  const claimed = await pool.query('update ig_conversations set ai_offer_sent_at = now() where id = $1 and ai_offer_sent_at is null', [conv.id]);
  if (!claimed.rowCount) return false;
  const row = await instagram.send(account, {
    channel: 'dm', body: handoverOffer.OFFER_TEXT, event, conversation: conv, source: 'ai',
    quickReplies: handoverOffer.OFFER_BUTTONS.map((b) => ({ title: b.title, payload: b.id })),
  });
  if (row?.status !== 'sent') {
    await pool.query('update ig_conversations set ai_offer_sent_at = null where id = $1', [conv.id]);
    return false;
  }
  return true;
}

async function replyWithAi({ account, conversation, event }, now = new Date()) {
  const clientId = account.client_id;
  // Legal gate, fails closed: an unlisted client's messages never reach a model.
  if (!aiConfig.igPilotIncludes(clientId)) return { gate: 'not_in_pilot' };
  await aiAgentRepo.rollPeriod(pool, clientId);
  const agent = await aiAgentRepo.findByClientId(pool, clientId);
  const apiKey = agent ? await resolveApiKey(pool, clientId) : null;
  const { rows: [conv] } = await pool.query(
    'select c.*, cl.status as client_status from ig_conversations c join clients cl on cl.id = c.client_id where c.id = $1',
    [conversation.id]
  );
  const { rows: [recent] } = await pool.query(
    "select count(*)::int as n from ig_sends where conversation_id = $1 and source = 'ai' and status = 'sent' and created_at > now() - interval '1 hour'",
    [conv.id]
  );
  const decision = gates.decide({
    // last_human_reply_at plays the WhatsApp chats.last_agent_reply_at role in gate 4.
    agent, client: { status: conv.client_status }, chat: { ...conv, last_agent_reply_at: conv.last_human_reply_at }, hasKey: Boolean(apiKey),
    recentRepliesInChat: recent.n, now, pilotAllowed: true,
  });
  if (!decision.pass) {
    if (decision.gate === 'cooldown' && await maybeOffer({ account, agent, conv, event, hasKey: Boolean(apiKey), recent: recent.n, now })) {
      return { gate: 'cooldown', offered: true };
    }
    if (decision.handover) await flagForHuman(conv.id, decision.handover);
    return { gate: decision.gate };
  }
  const why = await limitReason(clientId, await getSettings(clientId), conv.id, { perAuthor: false });
  if (why) { await flagForHuman(conv.id, `AI did not reply: ${why}`); return { gate: 'limit' }; }

  const live = agent.mode === 'live';
  const reply = (body, extra = {}) => (live
    ? instagram.send(account, { channel: 'dm', body, event, conversation: conv, source: 'ai', ...extra })
    : instagram.record(account, { channel: 'dm', body, event, conversation: conv, source: 'ai', ...extra }, 'shadow'));

  if (!knowledge.getKnowledgeFor(agent)?.trim()) {
    await reply(agent.fallback_message);
    await flagForHuman(conv.id, 'No knowledge configured for the assistant');
    return { outcome: 'no_knowledge' };
  }
  const { system, messages } = prompt.buildPrompt(agent, await history(conv.id), { channel: 'Instagram' });
  let result;
  try {
    result = await model.callModel({ apiKey, model: agent.model, system, messages });
  } catch (err) {
    const reason = model.describeError(err);
    console.error('igAutomation: model call failed', { clientId, reason });
    await flagForHuman(conv.id, `AI error (${reason})`);
    return { outcome: 'model_error' };
  }
  const usage = { model: result.model || model.modelFor(apiKey, agent.model), costPaise: result.costPaise ?? null };
  if (prompt.isRefusal(result.text)) {
    await reply(gates.handoverText(agent, now), usage);
    await flagForHuman(conv.id, 'Question outside what the assistant was told', { cooldown: true });
    return { outcome: 'refused_out_of_scope' };
  }
  const row = await reply(result.text, usage);
  if (!live) return { outcome: 'shadow' };
  if (row.status !== 'sent') {
    await flagForHuman(conv.id, 'AI reply could not be sent');
    return { outcome: 'send_failed' };
  }
  await aiAgentRepo.incrementReplies(pool, clientId); // same monthly meter as WhatsApp
  return { outcome: 'sent' };
}

// Background AI replies; tests await settle() instead of sleeping.
const inFlight = new Set();
function startAi(ctx) {
  const p = replyWithAi(ctx)
    .catch((err) => console.error('igAutomation: AI reply failed', { eventId: ctx.event.id, error: err.message }))
    .then(() => instagram.finishEvent(ctx.event.id))
    .catch((err) => console.error('igAutomation: finishing the event failed', { eventId: ctx.event.id, error: err.message }))
    .finally(() => inFlight.delete(p));
  inFlight.add(p);
  return instagram.BACKGROUND;
}
const settle = () => Promise.all([...inFlight]);

// --- STOP, START and "talk to a person" ---

const STOPPED_TEXT = 'You will not get automatic messages any more. Write START to get them again.';

// Whole message only, like the STOP list. The Tamil and Hindi forms are a best effort,
// not checked by a native speaker.
const PERSON_RE = /^(please )?(i want to |i need to |i would like to |can i |let me )?(talk|speak|chat) (to|with) (a |an |the |your )?(real )?(person|human|human being|agent|someone|somebody|representative|team|staff)( please)?$/;
const PERSON_WORDS = new Set([
  'agent', 'human', 'person', 'real person', 'a person', 'a human', 'live agent', 'human agent', 'customer care', 'i want a person', 'i need a person',
  'ஆளிடம் பேச வேண்டும்', 'மனிதரிடம் பேச வேண்டும்', 'நபரிடம் பேச வேண்டும்',
  'aal kitta pesanum', 'oru aal kitta pesanum', 'person kitta pesanum', 'agent kitta pesanum',
  'किसी से बात करनी है', 'इंसान से बात करनी है', 'एजेंट से बात करनी है', 'मुझे किसी से बात करनी है',
  'kisi se baat karni hai', 'mujhe kisi se baat karni hai', 'insaan se baat karni hai', 'agent se baat karni hai',
].map(normalize));
const wantsPerson = (text) => PERSON_WORDS.has(normalize(text)) || PERSON_RE.test(normalize(text));
// "No" to a comment's first message ("reply here to get it").
const NO_WORDS = new Set(['no', 'no thanks', 'no thank you', 'nope', 'not interested', 'not now', 'wrong person', 'not me', 'illa', 'illai', 'இல்லை', 'nahi', 'nahin', 'नहीं'].map(normalize));

// A STOP word that is the client's own button ("வேண்டாம்", "Quit") is that button's answer.
// The plain words always stop, whatever a button says.
const ALWAYS_STOP = new Set(['stop', 'unsubscribe']);
async function meansStop(conversation, event) {
  if (!isOptOutMessage(event.text)) return false;
  if (ALWAYS_STOP.has(normalize(event.text))) return true;
  return !event.raw?.message?.quick_reply?.payload && !isButtonOf(await currentStep(conversation), event.text);
}

async function optOut(account, conversation, event, settings) {
  const { rows: [was] } = await pool.query(
    `update ig_conversations c set opted_out_at = now(), pending_offer = null, remind_at = null, remind_rule_id = null
       from (select id, opted_out_at from ig_conversations where id = $1 for update) w where c.id = w.id returning w.opted_out_at as before`,
    [conversation.id]
  );
  await contactFlowStateRepo.endActive(pool, account.client_id, { igConversationId: conversation.id }, 'opted_out');
  const { rows: held } = await pool.query("update ig_events set auto_state = null where conversation_id = $1 and auto_state = 'waiting' returning id", [conversation.id]);
  if (held.length) await closeWaiting(held.map((e) => e.id), instagram.OPTED_OUT);
  // Confirmed once, whatever the limits say.
  if (!was || was.before || settings.auto_paused) return;
  await instagram.send(account, { channel: 'dm', body: STOPPED_TEXT, event, conversation, source: 'rule', stopNotice: true });
}

// The step a running flow waits at, or undefined.
async function currentStep(conversation) {
  const { rows: [step] } = await pool.query(
    `select n.type, n.config, s.context, f.published_at from contact_flow_state s join flow_nodes n on n.id = s.current_node_id join automation_flows f on f.id = s.flow_id
      where s.ig_conversation_id = $1 and s.status in ('active', 'processing')`, [conversation.id]);
  if (step?.published_at && step.config?.buttons) { // the names as they were sent
    const steps = igFlowSteps();
    const contact = await steps.contactFor(conversation.client_id, conversation);
    step.config.buttons = await steps.shownButtons(pool, conversation.client_id, contact, { isNew: true }, step.config.buttons);
  }
  return step;
}
const isButtonOf = (step, text) => (step?.config?.buttons || []).some((b) => normalize(b.title) === normalize(text));
// is_new: the rule starts an automation published from the Automations page. A paused one's
// starts are not in the list of enabled rules: they answer nobody and keep nobody from answering.
const RULES_SQL = `select r.*, (f.published_at is not null) as is_new
  from ig_rules r left join automation_flows f on f.id = r.flow_id and f.client_id = r.client_id where r.client_id = $1`;
const enabledRules = async (clientId, db = pool) => (await db.query(`${RULES_SQL} and r.enabled and (f.published_at is null or f.status = 'active') order by r.priority desc, r.created_at`, [clientId])).rows;
const findRule = async (clientId, id) => (await pool.query(`${RULES_SQL} and r.id = $2`, [clientId, id])).rows[0] || null;

// Asked for a person: the team at once, no further automatic question. The business's own
// answer to those exact words comes first: a rule's keyword or a button of the waiting step.
async function handToTeam(account, conversation, event) {
  const said = normalize(event.text);
  const target = RULE_TARGET[event.kind];
  if ((await enabledRules(account.client_id)).some((r) => r.applies_to === target && r.keywords.some((k) => normalize(k) === said))) return false;
  const step = await currentStep(conversation);
  if (isButtonOf(step, event.text)) return false;
  // "Are you a buyer or an agent?" - "Agent" answers that question.
  if (step?.type === 'capture_reply' && ` ${normalize(step.config?.body).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')} `.includes(` ${said} `)) return false;
  await contactFlowStateRepo.endActive(pool, account.client_id, { igConversationId: conversation.id }, 'asked_for_a_person');
  await pool.query('update ig_conversations set pending_offer = null, remind_at = null, remind_rule_id = null where id = $1', [conversation.id]);
  await flagForHuman(conversation.id, 'Asked to talk to a person', { cooldown: true });
  return true;
}

// Runs the matched rule. Returns null when its "*" was already used today.
async function answerByRule(account, conversation, event, rule, settings) {
  if (!isCatchAll(rule, event)) return runRule(account, conversation, event, rule, settings);
  if (!(await claimCatchAll(conversation.id))) return null;
  let out;
  try { out = await runRule(account, conversation, event, rule, settings); } finally {
    await giveBackCatchAll(conversation.id, rule.action === 'start_flow' && !out?.length);
  }
  return out;
}

// Clean-up comes before any answer. Only a phone number is answered first and then hidden, so
// that the lead gets a reply and nobody else sees the number.
async function automate(ctx) {
  const { account, conversation, event } = ctx;
  const rules = event.kind === 'comment' && !event.hidden_at ? cleanup.settingsOf(await getSettings(account.client_id)) : null;
  const why = rules?.on ? cleanup.reasonToHide(rules, { text: event.text, handle: event.author_handle }) : null;
  if (!why) return answerEvent(ctx);
  const hide = async () => {
    const failed = await cleanup.autoHide(account, event, why);
    if (failed && !failed.gone && conversation) await flagForHuman(conversation.id, `A comment could not be hidden: ${failed.error}`);
  };
  if (why.reason !== 'phone') { await hide(); return undefined; }
  try { return await answerEvent(ctx); } finally { await hide(); }
}

async function answerEvent({ account, conversation, event }) {
  if (!conversation) return undefined; // mentions: no person to reply to here
  const settings = await getSettings(account.client_id);
  // Direct messages only: "stop!" under a post is usually a joke, not a request.
  if (FLOW_KINDS.has(event.kind)) {
    if (await meansStop(conversation, event)) return optOut(account, conversation, event, settings);
    if (conversation.opted_out_at && isOptInMessage(event.text)) {
      // Not a START that was written before the STOP and handled late.
      await pool.query('update ig_conversations set opted_out_at = null where id = $1 and opted_out_at <= (select created_at from ig_events where id = $2)', [conversation.id, event.id]);
      return undefined;
    }
  }
  const blocked = blockedWord(settings.blocklist, event.text);
  if (blocked) return flagForHuman(conversation.id, `Contains a blocked word: "${blocked}"`);
  // A tap on the handover offer's buttons: never reaches flows or rules.
  const offerAnswer = handoverOffer.answerOf(event.raw?.message?.quick_reply?.payload);
  if (offerAnswer) {
    if (offerAnswer === 'no' || conversation.opted_out_at) return undefined;
    const r = await pool.query('update ig_conversations set ai_cooldown_until = null where id = $1 and ai_offer_sent_at is not null', [conversation.id]);
    return r.rowCount && settings.ai_enabled && event.text ? startAi({ account, conversation, event }) : undefined;
  }
  if (FLOW_KINDS.has(event.kind)) {
    if (wantsPerson(event.text) && await handToTeam(account, conversation, event)) return undefined;
    // A text step waits only after a first message, where any DM means "go on". A first message
    // with choices is the same, unless "no" is one of them. To a question "no" is an answer.
    const step = NO_WORDS.has(normalize(event.text)) && await currentStep(conversation);
    if (step && (step.type === 'send_text' || (step.context?.first && step.type !== 'capture_reply' && !isButtonOf(step, event.text)))) {
      await contactFlowStateRepo.endActive(pool, account.client_id, { igConversationId: conversation.id }, 'said_no');
      return undefined;
    }
  }
  const tapped = tappedOffer(event);
  if (tapped) return sendOfferedFile(account, conversation, event, tapped, settings, { tapped: true });
  // An active flow takes the DM first; if it waits for something else, rules
  // may still run (no '*'), the AI stays silent (same rule as WhatsApp).
  let flowActive = false;
  if (FLOW_KINDS.has(event.kind)) {
    const steps = igFlowSteps();
    const contact = await steps.contactFor(account.client_id, conversation);
    const chat = steps.igChat(account, conversation);
    // Something below answers this message: an offered file, a rule's own reply, or the word
    // of another published automation (which then takes over). Asked by published automations.
    chat.answeredElsewhere = async (flowId) => {
      if (pendingOffer(conversation) || await typedOffer(conversation, event)) return true;
      const other = matchRule(await enabledRules(account.client_id), event);
      return Boolean(other) && (other.action !== 'start_flow' || (other.is_new && other.flow_id !== flowId));
    };
    const r = await flowEngine.evaluateInstagram(pool, account.client_id, contact, chat, event);
    flowActive = r.active;
    if (r.active && r.outcome.handled) return undefined;
  }
  // Waiting for their number: whatever they type next is the answer.
  const pending = pendingOffer(conversation);
  if (pending && event.text && FLOW_KINDS.has(event.kind)) {
    return sendOfferedFile(account, conversation, event, pending.ruleId, settings, { tapped: false });
  }
  const offered = await typedOffer(conversation, event);
  if (offered) return sendOfferedFile(account, conversation, event, offered, settings, { tapped: false });
  const rules = await enabledRules(account.client_id);
  const catchAllDue = !flowActive && !conversation.opted_out_at && (!conversation.auto_reply_at || Date.now() - new Date(conversation.auto_reply_at).getTime() >= 24 * 3600 * 1000);
  const rule = matchRule(rules, event, { catchAll: catchAllDue }); // an opted-out person's match is recorded, not sent
  const out = rule && await answerByRule(account, conversation, event, rule, settings);
  if (out) return out;
  if (flowActive || conversation.opted_out_at) return undefined; // before any model call is paid
  return settings.ai_enabled && AI_KINDS.has(event.kind) && event.text ? startAi({ account, conversation, event }) : undefined;
}

instagram.NEW_EVENT_HOOKS.push(automate);

module.exports = { automate, enabledRules, findRule, withTurn, pdfPage, onItsPost, runRule, answerByRule, sendOfferedFile, tappedOffer, flagForHuman, closeWaiting, STOPPED_TEXT, pendingOffer, matchRule, fileOffer, sendDueReminders, blockedWord, getSettings, limitReason, limitStop, replyWithAi, settle, DEFAULT_SETTINGS };
