// Instagram events whose automatic answer is still owed (ig_events.auto_state, migration 164):
//   - "waiting": a sending limit held the answer back (igAutomation.inLine). Sent when there
//     is room: people writing to you first, then comments, oldest first; past-comment runs
//     wait for all of them (igPastComments.waitReason).
//   - "new": stored, but the process stopped before handling it.
// Everything is checked again right before the send. An event is claimed in one update, so two
// runners never take the same one, and one cut off in the middle is never sent again.
// Privileged pool: every query names the client or the event.
const { pool } = require('../db/pool');
const instagram = require('./instagramService');
const igAutomation = require('./igAutomation');
const igLive = require('./igLive');
const { note } = require('./igOutcome');
const { isComment } = require('../utils/igMatch');
const { tapOf } = require('../utils/igLinkButtons');
const { hiddenAsUnwanted } = require('./igCommentCleanup');
const partnerPlan = require('./partnerPlan');
const { isOptOutMessage, isOptInMessage } = require('../utils/optOutKeywords');

const TICK_MS = 10000;
const PER_TICK = 10; // per client
const LOST_AFTER = '2 minutes';
const STUCK_AFTER = '10 minutes'; // longer than any handling takes
const INTERRUPTED = 'Answering was interrupted. Check whether a reply went out.';
const AT = 'coalesce(e.occurred_at, e.created_at)';

// Counted on the page of the automation that would have answered; nobody is alerted.
async function liveMissed(event, reason) {
  const rule = igAutomation.matchRule(await igAutomation.enabledRules(event.client_id), event);
  if (rule) await instagram.record({ id: event.account_id, client_id: event.client_id }, { channel: 'private', body: '', event, source: 'rule', ruleId: rule.id }, 'skipped', { reason });
}

// Too late for Instagram: 7 days for a comment, 24 hours for a message. A live comment is of
// use for minutes; whoever missed an answer that way is counted on the automation's page.
async function expire() {
  const { rows } = await pool.query(
    `update ig_events e set auto_state = null where e.auto_state in ('new', 'waiting')
       and ${AT} <= now() - case when e.kind = 'comment' then interval '7 days' when e.kind = 'live_comment' then interval '${igLive.WAIT}' else interval '24 hours' end returning e.*`
  );
  for (const event of rows.filter((e) => e.kind === 'live_comment')) await liveMissed(event, 'It waited too long. Wasi was restarted or too busy.');
  for (const event of rows) await note(event.id, 'late', { why: 'Wasi was stopped or too busy until Instagram no longer allowed a reply.' });
  const ids = (comment) => rows.filter((e) => (e.kind === 'comment') === comment).map((e) => e.id);
  await igAutomation.closeWaiting(ids(true), 'More than 7 days passed while this waited in line. Instagram no longer allows the reply.');
  await igAutomation.closeWaiting(ids(false), 'More than 24 hours passed while this waited in line. Instagram no longer allows the reply.');
}

// Cut off by a restart while being handled: finished if something was sent since, else the
// team is told. A model answer or a send may have been on its way, so it is not repeated.
async function settleInterrupted() {
  const { rows } = await pool.query(
    `with stuck as (
       select e.id, exists (select 1 from ig_sends s where s.conversation_id = e.conversation_id and s.status = 'sent' and s.created_at >= e.auto_at) as sent
         from ig_events e where e.auto_state = 'handling' and e.auto_at < now() - $1::interval for update of e skip locked
     )
     update ig_events e set auto_state = case when stuck.sent then null else 'interrupted' end from stuck where e.id = stuck.id
     returning e.*, stuck.sent`,
    [STUCK_AFTER]
  );
  for (const e of rows) {
    await igAutomation.closeWaiting([e.id], e.sent ? null : INTERRUPTED);
    if (!e.sent) await (e.kind === 'live_comment' ? liveMissed(e, INTERRUPTED) : igAutomation.flagForHuman(e.conversation_id, INTERRUPTED));
  }
}

async function claim(clientId, state) {
  const { rows } = await pool.query(
    `with next as (
       select e.id from ig_events e join ig_accounts a on a.id = e.account_id
        where e.client_id = $1 and e.auto_state = $2 and a.status = 'active' and ($2 <> 'new' or e.created_at < now() - $3::interval)
        order by e.kind = 'comment', ${AT}, e.id limit 1 for update of e skip locked
     )
     update ig_events e set auto_state = 'handling', auto_at = now() from next where e.id = next.id returning e.*`,
    [clientId, state, LOST_AFTER]
  );
  return rows[0] || null;
}

// Why this event needs no automatic answer any more, or null. STOP, the limits and
// Instagram's windows are checked by igAutomation and instagramService at the send.
async function overtaken(conversation, event) {
  if (event.deleted_at) return 'The comment was deleted in the meantime.';
  if (hiddenAsUnwanted(event)) return 'The comment was hidden in the meantime.';
  if (conversation.last_human_reply_at && new Date(conversation.last_human_reply_at) > new Date(event.occurred_at || event.created_at)) return 'Your team replied to this person in the meantime.';
  const { rowCount } = await pool.query(
    `select 1 where exists (select 1 from ig_sends where event_id = $1 and status = 'sent')
        or exists (select 1 from ig_events o where o.account_id = $2 and o.parent_id = $3 and o.is_own)`,
    [event.id, event.account_id, event.provider_id]
  );
  return rowCount ? 'This was already answered.' : null;
}

