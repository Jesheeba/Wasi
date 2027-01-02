// Send a comment rule to people who already commented
// (build-docs/features/instagram-past-comments.md). The list, the import of
// comments Wasi never received, and the runner that sends. Messages go through
// igAutomation.runRule, the same code as for a new comment. Privileged pool:
// every query names the client.
const crypto = require('crypto');
const { pool } = require('../db/pool');
const instagram = require('./instagramService');
const igAutomation = require('./igAutomation');
const { hiddenAsUnwanted, settingsOf, reasonToHide } = require('./igCommentCleanup');
const partnerPlan = require('./partnerPlan');
const { isNext } = require('../utils/igMatch');
const socialMeta = require('../utils/socialMeta');
const { decrypt } = require('../utils/encryption');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const contactFlowStateRepo = require('../repositories/contactFlowStateRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');

const TICK_MS = 30000;
const ITEMS_PER_TICK = 3; // per client, so a run never floods the account
const HOUR = 3600000;
const WINDOW_MS = instagram.PRIVATE_REPLY_WINDOW_MS;
const MAX_PEOPLE = 1000;
const MAX_SKIPPED = 200;
const MAX_COMMENTS = 10000; // newest comments looked at for one list
const TOO_OLD = 'More than 7 days since this comment. Instagram no longer allows a private reply.';
const INTERRUPTED = 'Sending was interrupted. Check the thread to see whether it went out.';

const RULE_GONE = 'The rule was deleted.';

// A published automation may also reply under the comment (reply_text of its start).
const repliesUnder = (rule) => rule.is_new && Boolean(rule.reply_text);
const sendsPerPerson = (rule) => (rule.action === 'both' || repliesUnder(rule) ? 2 : 1);
// A run may use half of a limit; the rest stays free for new comments and flow
// answers. At least one person, never more than the limit itself.
const share = (cap, rule) => Math.min(cap, Math.max(Math.floor(cap / 2), sendsPerPerson(rule)));

// The live order too: the first match answers a new comment.
const { findRule, enabledRules } = igAutomation;

// Changes when the rule would answer other comments or send something else; not on
// renaming, on/off, order or whose turn it is. What Send was shown must be what goes out.
function ruleVersion({ id, client_id, name, enabled, priority, reply_turn, created_at, updated_at, is_new, ...rest }) {
  return crypto.createHash('sha256').update(JSON.stringify(rest)).digest('hex').slice(0, 16);
}

// --- Who can be sent to ---

// The rule's comments of the last 7 days, newest first, with what decides whether that
// person may still get the rule. For one run item: its comment, whatever its age or
// post, and the newer ones by the same person.
async function loadComments(clientId, rule, item = null, db = pool) {
  const { rows } = await db.query(
    `select e.id, e.kind, e.provider_id, e.text, e.media_id, e.hidden_at, e.hidden_reason, e.deleted_at, e.raw->'media'->>'original_media_id' as original_media_id, e.conversation_id, e.account_id, e.occurred_at, e.created_at,
       coalesce(e.occurred_at, e.created_at) as at, coalesce(e.author_handle, c.handle) as handle,
       a.status as account_status, c.last_human_reply_at, c.pending_offer, c.remind_at, c.opted_out_at,
       e.auto_state in ('new', 'handling', 'waiting') as in_line, -- igWaitingLine answers it
       exists (select 1 from ig_sends s where s.client_id = $1 and s.conversation_id = e.conversation_id
                 and s.event_id = e.id and s.status = 'sent')
         -- or from the Instagram app: our own comment under theirs
         or exists (select 1 from ig_events o where o.client_id = $1 and o.account_id = e.account_id and o.is_own
                      and o.parent_id = e.provider_id)
         -- or a later one in the same thread that names them, when theirs is itself a reply
         or (e.parent_id is not null and exists (select 1 from ig_events o where o.client_id = $1 and o.account_id = e.account_id and o.is_own
               and o.parent_id = e.parent_id and coalesce(o.occurred_at, o.created_at) >= coalesce(e.occurred_at, e.created_at)
               and o.text ~* ('(^|[^a-z0-9._])@' || regexp_replace(coalesce(e.author_handle, c.handle), '(\\W)', '\\\\\\1', 'g') || '(?!\\.*[a-z0-9_])'))) as answered,
       exists (select 1 from ig_past_run_items i where i.client_id = $1 and i.event_id = e.id
                 and (i.status = 'failed' and i.reason = $4 or i.status = 'sending' and i.id is distinct from $6))
         -- a send Meta never answered (timeout) may have gone out
         or exists (select 1 from ig_sends s where s.client_id = $1 and s.conversation_id = e.conversation_id
                      and s.event_id = e.id and s.extra ? 'noAnswer')
         or e.auto_state is not distinct from 'interrupted' as interrupted,
       exists (select 1 from ig_sends s where s.client_id = $1 and s.conversation_id = e.conversation_id
                 and s.rule_id = $2 and s.status = 'sent')
         -- or a run of the rule's flow (it may have moved to another flow since) that is going on or sent a message
         or exists (select 1 from contact_flow_state r where r.client_id = $1 and r.ig_conversation_id = e.conversation_id
                      and (r.flow_id = $3 or exists (select 1 from flow_events f where f.client_id = $1 and f.ig_conversation_id = r.ig_conversation_id
                             and f.flow_id = $3 and f.created_at between r.created_at and r.updated_at))
                      and (r.status in ('active', 'processing') or exists (select 1 from ig_sends s where s.client_id = $1
                             and s.conversation_id = r.ig_conversation_id and s.source = 'flow' and s.status = 'sent'
                             and s.created_at between r.created_at and r.updated_at))) as got_rule,
       exists (select 1 from contact_flow_state f where f.client_id = $1 and f.ig_conversation_id = e.conversation_id
                 and f.status in ('active', 'processing')) as in_flow
     from ig_events e join ig_accounts a on a.id = e.account_id
       left join ig_conversations c on c.id = e.conversation_id
     where e.client_id = $1 and e.kind = 'comment' and not e.is_own
       and ${item ? `(e.id = $5 or exists (select 1 from ig_events x where x.client_id = $1 and x.id = $5 and x.conversation_id = e.conversation_id
              and coalesce(e.occurred_at, e.created_at) > coalesce(x.occurred_at, x.created_at)))` : `coalesce(e.occurred_at, e.created_at) > now() - interval '7 days' and ($5::text is null or e.media_id = $5${rule.is_new ? " or e.raw->'media'->>'original_media_id' = $5" : ''})`}
     order by at desc, e.id limit ${MAX_COMMENTS}`,
    [clientId, rule.id, rule.flow_id, INTERRUPTED, item ? item.event_id : rule.media_id, item?.id || null]
  );
  return rows;
}

