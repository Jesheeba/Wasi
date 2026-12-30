// Comments on a live video (build-docs/features/instagram-live-comments.md). They come by the
// hundred and can be answered only while the video is live, so they are stored inside the
// webhook and answered after it, a few at a time, first come first served.
// A restart loses only this list: igWaitingLine picks up what was not begun.
const { pool } = require('../db/pool');
const { LIVE_LIMIT: LIMIT } = require('../utils/igMatch'); // the hourly and daily limits do not count these

const AT_ONCE = 4; // ponytail: one list for all accounts; one per account if two big lives meet
const WAIT = '10 minutes'; // an answer that comes later is of no use
const ENDED = 'The live video ended before Wasi could answer.';
const ENDED_MS = 60_000; // asked again after this: Meta does not document this answer

const waiting = [];
let running = 0;
let done = Promise.resolve();
let finish = null;

// job: async () => {}, never throws for a refusal.
function later(event, job) {
  if (!finish) done = new Promise((resolve) => { finish = resolve; });
  waiting.push([event, job]);
  next();
}
function next() {
  while (running < AT_ONCE && waiting.length) {
    const [event, job] = waiting.shift();
    running += 1;
    job().catch((err) => console.error('igLive: comment failed', { eventId: event.id, error: err.message })).finally(() => {
      running -= 1;
      next();
    });
  }
  if (!running && !waiting.length && finish) { finish(); finish = null; }
}
const settle = () => done;

// Meta names no error for "the live is over". After a refusal the account's list of running
// lives tells; when that cannot be read, Meta's own words stay.
const ended = new Map(); // live video -> when we saw that it was over
const isOver = (mediaId) => Date.now() - (ended.get(mediaId) || 0) < ENDED_MS;
async function checkOver(account, mediaId, graph, accessToken) {
  if (isOver(mediaId)) return true;
  try {
    const { data } = await graph(`/${account.ig_user_id}/live_media?fields=id`, { accessToken });
    if (!mediaId || !Array.isArray(data) || data.some((m) => String(m.id) === mediaId)) return false;
    ended.set(mediaId, Date.now());
    return true;
  } catch { return false; }
}

// What a send of a live is marked with (ig_sends.extra.live): the limits and the numbers read that.
const keyOf = (event) => event.media_id || 'unknown';

// Why this live comment gets no answer: { reason, code } or null. others: answers going out now.
async function stop(clientId, event, others = 0) {
  if (isOver(event.media_id)) return { reason: ENDED, code: 'live_ended' };
  ended.delete(event.media_id); // long enough ago: Instagram is asked again
  const { rows: [{ n }] } = await pool.query(
    `select count(*)::int as n from ig_sends where client_id = $1 and extra ? 'live' and extra->>'live' = $2
        and channel = 'private' and source in ('rule', 'flow') and (status = 'sent' or extra ? 'noAnswer')`,
    [clientId, keyOf(event)]
  );
  return n + others >= LIMIT ? { reason: `This live reached its limit of ${LIMIT} people.`, code: 'live_limit' } : null;
}

// Around the send itself: told how many others are on their way, so together they keep the limit.
const going = new Map();
async function reserved(event, job) {
  const key = keyOf(event);
  const others = going.get(key) || 0;
  going.set(key, others + 1);
  try { return await job(others); } finally { if (going.get(key) > 1) going.set(key, going.get(key) - 1); else going.delete(key); }
}

// The live this person's running automation began with, or null: its messages are apart from
// the limits for ordinary replies.
async function ofRun(clientId, conversationId) {
  const { rows: [e] } = await pool.query(
    `select e.media_id from contact_flow_state r join ig_events e on e.id = r.start_event_id
      where r.client_id = $1 and r.ig_conversation_id = $2 and r.status in ('active', 'processing') and e.kind = 'live_comment' limit 1`, [clientId, conversationId]);
  return e ? keyOf(e) : null;
}

// The newest live of the last 7 days and what one automation did in it, or null.
async function summary(db, clientId, flowId) {
  const { rows: [live] } = await db.query(
    `select media_id as "mediaId", created_at as at, created_at > now() - interval '${WAIT}' as recent from ig_events
      where client_id = $1 and kind = 'live_comment' and created_at > now() - interval '7 days' order by created_at desc limit 1`, [clientId]);
  if (!live) return null;
  const { rows } = await db.query(
    `with answers as (
       select s.conversation_id as person, (s.status = 'sent' or s.extra ? 'noAnswer') as got, s.reason, s.extra->>'code' as code, s.created_at
         from ig_sends s where s.client_id = $1 and s.extra ? 'live' and s.extra->>'live' = $3 and s.channel = 'private'
          and (s.rule_id in (select id from ig_rules where client_id = $1 and flow_id = $2)
            or exists (select 1 from contact_flow_state r where r.start_event_id = s.event_id and (r.flow_id = $2 or exists (select 1 from flow_events f where f.client_id = $1 and f.flow_id = $2 and f.run_id = r.id))))
     ), each as (select distinct on (person) person, got, reason from answers where got or code is distinct from 'already_got_it' order by person, got desc, created_at desc)
     select got, case when got then null else reason end as reason, count(*)::int as people from each group by 1, 2 order by 3 desc`, [clientId, flowId, keyOf({ media_id: live.mediaId })]);
  const { rows: [{ n }] } = await db.query(
    "select count(*)::int as n from ig_events where client_id = $1 and kind = 'live_comment' and media_id is not distinct from $2 and auto_state in ('new', 'handling')", [clientId, live.mediaId]);
  return {
    at: live.at, now: live.recent && !ended.has(live.mediaId), waiting: n,
    sent: rows.filter((r) => r.got).reduce((sum, r) => sum + r.people, 0),
    missed: rows.filter((r) => !r.got).map(({ reason, people }) => ({ reason, people })),
  };
}

module.exports = { LIMIT, WAIT, ENDED, later, settle, isOver, checkOver, keyOf, stop, reserved, ofRun, summary };
