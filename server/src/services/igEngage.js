// The Instagram Comments page: every comment and mention, what still needs an answer, answering,
// liking, and comments on or off per post (build-docs/features/instagram-comments-workspace.md).
const { pool } = require('../db/pool');
const { decrypt } = require('../utils/encryption');
const socialMeta = require('../utils/socialMeta');
const instagram = require('./instagramService');
const igOutcome = require('./igOutcome');
const cleanup = require('./igCommentCleanup');

const PAGE = 30;
const POSTS = 24;
const KINDS = "('comment', 'mention')";
const OURS = `e.client_id = $1 and e.kind in ${KINDS} and not e.is_own and e.deleted_at is null`; // as the index ig_events_engage
// A send Instagram never confirmed counts for an automation, as in "What happened". A person was
// told to look; if the reply is there, Instagram also reports it as our own comment.
const WENT_OUT = "(s.status = 'sent' or (s.extra ? 'noAnswer' and s.source <> 'human'))";

// Everything that answers a comment e, in one place: "To answer" asks that none of these exists,
// the shown answer is one of them. at: when. direct: to this very comment.
const HANDLE = "regexp_replace(coalesce(e.author_handle, (select c.handle from ig_conversations c where c.id = e.conversation_id)), '(\\W)', '\\\\\\1', 'g')";
const names = (start) => `coalesce(o.text ~* ('${start}@' || ${HANDLE} || '(?!\\.*[a-z0-9_])'), false)`;
// Our own comment, typed in the Instagram app. What Wasi sent comes back as one too, and under
// the top comment also when it answered a reply further down: ig_sends knows whom it was for.
const TYPED = `from ig_events o where o.account_id = e.account_id and o.is_own
  and not exists (select 1 from ig_sends s where s.account_id = o.account_id and s.provider_id = o.provider_id)`;
const typed = { by: "'instagram'", who: 'null', text: 'o.text', at: 'coalesce(o.occurred_at, o.created_at)', direct: true };
const human = { by: "'team'", who: 's.sent_by', text: "nullif(s.body, '')", at: 's.created_at' };
const ANSWERS = [
  { ...human, by: "case s.source when 'human' then 'team' when 'ai' then 'ai' else 'automation' end", direct: true,
    from: `from ig_sends s where s.event_id = e.id and s.channel in ('public', 'private') and ${WENT_OUT}` },
  // A person of the team wrote to this person afterwards, in whatever way. (A DM with an event
  // is a file they fetched, igAutomation.sendTeamFile: nobody wrote.)
  { ...human, direct: false, from: "from ig_sends s where s.conversation_id = e.conversation_id and s.source = 'human' and s.status = 'sent' and s.created_at > e.created_at and (s.channel <> 'dm' or s.event_id is null)" },
  // Under it, unless it begins with the name of somebody else.
  { ...typed, from: `${TYPED} and o.parent_id = e.provider_id and (o.text is null or o.text !~ '^\\s*@' or ${names('^\\s*(@\\S+\\s+)*')})` },
  // A reply to a reply stands beside it, under the same top comment, and names the person.
  { ...typed, from: `${TYPED} and e.parent_id is not null and o.parent_id = e.parent_id
      and coalesce(o.occurred_at, o.created_at) >= coalesce(e.occurred_at, e.created_at) and ${names('(^|[^a-z0-9._])')}` },
];
const TODO = `${OURS} and e.created_at > now() - interval '30 days' and e.hidden_at is null and e.done_at is null
  ${ANSWERS.map((a) => `and not exists (select 1 ${a.from})`).join('\n  ')}`;
const SHOW = { todo: TODO, all: OURS, mentions: `${OURS} and e.kind = 'mention'` };

// The rows first, then the answer of each: the newest to the comment itself, else the first
// thing the team wrote afterwards.
const rowsOf = (where) => `select e.id, e.kind, e.author_handle as handle, e.text, coalesce(e.occurred_at, e.created_at) as at, e.account_id, e.post_id, e.conversation_id,
    e.raw->>'comment_id' as mention_comment, e.liked_at, e.done_at, e.hidden_at, a.answer,
    to_char(e.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor
  from (select * from ig_events e where ${where}) e
  left join lateral (
    select json_build_object('by', x.by, 'name', (select t.name from team_members t where t.client_id = e.client_id and t.id::text = x.who), 'text', x.text, 'at', x.at) as answer
      from (${ANSWERS.map((a) => `select ${a.by} as by, ${a.who} as who, ${a.text} as text, ${a.at} as at, ${a.direct} as direct ${a.from}`).join('\n      union all ')}) x
     order by x.direct desc, case when x.direct then x.at end desc, x.at limit 1
  ) a on true order by e.created_at desc, e.id desc`;