// Matching is the live rule code; on/off is checked separately (blockedReason).
const matches = (rule, c) => Boolean(igAutomation.matchRule([{ ...rule, enabled: true }], c));

// Why this comment gets nothing, or null. The same check for the list and right before a
// send. "comments": the person's others too, because a newer one may have been answered.
function leftOut(rule, settings, rules, c, comments) {
  if (Date.now() - new Date(c.at).getTime() >= WINDOW_MS) return TOO_OLD;
  if (!igAutomation.onItsPost(rule, c)) return 'This comment is on another post than the rule\'s.';
  if (!matches(rule, c)) return 'Does not match the rule\'s keywords.';
  if (c.deleted_at) return 'This comment was deleted.';
  if (hiddenAsUnwanted(c)) return 'This comment is hidden.';
  // One from before clean-up was switched on. A phone number is a lead, not spam.
  const cleanup = settingsOf(settings);
  const why = cleanup.on ? reasonToHide(cleanup, { text: c.text, handle: c.handle })?.reason : null;
  if (why && why !== 'phone') return 'Clean-up hides comments like this one.';
  const word = igAutomation.blockedWord(settings.blocklist, c.text);
  if (word) return `Contains a blocked word: "${word}".`;
  if (!c.conversation_id) return 'Instagram did not say who wrote this comment.';
  if (c.opted_out_at) return instagram.OPTED_OUT;
  if (c.in_line) return 'This comment waits in line for its automatic reply.';
  if (c.answered) return 'This comment was already answered.';
  if (c.interrupted) return INTERRUPTED;
  const live = rule.enabled ? igAutomation.matchRule(rules, c) : null;
  if (live && live.id !== rule.id && !(rule.is_new && live.flow_id === rule.flow_id)) return `Rule "${live.name}" answers this comment.`;
  if (c.got_rule) return 'This person already got this rule.';
  const newer = comments.find((x) => x.conversation_id === c.conversation_id && x.id !== c.id && new Date(x.at) >= new Date(c.at)
    && (x.answered || x.interrupted) && igAutomation.onItsPost(rule, x) && matches(rule, x));
  if (newer) return newer.answered ? 'A newer comment by this person was already answered.' : INTERRUPTED;
  if (c.in_flow) return 'This person is in a flow now.';
  if (igAutomation.pendingOffer(c) || c.remind_at) return 'This person is in the middle of another rule\'s messages now.';
  if (c.last_human_reply_at && new Date(c.last_human_reply_at) > new Date(c.at)) return 'Your team replied to this person after the comment.';
  return null;
}

// { people, skipped, others }, newest first, one comment per person. Comments the rule
// does not match are not listed, only counted (`others`: their Instagram ids). `rules`: the rules as they will be, for a preview.
async function eligible(clientId, rule, settings, { db = pool, rules = null } = {}) {
  const people = [];
  const skipped = [];
  const others = [];
  const seen = new Set();
  const live = rules || await enabledRules(clientId, db);
  const comments = await loadComments(clientId, rule, null, db);
  const settled = comments.filter((c) => c.answered || c.interrupted);
  for (const c of comments) {
    if (!matches(rule, c)) { others.push(c.provider_id); continue; }
    let reason = leftOut(rule, settings, live, c, settled);
    if (!reason && c.account_status !== 'active') reason = 'This Instagram account is disconnected.';
    if (!reason && seen.has(c.conversation_id)) reason = 'A newer comment by this person is used.';
    if (reason) { skipped.push({ eventId: c.id, handle: c.handle, text: c.text, at: c.at, reason }); continue; }
    seen.add(c.conversation_id);
    people.push({ eventId: c.id, handle: c.handle, text: c.text, at: c.at, expiresAt: new Date(new Date(c.at).getTime() + WINDOW_MS) });
  }
  return { people, skipped, others };
}

// Steps that send nothing: a comment's flow may pass through them before its first text.
const PASS_THROUGH = new Set(['action', 'condition', 'randomizer', 'http_request', 'notify_team', 'go_to_flow']);
const FIRST_TEXT = new Set(['send_text', 'capture_reply', 'ask_whatsapp_number']);
const STEP_NAMES = { send_interactive_buttons: 'buttons', send_media: 'a media step', delay: 'a wait' };

