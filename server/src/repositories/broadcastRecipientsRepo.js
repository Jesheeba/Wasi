// The one WHERE clause over `contacts` for a campaign audience, shared by
// recipient creation and the Review step's preview
// (build-docs/features/campaign-recipient-review.md), so the list the
// client reviews is exactly who gets the message. source is one of
// { contactListId }, { segmentFilter: compileFilter(...) compiled with
// paramOffset = offset }, or { tagId } (null tagId = everyone). Its params
// continue after `offset`.
//
// Tags match EITHER contacts.tag_id or contact_tags, scoped to the one tag
// (fixed earlier: no editing UI writes tag_id, but the flow builder's
// Assign Tag node still does, so neither source can be dropped).
function audienceCondition(source, offset) {
  if (source.contactListId) {
    return {
      sql: `exists (select 1 from contact_list_members clm join contact_lists cl on cl.id = clm.contact_list_id
              where clm.contact_id = contacts.id and cl.id = $${offset + 1} and cl.client_id = contacts.client_id)`,
      params: [source.contactListId],
    };
  }
  if (source.segmentFilter) return { sql: `(${source.segmentFilter.sql})`, params: source.segmentFilter.params };
  const p = `$${offset + 1}`;
  return {
    sql: `(${p}::uuid is null or contacts.tag_id = ${p} or exists (
             select 1 from contact_tags ct where ct.contact_id = contacts.id and ct.tag_id = ${p}))`,
    params: [source.tagId || null],
  };
}

// Fans a broadcast out to its audience (see audienceCondition). client_id is
// stamped on each recipient row so it carries its own RLS policy.
// excludeIds: contacts the client unticked on the Review step; an id outside
// this audience or client matches nothing. Returns opt_in_status with each
// row for the caller's pre-send consent warning.
async function createForAudience(db, broadcastId, clientId, source, excludeIds = []) {
  const cond = audienceCondition(source, 2);
  const excludeParam = `$${3 + cond.params.length}`;
  const { rows } = await db.query(
    `with inserted as (
       insert into broadcast_recipients (broadcast_id, client_id, contact_id)
       select $1, $2, contacts.id from contacts
       where contacts.client_id = $2 and ${cond.sql}
         and not (contacts.id = any(${excludeParam}::uuid[]))
       returning *
     )
     select inserted.*, contacts.opt_in_status
     from inserted
     join contacts on contacts.id = inserted.contact_id`,
    [broadcastId, clientId, ...cond.params, excludeIds]
  );
  return rows;
}

// The Review step's list: every contact in the audience with what
// utils/recipientRisk.js needs - their latest reply (chats.last_inbound_at)
// and the latest Meta 131049 hold-back in the last 30 days. source as in
// audienceCondition, with any segment filter compiled at paramOffset 1.
async function previewAudience(db, clientId, source) {
  const cond = audienceCondition(source, 1);
  const { rows } = await db.query(
    `with aud as (
       select contacts.id, contacts.name, contacts.phone, contacts.opt_in_status
       from contacts where contacts.client_id = $1 and ${cond.sql}
     ), lastin as (
       select contact_id, max(last_inbound_at) as at from chats
       where client_id = $1 and contact_id is not null group by contact_id
     ), held as (
       select ch.contact_id, max(m.sent_at) as at
       from messages m join chats ch on ch.id = m.chat_id
       where m.client_id = $1 and m.sent_at > now() - interval '30 days'
         and m.meta_error_code = 131049 and ch.contact_id is not null
       group by ch.contact_id
     )
     select aud.*, lastin.at as last_inbound_at, held.at as held_back_at
     from aud left join lastin on lastin.contact_id = aud.id left join held on held.contact_id = aud.id`,
    [clientId, ...cond.params]
  );
  return rows;
}

