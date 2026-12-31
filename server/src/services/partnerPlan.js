// Partner plans (build-docs/features/partner-plan.md): which plan a client is
// on now, whether it is API-only, and whether Lead Ads is on. Privileged pool,
// scoped by client_id.
const { pool } = require('../db/pool');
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
        where client_id = $1 and addon_channel is null and (status in ('active', 'trial') or (status = 'cancelled' and renews_at is not null))
        order by created_at desc limit 1
     ) s join plans p on p.id = s.plan
     left join partner_apps pa on pa.id = p.partner_app_id`,
    [clientId]
  );
  return rows[0] || null;
}

// Is this channel already paid for (in the plan, or on its own)? Then a client
// whose channel is switched off is sent to the Wasi team, never to pay again.
async function channelPaid(clientId, channel, plan) {
  if (plan?.[channel]) return true;
  const { rowCount } = await pool.query(
    "select 1 from subscriptions where client_id = $1 and addon_channel = $2 and status in ('active', 'cancelled') and renews_at > now() limit 1", [clientId, channel]);
  return rowCount > 0;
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

// Instagram is off by default. Paying for a plan with Instagram or an admin on
// Client Detail switches it on; never while blocked for non-payment
// (build-docs/features/instagram-admin-switch.md).
async function instagramAllowed(clientId) {
  const { rows: [client] } = await pool.query('select status, instagram_enabled from clients where id = $1', [clientId]);
  return Boolean(client) && client.instagram_enabled && !serviceBlockReason(client.status);
}

// Why WhatsApp automation (flows, keyword rules, "*") does not run for this
// account, or null when it does (automation-fix-plan.md A2): a blocked
// account sends nothing, and an API-only partner tenant has no CRM to see or
// switch off old flows (TC-0747), so they stop. Also when an admin switched
// WhatsApp off (whatsapp-admin-switch.md).
async function automationBlockReason(clientId) {
  const { rows: [client] } = await pool.query('select status, whatsapp_enabled from clients where id = $1', [clientId]);
  const blocked = client ? serviceBlockReason(client.status) : 'payment_required';
  if (blocked) return blocked;
  if (client.whatsapp_enabled === false) return 'whatsapp_off';
  return (await isApiOnly(clientId)) ? 'api_only_plan' : null;
}

module.exports = { activePlan, channelPaid, isApiOnly, leadAdsAllowed, instagramAllowed, automationBlockReason };
