const { PERSON_ACTED_SQL } = require('../services/aiAgent/handoverOffer');
const contactFlowStateRepo = require('./contactFlowStateRepo');
// assignedTo (PLAN.md item 2's queue filters, resolved by the route layer
// before this is called - 'me' is already translated to the caller's real
// actorId, this function never needs to know what "me" means):
//   'unassigned' -> assigned_team_member_id is null
//   a uuid       -> assigned_team_member_id = that id
//   undefined    -> no filter (matches every existing caller unchanged)
async function list(db, clientId, { since, status, assignedTo } = {}) {
  const conditions = ['client_id = $1'];
  const params = [clientId];

  if (since) {
    params.push(since);
    conditions.push(`last_message_at > $${params.length}`);
  }
  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }
  if (assignedTo === 'unassigned') {
    conditions.push('assigned_team_member_id is null');
  } else if (assignedTo) {
    params.push(assignedTo);
    conditions.push(`assigned_team_member_id = $${params.length}`);
  }

  const { rows } = await db.query(
    // id breaks ties so offset paging (Hub API) never repeats or skips a row.
    `select * from chats where ${conditions.join(' and ')} order by last_message_at desc, id desc`,
    params
  );
  return rows;
}

async function findById(db, clientId, id) {
  const { rows } = await db.query(
    'select * from chats where client_id = $1 and id = $2',
    [clientId, id]
  );
  return rows[0] || null;
}

async function create(db, clientId, { name, phone, contact_id, tag_id, unread_count }) {
  const { rows } = await db.query(
    `insert into chats (client_id, name, phone, contact_id, tag_id, unread_count)
     values ($1, $2, $3, $4, $5, coalesce($6, 0))
     returning *`,
    [clientId, name, phone, contact_id || null, tag_id || null, unread_count]
  );
  return rows[0];
}

// Used by inbound webhook ingestion and broadcastRunner (both privileged):
// find the chat for a contact, or open a new one (mirrors what happens today
// when an agent manually starts a chat).
async function findOrCreateByContact(db, clientId, contact) {
  const { rows } = await db.query(
    'select * from chats where client_id = $1 and contact_id = $2',
    [clientId, contact.id]
  );
  if (rows[0]) return rows[0];
  // A deleted contact leaves its chat behind with contact_id null
  // (build-docs/features/contacts-delete.md). When that number comes back,
  // re-link the old chat instead of opening a second one for it.
  if (contact.phone) {
    const { rows: [relinked] } = await db.query(
      `update chats set contact_id = $2
       where id = (select id from chats where client_id = $1 and contact_id is null and phone = $3
                   order by last_message_at desc limit 1)
         and contact_id is null
       returning *`,
      [clientId, contact.id, contact.phone]
    );
    if (relinked) return relinked;
  }
  return create(db, clientId, { name: contact.name, phone: contact.phone, contact_id: contact.id, tag_id: contact.tag_id, unread_count: 0 });
}

async function update(db, clientId, id, fields) {
  const columns = Object.keys(fields);
  if (columns.length === 0) return findById(db, clientId, id);

  const setClause = columns.map((col, i) => `${col} = $${i + 3}`).join(', ');
  const values = columns.map((col) => fields[col]);
  const { rows } = await db.query(
    `update chats set ${setClause} where client_id = $1 and id = $2 returning *`,
    [clientId, id, ...values]
  );
  return rows[0] || null;
}

// Assigning or resolving: a person took the chat, so an "until my team
// replies" pause ends and the next handover may ask the customer again.
// Assign and resolve (routes/chats.js): a person owns the chat now, so a
// running bot flow for it ends (fix plan A3, decision D1).
async function personActed(db, clientId, id, reason = 'person_took_over') {
  await db.query(`update chats set ${PERSON_ACTED_SQL} where client_id = $1 and id = $2`, [clientId, id]);
  await contactFlowStateRepo.endForChat(db, clientId, id, reason);
}

async function remove(db, clientId, id) {
  const { rowCount } = await db.query(
    'delete from chats where client_id = $1 and id = $2',
    [clientId, id]
  );
  return rowCount > 0;
}

