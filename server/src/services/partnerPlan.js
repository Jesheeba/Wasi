// Partner plans (build-docs/features/partner-plan.md): which plan a client is
// on now, whether it is API-only, and whether Lead Ads is on. Privileged pool,
// scoped by client_id.
const { pool } = require('../db/pool');
const socialMeta = require('../utils/socialMeta');
const { serviceBlockReason } = require('./serviceAccess');

// The client's current plan: its newest paid subscription or partner trial
// (partner-trial.md), else null. A checkout that was opened but not paid never
// changes it, and a cancelled plan counts until renewal-check.md suspends the
// account. subscriptionsRepo.findByClientId picks the same row.
async function activePlan(clientId) {
  if (!clientId) return null;
  const { rows } = await pool.query(
    `select p.*, pa.name as partner_name, pa.redirect_uris as partner_redirect_uris from (
       select plan from subscriptions
        where client_id = $1 and (status in ('active', 'trial') or (status = 'cancelled' and renews_at is not null))
        order by created_at desc limit 1
     ) s join plans p on p.id = s.plan
     left join partner_apps pa on pa.id = p.partner_app_id`,
    [clientId]
  );
  return rows[0] || null;
}

async function isApiOnly(clientId) {
  return Boolean((await activePlan(clientId))?.api_only);
}

// Lead Ads (not Instagram) is on for every account (owner, 2026-12-22). Kept
// as one function so every check (CRM routes, Hub API, Pages link, webhook)
// changes together if it is ever limited again.
async function leadAdsAllowed() {
  return true;
}

// Instagram is on for a client on a plan that includes it, while the account
// is not blocked for non-payment, and for any client listed in SOCIAL_CLIENTS
// (build-docs/features/instagram-plans.md).
async function instagramAllowed(clientId) {
  if (socialMeta.clientAllowed(clientId)) return true;
  if (!(await activePlan(clientId))?.instagram) return false;
  const { rows: [client] } = await pool.query('select status from clients where id = $1', [clientId]);
  return Boolean(client) && !serviceBlockReason(client.status);
}

module.exports = { activePlan, isApiOnly, leadAdsAllowed, instagramAllowed };
