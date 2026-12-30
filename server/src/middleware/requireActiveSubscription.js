// Blocks an unpaid (pending_setup) or suspended client - and their team
// members - everywhere except billing and login, so they can pay their way
// in. Must run after requireClientAuth/requireClientOrTeamAuth, which sets
// req.clientStatus from the same query they already do for token_version.
// See build-docs/features/client-suspension-paywall.md and unpaid-signup-block.md.
//
// Also blocks the CRM app's own screens for an API-only plan (the Zeedra
// partner plan, build-docs/features/partner-plan.md): those accounts use
// Wasi through the Hub API only. What they still need from the app (connect
// WhatsApp and Facebook Pages, webhook, marketing consent, support) stays open.
// API keys are NOT open (owner, 2026-12-21): the partner gets its key through
// Connect with Wasi, and a self-made key would give unlimited API use outside
// the partner at the partner price. Disconnect lives in /api/partner, which
// does not use this middleware. Billing is mounted without this middleware, so it is open too.
//
// An account with WhatsApp off (an Instagram-only plan, or an admin's switch:
// build-docs/features/whatsapp-admin-switch.md) may read everywhere but cannot
// change anything on the WhatsApp-only routes below.
const { serviceBlockReason } = require('../services/serviceAccess');
const partnerPlan = require('../services/partnerPlan');

const API_ONLY_OPEN = new Set([
  '/api/onboarding', '/api/lead-ads', '/api/client-webhook',
  '/api/marketing-consent', '/api/support-tickets',
]);

const WHATSAPP_ONLY = new Set([
  '/api/onboarding', '/api/broadcasts', '/api/templates', '/api/template-library',
  '/api/automation-rules', '/api/sequences', '/api/whatsapp-flows', '/api/ecommerce',
  '/api/whatsapp-tools', '/api/calls', '/api/ads',
]);

async function requireActiveSubscription(req, res, next) {
  const reason = serviceBlockReason(req.clientStatus);
  if (reason) return res.status(402).json({ error: reason });
  try {
    const apiOnlyChecked = !API_ONLY_OPEN.has(req.baseUrl);
    const whatsappChange = WHATSAPP_ONLY.has(req.baseUrl) && req.method !== 'GET' && req.clientWhatsapp === false;
    const plan = apiOnlyChecked || whatsappChange ? await partnerPlan.activePlan(req.clientId) : null;
    if (whatsappChange) {
      return res.status(403).json({
        error: !plan || plan.whatsapp ? 'WhatsApp is switched off for this account. Message the Wasi team to switch it on.' : 'Your Instagram plan does not include WhatsApp. Choose Growth + Instagram in Settings, Subscription to use it.',
        code: !plan || plan.whatsapp ? 'whatsapp_off' : 'plan_no_whatsapp',
      });
    }
    if (apiOnlyChecked && plan?.api_only) {
      return res.status(403).json({
        error: 'This account uses Wasi through a partner app, so this part of Wasi is not included. Upgrade to the Growth plan in Billing to use it.',
        code: 'plan_api_only',
      });
    }
  } catch (err) {
    return next(err);
  }
  return next();
}

module.exports = { requireActiveSubscription, API_ONLY_OPEN };
