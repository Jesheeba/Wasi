// Partner plans (build-docs/features/partner-plan.md): which plan a client is
// on now, whether it is API-only, and whether a partner plan switches on
// Lead Ads without the SOCIAL_CLIENTS list. Privileged pool, scoped by client_id.
const { pool } = require('../db/pool');
const socialMeta = require('../utils/socialMeta');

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

// Lead Ads (not Instagram) is part of every partner plan.
async function leadAdsAllowed(clientId) {
  if (socialMeta.clientAllowed(clientId)) return true;
  if ((await activePlan(clientId))?.partner_app_id) return true;
  // A client on a public plan that connected a partner app (partner-connect.md)
  // gets leads too: the partner reads them through GET /api/v1/leads.
  const { rows } = await pool.query(
    'select 1 from partner_connections where client_id = $1 and revoked_at is null limit 1', [clientId]);
  return rows.length > 0;
}

module.exports = { activePlan, isApiOnly, leadAdsAllowed };