// broadcastRunner-only from here down - always the privileged connection,
// since a single tick processes recipients across every client's broadcasts
// concurrently (see build plan Phase 3 investigation notes in migration
// 013_tenant_isolation.js). `db` here is a transaction-scoped client
// (claimBatch runs inside processBroadcast's own BEGIN/COMMIT), not the pool.
//
// Atomically claims a batch of pending (or stuck-in-flight, see below) rows
// for exactly this broadcast, via a CTE, not `UPDATE ... WHERE id IN
// (SELECT ... LIMIT n FOR UPDATE SKIP LOCKED)`. Precise finding, not a
// vague "known footgun" claim - this project's own independent Auditor
// initially could NOT reproduce a LIMIT violation for the plain WHERE-IN
// form against a local Postgres 16 instance (single-call and 10-way
// concurrent, both correct). Re-verified directly against THIS app's real
// database (Supabase-managed Postgres 17.6, confirmed via `select
// version()`) with 3 repeated trials of each form on identical data: the
// WHERE-IN form deterministically claimed all 5 pending rows for
// limit=1 in every trial; the CTE form below deterministically claimed
// exactly 1 in every trial. This is a real, reproducible PG17-specific (or
// PG17-plus-Supavisor-pooler-specific - not further isolated) behavior
// difference for this exact query shape, not a flaky/rare occurrence and
// not a testing artifact - confirmed on the actual deployment target, which
// is what matters here regardless of the local-PG16 result. Invisible
// before Phase 3 (wasi-master-plan.md §8.3) only because the previous
// constant BATCH_SIZE=25 rarely bound against real pending counts, not
// because it didn't exist - Phase 3's smaller per-broadcast pacing limits
// are what made the symptom observable. The CTE form materializes the
// SELECT ... LIMIT ... FOR UPDATE SKIP LOCKED result as its own statement
// first, then the UPDATE joins onto exactly that already-limited set - the
// standard, textbook-correct pattern for a SKIP LOCKED work queue
// regardless of this version-specific finding. Once this commits no other
// tick (this process or a future multi-instance one) can claim the same
// rows - unlike a plain SELECT ... FOR UPDATE, whose lock releases at
// commit while the rows are still 'pending' and re-claimable. Also
// reclaims rows stuck in 'sending' for >5 minutes (a crash between claim
// and markSent/markFailed) rather than abandoning them forever.
async function claimBatch(db, broadcastId, limit) {
  const { rows } = await db.query(
    `with claimed as (
       select id from broadcast_recipients
       where broadcast_id = $1
         and (
           (status = 'pending' and next_attempt_at <= now())
           or (status = 'sending' and claimed_at < now() - interval '5 minutes')
         )
       order by created_at asc
       limit $2
       for update skip locked
     )
     update broadcast_recipients
     set status = 'sending', claimed_at = now()
     from claimed
     where broadcast_recipients.id = claimed.id
     returning broadcast_recipients.*`,
    [broadcastId, limit]
  );
  if (rows.length === 0) return [];

  const contactIds = rows.map((r) => r.contact_id).filter(Boolean);
  const { rows: contacts } = await db.query(
    `select id, name, phone, tag_id from contacts where id = any($1::uuid[])`,
    [contactIds]
  );
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const withContact = rows.map((r) => ({
    ...r,
    contact_name: byId.get(r.contact_id)?.name,
    contact_phone: byId.get(r.contact_id)?.phone,
    contact_tag_id: byId.get(r.contact_id)?.tag_id,
  }));

  // Contact deleted mid-flight (contact_id -> SET NULL, migration 007) has
  // nowhere to send - real, previously-silent bug found during Phase 3 QA:
  // this row was claimed (status='sending') above but then simply filtered
  // out of the returned batch, never resolved to a terminal status. Since
  // hasPending() treats 'sending' as not-done, the parent broadcast could
  // never reach 'Completed', and the >5-minute stuck-reclaim clause in this
  // same function's WHERE clause would re-claim (and re-filter) it forever -
  // an unbounded loop, not just a missed send. Resolved to 'failed' here,
  // in the same transaction as the claim, so it's terminal immediately.
  const orphaned = withContact.filter((r) => !r.contact_phone);
  if (orphaned.length > 0) {
    await db.query(
      `update broadcast_recipients set status = 'failed', error_reason = 'Contact was deleted before this recipient could be sent.' where id = any($1::uuid[])`,
      [orphaned.map((r) => r.id)]
    );
  }

  return withContact.filter((r) => r.contact_phone);
}

async function markSent(db, id, messageId) {
  await db.query(
    `update broadcast_recipients set status = 'sent', message_id = $2, error_reason = null where id = $1`,
    [id, messageId]
  );
}

async function markFailed(db, id, errorReason) {
  await db.query(
    `update broadcast_recipients set status = 'failed', error_reason = $2 where id = $1`,
    [id, errorReason]
  );
}

// Load-analysis follow-up (migration 071) - retry-with-backoff for a
// TRANSIENT send failure only (broadcastRunner.js's isTransientSendError
// decides which errors reach this vs. markFailed above). Modeled directly
// on webhookDeliveriesRepo.markFailedAttempt's shape (same
// attempt_count/next_attempt_at bookkeeping, same "this function itself
// decides retry vs. permanent give-up" contract), but with a deliberately
// much shorter schedule: a live campaign should resolve or give up within
// minutes, not have stragglers trickle in hours after the broadcast looks
// "done" the way a webhook redelivery reasonably can. 30s/2m/10m gives a
// rate-limited send 3 real chances within ~12.5 minutes, matched to how
// long a 429/timeout condition against a phone number's own send rate
// realistically takes to clear, not a guess split evenly by feel.
const BACKOFF_SECONDS = [30, 120, 600];
const MAX_SEND_ATTEMPTS = BACKOFF_SECONDS.length;