async function toItems(db, clientId, rows) {
  if (!rows.length) return [];
  const known = await igOutcome.forEvents(db, clientId, rows.map((e) => e.id));
  return rows.map((e) => {
    const { outcome = null, name = null } = known.get(e.id) || {};
    const own = e.kind === 'comment';
    return {
      id: e.id, kind: e.kind, where: own || e.mention_comment ? 'comment' : 'caption', handle: e.handle, text: e.text, at: e.at,
      media: { id: e.post_id, permalink: linkOf(e.post_id), own }, conversationId: e.conversation_id,
      liked: Boolean(e.liked_at), done: Boolean(e.done_at), hidden: Boolean(e.hidden_at),
      answer: e.answer && { ...e.answer, name: e.answer.by === 'automation' ? name : e.answer.name }, outcome,
    };
  });
}

// 100 means 100 or more.
const upTo100 = (where) => `(select count(*)::int from (select 1 from ig_events e where ${where} limit 100) x)`;
const counts = async (db, clientId) => (await db.query(`select ${upTo100(TODO)} as todo, ${upTo100(`${TODO} and e.kind = 'mention'`)} as mentions`, [clientId])).rows[0];

async function list(db, clientId, { show, before, beforeId, media }) {
  const { rows } = await db.query(
    rowsOf(`${SHOW[show]} ${media ? 'and e.post_id = $4' : ''} and ($2::text is null or (e.created_at, e.id) < ($2::timestamptz, $3::uuid)) order by e.created_at desc, e.id desc limit ${PAGE + 1}`),
    [clientId, before || null, beforeId || null, ...(media ? [media] : [])]
  );
  const page = rows.slice(0, PAGE);
  const last = page.at(-1);
  return {
    items: await toItems(db, clientId, page), next: rows.length > PAGE ? { before: last.cursor, beforeId: last.id } : null,
    counts: before ? null : await counts(db, clientId),
  };
}

const item = async (db, clientId, id) => {
  const { rows } = await db.query(rowsOf('e.client_id = $1 and e.id = $2'), [clientId, id]);
  return (await toItems(db, clientId, rows))[0] || null;
};

// --- Answering ---

// Taken by one person at a time. Free again when nothing went out, or a few seconds after it did.
const lock = async (db, clientId, id) => (await db.query(
  "update ig_events set reply_lock_until = now() + interval '90 seconds' where client_id = $1 and id = $2 and (reply_lock_until is null or reply_lock_until < now())", [clientId, id]
)).rowCount > 0;
const unlock = (id, seconds) => pool.query('update ig_events set reply_lock_until = now() + make_interval(secs => $2) where id = $1', [id, seconds]);

async function answeredMeanwhile(clientId, id) {
  try {
    const now = await item(pool, clientId, id);
    if (!now?.answer) return null;
    await unlock(id, 0);
    return { status: 409, error: 'This comment already has an answer.', item: now };
  } catch (err) { await unlock(id, 0); throw err; } // nothing was sent
}

const UNSURE = 'Instagram did not answer, so your reply may be out already. Look at the post before you send it again.';
// null, or { status, error }. The caller holds the lock.
async function reply(account, event, text, by) {
  let row;
  try { row = await instagram.send(account, { channel: 'public', source: 'human', body: text, event, sentBy: by }); } catch (err) {
    console.error('igEngage: a reply could not be saved', { eventId: event.id, error: err.message }); // it may be out
    return { status: 502, error: UNSURE };
  } finally { await unlock(event.id, row?.status === 'sent' ? 5 : 0); }
  if (row.status === 'sent') return null;
  if (row.status === 'skipped') return { status: 409, error: row.reason };
  if (row.extra?.noAnswer) return { status: 502, error: UNSURE };
  return (await gone(account, event)) || { status: 502, error: `Instagram refused: ${row.reason}` };
}
const gone = async (account, event) => ((await cleanup.noteIfGone(account, event)) ? { status: 409, error: cleanup.GONE } : null);

