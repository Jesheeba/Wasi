// Partner plans (build-docs/features/partner-plan.md): which plan a client is
// on now, whether it is API-only, and whether Lead Ads is on. Privileged pool,
// scoped by client_id.
const { pool } = require('../db/pool');

// The plan of the client's latest subscription when that subscription is
// active (or a partner trial, partner-trial.md), else null. "Latest" matches subscriptionsRepo.findByClientId and
// messagingService's plan limit, so every check agrees on the current plan.
async function activePlan(clientId) {
  if (!clientId) return null;
  const { rows } = await pool.query(
    `select p.*, pa.name as partner_name, pa.redirect_uris as partner_redirect_uris from (
       select plan, status from subscriptions where client_id = $1 order by created_at desc limit 1
     ) s join plans p on p.id = s.plan
     left join partner_apps pa on pa.id = p.partner_app_id
     where s.status in ('active', 'trial')`,
    [clientId]
  );
  return rows[0] || null;
}

async function isApiOnly(clientId) {
  return Boolean((await activePlan(clientId))?.api_only);
}

// Lead Ads (not Instagram) is on for every account (owner, 2026-12-22). Kept
// as one function so every check (CRM routes, Hub API, Pages link, webhook)
// changes together if it is ever limited again. Instagram still uses
// SOCIAL_CLIENTS (socialMeta.clientAllowed).
async function leadAdsAllowed() {
  return true;
}

module.exports = { activePlan, isApiOnly, leadAdsAllowed };
