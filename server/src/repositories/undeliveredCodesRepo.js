// Login codes Meta accepted but never reported as delivered
// (build-docs/features/undelivered-login-codes.md).

// Meta drops an undelivered Authentication message after 10 minutes and tells
// nobody; 11 leaves room for a slow webhook. A send that went through the retry
// queue keeps its first sent_at and can reach Meta about 70 minutes later.
const WAIT_MINUTES = 11;
const QUEUED_WAIT_MINUTES = 85;

// Flags each overdue code once and returns it with what the notice needs.
async function claimOverdue(db, limit = 50) {
  const { rows } = await db.query(
    `with due as (
       select m.id, t.name as template
         from messages m
         join message_templates t on t.client_id = m.client_id and t.category = 'Authentication'
          and m.body = '[template: ' || t.name || ']'
        where m.direction = 'out' and m.status = 'sent' and m.undelivered_at is null
          and m.meta_message_id is not null
          and m.sent_at > now() - interval '24 hours'
          and m.sent_at < now() - make_interval(mins => case when m.retry_count > 0 then $2::int else $1::int end)
        order by m.sent_at
        limit $3
        for update of m skip locked
     )
     update messages m set undelivered_at = now()
       from due, chats c
      where m.id = due.id and c.id = m.chat_id and m.status = 'sent' and m.undelivered_at is null
     returning m.id, m.client_id, m.meta_message_id, m.sent_at, due.template, c.phone`,
    [WAIT_MINUTES, QUEUED_WAIT_MINUTES, limit]
  );
  return rows;
}

// status = 'sent' drops a code that Meta reported delivered after all.
async function listRecent(db, clientId) {
  const { rows } = await db.query(
    `select m.id, m.chat_id, m.sent_at, m.undelivered_at, c.phone, ak.app_name
       from messages m
       join chats c on c.id = m.chat_id
       left join api_keys ak on ak.id = m.api_key_id
      where m.client_id = $1 and m.undelivered_at is not null and m.status = 'sent'
        and m.sent_at > now() - interval '24 hours'
      order by m.sent_at desc limit 50`,
    [clientId]
  );
  return rows;
}

module.exports = { claimOverdue, listRecent, WAIT_MINUTES, QUEUED_WAIT_MINUTES };