// Admin's "Hub API Activity" card (GET /api/admin/clients/:id) - every
// outbound message actually sent through one of this client's own API keys,
// newest first. Deliberately NOT every outbound message (that's what the
// inbox is for) - this answers "what has this client's own integrations
// been sending", which is the thing migration 090 exists to make visible.
async function listRecentApiSends(db, clientId, limit = 20) {
  const { rows } = await db.query(
    `select m.id, m.body, m.status, m.sent_at, m.error_reason, m.meta_error_code,
            ak.app_name as sent_via_app, c.phone as contact_phone
     from messages m
     join chats c on c.id = m.chat_id
     join api_keys ak on ak.id = m.api_key_id
     where m.client_id = $1 and m.api_key_id is not null
     order by m.sent_at desc
     limit $2`,
    [clientId, limit]
  );
  return rows;
}

// Failed outbound sends for one client in the last `days`, grouped so an
// admin can read "why did this send fail" at a glance (build-docs/features/
// admin-failed-sends-summary.md). Template name comes from the
// `[template: <name>]` placeholder body; source is Campaign (a broadcast
// recipient row points at the message), the API key's app name, or Inbox /
// flow. attempts vs contacts shows a retrying integration.
// Marketing Messages API status webhook: Meta bills an MM API send as
// marketing_lite, or as marketing when it fell back to Cloud API. Only rows
// already sent through the MM route change.
async function setSendRouteFromPricing(db, clientId, metaMessageId, pricingCategory) {
  if (pricingCategory !== 'marketing_lite' && pricingCategory !== 'marketing') return;
  await db.query(
    `update messages set send_route = $3
     where client_id = $1 and meta_message_id = $2 and send_route is not null and send_route <> $3`,
    [clientId, metaMessageId, pricingCategory === 'marketing_lite' ? 'mm_api' : 'mm_api_fallback']
  );
}

// Delivery by send route for one client, last `days` days: sent, delivered
// (delivered or read), 131049 (Meta's per-user marketing limit), failed.
// Marketing templates only, so the Cloud row compares like with like.
async function marketingDeliveryByRoute(db, clientId, days = 30) {
  const { rows } = await db.query(
    `select coalesce(m.send_route, 'cloud') as route,
            count(*)::int as sent,
            count(*) filter (where m.status in ('delivered', 'read'))::int as delivered,
            count(*) filter (where m.meta_error_code = 131049)::int as per_user_limit,
            count(*) filter (where m.status = 'failed')::int as failed
     from messages m
     where m.client_id = $1 and m.direction = 'out' and m.sent_at > now() - make_interval(days => $2)
       and exists (select 1 from message_templates t where t.client_id = m.client_id and t.category = 'Marketing'
                   and m.body = '[template: ' || t.name || ']')
     group by 1 order by 1`,
    [clientId, days]
  );
  return rows;
}

async function failedSendsSummary(db, clientId, days = 7) {
  const { rows } = await db.query(
    `select coalesce(substring(m.body from '^\\[template: ([a-z0-9_]+)\\]$'), '(not a template)') as template_name,
            case when br.id is not null then 'Campaign'
                 when ak.app_name is not null then ak.app_name
                 else 'Inbox / flow' end as source,
            m.meta_error_code,
            max(m.error_reason) as error_reason,
            count(*)::int as attempts,
            count(distinct m.chat_id)::int as contacts,
            min(m.sent_at) as first_at,
            max(m.sent_at) as last_at
     from messages m
     left join api_keys ak on ak.id = m.api_key_id
     left join broadcast_recipients br on br.message_id = m.id
     where m.client_id = $1 and m.direction = 'out' and m.status = 'failed'
       and m.sent_at > now() - make_interval(days => $2)
     group by 1, 2, 3
     order by attempts desc, last_at desc
     limit 50`,
    [clientId, days]
  );
  return rows;
}

