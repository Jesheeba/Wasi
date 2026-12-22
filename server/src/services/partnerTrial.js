// 7-day free trial for partner-plan tenants (build-docs/features/partner-trial.md).
// A trial account has clients.status 'trial' (not blocked) until
// trial_ends_at; the hourly paymentReminderRunner tick then sets it back to
// 'pending_setup' (blocked, 402 payment_required) unless it was paid.
// One trial per account (trial_ends_at is never cleared) and per WhatsApp
// number (trial_numbers). Privileged pool, scoped by client_id.
const { pool } = require('../db/pool');
const auditLogRepo = require('../repositories/auditLogRepo');

const TRIAL_DAYS = 7;

// Returns { trialEndsAt } or { refused: code }.
async function start(clientId, planId) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const { rows: [c] } = await client.query(
      'select status, trial_ends_at from clients where id = $1 for update', [clientId]);
    if (!c || c.status !== 'pending_setup' || c.trial_ends_at) {
      await client.query('rollback');
      return { refused: c?.trial_ends_at ? 'trial_used' : 'trial_not_available' };
    }
    const { rows: [{ ends }] } = await client.query(
      `select now() + make_interval(days => $1) as ends`, [TRIAL_DAYS]);
    await client.query("update clients set status = 'trial', trial_ends_at = $2 where id = $1", [clientId, ends]);
    await client.query(
      "insert into subscriptions (client_id, plan, status, renews_at) values ($1, $2, 'trial', $3)",
      [clientId, planId, ends]);
    await client.query('commit');
    await auditLogRepo.record({ actor_type: 'client', actor_id: clientId, action: 'trial_started', target: `${clientId}: ${planId}` });
    return { trialEndsAt: ends };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Called when a trial account connects a WhatsApp number. A number that
// already had a trial on another account ends this trial now. Returns true
// when the trial goes on.
async function claimNumber(clientId, displayPhoneNumber) {
  const phone = String(displayPhoneNumber || '').replace(/\D/g, '');
  if (!phone) return true;
  await pool.query(
    'insert into trial_numbers (phone, client_id) values ($1, $2) on conflict (phone) do nothing', [phone, clientId]);
  const { rows: [owner] } = await pool.query('select client_id from trial_numbers where phone = $1', [phone]);
  if (owner.client_id === clientId) return true;
  const { rowCount } = await pool.query(
    "update clients set status = 'pending_setup', trial_ends_at = least(trial_ends_at, now()) where id = $1 and status = 'trial'",
    [clientId]);
  if (rowCount) {
    await pool.query("update subscriptions set status = 'trial_ended' where client_id = $1 and status = 'trial'", [clientId]);
    await auditLogRepo.record({ actor_type: 'system', actor_id: clientId, action: 'trial_ended_number_used', target: `${clientId}: number already had a trial` });
  }
  return false;
}

// Hourly: trials past their end go back to pending_setup (blocked).
async function expireTrials() {
  const { rows } = await pool.query(
    `update clients set status = 'pending_setup'
      where status = 'trial' and trial_ends_at < now() returning id`);
  for (const { id } of rows) {
    await pool.query("update subscriptions set status = 'trial_ended' where client_id = $1 and status = 'trial'", [id]);
    await auditLogRepo.record({ actor_type: 'system', actor_id: id, action: 'trial_ended', target: id });
  }
  return rows.length;
}

module.exports = { TRIAL_DAYS, start, claimNumber, expireTrials };
