// The second Meta app ("Sirah CRM Leads") that carries Lead Ads and Instagram
// (build-docs/features/meta-social-foundation.md). Deliberately separate from
// the WhatsApp app's META_* settings: nothing here reads META_APP_*, and the
// WhatsApp webhook never accepts this app's signature (or the reverse).
const crypto = require('crypto');
const { graphFetch } = require('./metaClient');

const config = () => ({
  appId: process.env.SOCIAL_META_APP_ID || '',
  appSecret: process.env.SOCIAL_META_APP_SECRET || '',
  // App Dashboard > Instagram API > API setup with Instagram login > Instagram app secret.
  igAppSecret: process.env.SOCIAL_IG_APP_SECRET || '',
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

// X-Hub-Signature-256: "sha256=" + hex HMAC of the exact raw body. Same scheme as
// routes/metaWebhook.js, different secrets. Accounts connected through the
// Instagram-login-compatible flow get their webhooks from the app's Instagram
// login product, signed with the separate Instagram app secret
// (build-docs/features/instagram-login-webhooks.md). Returns which secret matched:
// 'app' | 'instagram' | false.
function verifySignature(rawBody, signatureHeader) {
  if (!signatureHeader || !rawBody) return false;
  const actual = Buffer.from(String(signatureHeader));
  const matches = (secret) => {
    if (!secret) return false;
    const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  };
  const { appSecret, igAppSecret } = config();
  if (matches(appSecret)) return 'app';
  if (matches(igAppSecret)) return 'instagram';
  return false;
}

// Graph call on this app's default version; callers pass the token explicitly.
const graph = (path, opts = {}) => graphFetch(path, { version: config().graphVersion, ...opts });

// Facebook Login code -> short-lived user token -> long-lived (~60 days) user
// token, on this app's credentials.
async function exchangeCodeForLongLivedToken(code, redirectUri) {
  const { appId, appSecret } = config();
  const q = (params) => `/oauth/access_token?${new URLSearchParams({ client_id: appId, client_secret: appSecret, ...params })}`;
  const short = await graph(q({ redirect_uri: redirectUri, code }));
  const long = await graph(q({ grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token }));
  return long.access_token;
}

// Follows Graph cursor paging (`paging.next`, an absolute URL that already
// carries the token) until done or `max` items. Uses the same fetch/error
// shape as graph() via graphFetch on the URL's own path.
async function graphAll(path, accessToken, max = 5000, version = undefined) {
  const items = [];
  let page = await graph(path, { accessToken, ...(version ? { version } : {}) });
  for (;;) {
    items.push(...(page.data || []));
    const next = page.paging?.next;
    if (!next || items.length >= max) break;
    const url = new URL(next);
    page = await graphFetch(`${url.pathname.replace(/^\/v[\d.]+/, '')}${url.search}`, { version: url.pathname.split('/')[1] });
  }
  return items.slice(0, max);
}

// SOCIAL_CLIENTS: which Wasi clients get Lead Ads + Instagram (comma-separated
// client ids, or `*`). Unset or empty = nobody: the pages show "Coming soon".
function clientAllowed(clientId) {
  const list = String(process.env.SOCIAL_CLIENTS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.includes('*') || (Boolean(clientId) && list.includes(String(clientId)));
}

// Express middleware for the tenant routers: GET /status answers
// { enabled: false } so the app can show "Coming soon"; everything else 403.
function requireSocialClient(req, res, next) {
  if (clientAllowed(req.clientId)) return next();
  if (req.method === 'GET' && req.path === '/status') return res.json({ enabled: false });
  return res.status(403).json({ error: 'Lead Ads and Instagram are not switched on for this account yet.', code: 'social_not_enabled' });
}

module.exports = { config, isConfigured, verifySignature, graph, graphAll, exchangeCodeForLongLivedToken, clientAllowed, requireSocialClient };
