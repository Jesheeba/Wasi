// "What happened" with every Instagram comment and message, and results per automation
// (build-docs/features/instagram-what-happened.md). Read from what is stored anyway
// (ig_sends, contact_flow_state); only an answer that never began leaves a note on the event.
const { pool } = require('../db/pool');
const { plainReason } = require('../utils/socialMeta');

const DAYS = 30;
const PAGE = 30;
const LOOK = 1000; // at most this many events per request, however few of them match
const KINDS = "('comment', 'live_comment', 'dm', 'story_reply', 'story_mention', 'link_open')"; // mentions have no person to answer
// Nothing was owed to these people: they have the answer, or it is on its way.
const HAD_IT = ['already_got_it', 'just_answered', 'already_inside', 'already_in_line'];

// Never throws: a missing note must not cost anybody an answer.
async function note(eventId, code, more = {}) {
  try { await pool.query('update ig_events set auto_note = $2 where id = $1', [eventId, JSON.stringify({ code, ...more })]); } catch (err) {
    console.error('igOutcome: note failed', { eventId, code, error: err.message });
  }
}

const sentence = (t) => (/[.!?]$/.test(String(t).trim()) ? String(t).trim() : `${String(t).trim()}.`);
const lower = (t) => (/^[A-Z][a-z ]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const THING = { comment: 'comments', live_comment: 'comments on your live', story_reply: 'story replies', story_mention: 'story mentions', dm: 'messages', link_open: 'this link or ad' };
// Why the AI assistant, the last to be asked, stayed quiet. Off, or not set up: no word about it.
const AI_QUIET = {
  outside_schedule: 'your team is at work now', muted: 'it is paused in this chat', cooldown: 'it is paused after it called your team', human_active: 'your team is in this chat',
  cap_reached: 'its monthly limit is reached', rate_limited: 'it already answered this person several times this hour', limit: 'the limit for automatic replies is reached', error: 'it could not work out an answer',
};
const NOTES = {
  none: (n, e) => ['missed', `Not answered: no automation is on for ${THING[e.kind] || 'this'}.`],
  no_words: () => ['missed', 'Not answered: no automation listens for these words.'],
  off: (n) => ['missed', `Not answered: ${n.name} is switched off.`],
  next_unknown: (n) => ['missed', `Not answered: ${n.name} waits for your next post, and Instagram did not tell Wasi whether this is it. Open Automations, then use "Send to people who already commented".`],
  star_today: () => ['other', 'Not answered again: they already got your reply to any message today.'],
  blocked: (n) => ['missed', `Not answered: "${n.word}" is on your list of blocked words.`],
  person: () => ['missed', 'They asked for a person. Your team was told.'],
  stop: () => ['other', 'They wrote STOP: no more automatic messages.'],
  start: () => ['other', 'They wrote START: automatic messages are on again.'],
  opted_out: () => ['other', 'Not answered: they wrote STOP before.'],
  said_no: (n) => ['other', `They said no, so ${n.name} ended.`],
  in_flow: (n) => ['answered', `Went on in ${n.name}.`],
  unfit: (n) => ['missed', `Not answered: they are in ${n.name}, and it was waiting for something else.`],
  step_gone: (n) => ['missed', `Not answered: the step of ${n.name} they were at was removed. Your team was told.`],
  ai_refused: () => ['missed', 'The AI assistant could not answer this and told your team.'],
  ai_empty: () => ['missed', 'The AI assistant knows nothing about your business yet. Your team was told.'],
  ai_offered: () => ['other', 'The AI assistant asked whether it should help until your team is there.'],
  file_gone: () => ['missed', 'Not answered: they asked for a file that is not there any more. Your team was told.'],
  offer: () => ['other', 'They answered the question of the AI assistant.'],
  moot: (n) => ['other', `Not answered: ${lower(sentence(n.why))}`],
  late: (n) => ['missed', `Not answered: ${lower(sentence(n.why))}`],
};

// Until when the messages to a person belong to their run r: it ended, or the next one began.
// (A run rests or ends right after its last send is recorded.)
const UNTIL = `least((select min(n.created_at) from contact_flow_state n where n.ig_conversation_id = r.ig_conversation_id and n.created_at > r.created_at),
        case when r.status in ('completed', 'cancelled', 'stalled') then r.updated_at + interval '1 second' end)`;
// A run may have gone to another automation since (go_to_flow); what it began with is in its first event.
const FIRST_FLOW = '(select v.flow_id from flow_events v where v.ig_conversation_id = r.ig_conversation_id and v.run_id = r.id order by v.created_at limit 1)';

// The event with its sends (oldest first), the automation it started, and its note.
const ROWS = `select e.id, e.kind, e.text, e.author_handle as handle, e.conversation_id, e.created_at, coalesce(e.occurred_at, e.created_at) as at, to_char(e.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor,
    e.auto_state, e.auto_note, e.hidden_at, e.hidden_reason, run.id as run_id, run.name as run_name, run.held, went.at is not null as went_on, stall.why as stalled, nf.name as note_flow, x.sends,
    coalesce(c.last_human_reply_at > coalesce(e.occurred_at, e.created_at), false) as team
  from ig_events e
  left join ig_conversations c on c.id = e.conversation_id
  left join automation_flows nf on nf.client_id = e.client_id and nf.id::text = e.auto_note->>'flowId'
  left join lateral (
    select e.created_at as at, (select min(n.created_at) from ig_events n where n.conversation_id = e.conversation_id and not n.is_own and n.created_at > e.created_at) as next
     where e.auto_note->>'code' = 'in_flow'
  ) went on true
  left join lateral (
    select r.id, r.status, f.name, coalesce((r.context->>'held')::boolean, false) as held, coalesce(went.at, r.created_at) as since, least(${UNTIL}, went.next) as until
      from contact_flow_state r left join automation_flows f on f.id = coalesce(${FIRST_FLOW}, r.flow_id)
     where r.start_event_id = e.id or r.id = (e.auto_note->>'runId')::uuid order by r.start_event_id is not distinct from e.id desc, r.created_at desc limit 1
  ) run on true
  left join lateral (
    select v.detail->>'error' as why from flow_events v where v.ig_conversation_id = e.conversation_id and v.run_id = run.id and v.event_type = 'stalled'
       and v.created_at >= run.since and v.created_at < coalesce(run.until, 'infinity') order by v.created_at desc limit 1
  ) stall on true
  left join lateral (
    select json_agg(json_build_object('channel', s.channel, 'ok', s.status = 'sent' or s.extra ? 'noAnswer', 'status', s.status, 'reason', s.reason, 'source', s.source,
        'code', s.extra->>'code', 'name', coalesce(f.name, r.name), 'file', s.file_id) order by s.created_at) as sends
      from (select * from ig_sends where event_id = e.id
            union all
            select * from ig_sends where run.id is not null and event_id is null and conversation_id = e.conversation_id and source = 'flow'
               and created_at >= run.since and created_at < coalesce(run.until, 'infinity')) s
      left join ig_rules r on r.id = s.rule_id left join automation_flows f on f.id = r.flow_id
  ) x on true`;

// Pure: { state, text } or null when nothing is known (from before this was kept).
function outcomeOf(e) {
  const known = e.auto_note && NOTES[e.auto_note.code];
  const say = () => {
    const n = e.auto_note;
    const name = e.note_flow || n.name;
    return known({ ...n, name: name ? `"${name}"` : 'a deleted automation' }, e);
  };
  const out = ([state, text]) => ({ state, text });
  if (['stop', 'ai_refused', 'ai_empty', 'ai_offered'].includes(e.auto_note?.code) && e.auto_state !== 'interrupted') return e.team && say()[0] === 'missed' ? { state: 'team', text: 'Your team replied.' } : out(say());
  const sends = (e.sends || []).map((s) => ({ ...s, reason: plainReason(s.reason) }));
  const auto = sends.filter((s) => s.source !== 'human');
  if (e.auto_note?.code === 'moot' && !auto.some((s) => s.ok)) return e.team ? { state: 'team', text: 'Your team replied.' } : out(say());
  if (e.auto_state === 'waiting') return { state: 'waiting', text: auto.filter((s) => !s.ok).at(-1)?.reason || 'Waits in line and goes out when there is room.' };
  if (e.auto_state === 'interrupted') return e.team ? { state: 'team', text: 'Your team replied.' } : { state: 'missed', text: 'Answering was interrupted. Check whether a reply went out.' };
  const got = auto.filter((s) => s.ok);
  // Not sent, and nothing later made up for it. In a chat only the same file does (a refused PDF
  // card, then the PDF itself): a text that arrived does not replace a file that did not.
  const lost = auto.filter((s, i) => !s.ok && s.status !== 'shadow' && !auto.slice(i + 1).some((l) => l.ok && l.channel === s.channel && (s.channel !== 'dm' || (s.file && s.file === l.file)))).at(-1)
    || (e.stalled && !auto.some((s) => !s.ok && !s.file) && { channel: 'dm', reason: plainReason(e.stalled) });
  const name = e.run_name || auto.find((s) => s.name)?.name;
  const team = e.team || sends.some((s) => s.source === 'human' && s.ok);
  if (e.went_on && !lost && !e.held) return out(say());
  if (got.length && !lost) return { state: 'answered', text: got.every((s) => s.source === 'ai') ? 'Answered by the AI assistant.' : `Answered by ${name ? `"${name}"` : 'an automation'}.` };
  if (lost && !got.length && lost.reason === require('./instagramService').OPTED_OUT) return out(NOTES.opted_out());
  if (lost && !got.length && HAD_IT.includes(lost.code)) return { state: 'other', text: `Not answered again: ${lower(sentence(lost.reason))}` };
  if (team && (lost || (!e.run_id && (!known || say()[0] === 'missed')))) return { state: 'team', text: 'Your team replied.' };
  if (lost) {
    const why = lower(sentence(lost.reason || 'Not sent'));
    if (e.went_on) return { state: 'missed', text: `${lost.channel === 'public' ? 'A reply' : 'The next message'} of ${e.note_flow ? `"${e.note_flow}"` : 'the automation'} did not go out: ${why}` };
    if (!got.length) return { state: 'missed', text: `Not answered${name ? ` by "${name}"` : ''}: ${why}` };
    return { state: 'missed', text: got.every((s) => s.channel === 'public') ? `Replied under the comment, but the private message did not go out: ${why}`
      : lost.channel === 'public' ? `Got the private message, but no reply under the comment: ${why}` : `${name ? `"${name}"` : 'The automation'} started, but a message did not go out: ${why}` };
  }
  if (e.run_id) return e.held ? { state: 'waiting', text: 'Waits in line and goes out when there is room.' } : { state: 'answered', text: `Started ${e.run_name ? `"${e.run_name}"` : 'a deleted automation'}.` };
  if (auto.some((s) => s.status === 'shadow')) return { state: 'other', text: 'The AI assistant wrote a draft. It was not sent.' };
  if (e.auto_state) return { state: 'waiting', text: 'Being answered now.' };
  if (e.hidden_at && !['person', 'phone'].includes(e.hidden_reason)) return { state: 'other', text: 'Hidden by clean-up, so not answered.' };
  if (!known) return null;
  const [state, text] = say();
  const quiet = AI_QUIET[e.auto_note.ai];
  return { state, text: quiet ? `${text} The AI assistant stayed quiet: ${quiet}.` : text };
}

async function forConversation(db, clientId, conversationId) {
  const { rows } = await db.query(`${ROWS} where e.client_id = $1 and e.conversation_id = $2 order by e.created_at limit 500`, [clientId, conversationId]);
  return new Map(rows.map((e) => [e.id, outcomeOf(e)]));
}

// The same for these events, with the name of the automation that answered: { outcome, name }.
async function forEvents(db, clientId, ids) {
  const { rows } = await db.query(`${ROWS} where e.client_id = $1 and e.id = any($2::uuid[])`, [clientId, ids]);
  return new Map(rows.map((e) => [e.id, { outcome: outcomeOf(e), name: e.run_name || (e.sends || []).find((s) => s.name)?.name || null }]));
}

// Rules and automations by the id the Automations page uses.
const RULES_OF = '(select id from ig_rules where client_id = $1 and (flow_id = $2 or id = $2))';
const SHOW = { all: () => true, missed: (o) => o?.state === 'missed', answered: (o) => ['answered', 'team'].includes(o?.state) };

// The newest events of the last 30 days with what happened, a page at a time.
async function recent(db, clientId, { show = 'all', automation = null, before = null } = {}) {
  const items = [];
  let from = before; let looked = 0; let more = true;
  while (items.length < PAGE && looked < LOOK && more) {
    const batch = show === 'all' ? PAGE : 200;
    const { rows } = await db.query(
      `${ROWS} where e.client_id = $1 and not e.is_own and e.kind in ${KINDS} and e.conversation_id is not null and e.created_at > now() - interval '${DAYS} days'
         and ($3::text is null or (e.created_at, e.id) < ($3::timestamptz, $4::uuid))
         and ($2::uuid is null or run.id is not null and exists (select 1 from contact_flow_state r where r.id = run.id and (r.flow_id = $2 or exists (select 1 from flow_events v where v.client_id = $1 and v.flow_id = $2 and v.run_id = r.id)))
           or e.auto_note->>'flowId' = $2::text or exists (select 1 from ig_sends s where s.event_id = e.id and s.rule_id in ${RULES_OF}))
       order by e.created_at desc, e.id desc limit $5`,
      [clientId, automation, from?.at || null, from?.id || null, batch]);
    more = rows.length === batch;
    for (const e of rows) {
      if (items.length === PAGE) { more = true; break; }
      from = { at: e.cursor, id: e.id }; looked += 1;
      const outcome = outcomeOf(e);
      if (SHOW[show](outcome)) items.push({ id: e.id, conversationId: e.conversation_id, handle: e.handle, kind: e.kind, text: e.text, at: e.at, outcome });
    }
  }
  return { items, next: more ? from : null };
}

// What each automation (or plain rule) brought in 30 days, counted in people. ids: all of one client's.
async function results(db, clientId, ids) {
  const SINCE = `now() - interval '${DAYS} days'`;
  const { rows } = await db.query(
    `with autos as (select unnest($2::uuid[]) as id),
     rules as (select a.id as auto, r.id from autos a join ig_rules r on r.client_id = $1 and (r.flow_id = a.id or r.id = a.id)),
     runs as (
       select t.auto, r.id, r.ig_conversation_id as person, r.status, r.created_at, ${UNTIL} as until, ${FIRST_FLOW} as first from (
         select a.id as auto, v.run_id from autos a join flow_events v on v.client_id = $1 and v.flow_id = a.id and v.created_at > ${SINCE} and v.ig_conversation_id is not null
         union select a.id, r.id from autos a join contact_flow_state r on r.client_id = $1 and r.flow_id = a.id
       ) t join contact_flow_state r on r.id = t.run_id where r.ig_conversation_id is not null and r.created_at > ${SINCE}
     ), parts as ( -- of a run that went from one automation to another, each one's own part
       select r.auto, r.person, p.since, least(r.until, (select min(j.created_at) from flow_events j where j.ig_conversation_id = r.person and j.run_id = r.id and j.event_type = 'flow_jumped' and j.created_at > p.since)) as until, r.id
         from runs r cross join lateral (select case when coalesce(r.first, r.auto) = r.auto then r.created_at else (select min(j.created_at) from flow_events j
           where j.ig_conversation_id = r.person and j.run_id = r.id and j.event_type = 'flow_jumped' and j.detail->>'toFlowId' = r.auto::text) end as since) p
     ), sends as (
       select ru.auto, s.conversation_id as person, s.channel, s.status, s.reason, s.extra, s.created_at from rules ru
         join ig_sends s on s.client_id = $1 and s.rule_id = ru.id and s.source in ('rule', 'flow') and s.created_at > ${SINCE}
       union all
       select p.auto, p.person, s.channel, s.status, s.reason, s.extra, s.created_at from parts p
         join ig_sends s on s.conversation_id = p.person and s.source = 'flow' and s.rule_id is null and s.created_at >= p.since and s.created_at < coalesce(p.until, 'infinity')
       union all -- stopped before anything was sent, e.g. a file that is gone; the reason of a refused send comes first
       select p.auto, p.person, 'dm', 'failed', v.detail->>'error', null, p.since from parts p
         join flow_events v on v.ig_conversation_id = p.person and v.run_id = p.id and v.flow_id = p.auto and v.event_type = 'stalled'
     ), marked as (select *, (status = 'sent' or coalesce(extra ? 'noAnswer', false)) as ok from sends where person is not null),
     people as (
       select auto, person, bool_or(ok and channel <> 'public') or (bool_and(channel = 'public') and bool_or(ok)) as got, min(created_at) filter (where ok and channel <> 'public') as first,
         (array_agg(reason order by created_at desc) filter (where not ok and not coalesce(extra ? 'waiting', false) and coalesce(extra->>'code', '') <> all($3)))[1] as why
       from marked group by 1, 2
     )
     select a.id,
       (select count(*)::int from people p where p.auto = a.id and p.got) as reached,
       (select count(*)::int from people p where p.auto = a.id and p.got and exists (select 1 from ig_events e where e.conversation_id = p.person and not e.is_own
           and e.kind in ('dm', 'story_reply') and e.created_at > p.first and e.created_at < p.first + interval '7 days')) as "wroteBack",
       (select count(distinct person)::int from runs r where r.auto = a.id and r.status = 'completed') as finished,
       (select count(distinct v.ig_conversation_id)::int from flow_events v where v.client_id = $1 and v.flow_id = a.id and v.created_at > ${SINCE}
           and v.event_type = 'reply_captured' and v.detail->'whatsappNumber'->>'phone' is not null) as numbers,
       (select count(distinct v.ig_conversation_id)::int from flow_events v where v.client_id = $1 and v.flow_id = a.id and v.created_at > ${SINCE}
           and v.event_type = 'reply_captured' and v.detail->'email'->>'address' is not null) as emails,
       (select count(distinct m.person)::int from marked m where m.auto = a.id and m.ok and m.extra ? 'links') as "gotLink",
       (select count(distinct m.person)::int from marked m cross join lateral jsonb_array_elements_text(m.extra->'links') x(id) join ig_links l on l.id = x.id::uuid
           where m.auto = a.id and m.ok and m.extra ? 'links' and l.client_id = $1 and l.first_opened_at is not null) as "openedLink",
       coalesce((select json_agg(json_build_object('reason', m.why, 'people', m.n) order by m.n desc) from
           (select why, count(*)::int as n from people p where p.auto = a.id and not p.got and why is not null group by 1) m), '[]') as missed
     from autos a`, [clientId, ids, HAD_IT]);
  return new Map(rows.map(({ id, missed, ...r }) => {
    const people = new Map(); // older rows hold Meta's words for the same reason
    for (const m of missed) people.set(plainReason(m.reason), (people.get(plainReason(m.reason)) || 0) + m.people);
    return [id, { days: DAYS, ...r, missed: [...people].map(([reason, n]) => ({ reason, people: n })).sort((a, b) => b.people - a.people) }];
  }));
}

module.exports = { note, outcomeOf, forConversation, forEvents, recent, results, HAD_IT };
