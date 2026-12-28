// Signing in to Google and calling it, shared by Google Sheets (a client's
// account) and Wasi's own calendar and mailbox. Plain fetch, no package.
const TIMEOUT_MS = 20_000;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const baseUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');
const isConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && baseUrl());

// err.unsure: Google may or may not have done it (no answer, or a 5xx).
async function call(url, options, what) {
  let res; let body;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
    body = await res.json().catch((err) => { if (res.ok && err.name !== 'SyntaxError') throw err; return {}; });
  } catch (cause) {
    throw Object.assign(new Error(`Google did not answer (${what})`), { cause, unsure: true });
  }
  if (res.ok) return body;
  const reason = body.error?.message || body.error_description || body.error || `HTTP ${res.status}`;
  throw Object.assign(new Error(`Google refused (${what}): ${String(reason).slice(0, 300)}`), {
    status: res.status, code: typeof body.error === 'string' ? body.error : body.error?.status, unsure: res.status >= 500,
  });
}

// app: { path, scopes, hint }. path is the return address registered at Google.
function consentUrl(app, state) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${baseUrl()}${app.path}`,
    response_type: 'code',
    scope: ['openid', 'email', ...app.scopes].join(' '),
    // offline + consent: without both, Google leaves the refresh token out on a second sign-in.
    access_type: 'offline',
    prompt: 'consent',
    ...(app.hint ? { login_hint: app.hint } : {}),
    state,
  });
  return url.toString();
}

const tokenCall = (params, what) => call(TOKEN_URL, {
  method: 'POST',
  body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, ...params }),
}, what);

async function exchangeCode(app, code) {
  const t = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: `${baseUrl()}${app.path}` }, 'sign-in');
  let email = null;
  // Straight from Google over TLS: no signature check needed.
  try { email = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString('utf8')).email || null; } catch { /* left out */ }
  const given = String(t.scope || '').split(' ');
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    expiresIn: t.expires_in,
    // The person can untick permissions on Google's page.
    allowed: app.scopes.every((s) => given.includes(s)),
    email,
  };
}
const refresh = (refreshToken) => tokenCall({ grant_type: 'refresh_token', refresh_token: refreshToken }, 'access');
const revoke = (refreshToken) => call('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: refreshToken }) }, 'disconnect');

// A JSON request with a signed-in account.
const api = (token, method, url, body, what) => call(url, {
  method,
  headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
  ...(body && { body: JSON.stringify(body) }),
}, what);

module.exports = { baseUrl, isConfigured, consentUrl, exchangeCode, refresh, revoke, api };