// sent_via_app (migration 090's api_key_id, left-joined to api_keys.app_name)
// - null for anything not sent through the Hub API. Added so the inbox can
// show "Sent via <app>" instead of this being visible only by correlating
// timestamps by hand (see 090_messages_api_key_id.js's header comment).
async function listMessages(db, clientId, chatId, { since } = {}) {
  if (since) {
    const { rows } = await db.query(
      `select m.*, ak.app_name as sent_via_app, ar.id as ai_reply_id
       from messages m
       left join api_keys ak on ak.id = m.api_key_id
       left join ai_replies ar on ar.outbound_message_id = m.id
       where m.client_id = $1 and m.chat_id = $2 and m.sent_at > $3
       order by m.sent_at asc`,
      [clientId, chatId, since]
    );
    return rows;
  }
  const { rows } = await db.query(
    `select m.*, ak.app_name as sent_via_app, ar.id as ai_reply_id
     from messages m
     left join api_keys ak on ak.id = m.api_key_id
     left join ai_replies ar on ar.outbound_message_id = m.id
     where m.client_id = $1 and m.chat_id = $2
     order by m.sent_at asc`,
    [clientId, chatId]
  );
  return rows;
}

async function findMessageById(db, clientId, chatId, messageId) {
  const { rows } = await db.query(
    'select * from messages where client_id = $1 and chat_id = $2 and id = $3',
    [clientId, chatId, messageId]
  );
  return rows[0] || null;
}

// Hub API v1 (build plan Phase 5's MCP tool inventory, get_message_status) -
// unlike findMessageById above, the caller only has the message id, not its
// chat_id (a Hub API caller sends a message and gets back {id, ...} from
// POST /api/v1/messages; it doesn't separately track which chat that landed
// in). client_id alone is enough to scope this safely.
async function findMessageByIdForClient(db, clientId, messageId) {
  const { rows } = await db.query(
    'select * from messages where client_id = $1 and id = $2',
    [clientId, messageId]
  );
  return rows[0] || null;
}

// The 24-hour customer service window: free-form text is only deliverable if
// the contact messaged in within the last 24h. No inbound message ever ->
// no window has ever been open -> template-only, same as an expired window.
// A customer's call opens the window too, answered or missed (Meta's calling
// pricing page); calls are not messages, so chats.last_inbound_at counts them.
async function lastInboundAt(db, clientId, chatId) {
  const { rows } = await db.query(
    `select greatest(
       (select max(sent_at) from messages where client_id = $1 and chat_id = $2 and direction = 'in'),
       (select last_inbound_at from chats where client_id = $1 and id = $2)
     ) as last_in`,
    [clientId, chatId]
  );
  return rows[0]?.last_in || null;
}

// PLAN.md item 5 - unlike lastInboundAt above (a timestamp only, for the
// 24h session-window check), SLA tracking needs the inbound message's own
// id to key chat_sla_logs' dedup-per-cycle mechanism. Returns null for a
// chat with no inbound message at all (e.g. an owner-originated
// conversation) - callers treat that as "nothing to measure," not an error.
async function findLastInboundMessage(db, clientId, chatId) {
  const { rows } = await db.query(
    `select * from messages where client_id = $1 and chat_id = $2 and direction = 'in' order by sent_at desc limit 1`,
    [clientId, chatId]
  );
  return rows[0] || null;
}

// Inserts the outbound row before the Cloud API call resolves (status
// 'pending'); messagingService updates it to sent/failed right after.
// apiKeyId (migration 090) is null for every non-Hub-API send (the inbox
// reply route, flows, broadcasts, clientNotifier) - only
// routes/apiV1Messages.js passes its caller's own req.apiKeyId.
async function insertOutboundPending(db, clientId, chatId, body, apiKeyId = null, replyToMessageId = null) {
  const { rows } = await db.query(
    `insert into messages (chat_id, client_id, direction, body, status, api_key_id, reply_to_message_id)
     values ($1, $2, 'out', $3, 'pending', $4, $5)
     returning *`,
    [chatId, clientId, body, apiKeyId, replyToMessageId]
  );
  await db.query(`update chats set last_message_at = now() where client_id = $1 and id = $2`, [clientId, chatId]);
  return rows[0];
}