// A comment's first message is its one private reply: text only, at once. Every
// path from the first step must therefore come to a text step before anything else.
async function flowProblem(clientId, flowId, db) {
  const flow = await automationFlowsRepo.findById(db, clientId, flowId);
  if (!flow) return 'The flow this rule starts no longer exists.';
  if (flow.channel !== 'instagram') return `"${flow.name}" is not an Instagram flow.`;
  if (flow.status !== 'active') return `The flow "${flow.name}" is not active.`;
  if (!flow.entry_node_id) return `The flow "${flow.name}" has no first step.`;
  const todo = [flow.entry_node_id];
  const seen = new Set();
  let sends = false;
  while (todo.length) {
    const id = todo.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const node = await flowNodesRepo.findById(db, clientId, id);
    if (!node || node.type === 'end') continue;
    if (FIRST_TEXT.has(node.type) || (flow.published_at && node.type === 'send_interactive_buttons')) { sends = true; continue; }
    if (!PASS_THROUGH.has(node.type)) {
      return `"${flow.name}" begins with ${STEP_NAMES[node.type] || `a "${node.type}" step`}, but a comment's private reply can only be text. Start the flow with Send Text or Ask Question.`;
    }
    if (node.type === 'go_to_flow') {
      const next = node.config?.flow_id && await automationFlowsRepo.findById(db, clientId, node.config.flow_id);
      if (!next || next.channel !== 'instagram' || next.status !== 'active' || !next.entry_node_id) return `"${flow.name}" goes to a flow that is not active.`;
      todo.push(next.entry_node_id);
    } else {
      todo.push(...(await flowEdgesRepo.listForNode(db, clientId, id)).map((e) => e.to_node_id));
    }
  }
  return sends ? null : `The flow "${flow.name}" has no message to send.`;
}

// Why this rule can't be sent to past comments at all, or null. A running run stops on it.
async function blockedReason(clientId, rule, db = pool) {
  if (rule.applies_to !== 'comment') return 'Only comment rules can be sent to past comments.';
  if (!rule.enabled) return 'This rule is off. Turn it on first.';
  if (isNext(rule.media_id)) return 'This rule waits for your next post.';
  return rule.action === 'start_flow' ? flowProblem(clientId, rule.flow_id, db) : null;
}

const capTooLow = (rule, settings) => (Math.min(settings.hourly_cap, settings.daily_cap) < sendsPerPerson(rule)
  ? 'This rule sends two replies per person, but your automatic-reply limit is 1. Raise the limit first.' : null);

// --- The drawer ---

async function messageOf(clientId, rule) {
  if (rule.action === 'start_flow') {
    const flow = await automationFlowsRepo.findById(pool, clientId, rule.flow_id);
    return { publicReply: repliesUnder(rule) ? rule.reply_text : null, dm: null, flowName: flow?.name || null };
  }
  let dm = rule.action === 'public_reply' ? null : rule.dm_text;
  if (dm && rule.file_id) {
    const { rows: [f] } = await pool.query('select kind from ig_files where client_id = $1 and id = $2', [clientId, rule.file_id]);
    if (f) dm = igAutomation.fileOffer(rule.id, f.kind, dm).body;
  }
  return { publicReply: rule.action === 'private_reply' ? null : rule.reply_text, dm, flowName: null };
}

// Pure. The pace counts sends, so a "both" rule reaches half as many people. Starts
// from what is left of this hour and day, then goes hour by hour, oldest comment first.
function estimateFor(people, { perHour, perDay, sendsPerPerson: per, leftHour = perHour, leftDay = perDay }) {
  if (Math.min(perHour, perDay) < per) return { hours: 0, willExpire: 0 }; // refused anyway (capTooLow)
  let hour = 0;
  let hourRoom = leftHour;
  let dayRoom = leftDay;
  let hours = 0;
  let willExpire = 0;
  for (const p of [...people].sort((a, b) => new Date(a.expiresAt) - new Date(b.expiresAt))) {
    while (Math.min(hourRoom, dayRoom) < per) {
      hour += 1;
      hourRoom = perHour;
      if (hour % 24 === 0) dayRoom = perDay;
    }
    if (new Date(p.expiresAt).getTime() <= Date.now() + hour * HOUR) { willExpire += 1; continue; }
    hourRoom -= per;
    dayRoom -= per;
    hours = hour + 1;
  }
  return { hours, willExpire };
}

// `preview`: { rules, name } for an automation that is not live yet; `rule` is then its start as
// it would go live, and what stops it from going live is told elsewhere.
async function overview(clientId, rule, { refresh = false, preview = null } = {}) {
  const { imported, importError, onInstagram = null, others: unstored = [] } = refresh && !isNext(rule.media_id) ? await importComments(clientId, rule) : { imported: 0, importError: null };
  const settings = await igAutomation.getSettings(clientId);
  const { people: all, skipped, others } = await eligible(clientId, rule, settings, { rules: preview?.rules });
  const people = all.slice(0, MAX_PEOPLE);
  const { hourly, daily } = await usage(clientId, rule, settings);
  const pace = { perHour: hourly.share, perDay: daily.share, sendsPerPerson: sendsPerPerson(rule), leftHour: hourly.left, leftDay: daily.left };
  return {
    rule: { id: rule.id, name: rule.name, action: rule.action, matchesAny: rule.keywords.some((k) => k.trim() === '*'), version: ruleVersion(rule) },
    blocked: (!preview && await blockedReason(clientId, rule)) || capTooLow(rule, settings),
    waiting: await waitReason(clientId, rule, settings),
    imported, importError,
    onInstagram, // { counted, shared } comments and replies on the rule's one post, or null when not known
    people, skipped: skipped.slice(0, MAX_SKIPPED),
    otherWords: new Set([...others, ...unstored]).size, // comments of the last 7 days without the rule's words
    message: preview ? { publicReply: rule.reply_text, dm: null, flowName: preview.name } : await messageOf(clientId, rule),
    pace, estimate: estimateFor(people, pace),
    running: (await listRuns(clientId, { running: true }))[0] || null,
  };
}

