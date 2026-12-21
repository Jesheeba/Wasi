// api_idempotency_keys (migration 145). See middleware/idempotency.js.
const { pool } = require('../db/pool');

const TTL = "interval '24 hours'";

// Claims the key: a new row, or one whose 24 hours are over. Returns true
// when this request owns the key and should run.
async function claim(apiKeyId, key, requestHash) {
  const { rowCount } = await pool.query(
    `insert into api_idempotency_keys (api_key_id, idem_key, request_hash) values ($1, $2, $3)
     on conflict (api_key_id, idem_key) do update
       set request_hash = excluded.request_hash, status_code = null, response = null, created_at = now()
       where api_idempotency_keys.created_at < now() - ${TTL}`,
    [apiKeyId, key, requestHash]);
  return rowCount === 1;
}

async function find(apiKeyId, key) {
  const { rows } = await pool.query(
    'select request_hash, status_code, response from api_idempotency_keys where api_key_id = $1 and idem_key = $2',
    [apiKeyId, key]);
  return rows[0] || null;
}

async function complete(apiKeyId, key, statusCode, body) {
  await pool.query(
    'update api_idempotency_keys set status_code = $3, response = $4 where api_key_id = $1 and idem_key = $2',
    [apiKeyId, key, statusCode, JSON.stringify(body ?? null)]);
}

async function release(apiKeyId, key) {
  await pool.query('delete from api_idempotency_keys where api_key_id = $1 and idem_key = $2', [apiKeyId, key]);
}

async function purgeOld() {
  await pool.query(`delete from api_idempotency_keys where created_at < now() - ${TTL}`);
}

module.exports = { claim, find, complete, release, purgeOld };