// A lost DM must not answer a question the person was only asked after writing it.
const flowMovedOn = async (event) => (await pool.query(
  "select 1 from contact_flow_state where ig_conversation_id = $1 and status in ('active', 'processing') and coalesce(waiting_since, created_at) > $2",
  [event.conversation_id, event.created_at]
)).rowCount > 0;
// STOP and START count whatever happened since.
const isConsentWord = (event) => !isComment(event.kind) && !tapOf(event) && (isOptOutMessage(event.text) || isOptInMessage(event.text));

// The rule that was held back answers now. Returns why not, or null.
async function answer(account, conversation, event) {
  const rule = await igAutomation.findRule(event.client_id, event.auto_rule_id);
  if (!rule) return 'The automation was deleted while this waited in line.';
  const settings = await igAutomation.getSettings(event.client_id);
  // A DM waiting for a comment rule: the file that rule promised (sent also when the rule is off, as live).
  if (!isComment(event.kind) && rule.applies_to === 'comment') {
    await igAutomation.sendOfferedFile(account, conversation, event, rule.id, settings, { tapped: Boolean(igAutomation.tappedOffer(event)) });
    return null;
  }
  if (!rule.enabled) return 'The automation was switched off while this waited in line.';
  if (!igAutomation.matchRule([rule], event, { catchAll: true }) && !igAutomation.matchSource([rule], event)) return 'The automation was changed while this waited in line and no longer fits this message.';
  const word = igAutomation.blockedWord(settings.blocklist, event.text);
  if (word) return `Contains a blocked word: "${word}".`;
  return (await igAutomation.answerByRule(account, conversation, event, rule, settings)) ? null : 'This person already got this answer today.';
}

async function handle(event, was) {
  const { rows: [conversation] } = await pool.query('select * from ig_conversations where client_id = $1 and id = $2', [event.client_id, event.conversation_id]);
  const { rows: [account] } = await pool.query('select * from ig_accounts where client_id = $1 and id = $2', [event.client_id, event.account_id]);
  try {
    let why = conversation && account ? null : 'This conversation is no longer in Wasi.';
    if (!why && !(was === 'new' && isConsentWord(event))) {
      why = await overtaken(conversation, event);
      if (!why && was === 'new' && !isComment(event.kind) && await flowMovedOn(event)) why = 'This person is already further in a flow.';
      if (why) await note(event.id, 'moot', { why });
    }
    let result;
    if (!why && was === 'new') result = await igAutomation.automate({ account, conversation, event });
    else if (!why) why = await answer(account, conversation, event);
    if (was === 'waiting') {
      const { rowCount: again } = await pool.query("select 1 from ig_events where id = $1 and auto_state = 'waiting'", [event.id]);
      if (!again) await igAutomation.closeWaiting([event.id], why); // the outcome replaces the note
    }
    if (result !== instagram.BACKGROUND) await instagram.finishEvent(event.id);
  } catch (err) {
    // Not tried again: a message may already be out.
    console.error('igWaitingLine: event failed', { eventId: event.id, error: err.message });
    await pool.query("update ig_events set auto_state = 'interrupted' where id = $1 and auto_state = 'handling'", [event.id]);
    await igAutomation.closeWaiting([event.id], INTERRUPTED);
  }
}

async function runClient(clientId) {
  if (!(await partnerPlan.instagramAllowed(clientId))) return; // held until the account is active again
  for (let i = 0; i < PER_TICK; i += 1) {
    const event = await claim(clientId, 'new');
    if (!event) break;
    await handle(event, 'new');
  }
  for (let i = 0; i < PER_TICK; i += 1) {
    if (await igAutomation.limitReason(clientId, await igAutomation.getSettings(clientId), null, { perAuthor: false })) break;
    const event = await claim(clientId, 'waiting');
    if (!event) break;
    await handle(event, 'waiting');
  }
}

async function runOnce() {
  await expire();
  await settleInterrupted();
  const { rows } = await pool.query("select distinct client_id from ig_events where auto_state in ('new', 'waiting')");
  for (const { client_id: clientId } of rows) {
    try { await runClient(clientId); } catch (err) { console.error('igWaitingLine: client failed', { clientId, error: err.message }); }
  }
}

let ticking = false; // a slow Meta answer must not let two ticks overlap
async function tick() {
  if (ticking) return;
  ticking = true;
  try { await runOnce(); } catch (err) { console.error('igWaitingLine: tick failed:', err.message); } finally { ticking = false; }
}

let timer = null;
function start() {
  if (!timer) timer = setInterval(tick, TICK_MS);
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, tick, runOnce };