// --- Comments Wasi never received (from before Instagram was connected) ---

const IMPORT_MS = 15000; // no new Meta call after this, so the drawer opens in about 20 s
const POSTS_AT_ONCE = 5;
const MAX_PER_POST = 2000;
const LIVE_MS = 5 * 60 * 1000; // newer ones belong to the webhook: stored first, the live rule would skip them

// Only comments the rule matches, so the inbox is not filled with unrelated threads.
// raw.wasi_imported tells them from webhook deliveries (routes/instagram.js last_event_at).
async function storeComments(account, rule, mediaId, fromMeta) {
  // Postgres can't store NUL or half an emoji; one such comment must not lose the whole post.
  const comments = JSON.parse(JSON.stringify(fromMeta), (k, v) => (typeof v === 'string' ? v.replace(/[\0\p{Surrogate}]/gu, '') : v));
  const now = Date.now();
  const age = (c) => now - new Date(c.timestamp).getTime();
  const fits = (c) => matches(rule, { kind: 'comment', text: c.text, media_id: String(c.media?.id || mediaId) });
  const isOwn = (from, username) => String(from?.id) === account.ig_user_id || Boolean(account.username && (from?.username || username) === account.username);
  const rows = comments.filter((c) => c?.id && c.from?.id && fits(c)).map(({ replies, ...c }) => ({
    id: String(c.id), parent: null, keep: true, author: String(c.from.id), handle: c.from.username || c.username || null, text: c.text || null,
    media: String(c.media?.id || mediaId), at: new Date(c.timestamp), raw: { ...c, wasi_imported: true },
    own: isOwn(c.from, c.username),
  })).filter((r) => now - r.at.getTime() < WINDOW_MS && now - r.at.getTime() >= LIVE_MS); // an unreadable date fails both
  // Our own replies typed in the Instagram app mean "already answered". Other people's are not kept.
  for (const c of comments.filter((x) => x?.id && age(x) < WINDOW_MS)) {
    for (const r of (c.replies?.data || []).filter((x) => x?.id && x.from && isOwn(x.from))) {
      const at = new Date(r.timestamp);
      rows.push({
        id: String(r.id), parent: String(c.id), keep: fits(c), author: account.ig_user_id, handle: account.username, text: r.text || null,
        media: String(c.media?.id || mediaId), at: Number.isNaN(at.getTime()) ? new Date(c.timestamp) : at, raw: { ...r, wasi_imported: true }, own: true,
      });
    }
  }
  const others = comments.filter((c) => c?.id && !fits(c) && !isOwn(c.from, c.username) && age(c) < WINDOW_MS).map((c) => String(c.id));
  const nameless = comments.filter((c) => c?.id && !c.from?.id && !isOwn(c.from, c.username) && fits(c) && age(c) < WINDOW_MS && age(c) >= LIVE_MS).map((c) => String(c.id));
  let unknown = 0;
  if (nameless.length) { // a webhook may have told us who wrote it
    const { rows: [n] } = await pool.query('select count(*)::int as n from ig_events where client_id = $1 and account_id = $2 and provider_id = any($3)', [account.client_id, account.id, nameless]);
    unknown = nameless.length - n.n;
  }
  if (!rows.length) return { imported: 0, unknown, others };
  const params = [account.client_id, account.id, JSON.stringify(rows)];
  const X = 'jsonb_to_recordset($3::jsonb) as x(id text, parent text, keep boolean, author text, handle text, text text, media text, at timestamptz, raw jsonb, own boolean)';
  // Every insert goes in a fixed order: two imports at once would otherwise deadlock.
  // An existing thread keeps its place in the inbox and its DM window; a comment we
  // already have needs no thread, unless it was stored without its author.
  await pool.query(
    `insert into ig_conversations (client_id, account_id, ig_user_id, handle, last_activity_at)
     select $1, $2, x.author, max(x.handle), max(x.at) from ${X} where not x.own
        and not exists (select 1 from ig_events e where e.client_id = $1 and e.account_id = $2 and e.provider_id = x.id and e.author_id is not null)
      group by x.author order by x.author
     on conflict (account_id, ig_user_id) do nothing`, params);
  await pool.query(
    `with nameless as (
       select e.id, x.author, x.handle, x.own, c.id as conversation_id
         from ${X} join ig_events e on e.client_id = $1 and e.account_id = $2 and e.provider_id = x.id and e.author_id is null
           left join ig_conversations c on c.client_id = $1 and c.account_id = $2 and c.ig_user_id = x.author and not x.own
        order by x.id for update of e
     )
     update ig_events e set author_id = n.author, author_handle = n.handle, is_own = n.own, conversation_id = n.conversation_id
       from nameless n where e.id = n.id`, params);
  // created_at is the comment's time too: threads and "last message" are ordered by it.
  const { rows: added } = await pool.query(
    `insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, parent_id, author_id, author_handle, text, media_id, is_own, occurred_at, created_at, raw)
     select $1, $2, c.id, 'comment', x.id, x.parent, x.author, x.handle, x.text, x.media, x.own, x.at, x.at, x.raw
       from ${X} left join ig_conversations c on c.client_id = $1 and c.account_id = $2 and c.ig_user_id = x.author and not x.own
      where x.keep or exists (select 1 from ig_events p where p.client_id = $1 and p.account_id = $2 and p.provider_id = x.parent)
         or exists (select 1 from ig_events p where p.client_id = $1 and p.account_id = $2 and p.parent_id = x.parent)
      order by x.id
     on conflict (account_id, provider_id) do nothing returning parent_id`, params);
  return { imported: added.filter((e) => !e.parent_id).length, unknown, others };
}

