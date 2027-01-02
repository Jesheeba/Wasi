// "Meta can't take payment": Meta charges each client directly for templates
// and fails them with 131042 when it can't (payment-failure-warning.md). The
// failure only ever arrives by status webhook, a few seconds after the send.
const { pool } = require('../db/pool');

const PAYMENT_ERROR = 131042;
const WINDOW = '48 hours';
const OPEN_AT = 3; // failures in the window
const CLOSED_AT = 20; // templates delivered since the last failure: some still get through while it is broken
const PAUSED_REASON = "Stopped because Meta can't take payment for your template messages. Fix the payment at Meta, then press Resume.";

// {since, failed, lastAt} while the problem is open, else null. `since` is the
// first failure of this episode: the last one with no other in the 48 h before it.
async function forClient(clientId) {
  const { rows: [recent] } = await pool.query(
    `select count(*)::int as failed, max(sent_at) as last_at from messages
     where client_id = $1 and sent_at > now() - $2::interval and status = 'failed' and meta_error_code = $3`,
    [clientId, WINDOW, PAYMENT_ERROR]
  );
  if (recent.failed < OPEN_AT) return null;
  const { rows: [after] } = await pool.query(
    `select
       (select count(*)::int from messages where client_id = $1 and sent_at > $2 and direction = 'out'
          and status in ('delivered', 'read') and body like '[template:%') as delivered,
       (select max(at) from (
          select sent_at as at, lag(sent_at) over (order by sent_at) as previous from messages
          where client_id = $1 and sent_at > now() - interval '60 days' and status = 'failed' and meta_error_code = $4
        ) f where previous is null or at - previous > $3::interval) as since`,
    [clientId, recent.last_at, WINDOW, PAYMENT_ERROR]
  );
  if (after.delivered >= CLOSED_AT) return null;
  return { since: after.since, failed: recent.failed, lastAt: recent.last_at };
}

// For screens that must still load when this check fails.
async function forClientOrNull(clientId) {
  try {
    return await forClient(clientId);
  } catch (err) {
    console.error('paymentProblem: check failed:', err.message);
    return null;
  }
}

// Every account with an open problem, newest failure first. Admin and alerts only.
async function listOpen() {
  const { rows } = await pool.query(
    `select m.client_id, c.name from messages m join clients c on c.id = m.client_id
     where m.sent_at > now() - $1::interval and m.status = 'failed' and m.meta_error_code = $2
     group by m.client_id, c.name having count(*) >= $3`,
    [WINDOW, PAYMENT_ERROR, OPEN_AT]
  );
  const problems = await Promise.all(rows.map(async (r) => ({ clientId: r.client_id, name: r.name, problem: await forClient(r.client_id) })));
  return problems.filter((p) => p.problem)
    .map(({ problem, ...p }) => ({ ...p, ...problem }))
    .sort((a, b) => b.lastAt - a.lastAt);
}

// Called for each failed message: pauses its campaign on the third payment
// failure in 30 minutes. `failed_at` is only set the first time, so Meta
// repeating an old failure can't stop a campaign that was resumed since.
async function stopCampaignFor(message) {
  if (!message || Number(message.meta_error_code) !== PAYMENT_ERROR) return;
  await pool.query(
    `update broadcasts b set status = 'Paused', status_reason = $2
     where b.status = 'Sending'
       and b.id = (select r.broadcast_id from broadcast_recipients r join messages m on m.id = r.message_id
                   where r.message_id = $1 and m.failed_at > now() - interval '1 minute' limit 1)
       and (select count(*) from broadcast_recipients r join messages m on m.id = r.message_id
            where r.broadcast_id = b.id and m.meta_error_code = $3 and m.failed_at > now() - interval '30 minutes') >= $4`,
    [message.id, PAUSED_REASON, PAYMENT_ERROR, OPEN_AT]
  );
}

module.exports = { forClient, forClientOrNull, listOpen, stopCampaignFor };