// Resolves a Meta wamid back to this tenant's own local message row -
// shared by reply-context resolution (an inbound reply's context.id, or an
// outbound reply's target before sending) and reactions (both directions
// target a message by its wamid). Scoped by client_id like every other
// tenant-scoped lookup in this file, not just by the globally-unique wamid
// alone, so one client's reply/reaction can never resolve to a different
// client's row even in the (currently unreachable) case of an id
// collision.
async function findByMetaMessageId(db, clientId, metaMessageId) {
  if (!metaMessageId) return null;
  const { rows } = await db.query(
    'select * from messages where client_id = $1 and meta_message_id = $2',
    [clientId, metaMessageId]
  );
  return rows[0] || null;
}

// Sets (or, with emoji='', clears) which party reacted to a message -
// 'customer' for an inbound reaction event, 'agent' for one the business
// sent via sendReaction. Column name is resolved here, not left to the
// caller, so a typo'd direction string can't silently target the wrong
// column (or none at all).
async function setReaction(db, clientId, messageId, direction, emoji) {
  const column = direction === 'customer' ? 'customer_reaction_emoji' : 'agent_reaction_emoji';
  const { rows } = await db.query(
    `update messages set ${column} = $3 where client_id = $1 and id = $2 returning *`,
    [clientId, messageId, emoji || null]
  );
  return rows[0] || null;
}

// sendRoute: 'mm_api' when sent to the Marketing Messages API, else null.
async function markSent(db, clientId, messageId, metaMessageId, sendRoute = null) {
  const { rows } = await db.query(
    `update messages set status = 'sent', meta_message_id = $3, error_reason = null, send_request = null, next_retry_at = null,
       send_route = $4
     where client_id = $1 and id = $2 returning *`,
    [clientId, messageId, metaMessageId, sendRoute]
  );
  return rows[0] || null;
}

// metaErrorCode is Meta's numeric error code (err.metaError?.code from
// metaClient.js's graphFetch, e.g. 190/10 for auth-class errors) - optional
// since not every failure reaches Meta at all (a plan-limit or consent
// rejection never makes the API call), same reasoning messagingService.js's
// sendError.metaError already documents. metaErrorSubcode (migration
// 073_messages_error_subcode.js) is the same story one level deeper - a
// single code like #200 covers several distinct causes distinguished only
// by err.metaError?.error_subcode.
async function markFailed(db, clientId, messageId, errorReason, metaErrorCode, metaErrorSubcode) {
  const { rows } = await db.query(
    `update messages set status = 'failed', error_reason = $3, meta_error_code = $4, meta_error_subcode = $5, send_request = null, next_retry_at = null
     where client_id = $1 and id = $2 returning *`,
    [clientId, messageId, errorReason, metaErrorCode || null, metaErrorSubcode || null]
  );
  return rows[0] || null;
}

// A customer placed a WhatsApp call (whatsapp-calling.md). Meta says a call
// opens or refreshes the 24-hour customer service window, so it moves
// last_inbound_at the same monotonic way insertInbound does, and brings the
// chat to the top of the list. Unread count is untouched: a call is not a
// message to read.
async function noteInboundCall(db, clientId, chatId, at) {
  await db.query(
    `update chats
     set last_message_at = now(),
         last_inbound_at = greatest(coalesce(last_inbound_at, coalesce($3::timestamptz, now())), coalesce($3::timestamptz, now())),
         status = case when status = 'resolved' then 'open' else status end
     where client_id = $1 and id = $2`,
    [clientId, chatId, at || null]
  );
}