// How many comments and replies Instagram counts on the post, and how many Wasi has: just read,
// or stored before from a webhook. Only for a post read to the end, or the two numbers would
// not be about the same thing.
async function countOnPost(account, mediaId, token, comments) {
  try {
    const { comments_count: counted } = await instagram.igGraph(`/${mediaId}?fields=comments_count`, { accessToken: token });
    if (!Number.isInteger(counted)) return null;
    const { rows } = await pool.query(
      `select provider_id from ig_events where client_id = $1 and account_id = $2 and kind = 'comment'
         and (media_id = $3 or raw->'media'->>'original_media_id' = $3)`, [account.client_id, account.id, mediaId]);
    const ids = comments.flatMap((c) => [c, ...(c.replies?.data || [])]).map((c) => String(c.id));
    return { counted, shared: new Set([...ids, ...rows.map((r) => r.provider_id)]).size };
  } catch { return null; } // nice to know, never worth an error
}

async function importAccount(account, rule, deadline) {
  const mediaId = rule.media_id;
  const token = decrypt(account.access_token_encrypted);
  const version = socialMeta.config().igGraphVersion;
  let posts = [{ id: mediaId }];
  if (!mediaId) posts = (await socialMeta.graphAll(`/${account.ig_user_id}/media?fields=id,comments_count&limit=50`, token, 50, version)).filter((m) => m.comments_count !== 0);
  let imported = 0;
  let unknown = 0;
  const others = [];
  let onInstagram = null;
  const importPost = async (post) => {
    if (Date.now() > deadline) throw new Error('Instagram took too long, so some older comments may be missing. Try again.');
    // Newest first: stop at the first page that reaches back 7 days.
    let all = true; // every comment was read, not only the last 7 days
    const done = (page) => {
      const enough = Date.now() > deadline || page.some((c) => Date.now() - new Date(c.timestamp).getTime() >= WINDOW_MS);
      if (enough) all = false;
      return enough;
    };
    const comments = await socialMeta.graphAll(
      `/${post.id}/comments?fields=${encodeURIComponent('id,text,timestamp,from,username,media{id},replies{id,text,timestamp,from}')}&limit=50`, token, MAX_PER_POST, version, done);
    const stored = await storeComments(account, rule, post.id, comments);
    imported += stored.imported;
    unknown += stored.unknown;
    others.push(...stored.others);
    if (mediaId && all && comments.length < MAX_PER_POST && !comments.some((c) => c.replies?.paging?.next)) onInstagram = await countOnPost(account, mediaId, token, comments);
    if (Date.now() > deadline) throw new Error('Instagram took too long, so some older comments may be missing. Try again.');
  };
  let error = null;
  const queue = [...posts];
  await Promise.all(Array.from({ length: POSTS_AT_ONCE }, async () => {
    while (queue.length) {
      try { await importPost(queue.shift()); } catch (err) {
        error = err;
        await instagram.markIfTokenDead(account, err);
        if (err.metaError?.code === 190 || Date.now() > deadline) queue.length = 0;
      }
    }
  }));
  return { imported, unknown, others, error, onInstagram };
}

// Stores comments only; no automation runs on them. An error never hides the stored list.
async function importComments(clientId, rule) {
  const deadline = Date.now() + IMPORT_MS;
  const { rows: accounts } = await pool.query("select * from ig_accounts where client_id = $1 and status = 'active' order by connected_at", [clientId]);
  if (!accounts.length) return { imported: 0, importError: 'Instagram is disconnected. Reconnect it to load older comments.' };
  let imported = 0;
  let unknown = 0;
  const others = [];
  let onInstagram = null;
  const errors = [];
  for (const account of accounts) {
    const r = await importAccount(account, rule, deadline)
      .catch((err) => instagram.markIfTokenDead(account, err).then(() => ({ imported: 0, unknown: 0, others: [], error: err })));
    imported += r.imported;
    unknown += r.unknown;
    others.push(...r.others);
    onInstagram = onInstagram || r.onInstagram || null;
    if (r.error) errors.push(r.error);
  }
  // A rule's post belongs to one account; the client's other accounts can't read it.
  const failed = rule.media_id ? errors.length === accounts.length : errors.length > 0;
  if (failed) console.warn('igPastComments: import failed', { clientId, error: errors[0].message });
  const notes = [
    failed && `Could not load all older comments from Instagram: ${errors[0].message}`.slice(0, 500),
    unknown && `Instagram did not say who wrote ${unknown === 1 ? '1 comment, so it is' : `${unknown} comments, so they are`} left out.`,
  ].filter(Boolean);
  return { imported, importError: notes.join(' ') || null, onInstagram, others };
}

// --- Runs ---