// --- Likes ---

// Meta locks an account for an hour after 50 requests in 5 seconds.
const LIKES = { max: 20, ms: 5000 };
const recent = new Map(); // account id -> times; ponytail: in memory, one server process
function tooFast(accountId, now = Date.now()) {
  const times = (recent.get(accountId) || []).filter((t) => now - t < LIKES.ms);
  recent.set(accountId, times);
  return times.length >= LIKES.max || !times.push(now);
}

async function like(account, event, on) {
  if (Boolean(event.liked_at) === on) return null;
  if (tooFast(account.id)) return { status: 429, error: 'That was very fast. Wait a few seconds, then go on.' };
  const inCaption = event.kind === 'mention' && !event.raw?.comment_id;
  try {
    await instagram.igGraph(`/${account.ig_user_id}/likes?${new URLSearchParams(inCaption ? { media_id: event.media_id || event.provider_id } : { comment_id: event.provider_id })}`,
      { method: on ? 'POST' : 'DELETE', accessToken: decrypt(account.access_token_encrypted) });
  } catch (err) {
    await instagram.markIfTokenDead(account, err);
    const code = err.metaError?.code;
    if (code === 3 || code === 10 || (code >= 200 && code < 300)) return { status: 502, error: 'Instagram has not allowed Wasi to like comments yet.' };
    if (!err.metaError) return { status: 502, error: 'Instagram did not answer. Try again.' };
    return (await gone(account, event)) || { status: 502, error: `Instagram refused: ${err.message}` };
  }
  await pool.query('update ig_events set liked_at = case when $2 then now() end where id = $1', [event.id, on]);
  return null;
}

// --- Posts ---

const FIELDS = 'id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp,comments_count,is_comment_enabled';
const isOn = (m) => (typeof m.is_comment_enabled === 'boolean' && m.media_product_type !== 'LIVE' ? m.is_comment_enabled : null);
// null: Instagram did not say.
const isOurs = (account, m) => (m.owner?.id || m.username ? String(m.owner?.id || '') === account.ig_user_id || m.username === account.username : null);
const postView = (m) => ({
  id: String(m.id), caption: (m.caption || '').slice(0, 120), type: m.media_type,
  thumbnail: m.thumbnail_url || (m.media_type === 'VIDEO' ? null : m.media_url) || null, permalink: m.permalink, at: m.timestamp,
});

async function toPosts(clientId, media) {
  const { rows } = await pool.query(`select i.id, ${upTo100(`${TODO} and e.post_id = i.id`)} as n from unnest($2::text[]) i(id)`, [clientId, media.map((m) => String(m.id))]);
  const left = new Map(rows.map((r) => [r.id, r.n]));
  return media.map((m) => ({ ...postView(m), comments: m.comments_count ?? null, on: isOn(m), todo: left.get(String(m.id)) || 0 }));
}

async function posts(account, after) {
  const q = new URLSearchParams({ fields: FIELDS, limit: POSTS, ...(after && { after }) });
  const r = await fromMeta(account, `/${account.ig_user_id}/media?${q}`);
  return { items: await toPosts(account.client_id, r.data || []), next: (r.paging?.next && r.paging.cursors?.after) || null };
}
async function fromMeta(account, path) {
  try { return await instagram.igGraph(path, { accessToken: decrypt(account.access_token_encrypted) }); } catch (err) {
    await instagram.markIfTokenDead(account, err);
    throw err;
  }
}

// Which of these posts are ours, with their account: comments reach us only from our own posts,
// so other people's posts that mention us are never asked for.
const accountsOf = async (db, clientId, ids) => (await db.query(
  `select a.*, x.ids from (select p.account_id, array_agg(p.id order by p.id) as ids from unnest($2::text[]) i(id) cross join lateral (
       select i.id, e.account_id from ig_events e join ig_accounts a on a.id = e.account_id and a.status = 'active' where ${OURS} and e.kind = 'comment' and e.post_id = i.id limit 1) p group by 1) x
     join ig_accounts a on a.id = x.account_id`, [clientId, ids]
)).rows;

