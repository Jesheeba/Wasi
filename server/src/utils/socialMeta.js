// The second Meta app ("Sirah CRM Leads") that carries Lead Ads and Instagram
// (build-docs/features/meta-social-foundation.md). Deliberately separate from
// the WhatsApp app's META_* settings: nothing here reads META_APP_*, and the
// WhatsApp webhook never accepts this app's signature (or the reverse).
const crypto = require('crypto');
const { graphFetch } = require('./metaClient');

const config = () => ({
  appId: process.env.SOCIAL_META_APP_ID || '',
  appSecret: process.env.SOCIAL_META_APP_SECRET || '',
  verifyToken: process.env.SOCIAL_META_VERIFY_TOKEN || '',
  igConfigId: process.env.SOCIAL_IG_CONFIG_ID || '',
  // Pages/Lead Ads calls (proven on v21.0 in Sirah CRM); Instagram Unified
  // Login calls pin their own newer version.
  graphVersion: process.env.SOCIAL_GRAPH_VERSION || 'v21.0',
  igGraphVersion: process.env.SOCIAL_IG_GRAPH_VERSION || 'v27.0',
});

const isConfigured = () => {
  const c = config();
  return Boolean(c.appId && c.appSecret);
};

// X-Hub-Signature-256: "sha256=" + hex HMAC of the exact raw body, keyed by
// this app's secret. Same scheme as routes/metaWebhook.js, different secret.
function verifySignature(rawBody, signatureHeader) {
  const secret = config().appSecret;
  if (!secret || !signatureHeader || !rawBody) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const actual = Buffer.from(String(signatureHeader));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// Graph call on this app's default version; callers pass the token explicitly.
const graph = (path, opts = {}) => graphFetch(path, { version: config().graphVersion, ...opts });

module.exports = { config, isConfigured, verifySignature, graph };