async function runView(row) {
  const { total, sent, skipped, failed, pending } = row;
  let waiting = null;
  if (row.status === 'running' && pending) {
    const rule = await findRule(row.client_id, row.rule_id);
    if (rule) waiting = (await waitReason(row.client_id, rule, await igAutomation.getSettings(row.client_id))) || (await idleReason(row));
  }
  return {
    id: row.id, ruleId: row.rule_id, status: row.status, reason: row.reason, waiting,
    total, sent, skipped, failed, pending, notSent: row.not_sent, createdAt: row.created_at, finishedAt: row.finished_at,
  };
}

// The latest run of each rule (not of deleted rules), or only the running one, or one run by id. "pending" includes the one being sent.
async function listRuns(clientId, { running = false, id = null } = {}) {
  const { rows } = await pool.query(
    `select r.*, n.*, m.* from (
       select distinct on (${id ? 'id' : 'rule_id'}) * from ig_past_runs
        where client_id = $1 and rule_id is not null and ($2::uuid is null or id = $2) and (not $3 or status = 'running')
        order by ${id ? 'id' : 'rule_id'}, created_at desc
     ) r cross join lateral (
       select count(*)::int as total, count(*) filter (where i.status = 'sent')::int as sent,
         count(*) filter (where i.status = 'skipped')::int as skipped, count(*) filter (where i.status = 'failed')::int as failed,
         count(*) filter (where i.status in ('pending', 'sending'))::int as pending
       from ig_past_run_items i where i.run_id = r.id
     ) n cross join lateral (
       select coalesce(json_agg(x), '[]') as not_sent from (
         select coalesce(e.author_handle, c.handle) as handle, i.reason
           from ig_past_run_items i left join ig_events e on e.id = i.event_id left join ig_conversations c on c.id = e.conversation_id
          where i.run_id = r.id and i.status in ('skipped', 'failed') order by i.claimed_at, i.id limit 50) x
     ) m order by r.created_at desc`,
    [clientId, id, running]
  );
  return Promise.all(rows.map(runView));
}

// Why these chosen comments are not in the list any more: [{ eventId, handle, reason }].
async function whyNot(db, clientId, rule, settings, ids, { skipped, rules }) {
  const { rows } = await db.query(
    `select e.*, coalesce(e.occurred_at, e.created_at) as at, coalesce(e.author_handle, c.handle) as handle
       from ig_events e left join ig_conversations c on c.id = e.conversation_id
      where e.client_id = $1 and e.kind = 'comment' and not e.is_own and e.id = any($2::uuid[])`, [clientId, ids]);
  return ids.map((id) => {
    const c = rows.find((r) => r.id === id);
    const reason = skipped.find((s) => s.eventId === id)?.reason || (c && leftOut(rule, settings, rules, c, []));
    return { eventId: id, handle: c?.handle || null, reason: reason || 'This comment is no longer in Wasi.' };
  });
}

// Writes the chosen comments that may still be sent to as one run, in the caller's transaction
// if there is one: { runId, queued, left }, runId null when nobody is left. Or { status, error, code }.
async function queueRun(db, clientId, rule, eventIds, createdBy = null) {
  const settings = await igAutomation.getSettings(clientId, db);
  const blocked = (await blockedReason(clientId, rule, db)) || capTooLow(rule, settings);
  if (blocked) return { status: 409, error: blocked, code: 'past_blocked' };
  await db.query(`update ig_past_runs set status = 'stopped', reason = $2, finished_at = now()
    where client_id = $1 and status = 'running' and rule_id is null`, [clientId, RULE_GONE]);
  const busy = { status: 409, error: 'Wasi is already sending to past comments. Wait for it to finish, or stop it first.', code: 'past_busy' };
  if ((await db.query("select 1 from ig_past_runs where client_id = $1 and status = 'running'", [clientId])).rowCount) return busy;
  const wanted = [...new Set(eventIds.map((id) => id.toLowerCase()))];
  const rules = await enabledRules(clientId, db);
  const { people, skipped } = await eligible(clientId, rule, settings, { db, rules });
  const ids = people.map((p) => p.eventId).filter((id) => wanted.includes(id));
  const left = await whyNot(db, clientId, rule, settings, wanted.filter((id) => !ids.includes(id)), { skipped, rules });
  if (!ids.length) return { runId: null, queued: 0, left };
  try {
    const { rows: [run] } = await db.query(
      `with run as (insert into ig_past_runs (client_id, rule_id, created_by) values ($1, $2, $3) returning id),
            items as (insert into ig_past_run_items (client_id, run_id, event_id) select $1, run.id, e.id from run, unnest($4::uuid[]) as e(id))
       select id from run`,
      [clientId, rule.id, createdBy, ids]
    );
    return { runId: run.id, queued: ids.length, left };
  } catch (err) {
    if (err.code === '23505') return busy; // someone pressed Send at the same moment
    throw err;
  }
}

// { run } or { status, error }.
async function startRun(clientId, rule, eventIds, version, createdBy = null) {
  if (version !== ruleVersion(rule)) return { status: 409, error: 'This rule was changed after you opened the list. Check what goes out, then send again.' };
  const r = await queueRun(pool, clientId, rule, eventIds, createdBy);
  if (r.error) return r;
  if (!r.runId) return { status: 400, error: 'None of these people can be sent to any more. Open the list again.' };
  return { run: (await listRuns(clientId, { id: r.runId }))[0] };
}