async function markFailedAttempt(db, id, errorMessage, attemptCountBefore) {
  const nextAttemptCount = attemptCountBefore + 1;
  const giveUp = nextAttemptCount >= MAX_SEND_ATTEMPTS;
  if (giveUp) {
    // Same terminal shape as markFailed above (status='failed'), plus the
    // real attempt_count so a failed recipient's history distinguishes "we
    // tried 3 times, all transient" from "rejected outright, never retried."
    await db.query(
      `update broadcast_recipients set status = 'failed', attempt_count = $2, error_reason = $3, next_attempt_at = now() where id = $1`,
      [id, nextAttemptCount, errorMessage]
    );
    return { giveUp: true, nextAttemptCount };
  }
  const backoffSeconds = BACKOFF_SECONDS[nextAttemptCount - 1];
  // Stays 'pending' (not a new status) - claimBatch's own next_attempt_at
  // check is what keeps it from being reclaimed early; hasPending() already
  // treats 'pending' as not-done, so the broadcast correctly stays 'Sending'
  // while this recipient waits out its backoff.
  await db.query(
    `update broadcast_recipients
     set status = 'pending', attempt_count = $2, error_reason = $3, next_attempt_at = now() + ($4 || ' seconds')::interval
     where id = $1`,
    [id, nextAttemptCount, errorMessage, String(backoffSeconds)]
  );
  return { giveUp: false, nextAttemptCount };
}

// Distinct from markFailed on purpose (build plan Phase 4) - a non-opted-in
// recipient is never attempted, so it isn't a send failure. Reported
// separately on the broadcast (see broadcastsRepo.list's skipped_count).
async function markSkipped(db, id, reason) {
  await db.query(
    `update broadcast_recipients set status = 'skipped', error_reason = $2 where id = $1`,
    [id, reason]
  );
}

async function hasPending(db, broadcastId) {
  const { rows } = await db.query(
    `select 1 from broadcast_recipients where broadcast_id = $1 and status in ('pending', 'sending') limit 1`,
    [broadcastId]
  );
  return rows.length > 0;
}

// PLAN.md item 12 - Smart Sending. Called from broadcastRunner.js
// (privileged `pool`, not req.db - same as claimBatch above) before a send
// actually goes out, against ANY of this contact's OTHER broadcast sends
// client-wide, not just this one broadcast - "already received another
// broadcast recently" is the point, not "sent twice by the same campaign"
// (a single campaign never targets one contact twice to begin with).
// broadcast_recipients has no send timestamp of its own (created_at is row
// creation, not send time) - the real send time is only reachable via the
// linked message's sent_at, same join shape as item 10's timeline query.
// `hours` is bound as a number multiplying a fixed interval literal, never
// concatenated into the query text.
async function hasRecentSend(db, clientId, contactId, hours) {
  const { rows } = await db.query(
    `select exists (
       select 1 from broadcast_recipients br
       join messages m on m.id = br.message_id
       where br.client_id = $1 and br.contact_id = $2 and br.status = 'sent'
         and m.sent_at > now() - ($3::numeric * interval '1 hour')
     ) as has_recent`,
    [clientId, contactId, hours]
  );
  return rows[0].has_recent;
}