// Idempotent inbound insert - Meta redelivers webhook events on retry/ack
// timeout, so a repeated meta_message_id is a no-op, not a duplicate message.
// Only ever called from metaWebhook.js, on the privileged connection.
//
// A new inbound message reopens a resolved chat (PLAN.md item 2 follow-up,
// found via direct question, not originally specified) - living here rather
// than in a route means it applies to every inbound path, not just one.
// assigned_team_member_id is deliberately left untouched on reopen, not
// nulled: chats.assigned_team_member_id already has ON DELETE SET NULL
// (migration 045), so a deleted assignee's reference is cleared the moment
// they're deleted, independent of resolve/reopen state - there is no
// "resolved chat holding a stale assignment" state to strand. There's also
// no disabled-but-not-deleted team_members status in this schema (only
// invited/active), so there's no other ghost-assignee case to guard
// against. GET /api/chats?assignedTo=me carries no status filter unless the
// caller adds one, so a reopened chat with its assignment intact
// immediately reappears in the assignee's own queue, not just Admin/
// Manager's unfiltered view.
// PLAN.md item 14 - referral is Meta's documented CTWA (Click-to-WhatsApp
// ad) object, present only on a message that originated from an ad click;
// null for every organic inbound message. Stored verbatim (source_url,
// source_type, source_id, headline, body, media_type, image_url/video_url,
// ctwa_clid) - this app never edits or interprets its shape beyond reading
// it back, so no per-field columns.
async function insertInbound(db, clientId, chatId, { metaMessageId, body, sentAt, referral, replyToMessageId, media, unsupported, shared }) {
  const { rows } = await db.query(
    `insert into messages (chat_id, client_id, direction, body, status, meta_message_id, sent_at, referral, reply_to_message_id, media, error_reason, meta_error_code, shared)
     values ($1, $2, 'in', $3, 'delivered', $4, coalesce($5, now()), $6, $7, $8, $9, $10, $11)
     on conflict (meta_message_id) do nothing
     returning *`,
    [chatId, clientId, body, metaMessageId, sentAt || null, referral ? JSON.stringify(referral) : null, replyToMessageId || null,
     media ? JSON.stringify(media) : null,
     // An "unsupported" message: what kind it was and Meta's code, for the inbox.
     unsupported?.kind || null, unsupported?.code || null, shared ? JSON.stringify(shared) : null]
  );
  if (rows[0]) {
    // last_inbound_at (migration 086) is the start of Meta's 24-hour customer
    // service window, so it takes the message's OWN send time (the row's
    // sent_at: Meta's timestamp, or now() only when the payload had none),
    // never now() at processing time - a late or retried webhook must not
    // move the window forward. greatest() makes it monotonic: two webhooks
    // processed out of order cannot move it backwards. It lives in this
    // statement, not a separate one, so it only ever runs when the insert
    // actually created a row (a redelivery returns no row and skips this).
    // Outbound sends and echoes deliberately never touch it.
    await db.query(
      `update chats
       set last_message_at = now(),
           last_inbound_at = greatest(coalesce(last_inbound_at, $3::timestamptz), $3::timestamptz),
           unread_count = unread_count + 1,
           status = case when status = 'resolved' then 'open' else status end
       where client_id = $1 and id = $2`,
      [clientId, chatId, rows[0].sent_at]
    );
  }
  return rows[0] || null;
}

// Meta can send a message as "unsupported" and, seconds later, again with its
// real content under the SAME id. insertInbound ignores the second copy, so
// this puts the content into the stored row. Null unless that row is still the
// unsupported placeholder, so an ordinary redelivery changes nothing.
async function fillUnsupported(db, clientId, metaMessageId, { body, referral, replyToMessageId, media, shared }) {
  const { rows } = await db.query(
    `update messages
        set body = $3, referral = coalesce($4, referral), reply_to_message_id = coalesce($5, reply_to_message_id),
            media = $6, shared = $7, error_reason = null, meta_error_code = null
      where client_id = $1 and meta_message_id = $2 and direction = 'in' and body = '[unsupported]'
      returning *`,
    [clientId, metaMessageId, body, referral ? JSON.stringify(referral) : null, replyToMessageId || null,
     media ? JSON.stringify(media) : null, shared ? JSON.stringify(shared) : null]
  );
  return rows[0] || null;
}

