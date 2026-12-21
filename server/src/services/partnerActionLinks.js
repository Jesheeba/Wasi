// One-time links: pay or connect Facebook Pages without a Wasi login
// (build-docs/features/partner-action-links.md). The token goes in the URL
// fragment and only its sha256 is stored; a link lasts 30 minutes and is
// done once its purpose is (used_at).
const crypto = require('crypto');
const { pool } = require('../db/pool');

const TTL_MINUTES = 30;
const PURPOSES = ['pay', 'facebook_pages'];
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const baseUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');

async function create(clientId, apiKeyId, purpose) {
  const token = crypto.randomBytes(32).toString('base64url');
  const { rows: [row] } = await pool.query(
    `insert into partner_action_links (token_hash, client_id, api_key_id, purpose, expires_at)
     values ($1, $2, $3, $4, now() + make_interval(mins => $5)) returning expires_at`,
    [sha256(token), clientId, apiKeyId, purpose, TTL_MINUTES]);
  return { url: `${baseUrl()}/marketing/partner-action.html#t=${token}`, purpose, expires_at: row.expires_at };
}

// The live link for a token (not expired, not done), with its account.
async function findLive(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const { rows } = await pool.query(
    `select l.*, c.name as client_name, c.status as client_status from partner_action_links l
       join clients c on c.id = l.client_id
      where l.token_hash = $1 and l.used_at is null and l.expires_at > now()`,
    [sha256(token)]);
  return rows[0] || null;
}

async function markUsed(id) {
  await pool.query('update partner_action_links set used_at = coalesce(used_at, now()) where id = $1', [id]);
}

module.exports = { create, findLive, markUsed, PURPOSES, TTL_MINUTES };