// PLAN.md item 28 - the per-broadcast detail view's recipient table.
// `effective_status` mirrors broadcastsRepo.findByIdWithStats's own bucket
// definitions exactly (a recipient's status column alone doesn't capture
// Meta's later delivered/read/failed updates once it's been handed off -
// those only ever land on the linked messages row). Computed in a CTE
// rather than inline so it can be filtered by name/alias in the outer
// WHERE, not repeated. `status_at` picks the one timestamp that actually
// means something for whatever the effective status is - there is no
// single "last updated" column to fall back on (see migration
// 072_messages_status_timestamps.js's own reasoning for why delivered_at/
// read_at/failed_at exist as three separate nullable columns, never
// backfilled for pre-migration rows, hence the null-safe checks here
// showing "no data" rather than guessing from sent_at).
async function listByBroadcast(db, clientId, broadcastId, { status, search } = {}) {
  const params = [broadcastId, clientId];
  let searchClause = '';
  if (search) {
    params.push(`%${search}%`);
    searchClause = `and (contact_name ilike $${params.length} or contact_phone ilike $${params.length})`;
  }
  let statusClause = '';
  if (status) {
    params.push(status);
    statusClause = `and effective_status = $${params.length}`;
  }
  const { rows } = await db.query(
    `with base as (
       select
         br.id as recipient_id,
         br.contact_id,
         c.name as contact_name,
         c.phone as contact_phone,
         br.created_at,
         case
           when br.status = 'skipped' then 'skipped'
           when br.status in ('pending', 'sending') then 'pending'
           when br.status = 'failed' then 'failed'
           when br.status = 'sent' and m.status = 'read' then 'read'
           when br.status = 'sent' and m.status = 'delivered' then 'delivered'
           when br.status = 'sent' and m.status = 'failed' then 'failed'
           when br.status = 'sent' then 'sent'
           else br.status
         end as effective_status,
         case
           when br.status = 'sent' and m.status = 'read' then m.read_at
           when br.status = 'sent' and m.status = 'delivered' then m.delivered_at
           when br.status = 'sent' and m.status = 'failed' then m.failed_at
           when br.status = 'sent' then m.sent_at
           else null
         end as status_at,
         br.error_reason as recipient_error_reason,
         m.error_reason as message_error_reason,
         m.meta_error_code
       from broadcast_recipients br
       left join contacts c on c.id = br.contact_id
       left join messages m on m.id = br.message_id
       where br.broadcast_id = $1 and br.client_id = $2
     )
     select * from base
     where true ${statusClause} ${searchClause}
     order by created_at asc`,
    params
  );
  return rows;
}

// Follow-up audiences (campaign-follow-up.md): who did what after this
// campaign. One row per contact, so the counts and the list built from them
// can never disagree. Opted-out and blocked contacts are left out everywhere.
// `replied` and `tapped` can both be true; the rest are exclusive.
const FOLLOW_UP_OUTCOMES = ['read_no_reply', 'not_seen', 'replied', 'tapped', 'failed'];
const FOLLOW_UP_SQL = `
  select c.id as contact_id,
    (r.replied is not true and br.status = 'sent' and m.status = 'read') as read_no_reply,
    (r.replied is not true and br.status = 'sent' and m.status = 'delivered') as not_seen,
    coalesce(r.replied, false) as replied,
    coalesce(r.tapped, false) as tapped,
    (br.status = 'failed' or (br.status = 'sent' and m.status = 'failed')) as failed
  from broadcast_recipients br
  join contacts c on c.id = br.contact_id
  left join messages m on m.id = br.message_id
  left join lateral (
    select true as replied,
           bool_or(i.reply_to_message_id = m.id and lower(trim(i.body)) = any($3::text[])) as tapped
    from messages i
    where i.chat_id = m.chat_id and i.direction = 'in' and i.sent_at >= m.sent_at
    having count(*) > 0
  ) r on true
  where br.broadcast_id = $1 and br.client_id = $2
    and c.opt_in_status is distinct from 'opted_out' and c.whatsapp_blocked_at is null`;
const lowerAll = (texts) => texts.map((t) => t.trim().toLowerCase());

async function followUpCounts(db, clientId, broadcastId, buttonTexts) {
  const { rows } = await db.query(
    `select ${FOLLOW_UP_OUTCOMES.map((o) => `count(*) filter (where ${o})::int as ${o}`).join(', ')} from (${FOLLOW_UP_SQL}) f`,
    [broadcastId, clientId, lowerAll(buttonTexts)]
  );
  return rows[0];
}

// Copies one outcome's contacts into a contact list. Returns how many.
async function addFollowUpToList(db, clientId, broadcastId, buttonTexts, outcome, contactListId) {
  if (!FOLLOW_UP_OUTCOMES.includes(outcome)) throw new Error(`Unknown follow-up outcome: ${outcome}`);
  const { rowCount } = await db.query(
    `insert into contact_list_members (contact_list_id, contact_id)
     select $4, contact_id from (${FOLLOW_UP_SQL}) f where ${outcome}
     on conflict do nothing`,
    [broadcastId, clientId, lowerAll(buttonTexts), contactListId]
  );
  return rowCount;
}

module.exports = {
  FOLLOW_UP_OUTCOMES, followUpCounts, addFollowUpToList,
  audienceCondition, createForAudience, previewAudience, claimBatch, markSent, markFailed, markSkipped,
  markFailedAttempt, BACKOFF_SECONDS, MAX_SEND_ATTEMPTS, hasPending, hasRecentSend, listByBroadcast,
};