// Coexistence echo ingestion (smb_message_echoes) - a message the BUSINESS
// sent from their own phone (the WhatsApp Business app), which this app
// never originated and never called Meta to send. Deliberately its own
// function, not a variant of insertInbound (direction is 'in' there,
// unconditionally) or insertOutboundPending (hardcodes status='pending' on
// the assumption a later markSent/markFailed call is coming from THIS app's
// own send path - for an echo, nothing will ever call either, since the
// send already fully happened on the phone before we ever heard about it;
// reusing insertOutboundPending would leave the row stuck showing "sending"
// forever). Idempotent on the echo's own Meta-assigned id, same on-conflict
// pattern as insertInbound, so a redelivered webhook can't duplicate a row.
// Sets chats.unread_count = 0, not "does not touch it" - this is a
// deliberate product call, not the original draft's assumption. An echo is
// proof the business already saw and answered the thread from their own
// phone; leaving unread_count alone would show a client who handles
// everything on their phone a badge for conversations they've already
// answered, which is the exact "this inbox is wrong" feeling this whole
// build exists to fix. This is a real, narrow exception to the invariant
// app.js's own comment (around its unread_count=0 PATCH) documents -
// "chats.unread_count only ever increments server-side [on an inbound
// message]; the client zeroes it" - an echo is the one case where the
// SERVER now has direct proof of resolution without any client ever
// opening the chat, so it zeroes it here instead of waiting for a PATCH
// that may never come if the client keeps answering entirely from their
// phone. Deliberately zeroes rather than decrements - an echo means the
// whole thread up to this point has been addressed, not just this one
// message. Chat creation/lookup for a not-yet-seen contact is the caller's
// job (mirrors handleInboundMessages' own contactsRepo.upsertByPhone +
// findOrCreateByContact sequence), not this function's -
// findOrCreateByContact already covers "a business can start a conversation
// from their phone."
async function insertEcho(db, clientId, chatId, { metaMessageId, body, sentAt, shared, source = 'whatsapp_app' }) {
  const { rows } = await db.query(
    `insert into messages (chat_id, client_id, direction, body, status, meta_message_id, sent_at, source, shared)
     values ($1, $2, 'out', $3, 'delivered', $4, coalesce($5, now()), $6, $7)
     on conflict (meta_message_id) do nothing
     returning *`,
    [chatId, clientId, body, metaMessageId, sentAt || null, source, shared ? JSON.stringify(shared) : null]
  );
  if (rows[0]) {
    // last_agent_reply_at (migration 087) - a person just replied from their
    // own phone. Written ONLY here, inside `if (rows[0])`: an echo of a
    // message Wasi itself already has (its own send coming back) conflicts
    // on meta_message_id, inserts nothing, and so never counts as a human.
    // Uses the echo's own send time (the row's sent_at), not now(), so a late
    // delivery doesn't look like a fresh human reply; greatest() keeps it
    // monotonic against out-of-order delivery.
    await db.query(
      `update chats
          set last_message_at = now(),
              unread_count = 0,
              last_agent_reply_at = greatest(coalesce(last_agent_reply_at, $3::timestamptz), $3::timestamptz),
              ai_handover_reason = null, ai_handover_at = null, ${PERSON_ACTED_SQL}
        where client_id = $1 and id = $2`,
      [clientId, chatId, rows[0].sent_at]
    );
    // The owner answered from their phone: the bot flow stops (A3, D1).
    await contactFlowStateRepo.endForChat(db, clientId, chatId, 'person_replied_from_phone');
  }
  return rows[0] || null;
}

// Records that a PERSON is working this chat from the Wasi inbox
// (last_agent_reply_at, migration 087). Called only from routes/chats.js's
// human send and retry routes, before the send is attempted: an attempted
// reply is a person at work whether or not Meta then accepts it, and the two
// possible mistakes are not symmetric (a false "human active" silences the
// agent for 15 minutes; a false "nobody there" lets it talk over a person in
// front of their customer, which SPEC.md section 4.2 calls unrecoverable).
//
// Never throws, and never poisons the caller's transaction: req.db is a
// client inside a transaction, where one failed statement would otherwise
// abort every later statement (including the message's own sent/failed write,
// which would then be rolled back). A savepoint isolates it. The send itself
// must not fail because this bookkeeping did.
//
// `db` MUST be a client already inside a transaction (req.db is). A SAVEPOINT
// outside a transaction block errors, which this function would swallow and
// report as false, so calling it with the bare pool would silently never
// write. That is why it is not exported for general use: the only caller is
// routes/chats.js.
async function markAgentReplyNonFatal(db, clientId, chatId) {
  try {
    await db.query('savepoint mark_agent_reply');
    await db.query(
      // A person replying also answers any AI handover (SPEC section 15), so
      // the "needs a person" flag is cleared in the same statement, with an
      // "until my team replies" pause (ai-handover-pause-and-offer.md).
      `update chats
          set last_agent_reply_at = greatest(coalesce(last_agent_reply_at, now()), now()),
              ai_handover_reason = null, ai_handover_at = null, ${PERSON_ACTED_SQL}
        where client_id = $1 and id = $2`,
      [clientId, chatId]
    );
    // A person is answering: the bot flow stops (fix plan A3, decision D1).
    await contactFlowStateRepo.endForChat(db, clientId, chatId, 'person_replied');
    await db.query('release savepoint mark_agent_reply');
    return true;
  } catch (err) {
    console.error('chatsRepo.markAgentReplyNonFatal failed (send continues):', err.message);
    try { await db.query('rollback to savepoint mark_agent_reply'); } catch (_) { /* connection already unusable */ }
    return false;
  }
}