// The link of a post never changes. One we did not get is asked for again after a few minutes.
const links = new Map(); // post id -> { url, until }; ponytail: in memory, starts again when full
const AGAIN_MS = 5 * 60 * 1000;
const asked = (id) => links.get(id)?.until > Date.now();
const linkOf = (id) => links.get(id)?.url || null;
const LINK_WAIT_MS = 1500;
const AT_ONCE = 5;

// Meta's answers for these posts of one account. One id it refuses fails the whole call: then
// each is asked for alone and the refused ones are left out.
async function readPosts(account, ids) {
  const fields = `${FIELDS},owner,username`;
  const found = [];
  if (links.size > 5000) links.clear();
  for (const id of ids) if (!asked(id)) links.set(id, { url: null, until: Date.now() + AGAIN_MS });
  try { found.push(...Object.values(await fromMeta(account, `/?${new URLSearchParams({ ids: ids.join(','), fields })}`))); } catch (err) {
    if (![100, 803].includes(err.metaError?.code)) throw err; // not about an id, e.g. too many calls
    for (let i = 0; i < ids.length; i += AT_ONCE) {
      found.push(...(await Promise.all(ids.slice(i, i + AT_ONCE).map((id) => fromMeta(account, `/${id}?fields=${fields}`).catch((e) => {
        if (e.metaError?.error_subcode === 33) links.set(id, { url: null, until: Infinity }); // gone
        return null;
      })))).filter(Boolean));
    }
  }
  const ours = found.filter((m) => m.id && isOurs(account, m) !== false); // the ids come from comments on our own posts
  for (const m of ours) links.set(String(m.id), { url: m.permalink || null, until: Infinity });
  return ours;
}

// In the order asked for.
async function postsByIds(clientId, accounts, ids) {
  const media = (await Promise.all(accounts.map((a) => readPosts(a, a.ids)))).flat();
  return toPosts(clientId, ids.map((id) => media.find((m) => String(m.id) === id)).filter(Boolean));
}

// The list does not wait long for the links to its posts, and is shown without them.
const missingLinks = (items) => [...new Set(items.filter((i) => i.media.own && i.media.id && !asked(i.media.id)).map((i) => i.media.id))];
async function addLinks(accounts, items) {
  if (!accounts.length) return;
  let timer;
  await Promise.race([
    Promise.all(accounts.map((a) => readPosts(a, a.ids).catch(() => null))),
    new Promise((resolve) => { timer = setTimeout(resolve, LINK_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  for (const i of items) i.media.permalink = linkOf(i.media.id);
}

const NOT_SAID = { status: 502, error: 'Instagram did not say whose post this is. Try again later.' };
// Returns { on } as Instagram reports it afterwards, or { status, error }.
async function setComments(account, mediaId, on) {
  const accessToken = decrypt(account.access_token_encrypted);
  const read = (fields) => instagram.igGraph(`/${mediaId}?fields=${fields}`, { accessToken });
  const NOT_OURS = { status: 404, error: 'This post was not found on your Instagram account.' };
  let sent = false;
  try {
    const m = await read('owner,username,media_product_type');
    const ours = isOurs(account, m);
    if (!ours) return ours === null ? NOT_SAID : NOT_OURS;
    if (m.media_product_type === 'LIVE') return { status: 409, error: 'Comments on a live video can be switched only in the Instagram app.' };
    await instagram.igGraph(`/${mediaId}?comment_enabled=${on}`, { method: 'POST', accessToken });
    sent = true;
    return { on: isOn(await read('is_comment_enabled')) };
  } catch (err) {
    await instagram.markIfTokenDead(account, err);
    if (sent) return { on: null };
    if (err.metaError?.code === 100 && err.metaError.error_subcode === 33) return NOT_OURS;
    return { status: 502, error: err.metaError ? `Instagram refused: ${err.message}` : 'Instagram did not answer. Load the page again to see how the post is set.' };
  }
}

module.exports = { SHOW, KINDS, NOT_SAID, counts, list, item, missingLinks, addLinks, lock, reply, answeredMeanwhile, like, postView, posts, accountsOf, postsByIds, setComments };