// Returns whether it was running. The item being sent right now still finishes.
async function endRun(clientId, runId, reason) {
  const { rowCount } = await pool.query(
    "update ig_past_runs set status = 'stopped', reason = $3, finished_at = now() where client_id = $1 and id = $2 and status = 'running'",
    [clientId, runId, reason]
  );
  return rowCount > 0;
}

// Automatic replies already sent, and what past comments may still send now. Everything
// sent to a person since a run reached them counts for past comments: also the file,
// the questions around it, the reminder and later flow steps.
async function usage(clientId, rule, settings) {
  const { rows: [n] } = await pool.query(
    `select count(*) filter (where recent)::int as hour, count(*)::int as day,
            count(*) filter (where recent and past)::int as past_hour, count(*) filter (where past)::int as past_day
       from (select s.created_at > now() - interval '1 hour' as recent,
                    exists (select 1 from ig_events e join ig_past_run_items i on i.event_id = e.id
                             where e.client_id = $1 and e.conversation_id = s.conversation_id and i.client_id = $1
                               and i.status in ('sending', 'sent', 'failed') and (i.claimed_at <= s.created_at or e.id = s.event_id)) as past
               from ig_sends s where s.client_id = $1 and s.source in ('rule', 'ai', 'flow') and s.status = 'sent' and s.created_at > now() - interval '1 day' and (s.extra ? 'live') is not true) x`,
    [clientId]
  );
  const of = (cap, used, past) => ({ cap, used, share: share(cap, rule), left: Math.max(0, Math.min(share(cap, rule) - past, cap - used)) });
  return { hourly: of(settings.hourly_cap, n.hour, n.past_hour), daily: of(settings.daily_cap, n.day, n.past_day) };
}

// Why nothing may go out for this client right now, or null.
async function waitReason(clientId, rule, settings) {
  if (!(await partnerPlan.instagramAllowed(clientId))) return 'Instagram is switched off for this account, or the account is not active.';
  const why = await igAutomation.limitReason(clientId, settings, null, { perAuthor: false });
  if (why) return why;
  const { rowCount: ahead } = await pool.query("select 1 from ig_events e join ig_accounts a on a.id = e.account_id where e.client_id = $1 and e.auto_state = 'waiting' and a.status = 'active' limit 1", [clientId]);
  if (ahead) return 'New comments and messages are waiting for their automatic reply first.';
  const per = sendsPerPerson(rule);
  for (const [name, u] of Object.entries(await usage(clientId, rule, settings))) {
    if (u.used + per > u.cap) return `Not enough room left in the ${name} limit (${u.cap} automatic replies).`;
    if (u.left < per) return `Past comments have used their share of the ${name} limit (${u.share} of ${u.cap}). The rest is kept for new comments.`;
  }
  return null;
}

// Pending items that may go now: account connected, and no rule reply to that person in the last 10 minutes.
const READY = `a.status = 'active' and not exists (select 1 from ig_sends s where s.conversation_id = e.conversation_id
  and s.source = 'rule' and s.status = 'sent' and s.created_at > now() - interval '10 minutes')`;

async function idleReason(run) {
  const { rows: [n] } = await pool.query(
    `select count(*) filter (where ${READY})::int as ready, count(*) filter (where a.status = 'active')::int as connected, count(*)::int as pending
       from ig_past_run_items i join ig_events e on e.id = i.event_id join ig_accounts a on a.id = e.account_id
      where i.client_id = $1 and i.run_id = $2 and i.status = 'pending'`,
    [run.client_id, run.id]
  );
  if (n.ready || !n.pending) return null;
  return n.connected ? 'The next person got an automatic reply less than 10 minutes ago.' : 'Instagram is disconnected. Reconnect it to go on.';
}

// Oldest comment first. Nothing is claimed once the run is stopped.
async function claimNext(run) {
  const { rows } = await pool.query(
    `with next as (
       select i.id from ig_past_run_items i join ig_events e on e.id = i.event_id join ig_accounts a on a.id = e.account_id
         join ig_past_runs r on r.id = i.run_id
        where i.client_id = $1 and i.run_id = $2 and i.status = 'pending' and r.status = 'running' and ${READY}
        order by coalesce(e.occurred_at, e.created_at), i.id limit 1 for update of i skip locked
     )
     update ig_past_run_items i set status = 'sending', claimed_at = now() from next where i.id = next.id returning i.*`,
    [run.client_id, run.id]
  );
  return rows[0] || null;
}

const mark = (item, status, reason = null) => pool.query(
  "update ig_past_run_items set status = $3, reason = $4 where client_id = $1 and id = $2 and status = 'sending'",
  [item.client_id, item.id, status, reason]
);