// Monotonic status guard, added 2026-09-25 - not echo-specific (WhatsApp
// status webhooks aren't guaranteed to arrive in order for any outbound
// message, echo or otherwise), but flagged as urgent by the coexistence
// work: an echo now starts life at 'delivered' immediately (insertEcho),
// skipping 'sent' entirely, so a later 'sent' webhook Meta still emits for
// that same id would previously have silently regressed the row and lied
// to the client's UI about whether their message actually landed.
//
// Covers the complete value set messages.status has ever allowed (migration
// 006's own CHECK constraint, unchanged since): 'sent' -> 'delivered' ->
// 'read' is a strict ladder that never moves backwards - an incoming status
// at or below the row's current rank is logged, not written. 'failed' is a
// separate terminal branch, not on the ladder: it's only accepted while the
// row isn't already 'delivered'/'read' (a message Meta already confirmed
// delivered cannot subsequently fail - seeing that combination is logged as
// an anomaly, not applied as a state change: no status write, no
// error_reason/meta_error_code write, no failed_at stamp). 'pending' is
// never accepted from a webhook at all - Meta's real status webhooks only
// ever report sent/delivered/read/failed; 'pending' only ever comes from
// insertOutboundPending, before any webhook has run.
const STATUS_LADDER_RANK = { sent: 1, delivered: 2, read: 3 };

// Pure and separately testable (no DB stubbing needed) - see
// server/test/messageStatusMonotonicGuard.test.js.
function decideStatusTransition(currentStatus, incomingStatus) {
  if (incomingStatus === 'pending') {
    return { accept: false, reason: `status webhook reported 'pending', which Meta never sends - ignoring` };
  }
  if (incomingStatus === 'failed') {
    if (currentStatus === 'delivered' || currentStatus === 'read') {
      return { accept: false, reason: `'failed' arrived after the row was already '${currentStatus}' - treating as anomalous, not changing status` };
    }
    return { accept: true };
  }
  const incomingRank = STATUS_LADDER_RANK[incomingStatus];
  const currentRank = STATUS_LADDER_RANK[currentStatus] || 0;
  // A status this ladder doesn't know cannot be stored (messages.status allows
  // only these 5 values): writing it threw and failed the whole webhook. It is
  // logged and the row keeps its status (fix plan B8, TC-0665).
  if (incomingRank === undefined) return { accept: false, reason: `unknown status '${incomingStatus}' from Meta - ignoring` };
  if (incomingRank <= currentRank) {
    return {
      accept: false,
      reason: incomingRank < currentRank
        ? `out-of-order status '${incomingStatus}' arrived while already '${currentStatus}' - recording the event, not moving the row backwards`
        : undefined, // an exact repeat (e.g. a redelivered 'sent' after 'sent') is a normal no-op, not worth logging
    };
  }
  return { accept: true };
}