// One claimed item: check again, run the rule, read what really happened.
async function processItem(item, rule) {
  const clientId = item.client_id;
  const settings = await igAutomation.getSettings(clientId);
  const comments = await loadComments(clientId, rule, item);
  const event = comments.find((c) => c.id === item.event_id);
  const reason = event ? leftOut(rule, settings, await enabledRules(clientId), event, comments) : 'This comment is no longer in Wasi.';
  if (reason) return mark(item, 'skipped', reason);
  const { rows: [conversation] } = await pool.query('select * from ig_conversations where client_id = $1 and id = $2', [clientId, event.conversation_id]);
  const { rows: [account] } = await pool.query('select * from ig_accounts where client_id = $1 and id = $2', [clientId, event.account_id]);
  let error = null;
  try { await igAutomation.runRule(account, conversation, event, rule, settings); } catch (err) {
    error = err.message;
    console.error('igPastComments: running the rule failed', { itemId: item.id, error });
  }
  // runRule's return value is not enough: a flow whose first message failed still says "started".
  const { rows: sends } = await pool.query(
    `select s.status, s.source, s.reason, s.extra from ig_sends s join ig_past_run_items i on i.id = $2
      where s.client_id = $1 and s.event_id = $3 and s.created_at >= i.claimed_at order by s.created_at`,
    [clientId, item.id, event.id]
  );
  const notSent = sends.filter((s) => s.status !== 'sent').pop();
  if (sends.some((s) => s.status === 'sent')) return mark(item, 'sent', notSent ? `Only part of the reply went out: ${notSent.reason}` : null);
  // Held back by a limit reached in this very moment, nothing tried: wait for the next turn.
  if (!error && sends.length && sends.every((s) => s.status === 'skipped' && s.source === 'rule')
      && await igAutomation.limitReason(clientId, settings, conversation.id, { perAuthor: true })) return mark(item, 'pending');
  // It may be out although Wasi has no proof: never offered again.
  if (error || sends.some((s) => s.extra?.noAnswer)) return mark(item, 'failed', INTERRUPTED);
  if (notSent) return mark(item, notSent.status, notSent.reason);
  // The same for a flow whose first message is held: end that run, so the person is sent to once, on the next turn.
  const { rows: [held] } = await pool.query(
    "select 1 from contact_flow_state where client_id = $1 and ig_conversation_id = $2 and status = 'active' and context->>'held' = 'true' and context->'at'->>'eventId' = $3",
    [clientId, conversation.id, event.id]
  );
  if (held && await contactFlowStateRepo.endActive(pool, clientId, { igConversationId: conversation.id }, 'back_in_past_comments_line')) return mark(item, 'pending');
  const { rows: [stalled] } = await pool.query(
    `select f.detail->>'error' as error from flow_events f join ig_past_run_items i on i.id = $2
      where f.client_id = $1 and f.ig_conversation_id = $3 and f.event_type = 'stalled' and f.created_at >= i.claimed_at order by f.created_at desc limit 1`,
    [clientId, item.id, conversation.id]
  );
  return stalled ? mark(item, 'failed', stalled.error) : mark(item, 'skipped', 'The flow ended without a message for this person.');
}

// Sends to at most one person. Returns true when an item was handled.
async function processNext(clientId, runId) {
  const { rows: [run] } = await pool.query("select * from ig_past_runs where client_id = $1 and id = $2 and status = 'running'", [clientId, runId]);
  if (!run) return false;
  const rule = await findRule(clientId, run.rule_id);
  const blocked = rule ? await blockedReason(clientId, rule) : RULE_GONE;
  if (blocked) { await endRun(clientId, runId, blocked); return false; }
  await pool.query(
    `update ig_past_run_items i set status = 'skipped', reason = $3 from ig_events e
      where i.client_id = $1 and i.run_id = $2 and i.status = 'pending' and e.id = i.event_id
        and coalesce(e.occurred_at, e.created_at) <= now() - interval '7 days'`,
    [clientId, runId, TOO_OLD]
  );
  const waiting = await waitReason(clientId, rule, await igAutomation.getSettings(clientId));
  const item = waiting ? null : await claimNext(run);
  if (item) {
    try { await processItem(item, rule); } catch (err) {
      // Not retried: a message may already be out.
      console.error('igPastComments: item failed', { itemId: item.id, error: err.message });
      await mark(item, 'failed', INTERRUPTED);
    }
  }
  await pool.query(
    `update ig_past_runs r set status = 'done', finished_at = now() where r.client_id = $1 and r.id = $2 and r.status = 'running'
       and not exists (select 1 from ig_past_run_items i where i.run_id = r.id and i.status in ('pending', 'sending'))`,
    [clientId, runId]
  );
  return Boolean(item);
}

// Items left in "sending" by a restart: sent if a send was recorded, else failed. Never sent again.
async function settleInterrupted() {
  await pool.query(
    `with stuck as (
       select i.id, exists (select 1 from ig_sends s where s.client_id = i.client_id and s.event_id = i.event_id
                              and s.status = 'sent' and s.created_at >= i.claimed_at) as sent
         from ig_past_run_items i where i.status = 'sending' and i.claimed_at < now() - interval '5 minutes' for update of i skip locked
     )
     update ig_past_run_items i set status = case when stuck.sent then 'sent' else 'failed' end, reason = case when stuck.sent then null else $1 end
       from stuck where i.id = stuck.id`,
    [INTERRUPTED]
  );
}

let ticking = false; // a slow Meta answer must not let two ticks overlap
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    await settleInterrupted();
    const { rows: runs } = await pool.query("select id, client_id from ig_past_runs where status = 'running' order by created_at");
    for (const run of runs) {
      try {
        for (let i = 0; i < ITEMS_PER_TICK; i += 1) if (!(await processNext(run.client_id, run.id))) break;
      } catch (err) {
        console.error('igPastComments: run', run.id, 'failed:', err.message);
      }
    }
  } catch (err) {
    console.error('igPastComments: tick failed:', err.message);
  } finally {
    ticking = false;
  }
}

let timer = null;
function start() {
  if (!timer) timer = setInterval(tick, TICK_MS);
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = {
  start, stop, tick, processNext, processItem, claimNext, settleInterrupted, findRule, ruleVersion, eligible, overview, importComments,
  startRun, queueRun, endRun, listRuns, waitReason, blockedReason, estimateFor, share, MAX_PEOPLE, ITEMS_PER_TICK, INTERRUPTED,
};