// Delivery/read/failed receipts arrive for a meta_message_id we may not have
// (send raced ahead of the webhook, or it's an inbound-message receipt we
// don't track) - a no-op update is expected, not an error. Only ever called
// from metaWebhook.js, on the privileged connection.
async function updateStatusByMetaId(db, clientId, metaMessageId, status, errorReason, metaErrorCode) {
  const { rows: existingRows } = await db.query(
    'select status from messages where client_id = $1 and meta_message_id = $2',
    [clientId, metaMessageId]
  );
  if (existingRows.length === 0) return null;

  const decision = decideStatusTransition(existingRows[0].status, status);
  if (decision.reason) {
    console.warn(`metaWebhook: ${decision.reason}`, { clientId, metaMessageId, currentStatus: existingRows[0].status, incomingStatus: status });
  }

  const newStatus = decision.accept ? status : existingRows[0].status;
  // A blocked 'failed' (decision.accept === false for status === 'failed')
  // must not write error_reason/meta_error_code/failed_at either - the row
  // is staying 'delivered'/'read', so persisting failure detail against it
  // would contradict its own status. Every other accepted transition
  // behaves exactly as before this guard existed.
  const recordFailureDetail = decision.accept && status === 'failed';

  // delivered_at/read_at: stamped only the first time a message reaches
  // that status (coalesce keeps the original time on a duplicate webhook
  // delivery, which Meta is known to send) - see migration
  // 072_messages_status_timestamps.js for why these exist at all. Keyed on
  // the INCOMING status, not the guard's decision - a late 'delivered'
  // arriving after 'read' is already recorded still proves delivery
  // happened, even though the ladder correctly keeps the headline status at
  // 'read'.
  const { rows } = await db.query(
    `update messages set
       status = $3,
       error_reason = case when $7 then coalesce($4, error_reason) else error_reason end,
       meta_error_code = case when $7 then coalesce($5, meta_error_code) else meta_error_code end,
       delivered_at = case when $6 = 'delivered' then coalesce(delivered_at, now()) else delivered_at end,
       read_at = case when $6 = 'read' then coalesce(read_at, now()) else read_at end,
       failed_at = case when $7 then coalesce(failed_at, now()) else failed_at end
     where client_id = $1 and meta_message_id = $2 returning *`,
    [clientId, metaMessageId, newStatus, errorReason || null, metaErrorCode || null, status, recordFailureDetail]
  );
  return rows[0] || null;
}

// Throttle for "*" automation rules (migration 094): at most one catch-all
// auto-reply per chat per 24h. One conditional UPDATE, so two messages
// arriving together can't both claim it. Returns true if this caller may send.
// True when the chat has at most one inbound message, i.e. the one being
// handled right now is the customer's first (MC-4 new_chat trigger).
async function isFirstInbound(db, clientId, chatId) {
  const { rows } = await db.query(
    `select count(*)::int as n from (
       select 1 from messages where client_id = $1 and chat_id = $2 and direction = 'in' limit 2
     ) x`,
    [clientId, chatId]
  );
  return rows[0].n <= 1;
}

async function claimAutoReply(db, clientId, chatId) {
  const { rowCount } = await db.query(
    `update chats set auto_reply_at = now()
     where id = $1 and client_id = $2
       and (auto_reply_at is null or auto_reply_at < now() - interval '24 hours')`,
    [chatId, clientId]
  );
  return rowCount === 1;
}

// Undo a claim when nothing was actually sent, so a failed send doesn't
// silence the catch-all for a day. Any earlier claim was already >24h old
// (or the claim above would have failed), so null is equivalent.
async function releaseAutoReply(db, clientId, chatId) {
  await db.query('update chats set auto_reply_at = null where id = $1 and client_id = $2', [chatId, clientId]);
}

module.exports = {
  personActed,
  noteInboundCall,
  claimAutoReply,
  isFirstInbound,
  releaseAutoReply,
  list,
  findById,
  create,
  findOrCreateByContact,
  update,
  remove,
  listMessages,
  listRecentApiSends,
  failedSendsSummary,
  setSendRouteFromPricing,
  marketingDeliveryByRoute,
  findMessageById,
  findMessageByIdForClient,
  lastInboundAt,
  findLastInboundMessage,
  insertOutboundPending,
  markSent,
  markFailed,
  insertInbound,
  fillUnsupported,
  insertEcho,
  markAgentReplyNonFatal,
  updateStatusByMetaId,
  decideStatusTransition,
  findByMetaMessageId,
  setReaction,
};
